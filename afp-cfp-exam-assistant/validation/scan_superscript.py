# -*- coding: utf-8 -*-
"""自驗證式上標遺失掃描（v2）：乘法與除法都掃，並嘗試每種底數/指數切法。

對 "A op B ＝ R"，把可疑的 B（形如 1.0xxx）拆成 base^exp，
若 A op base**exp 能重現解析自己寫的 R，即確認上標遺失。
（例：「×1.056＝…」其實是「×1.05⁶」，排版轉存時上標被壓平。）

v1 只比對乘號，漏掉「/1.0220」這類除法形式；v2 補上。
公開版改動：知識庫路徑改由 _paths 提供，輸出到 out/。
"""
import io
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

con = _paths.connect()

FW = str.maketrans({"＋": "+", "－": "-", "−": "-", "×": "*", "＊": "*",
                    "÷": "/", "／": "/", "（": "(", "）": ")", "，": "",
                    ",": "", "％": "%", "　": " ", "．": "."})
SAFE = re.compile(r"^[0-9+\-*/(). %]+$")
# A  <op>  1.0xxx  [－n]  ＝  R      op 可為 × * ÷ /
PAT = re.compile(
    r"([\d,，.()＋+\-×*÷/／％%萬億 \t]{2,46}?)\s*([×*÷/／])\s*(\d\.\d{3,})\s*"
    r"(?:[－\-−]\s*(\d{1,2}))?\s*[＝=]\s*([\d,，]+(?:\.\d+)?)")
SCALE = {"萬": 1e4, "億": 1e8}


def val(txt):
    s = txt.translate(FW)
    mul = 1.0
    for z, m in SCALE.items():
        if z in s:
            mul = m
            s = s.replace(z, "")
    s = re.sub(r"(\d+(?:\.\d+)?)%", r"(\1/100)", s)
    s = re.sub(r"\s", "", s)
    if not SAFE.match(s.replace("%", "")) or not re.search(r"\d", s):
        return None
    try:
        return eval(s, {"__builtins__": {}}, {}) * mul      # noqa: S307
    except Exception:
        return None


found, seen = [], set()
for q in con.execute("SELECT * FROM questions"):
    text = q["explanation"] or ""
    for m in PAT.finditer(text):
        lhs, op, b, neg, res = m.groups()
        A, R = val(lhs), val(res)
        if A is None or R is None or not A or not R:
            continue
        # 右側若帶萬/億，左側也多半同單位；兩側倍率一致才比對
        tail = text[m.end():m.end() + 4].lstrip()
        if tail[:1] in SCALE:
            R *= SCALE[tail[:1]]
        digits = b.split(".")[1]
        hit = None
        cands = []
        if neg:
            cands.append((float(b), -float(neg)))
            cands.append((float(b), float(neg)))
        for k in range(1, len(digits)):
            base = float(b.split(".")[0] + "." + digits[:k])
            e = digits[k:]
            if e.isdigit():
                cands.append((base, float(e)))
                cands.append((base, -float(e)))
        for base, e in cands:
            try:
                v = A * base ** e if op in "×*" else A / base ** e
            except Exception:
                continue
            if abs(v - R) <= abs(R) * 2e-3:
                hit = (base, e, v)
                break
        if not hit:
            continue
        # 排除「原文照字面就已正確」者
        try:
            lit = A * float(b) if op in "×*" else A / float(b)
            if abs(lit - R) <= abs(R) * 2e-3:
                continue
        except Exception:
            pass
        key = (q["question_id"], m.group(0)[:40])
        if key in seen:
            continue
        seen.add(key)
        base, e, v = hit
        found.append(dict(qid=q["question_id"], doc=q["document_title"],
                          num=q["number"], cat=q["category_id"],
                          raw=m.group(0).strip()[:60], op=op,
                          should=f"{base:g}^{e:g}", recomputed=round(v, 4),
                          stated=round(R, 4), literal=round(lit, 4)))

o = io.open(_paths.out("superscript_scan.txt"), "w", encoding="utf-8")
o.write(f"自驗證確認「上標遺失」：{len(found)} 處（乘法與除法皆掃）\n")
o.write("=" * 78 + "\n")
for f in sorted(found, key=lambda x: (x["doc"], str(x["num"]))):
    o.write(f"\n{f['doc']} 第{f['num']}題 | {f['qid']} [{f['cat']}]\n")
    o.write(f"   存檔原文 : {f['raw']}\n")
    o.write(f"   應為     : {f['should']}\n")
    o.write(f"   重算     : {f['recomputed']:,}　解析自己寫 {f['stated']:,} ✓\n")
    o.write(f"   照字面讀 : {f['literal']:,}  ← 錯誤值\n")
o.close()
json.dump(found, io.open(_paths.out("superscript_scan.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print(f"確認 {len(found)} 處上標遺失")
for f in sorted(found, key=lambda x: (x["doc"], str(x["num"]))):
    print(f"  {f['doc']} 第{f['num']}題  {f['raw'][:40]}  -> {f['should']}")
