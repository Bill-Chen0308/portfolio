# -*- coding: utf-8 -*-
"""
retrieval — 可插拔檢索層

    from agent.retrieval import get_retriever
    result = get_retriever().search("如何下載發票", category="GENERAL")

切換實作：.env 設定 RETRIEVER_TYPE=fuzzy_idf（預設）| azure_vector
"""
from .. import config
from ..logger import get_logger
from .base import (BaseRetriever, Candidate, FAQEntry,  # noqa: F401（對外匯出）
                   RetrievalResult, get_faq_by_id, load_faq)

log = get_logger(__name__)

_instance: BaseRetriever | None = None


def get_retriever() -> BaseRetriever:
    """依設定回傳檢索器單例（向量檢索需要金鑰，缺少時自動退回 FuzzyIDF）。"""
    global _instance
    if _instance is not None:
        return _instance

    kind = config.RETRIEVER_TYPE.lower()
    if kind == "azure_vector":
        if config.has_credentials():
            from .azure_vector import AzureVectorSearchRetriever
            _instance = AzureVectorSearchRetriever()
        else:
            log.warning("RETRIEVER_TYPE=azure_vector 但未設定金鑰，退回 fuzzy_idf",
                        extra={"stage": "Startup"})
    elif kind != "fuzzy_idf":
        log.warning("未知的 RETRIEVER_TYPE=%s，使用 fuzzy_idf", kind,
                    extra={"stage": "Startup"})

    if _instance is None:
        from .fuzzy_idf import FuzzyIDFRetriever
        _instance = FuzzyIDFRetriever()

    log.info("檢索器就緒", extra={"stage": "Startup", "retriever": _instance.name})
    return _instance


def search(query: str, category: str | None = None,
           top_k: int | None = None) -> RetrievalResult:
    """便利函式：等同 get_retriever().search(...)。"""
    return get_retriever().search(query, category, top_k)
