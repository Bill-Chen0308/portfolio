# -*- coding: utf-8 -*-
"""
retrieval/azure_vector.py — Azure OpenAI Embeddings 向量檢索（Hybrid Search）

啟用方式：.env 設定 RETRIEVER_TYPE=azure_vector
（需要 Azure OpenAI 的 embedding 部署，部署名稱由
  AZURE_OPENAI_EMBEDDING_DEPLOYMENT 指定，預設 text-embedding-3-small）

設計：
  - 啟動後第一次檢索時，將全部 FAQ（問題+同義問法+分類）批次向量化，
    並快取到 .embedding_cache.json（重啟不需重算；FAQ 內容變更會自動重算）。
  - Hybrid Search：最終分數 = VECTOR_WEIGHT × 向量餘弦分數
                            + (1-VECTOR_WEIGHT) × FuzzyIDF 分數，
    兼顧語意相似（向量）與字面精確（關鍵詞）。
  - 任一環節失敗（無金鑰、embedding 呼叫失敗）→ 自動降級為 FuzzyIDFRetriever，
    服務不中斷。
"""
import hashlib
import json

import numpy as np

from .. import config
from ..logger import get_logger, log_event, timer
from .base import BaseRetriever, Candidate, FAQEntry, entry_index_text, load_faq
from .fuzzy_idf import FuzzyIDFRetriever

log = get_logger(__name__)

_EMBED_BATCH = 64  # 每次 embeddings API 的批次筆數


class AzureVectorSearchRetriever(BaseRetriever):
    name = "azure_vector"

    def __init__(self):
        self._fuzzy = FuzzyIDFRetriever()   # Hybrid 的字面訊號 + 降級備援
        self._vectors: dict[str, np.ndarray] | None = None
        self._degraded = False              # embedding 失敗後降級旗標

    # ── FAQ 向量化與快取 ────────────────────────────────────
    def _corpus_fingerprint(self, entries: list[FAQEntry]) -> str:
        blob = "\n".join(entry_index_text(e) for e in entries)
        return hashlib.sha256(
            (blob + config.AZURE_OPENAI_EMBEDDING_DEPLOYMENT).encode()).hexdigest()[:16]

    def _ensure_vectors(self) -> bool:
        """確保 FAQ 向量已就緒；失敗回傳 False（觸發降級）。"""
        if self._vectors is not None:
            return True
        if self._degraded:
            return False

        entries = load_faq()
        fingerprint = self._corpus_fingerprint(entries)

        # 讀取磁碟快取
        cache_path = config.EMBEDDING_CACHE_PATH
        if cache_path.exists():
            try:
                cache = json.loads(cache_path.read_text(encoding="utf-8"))
                if cache.get("fingerprint") == fingerprint:
                    self._vectors = {
                        k: np.array(v, dtype=np.float32)
                        for k, v in cache["vectors"].items()}
                    log_event(log, "Startup", "FAQ 向量快取載入完成",
                              vectors=len(self._vectors))
                    return True
                log.info("FAQ 內容已變更，重新計算向量",
                         extra={"stage": "Startup"})
            except (json.JSONDecodeError, KeyError, ValueError):
                log.warning("向量快取損毀，重新計算", extra={"stage": "Startup"})

        # 批次向量化
        try:
            with timer() as t:
                vectors: dict[str, np.ndarray] = {}
                for i in range(0, len(entries), _EMBED_BATCH):
                    batch = entries[i:i + _EMBED_BATCH]
                    embs = self._embed([entry_index_text(e) for e in batch])
                    for e, v in zip(batch, embs):
                        vectors[e.faq_id] = v
            self._vectors = vectors
            log_event(log, "Startup", "FAQ 向量化完成",
                      vectors=len(vectors), latency_ms=t.ms)
        except Exception as exc:
            log.error("FAQ 向量化失敗，降級為 FuzzyIDF 檢索：%s", exc,
                      extra={"stage": "Startup"})
            self._degraded = True
            return False

        # 寫入磁碟快取（失敗不影響服務）
        try:
            cache_path.write_text(json.dumps({
                "fingerprint": fingerprint,
                "vectors": {k: v.tolist() for k, v in self._vectors.items()},
            }), encoding="utf-8")
        except OSError as exc:
            log.warning("向量快取寫入失敗：%s", exc, extra={"stage": "Startup"})
        return True

    def _embed(self, texts: list[str]) -> list[np.ndarray]:
        client = config.get_client()
        resp = client.embeddings.create(
            model=config.AZURE_OPENAI_EMBEDDING_DEPLOYMENT, input=texts)
        # 依 index 排序保證與輸入對齊，並正規化以便用內積算餘弦相似度
        out = []
        for item in sorted(resp.data, key=lambda d: d.index):
            v = np.array(item.embedding, dtype=np.float32)
            out.append(v / (np.linalg.norm(v) or 1.0))
        return out

    # ── 計分（Hybrid）───────────────────────────────────────
    def _score_pool(self, query: str,
                    pool: list[FAQEntry]) -> list[Candidate]:
        fuzzy_scores = {
            c.entry.faq_id: c for c in self._fuzzy._score_pool(query, pool)}

        if not self._ensure_vectors():
            return list(fuzzy_scores.values())  # 降級：純 FuzzyIDF

        try:
            qv = self._embed([query])[0]
        except Exception as exc:
            log.warning("查詢向量化失敗，本次改用 FuzzyIDF：%s", exc,
                        extra={"stage": "Retrieval"})
            return list(fuzzy_scores.values())

        out = []
        w = config.VECTOR_WEIGHT
        for e in pool:
            fuzzy_c = fuzzy_scores[e.faq_id]
            cos = float(np.dot(qv, self._vectors[e.faq_id]))  # 已正規化 → 內積即餘弦
            vec_score = max(0.0, cos) * 100.0
            hybrid = w * vec_score + (1 - w) * fuzzy_c.score
            # 字面完全命中（如整句同義問法）不應被向量分數拉低
            hybrid = max(hybrid, fuzzy_c.score if fuzzy_c.score >= 95 else hybrid)
            out.append(Candidate(entry=e, score=hybrid, kw_score=vec_score))
        return out
