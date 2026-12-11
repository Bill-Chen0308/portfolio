# -*- coding: utf-8 -*-
"""統計題庫中各類「可驗證／不可驗證」的分布與原因（答案層數值比對的涵蓋度）。

公開版改動：共用函式改由 verify_answer_hit 匯入，輸出到 out/。
"""
import io
import json
import re
import sys
from pathlib import Path
from collections import Counter

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _paths                                                     # noqa: E402
from verify_answer_hit import (norm_label, opt_value, final_values, con)   # noqa: E402

buckets = Counter()
detail = []
for q in con.execute("SELECT * FROM questions"):
    md = json.loads(q["metadata_json"] or "{}")
    sq = md.get("source_question") or {}
    opts = sq.get("options") or []
    ans = norm_label(sq.get("answer"))
    expl = q["explanation"] or ""
    ovals = {norm_label(o.get("label")): opt_value(o.get("text")) for o in opts}
    numeric = {k: v for k, v in ovals.items() if k and v is not None}

    if len(numeric) < 3:
        texts = " ".join((o.get("text") or "") for o in opts)
        if re.search(r"^\s*[\d一二三四五六七八九十]+\s*項", texts) or "項" in texts:
            b = "計數型選項（答案是『錯幾項』）"
        elif re.search(r"以上|以下|至\s*\d|~|～", texts):
            b = "區間型選項"
        else:
            b = "敘述型選項（概念／判斷題，無數值可比）"
    elif ans not in numeric:
        b = "公布答案對應的選項非單一數值"
    elif not final_values(expl):
        b = "解析沒有可擷取的結論數值"
    else:
        b = "✅ 已做數值命中比對"
    buckets[b] += 1
    detail.append((q["question_id"], q["document_title"], q["number"],
                   q["category_id"], b))

total = sum(buckets.values())
print(f"題庫驗證涵蓋度（總計 {total} 題）")
for b, n in buckets.most_common():
    print(f"  {n:>4} 題  {b}")
json.dump(detail, io.open(_paths.out("coverage.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
