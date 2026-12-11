# -*- coding: utf-8 -*-
"""
web_app.py — CFP 課程小助手網頁版（FastAPI）

啟動方式：
    python web_app.py
    （正式環境建議：uvicorn web_app:app --host 127.0.0.1 --port 8600 --workers 2
      多 worker 時請搭配 .env 的 REDIS_URL 使用分散式 Session）

API：
    GET  /              聊天介面（static/index.html）
    GET  /api/status    系統狀態（模式、檢索器、Session 後端、FAQ 筆數）
    POST /api/chat      同步問答（一次回傳完整答案；相容舊介面）
    POST /api/chat/stream  SSE 串流問答（stage/delta/done 事件，逐字打字效果）
    POST /api/reset     清除對話

可觀測性：
    每個請求配發 Request ID（回應標頭 X-Request-ID），
    貫穿 Guard → Understanding → Retrieval → Generation 的結構化 Log。
"""
import json
import sys
import threading
import time
import uuid
from pathlib import Path

# Windows 傳統終端機預設 cp950，log 含 emoji → 強制 UTF-8 輸出
if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel

from agent import analytics, config, escalation
from agent.logger import (get_logger, log_event, new_request_id,
                          request_id_var, session_id_var, timer)
from agent.orchestrator import AgentSession
from agent.retrieval import get_retriever, load_faq
from agent.session_store import get_session_store

log = get_logger("web")
app = FastAPI(title="CFP 課程小助手")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"


# ── Request ID 中介層（可觀測性）─────────────────────────────
@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("X-Request-ID") or new_request_id()
    token = request_id_var.set(rid)
    with timer() as t:
        response = await call_next(request)
    response.headers["X-Request-ID"] = rid
    if request.url.path.startswith("/api/"):
        log_event(log, "HTTP", f"{request.method} {request.url.path}",
                  status=response.status_code, latency_ms=t.ms)
    request_id_var.reset(token)
    return response


# ── Session 載入/儲存 ────────────────────────────────────────
def _load_session(session_id: str) -> AgentSession:
    session_id_var.set(session_id)
    state = get_session_store().get(session_id)
    return AgentSession.from_state(
        state, offline=not config.has_credentials(), verbose=True)


def _save_session(session_id: str, session: AgentSession):
    get_session_store().set(session_id, session.to_state())


class ChatRequest(BaseModel):
    session_id: str
    message: str


class FeedbackRequest(BaseModel):
    turn_id: int
    value: int          # 1 讚 / -1 倒讚 / 0 取消
    session_id: str = ""  # 驗證這則回答確實屬於該對話視窗


# ── 流量限制 ─────────────────────────────────────────────────
# 公開網址可能被大量請求打爆並吃光 Azure 額度，因此對問答端點做每 IP 限流。
# 採「每分鐘固定視窗」計數：足以擋住濫用，且無需額外服務或套件。
_rate_buckets: dict[str, tuple[int, int]] = {}   # ip -> (視窗起點分鐘, 次數)
_rate_lock = threading.Lock()


