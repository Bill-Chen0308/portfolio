# -*- coding: utf-8 -*-
"""
retrieval/fuzzy_idf.py — 預設檢索器（離線可用）

混合兩種訊號、取較高分：
  1. fuzzy：rapidfuzz 整句模糊比對（完整句子問法效果好；短查詢做分數折減）
  2. bigram/IDF：字元 bigram 依稀有度（IDF）加權的覆蓋率（短關鍵字查詢效果好）
     - 「問題本文」命中計 1.0 倍、「主題欄位」命中計 0.5 倍
     - 功能詞（如何/怎麼…）與品牌詞（如 cfp、機構自稱）不參與比對
"""
import math
import re

from rapidfuzz import fuzz

from ..logger import get_logger
from .base import BaseRetriever, Candidate, FAQEntry, load_faq

log = get_logger(__name__)

# 功能詞 bigram：出現在幾乎任何問句中，對「主題」沒有鑑別力
_STOP_GRAMS = {
    "如何", "怎麼", "怎樣", "什麼", "甚麼", "可以", "可不", "不可", "能不", "不能",
    "還能", "哪裡", "哪個", "哪些", "要去", "請問", "詢問", "是否", "需要", "多久",
    "時候", "如果", "我想", "我要", "想要", "要怎", "麼辦", "辦理", "有沒", "沒有",
    "嗎嗎", "為什", "會不", "不會",
    # 口語填充詞：單獨命中不代表主題相關（「不知道」「幫我查」「想問一下」…）
    "知道", "不知", "謝謝", "麻煩", "請幫", "幫我", "幫忙", "想問", "請教",
    "一下", "你好", "您好", "請問",
}

# 品牌／機構詞：在題庫中無所不在（尤其 CFP 子題庫），會讓恰好含此字樣的
# FAQ 搶分，因此整段排除。CFA、CPA 等「他機構證照」是鑑別詞，不可排除；
# 「afp」也保留——AFP 只出現在少數條目，是區分 AFP／CFP 題目的有效訊號。
_STOP_SEGMENTS = {"cfp", "本機構"}


# 功能詞「字串」：切 bigram 前先從文字中整段移除。
# 若只靠 _STOP_GRAMS 擋完整 bigram，「要如何修改密碼」仍會切出
# 「要如」「何修」這類跨界雜訊 gram 稀釋分數。長詞在前，避免部分吃掉長詞。
# 注意：「怎麼」家族不在此列——bigram 層的停用表已處理得當，
# 整段移除反而會讓「補課要怎麼補」只剩單一關鍵詞而失去鑑別度。
_FUNC_WORDS = sorted([
    "可不可以", "能不能", "有沒有", "為什麼", "不知道", "如何",
    "請問", "是否", "需要", "想要", "我想", "我要", "幫我", "麻煩",
    "一下", "知道", "如果", "什麼", "甚麼", "哪裡", "哪些", "哪個",
    "時候", "辦理", "可以", "還能", "謝謝", "您好", "你好",
    "請教", "想問", "詢問",
], key=len, reverse=True)
_FUNC_RE = re.compile("|".join(map(re.escape, _FUNC_WORDS)))


def _bigrams(text: str) -> set[str]:
    """切出字元 bigram（先移除功能詞、依標點/空白分段），排除殘餘功能詞與品牌詞。"""
    text = _FUNC_RE.sub(" ", text)
    grams: set[str] = set()
    for seg in re.split(r"[^0-9A-Za-z一-鿿]+", text.lower()):
        if len(seg) < 2 or seg in _STOP_SEGMENTS:
            continue
        for i in range(len(seg) - 1):
            gram = seg[i:i + 2]
            if gram not in _STOP_GRAMS:
                grams.add(gram)
    return grams


