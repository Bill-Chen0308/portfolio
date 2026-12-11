# -*- coding: utf-8 -*-
"""建立「合成樣本」知識庫 sample_kb.sqlite，供 validation/ 底下的腳本示範執行。

⚠ 這裡的 28 道題目、選項、解析、案例、稅率與免稅額全部是虛構的，
   只模仿真實題庫的「資料結構」（7 張表、metadata_json 欄位），
   不含任何真實考題、答案或解析。

刻意埋入的缺陷（讓每支驗證腳本都有東西可以抓）：
  s_d02 / s_d03  指數上標在轉存時遺失（乘法、除法各一）
  s_d04          算式不自洽（36,000×12 寫成 423,000）
  s_d05          解析漏一步，結論值指向公布答案以外的選項
  s_f04          題幹明示比率與解析實際使用的比率不一致
  s_f06          區間型選項：解析結論值落在別的區間
  s_b02 / s_b03 / s_b04   答案標籤不存在、解析自稱答案與公布答案不同、選項重複
  其餘還有：概念題被指派計算模型、多候選模型、模型題型不相容、
           參數未綁定、法規年度不符／未標定、claim 連結失效

用法：python sample_data/build_sample_db.py
"""
import json
import sqlite3
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = Path(__file__).resolve().parent
DB = HERE / "sample_kb.sqlite"

SCHEMA = """
CREATE TABLE questions(question_id TEXT PRIMARY KEY, document_title TEXT, number TEXT,
  category_id TEXT, type_id TEXT, confidence TEXT, stem TEXT, explanation TEXT,
  metadata_json TEXT);
CREATE TABLE models(model_id TEXT PRIMARY KEY, name_zh TEXT, metadata_json TEXT);
CREATE TABLE types(type_id TEXT PRIMARY KEY, category_id TEXT, name_zh TEXT,
  metadata_json TEXT);
CREATE TABLE question_models(question_id TEXT, model_id TEXT, status TEXT,
  PRIMARY KEY(question_id, model_id));
CREATE TABLE question_types(question_id TEXT, type_id TEXT, role TEXT,
  PRIMARY KEY(question_id, type_id));
CREATE TABLE claims(claim_id TEXT PRIMARY KEY, question_id TEXT, text TEXT,
  metadata_json TEXT);
CREATE TABLE contexts(context_id TEXT PRIMARY KEY, kind TEXT, metadata_json TEXT);
"""

TYPES = [("A01", "A", "理財規劃基本原則"),
         ("B04", "B", "保險利益與契約效力"),
         ("D03", "D", "退休生活需求與準備缺口"),
         ("F04", "F", "遺產淨額與稅額估算")]

MODELS = [("compound_fv", "複利終值", ["D03"]),
          ("compound_pv", "複利現值", ["D03"]),
          ("annuity_pv", "年金現值", ["D03"]),
          ("annuity_fv", "年金終值", ["D03"]),
          ("savings_payment", "定期定額應存金額", ["D03"]),
          ("funding_gap", "資金缺口", ["D03"]),
          ("real_rate", "實質報酬率", ["D03"]),
          ("estate_tax", "遺產稅額（示例級距）", ["F04"])]

DOC_A = "合成樣本卷 甲"
DOC_C = "合成樣本 案例一"
CASE = "case_demo_1"


def opts(*texts):
    return [{"label": f"({i})", "text": t} for i, t in enumerate(texts, 1)]


def ri(model, names, bound=False):
    """required_inputs：bound=False 時模擬「參數契約已定義但尚未綁定」。"""
    return [{"model_id": model, "name": n,
             "binding_status": "bound" if bound else "unbound",
             "value": 1 if bound else None} for n in names]


# 每題：qid, doc, no, cat, type, stem, explanation, options, answer, extra(meta), models
Q = []


def add(qid, doc, no, cat, typ, stem, expl, options, answer, models=(), **meta):
    Q.append(dict(qid=qid, doc=doc, no=no, cat=cat, typ=typ, stem=stem,
                  expl=expl, options=options, answer=answer,
                  models=list(models), meta=meta))


# ── D03 退休需求（計算型）──────────────────────────────────
add("s_d01", DOC_A, "1", "D", "D03",
    "甲君預計 60 歲退休，退休後每年生活費 60 萬元（以退休時幣值計，期初支付），"
    "預期餘命 20 年，退休後實質報酬率 3%。退休時應準備多少退休金？",
    "期初年金現值：60萬×(1-1.03^-20)/0.03×1.03＝919.43萬",
    opts("873.91萬", "919.43萬", "1,018.20萬", "1,200.00萬"), "(2)",
    models=["annuity_pv"],
    required_inputs=ri("annuity_pv", ["payment", "rate", "periods", "due"], bound=True),
    applicable_version={"year_evidence": []})

