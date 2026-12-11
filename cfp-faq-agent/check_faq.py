# -*- coding: utf-8 -*-
"""
check_faq.py — FAQ 題庫資料健檢

用途：在「答錯」發生之前，先把題庫裡的資料問題找出來。
每次業務單位更新 FAQ 資料庫後執行一次，數秒完成，不需要 API 金鑰。

執行：
    python check_faq.py

檢查項目：
  1. question 欄空白或過短     → 該筆在檢索與追問選項中會顯示異常
  2. question 不是問句          → 標題式敘述（如「餐飲及住宿」）命中率低
  3. 完全沒有同義問法           → 只能靠標準問句命中，涵蓋率差
  4. 重複的 question            → 追問時會出現兩個一模一樣的選項

關於「同義問法被寫錯條目」（例如「發票抬頭可以事後改嗎？」曾被誤放在
「認證申請繳費方式」底下，害使用者問發票抬頭卻得到繳費方式的答案）：
這類問題本工具「無法」自動偵測。試過用字串相似度比對歸屬，結果是 489 項
誤報——因為中文短句的字面相似度和語意歸屬相關性太低。要可靠偵測需要語意
向量（啟用 RETRIEVER_TYPE=azure_vector 後才有條件實作）。
目前只能靠實際問答時發現異常，再回頭修資料。
"""
import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


from agent.retrieval import load_faq

def main() -> int:
    entries = load_faq()
    issues: dict[str, list[str]] = {k: [] for k in
                                    ["空白", "非問句", "無同義", "重複"]}

    # 1~4：逐筆欄位檢查
    seen_q: dict[str, str] = {}
    for e in entries:
        q = e.question.strip()
        if len(q) < 6:
            issues["空白"].append(
                f"{e.faq_id}　question={q!r}　（分類：{e.subcategory}）")
        elif not any(ch in q for ch in "？?嗎呢怎如何哪什麼可以是否"):
            issues["非問句"].append(f"{e.faq_id}　{q[:34]}")
        if not e.similar_questions:
            issues["無同義"].append(f"{e.faq_id}　{q[:34]}")
        if q and q in seen_q:
            issues["重複"].append(f"{e.faq_id} 與 {seen_q[q]}　{q[:30]}")
        elif q:
            seen_q[q] = e.faq_id

    titles = {
        "空白": "question 欄空白或過短（檢索與選項顯示會異常）",
        "非問句": "question 是標題式敘述而非問句（命中率偏低）",
        "無同義": "沒有任何同義問法（僅能靠標準問句命中）",
        "重複": "question 重複（追問時出現一模一樣的選項）",
    }
    total = sum(len(v) for v in issues.values())
    print(f"FAQ 題庫健檢：共 {len(entries)} 筆條目，發現 {total} 項待確認\n")
    for key, items in issues.items():
        mark = "✅" if not items else ("⚠️" if key in ("無同義", "非問句") else "❌")
        print(f"{mark} {titles[key]}：{len(items)} 項")
        for it in items[:12]:
            print(f"    {it}")
        if len(items) > 12:
            print(f"    …另有 {len(items) - 12} 項")
        print()
    print("說明：❌ 建議修正；⚠️ 影響命中率，可視情況補強。")
    print("　　　修改 Excel 後請重跑本檢查，並執行 python evaluate.py 確認未影響既有案例。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
