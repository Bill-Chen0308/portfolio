# -*- coding: utf-8 -*-
"""
session_store.py — 分散式 Session 管理（Persistent Session）

解決「Session 存在程序記憶體、重啟即遺失、無法水平擴充」的問題：

  - BaseSessionStore：get / set / delete 介面，值為可 JSON 序列化的 dict
  - InMemorySessionStore：單機開發用（含 TTL 過期清理）
  - RedisSessionStore：.env 設定 REDIS_URL（如 redis://localhost:6379/0）
    即自動啟用；以 SETEX 寫入自動帶 TTL，可多 worker / 多機共用

儲存內容（由 orchestrator.AgentSession.to_state() 序列化）：
  對話歷程（history）、追問狀態（pending clarify）、子問題佇列（queue/blackboard）
TTL 由 SESSION_TTL_SECONDS 控制（預設 1800 秒 = 30 分鐘），每次讀寫自動展延。
"""
import json
import threading
import time
from abc import ABC, abstractmethod

from . import config
from .logger import get_logger

log = get_logger(__name__)

_PREFIX = "cfp:session:"


class BaseSessionStore(ABC):
    name = "base"

    @abstractmethod
    def get(self, session_id: str) -> dict | None:
        """讀取 session 狀態；不存在或已過期回傳 None。讀取會展延 TTL。"""

    @abstractmethod
    def set(self, session_id: str, state: dict):
        """寫入 session 狀態並重設 TTL。"""

    @abstractmethod
    def delete(self, session_id: str):
        ...


class InMemorySessionStore(BaseSessionStore):
    """程序內儲存：開發／單機用。執行緒安全，惰性清除過期項目。"""

    name = "memory"

    def __init__(self, ttl: int | None = None):
        self._ttl = ttl or config.SESSION_TTL_SECONDS
        self._data: dict[str, tuple[float, dict]] = {}
        self._lock = threading.Lock()

    def get(self, session_id: str) -> dict | None:
        with self._lock:
            item = self._data.get(session_id)
            if item is None:
                return None
            expires, state = item
            if time.time() > expires:
                del self._data[session_id]
                return None
            # 展延 TTL
            self._data[session_id] = (time.time() + self._ttl, state)
            return state

    def set(self, session_id: str, state: dict):
        with self._lock:
            self._purge()
            self._data[session_id] = (time.time() + self._ttl, state)

    def delete(self, session_id: str):
        with self._lock:
            self._data.pop(session_id, None)

    def _purge(self):
        """惰性清除過期項目（在寫入時順手做，避免無限成長）。"""
        now = time.time()
        expired = [k for k, (exp, _) in self._data.items() if now > exp]
        for k in expired:
            del self._data[k]


class RedisSessionStore(BaseSessionStore):
    """Redis 儲存：多 worker / 多機共用，重啟不遺失（依 Redis 持久化設定）。"""

    name = "redis"

    def __init__(self, url: str, ttl: int | None = None):
        import redis  # 延遲載入：未啟用 Redis 時不需要安裝

        self._ttl = ttl or config.SESSION_TTL_SECONDS
        self._client = redis.Redis.from_url(
            url, decode_responses=True,
            socket_connect_timeout=3, socket_timeout=3)
        self._client.ping()  # 啟動時即驗證連線，失敗直接拋錯讓上層決策

    def get(self, session_id: str) -> dict | None:
        raw = self._client.get(_PREFIX + session_id)
        if raw is None:
            return None
        self._client.expire(_PREFIX + session_id, self._ttl)  # 展延 TTL
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            log.warning("session 資料損毀，已捨棄", extra={
                "stage": "Session", "session_id": session_id})
            self.delete(session_id)
            return None

    def set(self, session_id: str, state: dict):
        self._client.setex(_PREFIX + session_id, self._ttl,
                           json.dumps(state, ensure_ascii=False))

    def delete(self, session_id: str):
        self._client.delete(_PREFIX + session_id)


_store: BaseSessionStore | None = None


def get_session_store() -> BaseSessionStore:
    """依 .env 回傳儲存後端單例；Redis 連不上時退回記憶體儲存（並記錄錯誤）。"""
    global _store
    if _store is not None:
        return _store

    if config.REDIS_URL:
        try:
            _store = RedisSessionStore(config.REDIS_URL)
            log.info("Session 儲存：Redis", extra={"stage": "Startup"})
        except Exception as exc:
            log.error("Redis 連線失敗（%s），退回記憶體儲存", exc,
                      extra={"stage": "Startup"})
    if _store is None:
        _store = InMemorySessionStore()
        log.info("Session 儲存：程序內記憶體（TTL %s 秒）",
                 config.SESSION_TTL_SECONDS, extra={"stage": "Startup"})
    return _store