add("s_d02", DOC_A, "2", "D", "D03",
    "乙君目前每年生活支出 50 萬元，預估通膨率 3%，6 年後退休。"
    "以退休當年幣值計，退休第一年的生活支出約為多少？",
    "退休當年支出：50萬×1.036＝59.70萬",
    opts("51.80萬", "56.35萬", "59.70萬", "63.81萬"), "(3)",
    models=["compound_fv"],
    required_inputs=ri("compound_fv", ["pv", "rate", "periods"]))

add("s_d03", DOC_A, "3", "D", "D03",
    "丙君希望 20 年後擁有 3,000 萬元，若年折現率 2%，其現值約為多少？",
    "現值：3,000萬/1.0220＝2,018.91萬",
    opts("2,018.91萬", "2,215.53萬", "2,465.73萬", "2,935.42萬"), "(1)",
    models=["compound_pv"],
    required_inputs=ri("compound_pv", ["fv", "rate", "periods"]))

add("s_d04", DOC_A, "4", "D", "D03",
    "丁君每月固定提撥 36,000 元至退休帳戶，一年合計提撥多少？",
    "年提撥額：每月36,000元×12＝423,000元",
    opts("423,000元", "432,000元", "450,000元", "480,000元"), "(2)",
    models=["annuity_fv"],
    required_inputs=ri("annuity_fv", ["payment", "periods"]))

add("s_d05", DOC_A, "5", "D", "D03",
    "戊君退休時應備 1,500 萬元，已有勞退帳戶 220 萬元、既有投資 210 萬元，"
    "另有可動用的保單價值準備金 70 萬元。退休準備缺口為多少？",
    "缺口＝1,500萬－220萬－210萬＝1,070萬\n另保單價值準備金亦可動用。",
    opts("860萬", "930萬", "1,000萬", "1,070萬"), "(3)",
    models=["funding_gap"],
    required_inputs=ri("funding_gap", ["need", "available"]))

add("s_d06", DOC_A, "6", "D", "D03",
    "己君希望 20 年後累積 1,000 萬元，年報酬率 5%，每年期末投入。每年應投入多少？",
    "每年應投入：1,000萬×0.05/(1.05^20-1)＝30.24萬",
    opts("25.00萬", "30.24萬", "32.11萬", "50.00萬"), "(2)",
    models=["savings_payment", "annuity_fv"],          # C4：多候選模型並存
    required_inputs=ri("savings_payment", ["target", "rate", "periods", "due"]))

add("s_d07", DOC_A, "7", "D", "D03",
    "名目投資報酬率 5%、通膨率 2%，依教材慣用的簡化式，實質報酬率為多少？",
    "實質報酬率＝5%－2%＝3%",
    opts("2.94%", "3%", "7%", "7.1%"), "(2)",
    models=["estate_tax"],                              # C5：模型題型不相容
    required_inputs=ri("estate_tax", ["net_estate"]))

add("s_d08", DOC_A, "8", "D", "D03",
    "庚君退休後每年需要 70 萬元（期末），餘命 20 年，實質報酬率 3%。"
    "退休時應備金額約落在哪個區間？",
    "年金現值：70萬×(1-1.03^-20)/0.03＝1,041.42萬",
    opts("800萬元以下", "800萬元至1,000萬元", "1,000萬元至1,200萬元", "1,200萬元以上"),
    "(3)", models=["annuity_pv"],
    required_inputs=ri("annuity_pv", ["payment", "rate", "periods"]))

# ── F04 遺產稅（計算＋法規型；稅率與免稅額皆為虛構示例）────────
NOTE = "（本題稅率、免稅額皆為虛構示例）"
add("s_f01", DOC_A, "9", "F", "F04",
    "被繼承人遺產總額 5,000 萬元，免稅額 1,200 萬元、扣除額 600 萬元，"
    "稅率 10%。應納遺產稅額為多少？" + NOTE,
    "遺產淨額＝5,000萬－1,200萬－600萬＝3,200萬\n稅額＝3,200萬×10%＝320萬",
    opts("300萬", "320萬", "380萬", "500萬"), "(2)",
    models=["estate_tax"], required_inputs=ri("estate_tax", ["net_estate"]),
    applicable_version={"year_evidence": [{"ad_year": 2021}]},   # C7：年度不符
    legal_basis=[{"source": "遺產及贈與稅法", "article": "第 13 條"}])

add("s_f02", DOC_A, "10", "F", "F04",
    "遺產淨額 2,000 萬元，稅率 10%，應納遺產稅額為多少？" + NOTE,
    "稅額＝2,000萬×10%＝200萬",
    opts("100萬", "150萬", "200萬", "250萬"), "(3)",
    models=["estate_tax"], required_inputs=ri("estate_tax", ["net_estate"]),
    applicable_version={"year_evidence": []},                   # C7：年度未標定
    legal_basis=[{"source": "遺產及贈與稅法", "article": "第 13 條"}])

