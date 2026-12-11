# -*- coding: utf-8 -*-
"""知識庫題目分批驗證（依 A~H 類別分批）。

每題跑 8 項檢查，全部可自動判定；凡自動標記者後續皆逐筆人工覆核。
用法：python validation/validate_batches.py [類別代碼...]
公開版改動：知識庫路徑改由 _paths 提供（預設合成樣本），明細輸出到 out/findings.json。
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
from arith import check_text                                     # noqa: E402
import _paths                                                     # noqa: E402

con = _paths.connect()

MODELS = {r["model_id"]: json.loads(r["metadata_json"] or "{}")
          for r in con.execute("SELECT * FROM models")}
TYPES = {r["type_id"]: dict(r) for r in con.execute("SELECT * FROM types")}
CLAIM_IDS = {r["claim_id"] for r in con.execute("SELECT claim_id FROM claims")}
QM = defaultdict(list)
for r in con.execute("SELECT * FROM question_models"):
    QM[r["question_id"]].append((r["model_id"], r["status"]))

# 法規包涵蓋年度（現行法規包只有單一年度）
LEGAL_YEAR = 2026
LEGAL_SENSITIVE = re.compile(
    r"所得稅|綜合所得|遺產稅|贈與稅|免稅額|扣除額|勞保|勞退|國民年金|健保|"
    r"投保薪資|保險費率|級距|稅率|稅額|基本生活費|退休金|年金給付")

OPTION = re.compile(r"(?:^|\n)\s*[A-Da-d][.、)）]\s*\S")
CONCEPT = re.compile(r"下列|何者|正確|錯誤|敘述|不是|不包括|不屬於")
# 題幹明示比率，解析卻用別的比率
STEM_RATIO = re.compile(r"(?:比率|比例|費率)[為是]?\s*(\d+(?:\.\d+)?)\s*%")
EXPL_RATIO = re.compile(r"[×x*]\s*(\d+(?:\.\d+)?)\s*%")


def validate(q):
    md = json.loads(q["metadata_json"] or "{}")
    f = []                                                    # findings
    stem, expl = q["stem"] or "", q["explanation"] or ""
    models = QM.get(q["question_id"], [])
    mids = [m for m, _ in models]

    # C1 解析算式自洽
    mism, ok, skip, unitmis = check_text(expl)
    for la, lv, ra, rv in mism:
        f.append(("C1-算式不自洽", f"{la} = {lv:,.4g}，但解析寫 {ra}（{rv:,.4g}）"))

    # C2 題幹明示比率 vs 解析實際使用
    sr = {x for x in STEM_RATIO.findall(stem)}
    er = {x for x in EXPL_RATIO.findall(expl)}
    if sr and er and not (sr & er):
        f.append(("C2-題幹解析比率不一致",
                  f"題幹明示 {sorted(sr)}%，解析卻以 {sorted(er)}% 計算"))

    # C3 概念選擇題被指派計算模型
    if mids and OPTION.search(stem) and CONCEPT.search(stem):
        f.append(("C3-概念選擇題指派計算模型",
                  f"題型為選項判斷，卻指派 {mids}；工具無法產出此題答案"))

    # C4 模型未定案（多候選）
    if len(mids) > 1:
        f.append(("C4-模型未定案", f"{len(mids)} 個候選模型並存：{mids}"))

    # C5 模型 type_ids 不含本題題型
    for m in mids:
        tids = MODELS.get(m, {}).get("type_ids") or []
        if tids and q["type_id"] not in tids:
            f.append(("C5-模型題型不相容",
                      f"模型 {m} 宣告適用 {tids}，本題題型為 {q['type_id']}"))

    # C6 required_inputs 參數未綁定（工具無法自動驅動）
    ris = md.get("required_inputs") or []
    unb = [r for r in ris if r.get("binding_status") != "bound"
           or r.get("value") is None]
    if ris and len(unb) == len(ris):
        f.append(("C6-參數全未綁定",
                  f"{len(ris)} 個必要參數皆 unbound／value=null，無法自動重算"))
    elif unb:
        f.append(("C6-參數部分未綁定", f"{len(unb)}/{len(ris)} 個未綁定"))
    if not ris and mids:
        f.append(("C6-無參數契約", f"已指派模型 {mids} 但無 required_inputs"))

    # C7 題目年度 vs 現行法規包年度
    av = md.get("applicable_version") or {}
    yrs = sorted({e.get("ad_year") for e in (av.get("year_evidence") or [])
                  if e.get("ad_year")})
    if LEGAL_SENSITIVE.search(stem + expl):
        if yrs and max(yrs) < LEGAL_YEAR:
            f.append(("C7-法規年度不符",
                      f"題目事證年度 {yrs}，現行法規包僅 {LEGAL_YEAR} 年度；"
                      "以現行參數重算會得到不同答案"))
        elif not yrs:
            f.append(("C7-法規年度未標定",
                      "涉及法規參數但 year_evidence 為空，無法判定適用年度"))

    # C8 結構完整性
    if q["type_id"] not in TYPES:
        f.append(("C8-題型代碼無效", f"type_id={q['type_id']} 不在 types 表"))
    bad = [c for c in (md.get("knowledge_claim_ids") or []) if c not in CLAIM_IDS]
    if bad:
        f.append(("C8-claim 連結失效", f"{len(bad)} 個 claim_id 不存在"))
    for m in mids:
        if m not in MODELS:
            f.append(("C8-模型不存在", f"model_id={m} 不在 models 表"))
    ri_mids = {r.get("model_id") for r in ris if r.get("model_id")}
    if ri_mids and mids and not (ri_mids & set(mids)):
        f.append(("C8-參數契約與指派模型不符",
                  f"required_inputs 屬於 {sorted(ri_mids)}，指派模型為 {mids}"))

    return f, (ok, skip, len(mism), unitmis)


def main():
    cats = sys.argv[1:] or list("ABCDEFGH")
    grand = Counter()
    allrows = []
    for cat in cats:
        qs = [dict(r) for r in con.execute(
            "SELECT * FROM questions WHERE category_id=? ORDER BY question_id",
            (cat,))]
        if not qs:
            continue
        cnt = Counter()
        arith_ok = arith_skip = arith_bad = arith_unit = 0
        clean = 0
        print(f"\n{'='*72}\n批次 {cat}　共 {len(qs)} 題\n{'='*72}")
        for q in qs:
            f, (ok, skip, nb, nu) = validate(q)
            arith_ok += ok
            arith_skip += skip
            arith_bad += nb
            arith_unit += nu
            if not f:
                clean += 1
            for code, detail in f:
                cnt[code] += 1
                grand[code] += 1
                allrows.append((cat, q["question_id"], q["document_title"],
                                q["number"], code, detail,
                                (q["stem"] or "")[:90]))
        print(f"無任何標記：{clean} 題　｜　算式重算通過 {arith_ok} 式、"
              f"不自洽 {arith_bad} 式、單位未標齊 {arith_unit} 式、"
              f"無法求值 {arith_skip} 式")
        for code, n in cnt.most_common():
            print(f"  {code:<28} {n:>4} 題次")
    print(f"\n{'#'*72}\n全體彙總（{len(cats)} 批）\n{'#'*72}")
    for code, n in grand.most_common():
        print(f"  {code:<28} {n:>5} 題次")
    out = _paths.out("findings.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(allrows, fh, ensure_ascii=False, indent=1)
    print(f"\n明細已存：{out}（{len(allrows)} 筆）")


if __name__ == "__main__":
    main()
