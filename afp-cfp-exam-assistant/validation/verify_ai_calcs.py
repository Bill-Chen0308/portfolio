# -*- coding: utf-8 -*-
"""逐筆重算「AI 列出的計算」（expression），與其宣稱的 result 比對。

知識庫新版附了一份由 AI 逐題列出的算式清單；這支腳本不信任它，
把每一筆 expression 獨立求值，分成「相符／不符／無法求值（需手算覆核）」三類。
公開版改動：算式檔預設讀 sample_data/ai_calculations.sample.json
（可用環境變數 EXAM_AI_CALCS 覆寫），報告輸出到 out/。
"""
import io
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

CALCS = Path(os.environ.get("EXAM_AI_CALCS",
                            _paths.sample("ai_calculations.sample.json")))
d = json.load(io.open(CALCS, encoding="utf-8"))
con = _paths.connect()

FW = str.maketrans({"×": "*", "÷": "/", "－": "-", "＋": "+", "（": "(",
                    "−": "-", "–": "-", "—": "-",
                    "）": ")", "，": "", ",": "", "＝": "=", "％": "%",
                    "　": " ", "’": "", "^": "**"})
SAFE = re.compile(r"^[0-9+\-*/(). %]+$")

ok = bad = skip = 0
report = []
for c in d["calculations"]:
    expr = c["expression"]
    s = expr.translate(FW)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*%", r"(\1/100)", s)
    s = re.sub(r"[元年月期個基數人口張件歲\s]", "", s)
    probe = s.replace("**", "")
    if not SAFE.match(probe) or not re.search(r"\d", s):
        skip += 1
        report.append(("SKIP", c, expr, None))
        continue
    try:
        v = eval(s, {"__builtins__": {}}, {})            # noqa: S307 白名單保護
    except Exception as exc:
        skip += 1
        report.append(("SKIP", c, expr, repr(exc)))
        continue
    r = c["result"]
    tol = max(abs(r), abs(v)) * 1e-6 + 1e-9
    if abs(v - r) <= tol:
        ok += 1
        report.append(("OK", c, expr, v))
    else:
        bad += 1
        report.append(("BAD", c, expr, v))

out = io.open(_paths.out("ai_calcs_report.txt"), "w", encoding="utf-8")
out.write(f"{CALCS.name}｜checked_on={d['checked_on']}\n")
out.write(f"scope: {d['scope']}\n\n")
out.write(f"共 {len(d['calculations'])} 筆：重算相符 {ok}、不符 {bad}、無法求值 {skip}\n")
out.write("=" * 76 + "\n")
for status, c, expr, v in report:
    if status == "OK":
        continue
    q = con.execute("SELECT document_title,number,stem FROM questions "
                    "WHERE question_id=?", (c["question_id"],)).fetchone()
    title = f"{q['document_title']} 第{q['number']}題" if q else c["question_id"]
    out.write(f"\n[{status}] {title} | {c['question_id']}\n")
    out.write(f"   label : {c.get('label')}\n")
    out.write(f"   算式  : {expr}\n")
    out.write(f"   宣稱  : {c['result']} {c.get('unit','')}\n")
    out.write(f"   重算  : {v}\n")
    if c.get("supersedes_result") is not None:
        out.write(f"   取代原值: {c['supersedes_result']}\n")
    if q:
        out.write(f"   題幹  : {(q['stem'] or '')[:150]}\n")
out.close()
print(f"共 {len(d['calculations'])} 筆：相符 {ok}、不符 {bad}、無法求值 {skip}")
print("（無法求值者含符號變數或自訂函式，需人工手算覆核）")

# supersedes_result 統計
sup = [c for c in d["calculations"] if c.get("supersedes_result") is not None]
print(f"標示取代舊值（supersedes_result）的有 {len(sup)} 筆")