add("s_f03", DOC_A, "11", "F", "F04",
    "遺產淨額 6,000 萬元，5,000 萬元以下稅率 10%、超過部分 15%，應納稅額為多少？" + NOTE,
    "稅額＝5,000萬×10%＋1,000萬×15%＝650萬",
    opts("600萬", "650萬", "700萬", "900萬"), "(2)",
    models=["estate_tax"], required_inputs=ri("estate_tax", ["net_estate"]),
    applicable_version={"year_evidence": [{"ad_year": 2026}]},
    legal_basis=[{"source": "遺產及贈與稅法", "article": "第 13 條"}])

add("s_f04", DOC_A, "12", "F", "F04",
    "某扣除項目之自付比例為 20%，醫療費用 50 萬元，可列報金額為多少？" + NOTE,
    "可列報＝醫療費50萬×30%＝15萬",                              # C2：比率不一致
    opts("10萬", "15萬", "40萬", "50萬"), "(2)",
    applicable_version={"year_evidence": [{"ad_year": 2026}]})

add("s_f05", DOC_A, "13", "F", "F04",
    "某類非典型收入是否應課所得稅？" + NOTE,
    "依財政部令（虛構示例，字第 12345 號），此類收入應課稅。",      # 缺口 C：只存在於函釋
    opts("應課稅", "免稅", "視金額而定", "由納稅義務人選擇"), "(1)",
    legal_basis=[{"source": "所得稅法", "article": "第 2 條"}],
    applicable_version={"year_evidence": [{"ad_year": 2026}]})

add("s_f06", DOC_A, "14", "F", "F04",
    "遺產淨額約 4,300 萬元，稅率 20%，應納稅額落在哪個區間？" + NOTE,
    "稅額＝4,300萬×20%＝860萬",                                   # 落在 (3)，公布 (2)
    opts("500萬元以下", "500萬元至800萬元", "800萬元至1,100萬元", "1,100萬元以上"),
    "(2)", models=["estate_tax"], required_inputs=ri("estate_tax", ["net_estate"]),
    applicable_version={"year_evidence": [{"ad_year": 2026}]})

# ── B04 保險利益（法律判斷型，文字選項）────────────────────
add("s_b01", DOC_A, "15", "B", "B04",
    "下列關於保險利益之敘述，何者正確？\n"
    "A. 要保人對自己的生命有保險利益\nB. 債務人對債權人有保險利益\n"
    "C. 保險利益只能是現有利益\nD. 以上皆非",
    "要保人對於自己之生命有保險利益；期待利益亦屬保險利益。",
    opts("要保人對自己的生命有保險利益", "債務人對債權人有保險利益",
         "保險利益只能是現有利益", "以上皆非"), "(1)",
    models=["compound_fv"])                                    # C3：概念題被指派計算模型

add("s_b02", DOC_A, "16", "B", "B04",
    "下列何者對被保險人具有保險利益？",
    "家屬間具扶養關係者具有保險利益。",
    opts("鄰居", "同事", "受其扶養之家屬", "網友"), "(5)")       # V1：答案標籤不在選項中

add("s_b03", DOC_A, "17", "B", "B04",
    "保險契約成立後，保險利益消滅時契約效力如何？",
    "保險利益消滅時，契約原則上失其效力。正確答案：(2)",
    opts("仍然有效", "原則上失效", "自動轉換險種", "由保險人決定"), "(3)")  # V2

add("s_b04", DOC_A, "18", "B", "B04",
    "下列何者屬於財產保險的保險利益？",
    "對財產有現有利益或期待利益者皆有保險利益。",
    opts("現有利益", "期待利益", "期待利益", "以上皆是"), "(4)")     # V4：選項重複

add("s_b05", DOC_A, "19", "B", "B04",
    "下列敘述正確者有幾項？甲、乙、丙、丁（略）",
    "甲、丙正確，共 2 項。",
    opts("1項", "2項", "3項", "4項"), "(2)")                      # 計數型選項

add("s_b06", DOC_A, "20", "B", "B04",
    "債權人對債務人的生命是否具有保險利益？",
    "債權人對債務人有保險利益，反之則無。",
    opts("有", "沒有", "視債權金額而定", "須經法院認定"), "(1)")

# ── A01 概念題 ─────────────────────────────────────────────
add("s_a01", DOC_A, "21", "A", "A01",
    "理財規劃的第一步通常是什麼？",
    "先蒐集客戶資料並確認目標，才能進行分析。",
    opts("推薦商品", "蒐集資料與確認目標", "執行投資", "定期檢視"), "(2)",
    knowledge_claim_ids=["c_s_a01", "c_missing_999"])              # C8：claim 連結失效