class FuzzyIDFRetriever(BaseRetriever):
    name = "fuzzy_idf"

    def __init__(self):
        # core：問題本文＋同義問法（權重 1.0）；topic：主題與子分類欄位（權重 0.5）
        self._core: dict[str, set[str]] = {}
        self._topic: dict[str, set[str]] = {}
        self._idf: dict[str, float] = {}
        self._build_index()

    def _build_index(self):
        entries = load_faq()
        df_count: dict[str, int] = {}
        for e in entries:
            core = _bigrams(" ".join([e.question, " ".join(e.similar_questions)]))
            topic = _bigrams(f"{e.topic_ch} {e.subcategory}")
            self._core[e.faq_id] = core
            self._topic[e.faq_id] = topic
            for g in core | topic:
                df_count[g] = df_count.get(g, 0) + 1
        n = len(entries)
        self._idf = {g: math.log((n + 1) / (df + 0.5)) for g, df in df_count.items()}
        log.info("bigram/IDF 索引建立完成",
                 extra={"stage": "Startup", "grams": len(self._idf)})

    # ── 計分 ────────────────────────────────────────────────
    def _score_pool(self, query: str,
                    pool: list[FAQEntry]) -> list[Candidate]:
        from .. import config

        query_grams = _bigrams(query)
        query_flat = query.replace(" ", "")
        damp = min(1.0, len(query_flat) / 10)
        query_norm = query_flat.rstrip("？?！!。")
        out = []
        for e in pool:
            kw = self._keyword_score(query_grams, e.faq_id)
            fuzzy_raw = self._fuzzy_score(query, e)   # 未折減的整句相似度
            fuzzy = fuzzy_raw * damp
            score = max(fuzzy, kw)
            # 防「萬用條目磁鐵」：關鍵詞分達直接回答門檻、卻缺乏整句相似度佐證
            # （例如僅靠「測驗＋準備」等零散廣義詞拼出高分，但問句根本不像庫內
            # 任何一題）→ 壓到門檻之下，讓它走 AMBIGUOUS 追問而非直接回答。
            if score == kw and kw >= config.SCORE_ANSWER and fuzzy_raw < 60:
                score = config.SCORE_ANSWER - 1
            # 與「標準問題本身」逐字相同 → 微幅加分，
            # 使正主條目在與收錄了相同同義問法的其他條目同分時勝出
            if query_norm == e.question.replace(" ", "").rstrip("？?！!。"):
                score = min(100.5, score + 0.5)
            # fz＝「全句對稱相似度」（QRatio）：供歧義判定的逐字命中捷徑使用。
            # 不可用 partial——短字串（如「一般課程」）是許多問法的子字串，
            # partial 會給 100 分而被誤判為逐字相同。
            out.append(Candidate(entry=e, score=score, kw_score=kw,
                                 fz=self._identity_score(query_norm, e)))
        return out

    @staticmethod
    def _identity_score(query_norm: str, entry: FAQEntry) -> float:
        """問句與「標準問題或某條同義問法」整句的對稱相似度（0~100）。"""
        best = 0.0
        for target in [entry.question, *entry.similar_questions]:
            t = target.replace(" ", "").rstrip("？?！!。")
            if t:
                best = max(best, fuzz.QRatio(query_norm, t))
        return best

    def _keyword_score(self, query_grams: set[str], faq_id: str) -> float:
        """
        IDF 加權的 bigram 覆蓋率（0~100）。
        - 分母只計「語料庫中存在」的 bigram：使用者用了資料庫沒有的詞彙
          （如「學分」，語料慣用「抵免」）時，不因此稀釋分數。
        - 命中「問題本文」計 1.0 倍、只命中「主題欄位」計 0.5 倍。
        - 再乘上「全部 bigram 的覆蓋比例」：避免只碰巧命中一兩個常見詞就得高分。
        """
        if not query_grams:
            return 0.0
        in_vocab = [g for g in query_grams if g in self._idf]
        if not in_vocab:
            return 0.0
        total = sum(self._idf[g] for g in in_vocab)
        matched = 0.0
        matched_count = 0
        core, topic = self._core[faq_id], self._topic[faq_id]
        for g in in_vocab:
            if g in core:
                matched += self._idf[g]
                matched_count += 1
            elif g in topic:
                matched += self._idf[g] * 0.5
                matched_count += 1
        coverage = matched_count / len(query_grams)
        return 100.0 * (matched / total) * min(1.0, coverage * 2.0)

    @staticmethod
    def _fuzzy_score(query: str, entry: FAQEntry) -> float:
        """
        rapidfuzz 整句模糊比對（未折減）：標準問題、同義問法、主題+子分類取最高。
        短查詢折減（10 字以下按長度打折，讓關鍵詞分主導排序）由 _score_pool 處理。
        """
        query_flat = query.replace(" ", "")
        targets = [entry.question, f"{entry.topic_ch} {entry.subcategory}"]
        targets.extend(entry.similar_questions)

        best = 0.0
        for target in targets:
            if not target:
                continue
            target_flat = target.replace(" ", "")
            best = max(best,
                       fuzz.partial_ratio(query_flat, target_flat),
                       fuzz.QRatio(query_flat, target_flat))
        return best
