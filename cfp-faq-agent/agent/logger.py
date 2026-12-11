# -*- coding: utf-8 -*-
"""
logger.py — 結構化 Logging 與 LLM 軌跡追蹤（LLMOps Observability）

功能：
  - JSON / 人類可讀 兩種輸出格式（由 .env 的 LOG_FORMAT 控制：json | text）
  - Request ID 貫穿整條請求鏈（contextvars，web 中介層注入）
  - 每筆紀錄可攜帶語意化欄位：stage、latency_ms、faq_id、score、tokens_est…
  - 可選檔案輸出（LOG_FILE，一律 JSON Lines，方便後續餵給分析工具）
  - Telemetry hook：register_trace_hook() 預留 OpenTelemetry / LangSmith /
    LangChain callback 等外部追蹤系統的掛載點

使用方式：
    from .logger import get_logger, log_event, timer
    log = get_logger(__name__)
    log_event(log, "Retrieval", "命中 FAQ", faq_id="faq_001", score=95.2)
"""
import contextvars
import json
import logging
import sys
import time
import uuid
from typing import Callable

from . import config

# ── Request 上下文 ───────────────────────────────────────────
request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-")
session_id_var: contextvars.ContextVar[str] = contextvars.ContextVar(
    "session_id", default="-")


def new_request_id() -> str:
    return uuid.uuid4().hex[:12]


# 標準 LogRecord 內建屬性（其餘視為自訂欄位）
_RESERVED = {
    "name", "msg", "args", "levelname", "levelno", "pathname", "filename",
    "module", "exc_info", "exc_text", "stack_info", "lineno", "funcName",
    "created", "msecs", "relativeCreated", "thread", "threadName",
    "processName", "process", "message", "taskName", "asctime",
}


def _extra_fields(record: logging.LogRecord) -> dict:
    return {k: v for k, v in record.__dict__.items()
            if k not in _RESERVED and not k.startswith("_")}


class JsonFormatter(logging.Formatter):
    """一行一筆 JSON，欄位固定順序，方便 grep / 匯入分析。"""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(record.created))
                  + f".{int(record.msecs):03d}",
            "level": record.levelname,
            "request_id": request_id_var.get(),
            "session_id": session_id_var.get(),
            "logger": record.name,
            "message": record.getMessage(),
        }
        payload.update(_extra_fields(record))
        if record.exc_info:
            payload["traceback"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False, default=str)


class TextFormatter(logging.Formatter):
    """開發模式：人類可讀（保留原本 CLI 的過程感），自訂欄位附在行尾。"""

    def format(self, record: logging.LogRecord) -> str:
        ts = time.strftime("%H:%M:%S", time.localtime(record.created))
        rid = request_id_var.get()
        prefix = f"[{ts}]" + (f"[{rid}]" if rid != "-" else "")
        stage = getattr(record, "stage", None)
        stage_txt = f"[{stage}] " if stage else ""
        extras = {k: v for k, v in _extra_fields(record).items() if k != "stage"}
        tail = ("  " + " ".join(f"{k}={v}" for k, v in extras.items())) if extras else ""
        line = f"{prefix} {stage_txt}{record.getMessage()}{tail}"
        if record.exc_info:
            line += "\n" + self.formatException(record.exc_info)
        return line


_configured = False


def _setup():
    global _configured
    if _configured:
        return
    _configured = True

    root = logging.getLogger("cfp")
    root.setLevel(logging.DEBUG)
    root.propagate = False

    console = logging.StreamHandler(sys.stdout)
    console.setLevel(logging.INFO)
    console.setFormatter(
        JsonFormatter() if config.LOG_FORMAT == "json" else TextFormatter())
    root.addHandler(console)

    if config.LOG_FILE:
        try:
            fh = logging.FileHandler(config.LOG_FILE, encoding="utf-8")
            fh.setLevel(logging.INFO)
            fh.setFormatter(JsonFormatter())  # 檔案輸出固定 JSON Lines
            root.addHandler(fh)
        except OSError as exc:  # 路徑不可寫時不中斷服務
            root.warning("無法開啟 LOG_FILE：%s", exc)


def get_logger(name: str = "") -> logging.Logger:
    _setup()
    return logging.getLogger("cfp" + (f".{name.rsplit('.', 1)[-1]}" if name else ""))


def log_event(log: logging.Logger, stage: str, message: str, **fields):
    """語意化事件紀錄：stage 為關卡名稱（Intake/Retrieval/Generation…）。"""
    log.info(message, extra={"stage": stage, **fields})
    emit_trace({"stage": stage, "message": message,
                "request_id": request_id_var.get(), **fields})


def est_tokens(text: str) -> int:
    """Token 粗估（中文約 1 字 ≈ 1 token、英文約 4 字元 ≈ 1 token 的折衷值）。
    有 API 回傳 usage 時以 usage 為準，此值僅供無 usage 時的量級參考。"""
    if not text:
        return 0
    cjk = sum(1 for ch in text if "一" <= ch <= "鿿")
    other = len(text) - cjk
    return max(1, cjk + other // 4)


class timer:
    """with timer() as t: ... ; t.ms 取得毫秒耗時。"""

    def __enter__(self):
        self._t0 = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.ms = round((time.perf_counter() - self._t0) * 1000, 1)
        return False

    @property
    def elapsed_ms(self) -> float:
        return round((time.perf_counter() - self._t0) * 1000, 1)


# ── Telemetry hooks（OpenTelemetry / LangSmith 掛載點）─────────
# 外部整合範例：
#     from agent.logger import register_trace_hook
#     register_trace_hook(lambda ev: my_otel_span_exporter(ev))
# 每個 hook 會收到 dict：{stage, message, request_id, ...自訂欄位}
_trace_hooks: list[Callable[[dict], None]] = []


def register_trace_hook(fn: Callable[[dict], None]):
    _trace_hooks.append(fn)


def emit_trace(event: dict):
    for fn in _trace_hooks:
        try:
            fn(event)
        except Exception:  # 追蹤系統故障不可影響主流程
            pass