add("s_a02", DOC_A, "22", "A", "A01",
    "緊急預備金一般建議為幾個月的生活支出？",
    "一般建議 3～6 個月的生活支出。",
    opts("1個月以下", "3～6個月", "24個月", "不需要"), "(2)")

add("s_a03", DOC_A, "23", "A", "A01",
    "風險承受度與下列何者最相關？",
    "風險承受度與年齡、所得穩定度、投資經驗等相關。",
    opts("星座", "所得穩定度", "身高", "居住縣市"), "(2)")

add("s_a04", DOC_A, "24", "A", "A01",
    "下列何者是分散投資的主要目的？",
    "分散投資在降低非系統性風險。",
    opts("提高單一資產報酬", "降低非系統性風險", "消除系統性風險", "避免繳稅"), "(2)",
    models=["model_not_exist"])                                  # C8：模型不存在

# ── 案例題（共用 case_id，題幹不一定自足）───────────────────
add("s_c01", DOC_C, "1", "D", "D03",
    "依案例背景，甲君夫婦退休後每年需要 40 萬元（期末），餘命 25 年，"
    "實質報酬率 2%，退休時應備多少？",
    "年金現值：40萬×(1-1.02^-25)/0.02＝780.94萬",
    opts("700.00萬", "780.94萬", "850.25萬", "1,000.00萬"), "(2)",
    models=["annuity_pv"], case_id=CASE,
    required_inputs=ri("annuity_pv", ["payment", "rate", "periods"]))

add("s_c02", DOC_C, "2", "D", "D03",
    "依案例背景，甲君夫婦現有投資 2,400 萬元，年報酬 4%，10 年後價值約為多少？",
    "終值：2,400萬×1.04^10＝3,552.59萬",
    opts("2,880.00萬", "3,360.00萬", "3,552.59萬", "3,840.00萬"), "(3)",
    models=["compound_fv"], case_id=CASE,
    required_inputs=ri("compound_fv", ["pv", "rate", "periods"]))

add("s_c03", DOC_C, "3", "F", "F04",
    "依案例背景，若甲君身故，遺產淨額 3,000 萬元、稅率 10%，應納稅額為多少？" + NOTE,
    "稅額＝3,000萬×10%＝300萬",
    opts("150萬", "300萬", "450萬", "600萬"), "(2)",
    models=["estate_tax"], case_id=CASE,
    required_inputs=ri("estate_tax", ["net_estate"]),
    applicable_version={"year_evidence": [{"ad_year": 2026}]})

add("s_c04", DOC_C, "4", "B", "B04",
    "依案例背景，甲君為配偶投保壽險，甲君對配偶是否有保險利益？",
    "配偶間具保險利益。",
    opts("有", "沒有", "須配偶同意後才有", "視保額而定"), "(1)", case_id=CASE)


def main():
    if DB.exists():
        DB.unlink()
    con = sqlite3.connect(DB)
    con.executescript(SCHEMA)
    for tid, cat, name in TYPES:
        con.execute("INSERT INTO types VALUES (?,?,?,?)", (tid, cat, name, "{}"))
    for mid, name, tids in MODELS:
        con.execute("INSERT INTO models VALUES (?,?,?)",
                    (mid, name, json.dumps({"model_id": mid, "type_ids": tids},
                                           ensure_ascii=False)))
    for q in Q:
        meta = dict(q["meta"])
        meta.setdefault("knowledge_claim_ids", [f"c_{q['qid']}"])
        meta.setdefault("applicable_version", {"year_evidence": []})
        meta["source_question"] = {"options": q["options"], "answer": q["answer"]}
        con.execute("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?)",
                    (q["qid"], q["doc"], q["no"], q["cat"], q["typ"], "synthetic",
                     q["stem"], q["expl"], json.dumps(meta, ensure_ascii=False)))
        con.execute("INSERT INTO question_types VALUES (?,?,?)",
                    (q["qid"], q["typ"], "primary"))
        con.execute("INSERT INTO claims VALUES (?,?,?,?)",
                    (f"c_{q['qid']}", q["qid"], q["expl"][:40], "{}"))
        for m in q["models"]:
            con.execute("INSERT INTO question_models VALUES (?,?,?)",
                        (q["qid"], m, "candidate"))
    con.execute("INSERT INTO contexts VALUES (?,?,?)",
                (CASE, "case", json.dumps({"title": "虛構案例：甲君夫婦"},
                                          ensure_ascii=False)))
    con.commit()
    con.close()
    print(f"已建立 {DB.name}：{len(Q)} 題（全部為合成資料）")


if __name__ == "__main__":
    main()