def _rate_limited(request: Request) -> bool:
    """回傳 True 表示超出限額，應拒絕本次請求。"""
    if config.RATE_LIMIT_PER_MIN <= 0:
        return False
    ip = request.client.host if request.client else "unknown"
    minute = int(time.time() // 60)
    with _rate_lock:
        window, count = _rate_buckets.get(ip, (minute, 0))
        if window != minute:            # 進入新的一分鐘 → 重新計數
            window, count = minute, 0
        count += 1
        _rate_buckets[ip] = (window, count)
        if len(_rate_buckets) > 5000:   # 防止長期累積（保留當前視窗者）
            _rate_buckets.clear()
            _rate_buckets[ip] = (window, count)
    if count > config.RATE_LIMIT_PER_MIN:
        log_event(log, "RateLimit", "請求過於頻繁，已擋下",
                  count=count, limit=config.RATE_LIMIT_PER_MIN)
        return True
    return False


def _require_admin(request: Request):
    """
    管理後台存取控制：
      - 設定了 ADMIN_TOKEN → 需在標頭 X-Admin-Token 或查詢參數 token 提供。
      - 未設定 → 只接受本機連線（開發方便；部署到雲端務必設定 token）。
    """
    if config.ADMIN_TOKEN:
        token = (request.headers.get("X-Admin-Token")
                 or request.query_params.get("token", ""))
        if token != config.ADMIN_TOKEN:
            raise HTTPException(status_code=401, detail="管理後台需要正確的存取密碼")
        return
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost"):
        raise HTTPException(
            status_code=403,
            detail="未設定 ADMIN_TOKEN，管理後台僅開放本機存取")


# ── 頁面與狀態 ───────────────────────────────────────────────
@app.get("/")
def index():
    # no-cache：每次載入都向伺服器驗證，避免部署新版後使用者仍拿到舊快取的前端
    return FileResponse(STATIC_DIR / "index.html",
                        headers={"Cache-Control": "no-cache"})


@app.get("/api/status")
def status():
    entries = load_faq()
    online = config.has_credentials()
    return {
        "version": config.VERSION,
        "online": online,
        "mode": "完整 LLM 模式" if online else "離線模式（未設定金鑰）",
        "deployment": config.DEPLOYMENT_NAME if online else None,
        "retriever": get_retriever().name,
        "session_store": get_session_store().name,
        "session_ttl": config.SESSION_TTL_SECONDS,
        "content_safety": bool(config.AZURE_CONTENT_SAFETY_ENDPOINT),
        # 對話紀錄存在哪：postgres＝永久保存；sqlite＝容器內暫存，部署即清空。
        # 放在公開狀態裡是為了方便診斷部署設定，不含任何連線資訊。
        "analytics_backend": "postgres" if analytics.IS_POSTGRES else "sqlite",
        "faq_total": len(entries),
        "faq_cfp": sum(1 for e in entries if e.is_cfp),
    }


# ── 同步問答（相容舊介面）────────────────────────────────────

def _escalation_for(req_message: str, session_id: str, meta: dict,
                    reply: str = "") -> dict | None:
    """
    兩種情況附上寫給承辦單位的信件草稿：
      1. 查無資料、轉人工（NO_MATCH）
      2. 有回答，但回答內容本身指示使用者「請來信至某信箱」
    課程類型（CFP／一般）的判定來源，依可靠度排序：
      命中 FAQ 的 is_cfp ＞ 最接近候選的 is_cfp ＞ 問題理解層的分類 ＞ 未知
    """
    # 追問後使用者只回「1」「2」，草稿要帶的是整理後的完整問題
    question = meta.get("asked_question") or req_message
    try:
        status = meta.get("status")
        if status == "NO_MATCH":
            scope = meta.get("nearest_is_cfp")
            if scope is None:
                scope = meta.get("category")
            return escalation.build_draft(
                question, scope, meta.get("nearest_topic"),
                session_id, reason="no_match")
        if status == "ANSWERED":
            # 導向本機構以外的單位（協會）→ 給該單位的聯絡卡，不做信件草稿
            ext = escalation.external_contact_in_reply(reply)
            if ext and not escalation.mailbox_in_reply(reply):
                return ext
        mailbox = escalation.mailbox_in_reply(reply)
        if mailbox and status == "ANSWERED":
            topic, scope = None, meta.get("category")
            ids = meta.get("faq_ids") or []
            if ids:
                from agent.retrieval import get_faq_by_id
                e = get_faq_by_id(ids[0])
                if e:
                    topic, scope = e.topic_ch, e.is_cfp
            return escalation.build_draft(
                question, scope, topic, session_id,
                intended_to=mailbox, reason="reply_asks")
        return None
    except Exception:
        log.error("信件草稿產生失敗", exc_info=True, extra={"stage": "HTTP"})
        return None


class RoutesRequest(BaseModel):
    default: str
    routes: dict[str, dict[str, str]]   # {"CFP": {主題: 信箱}, "一般": {主題: 信箱}}


@app.post("/api/chat")
def chat(req: ChatRequest, request: Request):
    """同步端點：FastAPI 自動放進 threadpool，不會卡住事件迴圈。"""
    if _rate_limited(request):
        return {"reply": config.RATE_LIMIT_MESSAGE, "clarifying": False,
                "turn_id": None}
    session = _load_session(req.session_id)
    with timer() as t:
        try:
            reply = session.handle(req.message)
        except Exception as exc:
            reply = _friendly_error(exc)
            session.last_meta["status"] = "ERROR"
            log.error("處理訊息失敗", exc_info=True, extra={"stage": "HTTP"})
    _save_session(req.session_id, session)
    turn_id = analytics.record_turn(
        req.session_id, request_id_var.get(), req.message, reply,
        session.last_meta, t.ms, session.pending is not None)
    return {"reply": reply, "clarifying": session.pending is not None,
            "turn_id": turn_id,
            "escalation": _escalation_for(req.message, req.session_id,
                                          session.last_meta, reply)}


@app.post("/api/feedback")
def feedback(req: FeedbackRequest):
    """使用者對某一則回答的評價（供後台檢視回答品質）。"""
    ok = analytics.set_feedback(req.turn_id, req.value, req.session_id)
    return {"ok": ok}


# ── SSE 串流問答 ─────────────────────────────────────────────
def _sse(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@app.post("/api/chat/stream")
def chat_stream(req: ChatRequest, request: Request):
    """
    Server-Sent Events 串流。事件格式（data: 後為 JSON）：
      {"type":"stage","label":"🔍 檢索 FAQ…"}   流程進度
      {"type":"delta","text":"…"}               回答文字增量（逐字打字）
      {"type":"done","clarifying":false}        正常結束
      {"type":"error","message":"…"}            異常結束
    """
    if _rate_limited(request):
        def limited():
            yield _sse({"type": "delta", "text": config.RATE_LIMIT_MESSAGE})
            yield _sse({"type": "done", "clarifying": False})
        return StreamingResponse(limited(), media_type="text/event-stream")

    session = _load_session(req.session_id)
    rid = request_id_var.get()

    def event_source():
        # StreamingResponse 於 threadpool 迭代此同步 generator；
        # 中介層的 contextvar 不跨執行緒，這裡重新綁定 request id
        request_id_var.set(rid)
        session_id_var.set(req.session_id)
        collected: list[str] = []
        with timer() as t:
            try:
                for event in session.handle_stream(req.message):
                    if event.get("type") == "delta":
                        collected.append(event["text"])
                        yield _sse(event)
                        continue
                    if event.get("type") != "done":
                        yield _sse(event)
                        continue
                    # done：先送給前端讓它立刻把選項按鈕畫出來，
                    # 再做資料庫寫入（一次網路往返，0.6～1.8 秒），
                    # 寫完才補送 turn_id 給評價按鈕用。否則按鈕會跟著資料庫延遲。
                    reply_text = "".join(collected)
                    event["escalation"] = _escalation_for(
                        req.message, req.session_id, session.last_meta,
                        reply_text)
                    yield _sse(event)
                    turn_id = analytics.record_turn(
                        req.session_id, rid, req.message, reply_text,
                        session.last_meta, t.elapsed_ms,
                        session.pending is not None)
                    yield _sse({"type": "recorded", "turn_id": turn_id})
            except Exception as exc:
                log.error("串流處理失敗", exc_info=True, extra={"stage": "HTTP"})
                session.last_meta["status"] = "ERROR"
                analytics.record_turn(
                    req.session_id, rid, req.message, "".join(collected),
                    session.last_meta, t.elapsed_ms, False)
                yield _sse({"type": "error", "message": _friendly_error(exc)})
            finally:
                _save_session(req.session_id, session)

    return StreamingResponse(
        event_source(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # 反向代理（nginx）不緩衝，逐字即時送達
        },
    )


@app.post("/api/reset")
def reset(req: ChatRequest):
    """清除對話：刪除 session 狀態，回傳新的 session_id。"""
    get_session_store().delete(req.session_id)
    return {"session_id": uuid.uuid4().hex}


# ── 管理後台 ─────────────────────────────────────────────────
@app.get("/admin")
def admin_page():
    """管理後台頁面（頁面本身可載入，資料 API 才做存取控制）。"""
    return FileResponse(STATIC_DIR / "admin.html",
                        headers={"Cache-Control": "no-cache"})


@app.get("/api/admin/summary")
def admin_summary(request: Request, days: int = 7):
    _require_admin(request)
    data = analytics.summary(days=max(1, min(days, 365)))
    data["auth_mode"] = "token" if config.ADMIN_TOKEN else "localhost"
    data["version"] = config.VERSION
    data["retention_days"] = config.ANALYTICS_RETENTION_DAYS
    return data


@app.get("/api/admin/insights")
def admin_insights(request: Request, days: int = 7, scope: str = "all"):
    """學員行為分析：問幾次、何時問、導人工比例、問幾題達標、問哪一類。"""
    _require_admin(request)
    if scope not in ("all", "real", "test"):
        scope = "all"
    return analytics.insights(days=max(1, min(days, 3650)), scope=scope)


@app.get("/api/admin/escalation-routes")
def admin_routes_get(request: Request):
    """轉人工信件的收件單位路由表（主題 → 信箱）。"""
    _require_admin(request)
    data = escalation.load_routes()
    data["test_mode"] = config.ESCALATION_TEST_MODE
    data["test_email"] = config.ESCALATION_TEST_EMAIL
    data["send_enabled"] = config.MAIL_SEND_ENABLED
    return data


@app.put("/api/admin/escalation-routes")
def admin_routes_put(req: RoutesRequest, request: Request):
    _require_admin(request)
    ok, msg = escalation.save_routes(req.default, req.routes)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg}


@app.get("/api/admin/turns")
def admin_turns(request: Request, limit: int = 50, offset: int = 0,
                status: str = "", q: str = "", session_id: str = "",
                feedback: str = ""):
    _require_admin(request)
    return analytics.list_turns(
        limit=max(1, min(limit, 200)), offset=max(0, offset),
        status=status, keyword=q, session_id=session_id, feedback=feedback)


@app.post("/api/admin/purge")
def admin_purge(request: Request, confirm: str = ""):
    """清空所有對話紀錄（需帶 confirm=DELETE，避免誤觸）。"""
    _require_admin(request)
    if confirm != "DELETE":
        raise HTTPException(status_code=400, detail="需要確認參數 confirm=DELETE")
    return {"deleted": analytics.clear_all()}


@app.get("/api/admin/export.csv")
def admin_export(request: Request):
    _require_admin(request)
    csv_text = analytics.export_csv()
    return PlainTextResponse(
        "﻿" + csv_text,  # BOM：Excel 開啟才不會中文亂碼
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition":
                 'attachment; filename="cfp_conversations.csv"'})


def _friendly_error(exc: Exception) -> str:
    if "content_filter" in str(exc) or "cyber_policy" in str(exc):
        return "您好，此提問涉及敏感內容，已被安全機制攔截，無法提供相關答覆。"
    return f"系統發生異常，請稍後再試。（{type(exc).__name__}）"


if __name__ == "__main__":
    import uvicorn

    print("🚀 CFP 課程小助手網頁版啟動中… 請用瀏覽器開啟 http://127.0.0.1:8600")
    uvicorn.run(app, host="127.0.0.1", port=8600)
