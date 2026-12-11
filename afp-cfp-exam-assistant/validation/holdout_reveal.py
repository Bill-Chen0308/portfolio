# -*- coding: utf-8 -*-
"""揭曉留存題答案並計算 Skill 一致率。

作答檔格式：{"answers": {question_id: {"ans": "2" | "追問" | "排除", "why": "依據"}}}
  - 「追問」：題目缺必要條件，依 Skill 規則不運算 → 不計分
  - 「排除」：作答者先前已看過該題解析（樣本被污染）→ 不計分
公開版改動：作答檔預設讀 sample_data/holdout_answers.sample.json
（可用 EXAM_HOLDOUT_ANSWERS 覆寫）；輸出到 out/holdout_result.txt。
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

con = _paths.connect()
split = json.load(io.open(_paths.out("skill_split.json"), encoding="utf-8"))
ANS = Path(os.environ.get("EXAM_HOLDOUT_ANSWERS",
                          _paths.sample("holdout_answers.sample.json")))
mine = json.load(io.open(ANS, encoding="utf-8"))["answers"]

CIRC = {"①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5",
        "⑴": "1", "⑵": "2", "⑶": "3", "⑷": "4", "⑸": "5"}


def norm(x):
    s = str(x or "").strip()
    s = re.sub(r"^(正確答案|答案|Ans)\s*[:：]?\s*", "", s)
    for k, v in CIRC.items():
        s = s.replace(k, v)
    m = re.search(r"[（(]?\s*([1-5])\s*[）)]?", s)
    return m.group(1) if m else s


rows, stat = [], {"correct": 0, "wrong": 0, "ask": 0, "excluded": 0}
out = io.open(_paths.out("holdout_result.txt"), "w", encoding="utf-8")
out.write("留存題回歸驗證結果\n" + "=" * 76 + "\n")

for mid, info in [(k, v) for k, v in split.items() if not k.startswith("_")]:
    out.write(f"\n■ method {mid}　{info['name']}\n")
    for qid in info["holdout"]:
        q = dict(con.execute("SELECT * FROM questions WHERE question_id=?",
                             (qid,)).fetchone())
        md = json.loads(q["metadata_json"])
        gold = norm((md.get("source_question") or {}).get("answer"))
        m = mine.get(qid, {})
        a, why = m.get("ans", "—"), m.get("why", "")
        label = f"{q['document_title']} 第{q['number']}題"
        if a == "排除":
            verdict, mark = "排除（先前已看過解析）", "—"
            stat["excluded"] += 1
        elif a == "追問":
            verdict, mark = "追問（缺必要條件）", "○"
            stat["ask"] += 1
        elif a == gold:
            verdict, mark = f"正確（{gold}）", "✓"
            stat["correct"] += 1
        else:
            verdict, mark = f"錯誤：答 {a}，正解 {gold}", "✗"
            stat["wrong"] += 1
        out.write(f"  {mark} {label:<22} {verdict}\n")
        if why:
            out.write(f"      依據：{why}\n")
        if mark == "✗":
            out.write(f"      官方解析：{(q['explanation'] or '').strip()[:260]}\n")
        rows.append((mid, label, mark, verdict))

scored = stat["correct"] + stat["wrong"]
out.write("\n" + "=" * 76 + "\n")
out.write(f"可計分題數 {scored}（排除 {stat['excluded']}、追問 {stat['ask']}）\n")
out.write(f"正確 {stat['correct']}、錯誤 {stat['wrong']}\n")
if scored:
    out.write(f"一致率 {stat['correct']/scored*100:.1f}%\n")
out.close()

print(io.open(_paths.out("holdout_result.txt"), encoding="utf-8").read())
