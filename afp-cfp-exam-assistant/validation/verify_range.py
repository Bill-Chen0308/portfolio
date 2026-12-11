# -*- coding: utf-8 -*-
"""區間型選項驗證：解析算出的值是否落在公布答案的區間內。

選項樣式：「8,500,000 元以下」「8,500,001 元至9,000,000 元」「9,500,001 元以上」
公開版改動：共用函式改由 verify_answer_hit 匯入，輸出到 out/。
"""
import io
import json
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _paths                                                     # noqa: E402
from verify_answer_hit import norm_label, final_values, nums, con   # noqa: E402

INF = float("inf")


def parse_range(text):
    """回傳 (下界, 上界)；無法判定回 None。"""
    t = (text or "").strip().translate(
        str.maketrans({"，": ",", "～": "~", "－": "-", "−": "-"}))
    vs = [v for v, _ in nums(t)]
    if not vs:
        return None
    if re.search(r"以下|(?<![\d,])未滿", t) and len(vs) == 1:
        return (-INF, vs[0])
    if re.search(r"以上|超過", t) and len(vs) == 1:
        return (vs[0], INF)
    if len(vs) >= 2 and re.search(r"至|~|到", t):
        return (min(vs[:2]), max(vs[:2]))
    return None


rows = []
checked = ok = 0
for q in con.execute("SELECT * FROM questions"):
    md = json.loads(q["metadata_json"] or "{}")
    sq = md.get("source_question") or {}
    opts = sq.get("options") or []
    ans = norm_label(sq.get("answer"))
    ranges = {}
    for o in opts:
        r = parse_range(o.get("text"))
        if r:
            ranges[norm_label(o.get("label"))] = (r, (o.get("text") or "").strip())
    if len(ranges) < 3 or ans not in ranges:
        continue
    fins = final_values(q["explanation"] or "")
    if not fins:
        continue
    checked += 1
    lo, hi = ranges[ans][0]
    # 解析結論值可能帶負號（現金流慣例）或以萬為單位
    cands = []
    for v, _ in fins:
        cands += [v, abs(v), abs(v) * 1e4, abs(v) / 1e4]
    if any(lo <= c <= hi for c in cands):
        ok += 1
        continue
    # 落在哪一個區間？
    hit = [k for k, ((a, b), _) in ranges.items()
           if any(a <= c <= b for c in cands)]
    rows.append(dict(qid=q["question_id"], doc=q["document_title"],
                     num=q["number"], cat=q["category_id"],
                     ans=ans, ans_text=ranges[ans][1],
                     hit=hit, hit_text=[ranges[h][1] for h in hit],
                     fins=[f"{v:,.6g}" for v, _ in fins],
                     stem=(q["stem"] or "")[:200],
                     expl=(q["explanation"] or "")[:600]))

json.dump(rows, io.open(_paths.out("answer_check_range.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print(f"區間型可驗證題目：{checked} 題")
print(f"  結論值落在公布答案區間內：{ok} 題")
print(f"  不在區間內（需覆核）：{len(rows)} 題")
for r in rows:
    print(f"    {r['doc']} 第{r['num']}題：公布 {r['ans']}「{r['ans_text'][:26]}」"
          f"，解析值 {r['fins']}，落在 {r['hit_text'] or '任何選項之外'}")
