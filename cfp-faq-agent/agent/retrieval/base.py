# -*- coding: utf-8 -*-
"""
retrieval/base.py — 檢索層共用基底

內容：
  - FAQEntry / Candidate / RetrievalResult 資料結構
  - load_faq()：FAQ 資料庫載入與快取
  - BaseRetriever 抽象基類：所有檢索器實作 search(query, category, top_k)
  - judge()：共用的歧義判定（CLEAR / AMBIGUOUS / NO_MATCH）
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

import pandas as pd

from .. import config
from ..logger import get_logger

log = get_logger(__name__)


# ── 資料結構 ─────────────────────────────────────────────────
@dataclass
class FAQEntry:
    faq_id: str
    is_cfp: bool
    topic_ch: str
    question: str
    similar_questions: list[str]
    answer: str
    link: str
    main_category: str
    subcategory: str
    answer_mode: str  # 「固定回答」或「可重組」


@dataclass
class Candidate:
    entry: FAQEntry
    score: float           # 綜合分數（0~100）
    kw_score: float = 0.0  # 關鍵詞/次要分數（同分時的排序依據）
    fz: float = 0.0        # 整句相似度原始值（第二層同分決勝）


@dataclass
class RetrievalResult:
    status: str  # CLEAR / AMBIGUOUS / NO_MATCH
    candidates: list[Candidate] = field(default_factory=list)

    @property
    def best(self) -> Candidate | None:
        return self.candidates[0] if self.candidates else None


# ── FAQ 載入（模組層快取）────────────────────────────────────
_faq_cache: list[FAQEntry] | None = None
_faq_by_id: dict[str, FAQEntry] | None = None


def _clean(value) -> str:
    text = str(value).strip()
    return "" if text.lower() == "nan" else text


def load_faq() -> list[FAQEntry]:
    """讀取 Excel 並轉為 FAQEntry 清單；只在第一次呼叫時讀檔。"""
    global _faq_cache, _faq_by_id
    if _faq_cache is not None:
        return _faq_cache

    if str(config.FAQ_PATH).lower().endswith(".csv"):
        df = pd.read_csv(config.FAQ_PATH, dtype=str, keep_default_na=False)
        # CSV 讀進來是字串，"False" 轉 bool 會變 True，需明確轉換
        df["is_cfp"] = (df["is_cfp"].astype(str).str.strip().str.lower()
                        .isin(["true", "1", "yes", "y"]))
    else:
        df = pd.read_excel(config.FAQ_PATH)
    id_col = df.columns[0]  # 第一欄是 faq_id（欄名是一段長標題文字）

    entries: list[FAQEntry] = []
    seen: set[tuple[str, str]] = set()  # 去重：問題與答案皆相同的重複條目只留一筆
    for _, row in df.iterrows():
        key = (_clean(row.get("question")), _clean(row.get("answer")))
        if key in seen:
            continue
        seen.add(key)
        similar_raw = _clean(row.get("similar_questions"))
        similar = [s.strip() for s in similar_raw.split("/") if s.strip()] if similar_raw else []
        entries.append(
            FAQEntry(
                faq_id=_clean(row.get(id_col)),
                is_cfp=bool(row.get("is_cfp")),
                topic_ch=_clean(row.get("topic_ch")),
                question=_clean(row.get("question")),
                similar_questions=similar,
                answer=_clean(row.get("answer")),
                link=_clean(row.get("link")),
                main_category=_clean(row.get("main_category")),
                subcategory=_clean(row.get("subcategory")),
                answer_mode=_clean(row.get("AI 回答方式")) or "可重組",
            )
        )
    _faq_cache = entries
    _faq_by_id = {e.faq_id: e for e in entries}
    log.info("FAQ 資料庫載入完成", extra={
        "stage": "Startup", "faq_total": len(entries),
        "deduped": len(df) - len(entries)})
    return entries


def get_faq_by_id(faq_id: str) -> FAQEntry | None:
    load_faq()
    return _faq_by_id.get(faq_id)


def entry_index_text(e: FAQEntry) -> str:
    """建立索引/向量時使用的文字內容（問題本文 + 同義問法 + 分類）。"""
    return " ".join(
        [e.question, " ".join(e.similar_questions), e.topic_ch, e.subcategory])


# ── 候選品質與歧義判定（各檢索器共用）────────────────────────
def has_evidence(cand: Candidate) -> bool:
    """
    候選是否與查詢有「實質關聯證據」。
    關鍵詞幾乎沒命中、整句又不相似 → 分數來自模糊比對雜訊，視為無關。
    （向量檢索器的 kw_score 帶的是向量分數，語意不同，故另行放行。）
    """
    return (cand.kw_score >= config.EVIDENCE_KW
            or cand.fz >= config.EVIDENCE_FZ)


def judge(candidates: list[Candidate]) -> str:
    """依分數與主題分佈判定 CLEAR / AMBIGUOUS / NO_MATCH。"""
    if not candidates or candidates[0].score < config.SCORE_CANDIDATE:
        return "NO_MATCH"

    top1 = candidates[0]
    if top1.score < config.SCORE_ANSWER:
        # 不確定區間：若連最高候選都與問句不像（整句相似度低、綜合分也不高），
        # 追問選項只會是不相干的題目 → 視為查無資料
        if top1.fz < config.CLARIFY_MIN_FZ and top1.score < config.CLARIFY_MIN_SCORE:
            return "NO_MATCH"
        return "AMBIGUOUS"

    # 問句幾乎逐字存在於題庫（整句相似度 >= 95）→ 意圖唯一，直接明確命中。
    # 資料庫的近重複條目（如三筆密碼相關 FAQ 同分）不應把逐字命中拖進追問。
    if top1.fz >= 95:
        return "CLEAR"

    # 高分命中，但存在「分數接近、主題卻不同」的強力競爭者 → 仍需釐清
    for other in candidates[1:]:
        close = (top1.score - other.score) < config.AMBIGUITY_MARGIN
        different_intent = other.entry.subcategory != top1.entry.subcategory
        if close and other.score >= config.SCORE_CANDIDATE and different_intent:
            return "AMBIGUOUS"
    return "CLEAR"


# ── 抽象基類 ─────────────────────────────────────────────────
class BaseRetriever(ABC):
    """
    檢索器介面。實作者只需提供 _score_pool()；
    category 過濾、全庫回退與歧義判定由基類統一處理。
    """

    name = "base"

    @abstractmethod
    def _score_pool(self, query: str,
                    pool: list[FAQEntry]) -> list[Candidate]:
        """對候選池逐筆計分，回傳「未排序」的 Candidate 清單。"""

    def search(self, query: str, category: str | None = None,
               top_k: int | None = None) -> RetrievalResult:
        """
        檢索 FAQ。
        category: "CFP" → 只搜 CFP 題庫；"GENERAL" → 一般課程；None → 全庫。
        分類過濾後最高分過低時，自動回退全庫（分類器可能誤判）。
        """
        top_k = top_k or config.TOP_K
        entries = load_faq()

        if category == "CFP":
            pool = [e for e in entries if e.is_cfp]
        elif category == "GENERAL":
            pool = [e for e in entries if not e.is_cfp]
        else:
            pool = entries

        top = self._rank(query, pool, top_k)

        if category and (not top or top[0].score < config.SCORE_CANDIDATE):
            top_all = self._rank(query, entries, top_k)
            if top_all and top_all[0].score > (top[0].score if top else 0):
                top = top_all

        return RetrievalResult(status=judge(top), candidates=top)

    def _rank(self, query: str, pool: list[FAQEntry],
              top_k: int) -> list[Candidate]:
        scored = self._score_pool(query, pool)
        scored.sort(key=lambda c: (c.score, c.kw_score, c.fz), reverse=True)
        # 先濾掉無實質關聯的雜訊候選，再取 Top-K
        scored = [c for c in scored if has_evidence(c)]
        return scored[:top_k]
