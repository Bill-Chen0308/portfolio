# -*- coding: utf-8 -*-
"""由目前的驗證結果產生基準線，並附上人工覆核狀態。

流程：validate_content.py 標記 → 逐筆人工覆核 → 成立者寫進基準線（待修），
之後閘門只會因「新」缺陷失敗。
公開版改動：讀 out/content_validation.json，寫到 out/content_known_findings.json；
覆核說明改為不涉及真實題目的通用文字。
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

rep = json.loads(_paths.out("content_validation.json").read_text("utf-8"))

# 每一筆的人工覆核結論（範例：全部覆核成立 → 待修，非誤判）
NOTE = {
    "C1-算式不自洽": "已手算覆核：成立。公布答案正確，錯的是印出的算式。",
    "C3-記號遺失": "已自驗證覆核：成立。拆成 base^exp 可精準重現解析自己寫的結果，"
                  "是轉存時上標被壓平，而非原書錯誤。",
    "C2-結論指向他選項": "已手算覆核：成立。解析的算式漏了一個步驟，"
                      "照解析作答會選到公布答案以外的選項。",
}

findings = []
for f in rep["all_findings"]:
    findings.append(dict(
        question_id=f["question_id"], label=f["label"],
        check=f["check"], evidence=f["evidence"],
        status="confirmed_defect_pending_fix",
        reviewed_by="<覆核者與日期>",
        note=NOTE.get(f["check"], "")))

doc = dict(
    schema_version="1.0",
    purpose="validate_content.py 的基準線。列在此處的缺陷已經人工覆核、"
            "且已回報，不再讓閘門失敗；只有不在此清單的新缺陷會讓驗證失敗。",
    status_values={
        "confirmed_defect_pending_fix": "覆核成立、尚未修正。修好題目後應從本檔移除。",
        "not_a_defect": "覆核不成立（檢查器誤判）。需在 note 說明理由。",
    },
    rule="任何新增條目都必須先經人工覆核並填寫 reviewed_by 與 note；"
         "不得為了讓驗證通過而直接把標記塞進來。",
    findings=findings)

dst = _paths.out("content_known_findings.json")
dst.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"基準線已建立：{len(findings)} 筆 → {dst}")
for f in findings:
    print(f"  {f['check']:<18} {f['label']}")
