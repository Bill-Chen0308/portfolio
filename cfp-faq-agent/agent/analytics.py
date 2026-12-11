# -*- coding: utf-8 -*-
"""
analytics.py — 對話紀錄資料庫（維運用）

用途：把每一輪問答落地存檔，供管理後台檢視——追蹤答非所問、找出題庫缺口、
      觀察延遲與各路徑佔比。

儲存後端（依 .env 自動切換）：
  - 未設定 DATABASE_URL → SQLite 單檔（本機開發用，零維運）
  - 設定 DATABASE_URL   → PostgreSQL（雲端用，紀錄永久保存）

    為什麼雲端需要 PostgreSQL：Render 免費方案的檔案系統是暫存的，
    每次重新部署或休眠重啟都會把 SQLite 檔清空。外部 PostgreSQL
    （託管型 PostgreSQL 服務）不受部署影響，歷史紀錄才能真正累積。

隱私原則：
  - 只記錄「對話內容與系統決策指標」，不記錄 IP、瀏覽器指紋等識別資訊。
  - session_id 是瀏覽器分頁的隨機碼，不對應真實身分。
  - 保留天數由 ANALYTICS_RETENTION_DAYS 控制（設 0 表示永久保留）。
  - 若不需要此功能，.env 設 ANALYTICS_ENABLED=false 即完全停用。

資料表 turns 每列＝一輪問答：
  ts/session_id/request_id  時間與追蹤識別
  user_message/reply        使用者提問與系統回覆
  status                    ANSWERED｜CLARIFY｜NO_MATCH｜REJECTED｜ERROR
  route                     curated｜fast_path｜verbatim｜llm｜clarify_reply
                            ｜degraded｜guard（走了哪條路徑，用於效能分析）
  faq_ids                   命中的 FAQ 編號（JSON 陣列）
  top_score                 檢索最高分
  latency_ms                本輪總耗時
  clarifying                回覆後是否仍在等待使用者釐清（0/1）
  feedback                  使用者評價：1 讚｜-1 倒讚｜NULL 未評
"""
import contextlib
import json
import re
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

from . import config
from .logger import get_logger

log = get_logger(__name__)

_lock = threading.Lock()
_initialized = False

# 一律以台北時間記錄。雲端主機（Render）使用 UTC，若直接用本地時間，
# 雲端與本機寫入的紀錄會差 8 小時，後台的時間排序與每日統計就會錯亂。
_TAIPEI = timezone(timedelta(hours=8))


def _now() -> datetime:
    """台北時間（不帶時區標記，與既有紀錄的字串格式一致）。"""
    return datetime.now(_TAIPEI).replace(tzinfo=None)

# 是否使用 PostgreSQL（DATABASE_URL 有值即啟用）
IS_POSTGRES = config.DATABASE_URL.startswith(("postgres://", "postgresql://"))

_SCHEMA_SQLITE = """
CREATE TABLE IF NOT EXISTS turns (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    ts           TEXT    NOT NULL,
    session_id   TEXT    NOT NULL,
    request_id   TEXT,
    user_message TEXT    NOT NULL,
    reply        TEXT,
    status       TEXT,
    route        TEXT,
    faq_ids      TEXT,
    top_score    REAL,
    latency_ms   REAL,
    clarifying   INTEGER DEFAULT 0,
    feedback     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_turns_ts ON turns(ts);
CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id);
CREATE INDEX IF NOT EXISTS idx_turns_status ON turns(status);
"""

_SCHEMA_POSTGRES = """
CREATE TABLE IF NOT EXISTS turns (
    id           SERIAL PRIMARY KEY,
    ts           TEXT    NOT NULL,
    session_id   TEXT    NOT NULL,
    request_id   TEXT,
    user_message TEXT    NOT NULL,
    reply        TEXT,
    status       TEXT,
    route        TEXT,
    faq_ids      TEXT,
    top_score    DOUBLE PRECISION,
    latency_ms   DOUBLE PRECISION,
    clarifying   INTEGER DEFAULT 0,
    feedback     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_turns_ts ON turns(ts);
CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id);
CREATE INDEX IF NOT EXISTS idx_turns_status ON turns(status);
"""


def _q(sql: str) -> str:
    """SQLite 用 ? 佔位、PostgreSQL 用 %s；語句統一以 ? 撰寫，這裡轉換。"""
    return sql.replace("?", "%s") if IS_POSTGRES else sql


@contextlib.contextmanager
def _db():
    """開啟連線 → 交易 → 提交/回滾 → 關閉。兩種後端共用。"""
    if IS_POSTGRES:
        import psycopg
        from psycopg.rows import dict_row
        conn = psycopg.connect(config.DATABASE_URL, row_factory=dict_row,
                               connect_timeout=10)
    else:
        conn = sqlite3.connect(config.ANALYTICS_DB_PATH, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")  # 讀寫可並行
    try:
        yield conn
        conn.commit()
    except Exception:
        with contextlib.suppress(Exception):
            conn.rollback()
        raise
    finally:
        with contextlib.suppress(Exception):
            conn.close()


def init() -> bool:
    """建立資料表；停用或失敗時回傳 False（呼叫端據此略過記錄）。"""
    global _initialized
    if not config.ANALYTICS_ENABLED:
        return False
    if _initialized:
        return True
    try:
        with _lock, _db() as conn:
            if IS_POSTGRES:
                for stmt in filter(None, (s.strip() for s
                                          in _SCHEMA_POSTGRES.split(";"))):
                    conn.execute(stmt)
            else:
                conn.executescript(_SCHEMA_SQLITE)
        _initialized = True
        log.info("對話紀錄資料庫就緒", extra={
            "stage": "Startup",
            "backend": "PostgreSQL（永久保存）" if IS_POSTGRES
                       else f"SQLite（{config.ANALYTICS_DB_PATH}）"})
        _purge_expired()
        return True
    except Exception as exc:
        log.error("對話紀錄資料庫初始化失敗（功能停用）：%s", exc,
                  extra={"stage": "Startup"})
        return False


def record_turn(session_id: str, request_id: str, user_message: str,
                reply: str, meta: dict, latency_ms: float,
                clarifying: bool) -> int | None:
    """寫入一輪問答；回傳該列 id（供回饋更新使用）。失敗不影響主流程。"""
    if not init():
        return None
    values = (_now().isoformat(timespec="seconds"), session_id,
              request_id, user_message, reply,
              meta.get("status"), meta.get("route"),
              json.dumps(meta.get("faq_ids") or [], ensure_ascii=False),
              meta.get("top_score"), round(latency_ms, 1),
              1 if clarifying else 0)
    insert = ("INSERT INTO turns (ts, session_id, request_id, user_message,"
              " reply, status, route, faq_ids, top_score, latency_ms,"
              " clarifying) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    try:
        with _lock, _db() as conn:
            if IS_POSTGRES:
                cur = conn.execute(_q(insert) + " RETURNING id", values)
                return cur.fetchone()["id"]
            cur = conn.execute(insert, values)
            return cur.lastrowid
    except Exception as exc:
        log.warning("對話紀錄寫入失敗：%s", exc, extra={"stage": "Analytics"})
        return None


def set_feedback(turn_id: int, value: int, session_id: str = "") -> bool:
    """
    記錄使用者評價（1 讚 / -1 倒讚 / 0 取消）。
    session_id 有值時會驗證該筆紀錄確實屬於此對話視窗——
    避免任何人任意竄改他人問答的評價、污染後台的品質統計。
    """
    if not init():
        return False
    try:
        with _lock, _db() as conn:
            if session_id:
                cur = conn.execute(
                    _q("SELECT session_id FROM turns WHERE id=?"), (turn_id,))
                row = cur.fetchone()
                if row is None or row["session_id"] != session_id:
                    log.warning("評價遭拒：該紀錄不屬於此對話視窗", extra={
                        "stage": "Analytics", "turn_id": turn_id})
                    return False
            conn.execute(_q("UPDATE turns SET feedback=? WHERE id=?"),
                         (value if value in (1, -1) else None, turn_id))
        return True
    except Exception as exc:
        log.warning("回饋寫入失敗：%s", exc, extra={"stage": "Analytics"})
        return False


# ── 後台查詢 ─────────────────────────────────────────────────
def summary(days: int = 7) -> dict:
    """統計摘要：總量、各狀態佔比、路徑分佈、延遲、回饋、每日趨勢。"""
    if not init():
        return {"enabled": False}
    since = (_now() - timedelta(days=days)).isoformat(timespec="seconds")
    with _lock, _db() as conn:
        total = conn.execute(
            _q("SELECT COUNT(*) c FROM turns WHERE ts>=?"),
            (since,)).fetchone()["c"]
        by_status = {r["status"] or "UNKNOWN": r["c"] for r in conn.execute(
            _q("SELECT status, COUNT(*) c FROM turns WHERE ts>=? GROUP BY status"),
            (since,)).fetchall()}
        by_route = {r["route"] or "unknown": r["c"] for r in conn.execute(
            _q("SELECT route, COUNT(*) c FROM turns WHERE ts>=? GROUP BY route"),
            (since,)).fetchall()}
        lat = conn.execute(
            _q("SELECT AVG(latency_ms) avg, MAX(latency_ms) max FROM turns"
               " WHERE ts>=?"), (since,)).fetchone()
        fb = conn.execute(
            _q("SELECT SUM(CASE WHEN feedback=1 THEN 1 ELSE 0 END) up,"
               " SUM(CASE WHEN feedback=-1 THEN 1 ELSE 0 END) down FROM turns"
               " WHERE ts>=?"), (since,)).fetchone()
        daily = [dict(r) for r in conn.execute(
            _q("SELECT substr(ts,1,10) d, COUNT(*) c,"
               " SUM(CASE WHEN status='NO_MATCH' THEN 1 ELSE 0 END) nomatch"
               " FROM turns WHERE ts>=? GROUP BY substr(ts,1,10)"
               " ORDER BY substr(ts,1,10)"), (since,)).fetchall()]
        sessions = conn.execute(
            _q("SELECT COUNT(DISTINCT session_id) c FROM turns WHERE ts>=?"),
            (since,)).fetchone()["c"]
        top_faq = [dict(r) for r in conn.execute(
            _q("SELECT faq_ids, COUNT(*) c FROM turns WHERE ts>=?"
               " AND faq_ids NOT IN ('[]','') GROUP BY faq_ids"
               " ORDER BY COUNT(*) DESC LIMIT 10"), (since,)).fetchall()]
        # 待改進清單＝「查無資料」＋「使用者給負評」的提問：
        # 前者代表題庫缺內容，後者代表答了但沒答好，兩者都是維運要處理的線索。
        gaps = [dict(r) for r in conn.execute(
            _q("SELECT user_message, COUNT(*) c, MAX(ts) last_ts,"
               " SUM(CASE WHEN status='NO_MATCH' THEN 1 ELSE 0 END) nomatch,"
               " SUM(CASE WHEN feedback=-1 THEN 1 ELSE 0 END) negative"
               " FROM turns WHERE ts>=? AND (status='NO_MATCH' OR feedback=-1)"
               " GROUP BY user_message ORDER BY COUNT(*) DESC, MAX(ts) DESC"
               " LIMIT 20"), (since,)).fetchall()]
    return {
        "enabled": True, "days": days, "total": total, "sessions": sessions,
        "by_status": by_status, "by_route": by_route,
        "avg_latency_ms": round(lat["avg"] or 0, 1),
        "max_latency_ms": round(lat["max"] or 0, 1),
        "feedback_up": fb["up"] or 0, "feedback_down": fb["down"] or 0,
        "daily": daily, "top_faq": top_faq, "knowledge_gaps": gaps,
        "backend": "postgres" if IS_POSTGRES else "sqlite",
    }


def list_turns(limit: int = 50, offset: int = 0, status: str = "",
               keyword: str = "", session_id: str = "",
               feedback: str = "") -> dict:
    """分頁查詢對話紀錄，支援狀態／關鍵字／session／回饋篩選。"""
    if not init():
        return {"enabled": False, "rows": [], "total": 0}
    where, params = ["1=1"], []
    if status:
        where.append("status=?"); params.append(status)
    if session_id:
        where.append("session_id=?"); params.append(session_id)
    if keyword:
        where.append("(user_message LIKE ? OR reply LIKE ?)")
        params += [f"%{keyword}%", f"%{keyword}%"]
    if feedback == "up":
        where.append("feedback=1")
    elif feedback == "down":
        where.append("feedback=-1")
    clause = " AND ".join(where)
    with _lock, _db() as conn:
        total = conn.execute(
            _q(f"SELECT COUNT(*) c FROM turns WHERE {clause}"),
            tuple(params)).fetchone()["c"]
        rows = [dict(r) for r in conn.execute(
            _q(f"SELECT * FROM turns WHERE {clause} ORDER BY id DESC"
               " LIMIT ? OFFSET ?"),
            tuple(params + [limit, offset])).fetchall()]
    for r in rows:
        try:
            r["faq_ids"] = json.loads(r["faq_ids"] or "[]")
        except (json.JSONDecodeError, TypeError):
            r["faq_ids"] = []
    return {"enabled": True, "rows": rows, "total": total}


def export_csv() -> str:
    """匯出全部紀錄為 CSV 字串（供下載存查）。"""
    import csv
    import io

    if not init():
        return ""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["時間", "session", "提問", "回覆", "狀態", "路徑",
                     "命中FAQ", "最高分", "耗時ms", "追問中", "回饋"])
    with _lock, _db() as conn:
        for r in conn.execute("SELECT * FROM turns ORDER BY id").fetchall():
            writer.writerow([
                r["ts"], r["session_id"], r["user_message"], r["reply"],
                r["status"], r["route"], r["faq_ids"], r["top_score"],
                r["latency_ms"], r["clarifying"],
                {1: "讚", -1: "倒讚"}.get(r["feedback"], "")])
    return out.getvalue()


def clear_all() -> int:
    """
    清空全部對話紀錄（維運用：例如清除測試期間的資料）。回傳刪除筆數。
    刪除前一律自動匯出備份 CSV——對話紀錄一旦刪除無法從資料庫復原，
    這道保險讓誤刪還救得回來。
    """
    if not init():
        return 0
    _backup_before_clear()
    try:
        with _lock, _db() as conn:
            n = conn.execute("SELECT COUNT(*) c FROM turns").fetchone()["c"]
            conn.execute("DELETE FROM turns")
            if IS_POSTGRES:
                conn.execute("ALTER SEQUENCE turns_id_seq RESTART WITH 1")
            else:
                conn.execute("DELETE FROM sqlite_sequence WHERE name='turns'")
        log.warning("已清空對話紀錄 %d 筆（管理員操作）", n,
                    extra={"stage": "Analytics"})
        return n
    except Exception as exc:
        log.error("清空對話紀錄失敗：%s", exc, extra={"stage": "Analytics"})
        return 0


def _backup_before_clear():
    """清空前把現有紀錄匯出到 backups/，作為誤刪的救命索。"""
    try:
        rows = export_csv()
        if not rows.strip() or rows.count("\n") < 2:
            return                      # 沒有資料就不用備份
        folder = config.BASE_DIR / "backups"
        folder.mkdir(exist_ok=True)
        path = folder / f"對話紀錄備份_{_now():%Y%m%d_%H%M%S}.csv"
        path.write_text("﻿" + rows, encoding="utf-8")  # BOM：Excel 不亂碼
        log.warning("清空前已自動備份至 %s", path.name,
                    extra={"stage": "Analytics"})
    except Exception as exc:
        log.error("清空前備份失敗：%s", exc, extra={"stage": "Analytics"})


def _purge_expired():
    """清除超過保留天數的紀錄；ANALYTICS_RETENTION_DAYS=0 表示永久保留。"""
    days = config.ANALYTICS_RETENTION_DAYS
    if days <= 0:
        return
    cutoff = (_now() - timedelta(days=days)).isoformat(timespec="seconds")
    try:
        with _lock, _db() as conn:
            cur = conn.execute(_q("DELETE FROM turns WHERE ts<?"), (cutoff,))
            if cur.rowcount and cur.rowcount > 0:
                log.info("清除逾期對話紀錄 %d 筆（保留 %d 天）",
                         cur.rowcount, days, extra={"stage": "Analytics"})
    except Exception:
        pass


# ── 學員行為分析 ────────────────────────────────────────────
# 維運關心的五件事：問幾次、什麼時候問、多少導人工／被解決、
# 問幾題才達到目的、問哪一類。這些都要「以對話（session）為單位」
# 而非以單筆問答為單位才有意義，故獨立一支統計。

_TEST_PREFIX = ("batch-", "restored-", "tz-verify", "cloud-verify", "eval-")
_WEEKDAY = ("一", "二", "三", "四", "五", "六", "日")


def _is_test_session(sid: str) -> bool:
    """批次測試與驗證用的 session，與真人對話分開統計。"""
    return str(sid or "").startswith(_TEST_PREFIX)


def _bucket(n: int) -> str:
    if n <= 1:
        return "1 題"
    if n == 2:
        return "2 題"
    if n <= 5:
        return "3-5 題"
    if n <= 10:
        return "6-10 題"
    return "11 題以上"


_BUCKETS = ("1 題", "2 題", "3-5 題", "6-10 題", "11 題以上")


def _norm_topic(name: str) -> str:
    """主題名去除標點後比對，避免「出缺勤補課與證書」與「出缺勤、補課與證書」
    這種同義寫法在分類統計裡被拆成兩筆。"""
    return re.sub(r"[、，,\s／/]", "", str(name or ""))


def _faq_topic_map() -> dict:
    """faq_id → 主題中文名；FAQ 檔讀不到時回空字典，統計改記為未分類。"""
    try:
        from .retrieval import load_faq
        entries = load_faq()
    except Exception:
        return {}
    # 同一主題有多種寫法時，取出現次數最多的那個當顯示名稱
    canon: dict[str, dict] = {}
    for e in entries:
        raw = e.topic_ch or "未分類"
        c = canon.setdefault(_norm_topic(raw), {})
        c[raw] = c.get(raw, 0) + 1
    label = {k: max(v, key=v.get) for k, v in canon.items()}
    return {e.faq_id: label[_norm_topic(e.topic_ch or "未分類")] for e in entries}


def insights(days: int = 7, scope: str = "all") -> dict:
    """學員行為分析。scope: all / real（僅真人）/ test（僅批次測試）。"""
    if not init():
        return {"enabled": False}
    since = (_now() - timedelta(days=days)).isoformat(timespec="seconds")
    with _lock, _db() as conn:
        rows = [dict(r) for r in conn.execute(
            _q("SELECT session_id, ts, status, faq_ids, feedback"
               " FROM turns WHERE ts>=? ORDER BY id"), (since,)).fetchall()]

    n_test = sum(1 for r in rows if _is_test_session(r["session_id"]))
    if scope == "real":
        rows = [r for r in rows if not _is_test_session(r["session_id"])]
    elif scope == "test":
        rows = [r for r in rows if _is_test_session(r["session_id"])]

    # ── 分組 ────────────────────────────────────────────
    sessions: dict[str, list] = {}
    for r in rows:
        sessions.setdefault(r["session_id"], []).append(r)

    by_hour = [0] * 24
    by_weekday = [0] * 7
    status_count: dict[str, int] = {}
    up = down = 0
    topics: dict[str, dict] = {}
    topic_map = _faq_topic_map()

    for r in rows:
        st = r["status"] or "UNKNOWN"
        status_count[st] = status_count.get(st, 0) + 1
        if r["feedback"] == 1:
            up += 1
        elif r["feedback"] == -1:
            down += 1
        ts = str(r["ts"] or "")
        try:
            dt = datetime.fromisoformat(ts)
            by_hour[dt.hour] += 1
            by_weekday[dt.weekday()] += 1
        except ValueError:
            pass
        # 分類：以命中的第一個 FAQ 主題為準；沒命中則歸「題庫查無」
        ids = []
        try:
            ids = json.loads(r["faq_ids"] or "[]")
        except (TypeError, ValueError):
            ids = []
        name = topic_map.get(ids[0], "其他") if ids else "題庫查無"
        t = topics.setdefault(name, {"topic": name, "count": 0,
                                     "answered": 0, "no_match": 0})
        t["count"] += 1
        if st == "ANSWERED":
            t["answered"] += 1
        elif st == "NO_MATCH":
            t["no_match"] += 1

    # ── 以對話為單位的結果判定 ────────────────────────────
    resolved = escalated = incomplete = rejected = 0
    turns_to_answer: list[int] = []
    per_session_turns: list[int] = []
    for turns in sessions.values():
        sts = [t["status"] for t in turns]
        per_session_turns.append(len(turns))
        if "ANSWERED" in sts:
            resolved += 1
            turns_to_answer.append(sts.index("ANSWERED") + 1)
        elif "NO_MATCH" in sts:
            escalated += 1
        elif "REJECTED" in sts:
            rejected += 1
        else:
            incomplete += 1

    n_sess = len(sessions) or 1
    dist: dict[str, int] = {b: 0 for b in _BUCKETS}
    for n in per_session_turns:
        dist[_bucket(n)] += 1
    eff: dict[str, int] = {b: 0 for b in _BUCKETS}
    for n in turns_to_answer:
        eff[_bucket(n)] += 1

    def _median(xs: list[int]) -> float:
        if not xs:
            return 0
        s = sorted(xs)
        m = len(s) // 2
        return s[m] if len(s) % 2 else (s[m - 1] + s[m]) / 2

    def _pct(n: int) -> float:
        return round(n / n_sess * 100, 1)

    return {
        "enabled": True, "days": days, "scope": scope,
        "test_turns_in_range": n_test,
        # 1 學員問幾次
        "ask_count": {
            "sessions": len(sessions), "turns": len(rows),
            "avg_per_session": round(len(rows) / n_sess, 2),
            "median_per_session": _median(per_session_turns),
            "distribution": [{"label": b, "count": dist[b]} for b in _BUCKETS],
        },
        # 2 什麼時候問
        "timing": {
            "by_hour": [{"hour": h, "count": c} for h, c in enumerate(by_hour)],
            "by_weekday": [{"day": _WEEKDAY[i], "count": c}
                           for i, c in enumerate(by_weekday)],
            "peak_hour": by_hour.index(max(by_hour)) if any(by_hour) else None,
        },
        # 3 導人工／被解決
        "resolution": {
            "by_status": status_count,
            "session": {"resolved": resolved, "escalated": escalated,
                        "incomplete": incomplete, "rejected": rejected},
            "resolved_rate": _pct(resolved),
            "escalated_rate": _pct(escalated),
            "incomplete_rate": _pct(incomplete),
            "feedback_up": up, "feedback_down": down,
        },
        # 4 問幾題才達到目的
        "effort": {
            "resolved_sessions": len(turns_to_answer),
            "avg": round(sum(turns_to_answer) / len(turns_to_answer), 2)
                   if turns_to_answer else 0,
            "median": _median(turns_to_answer),
            "distribution": [{"label": b, "count": eff[b]} for b in _BUCKETS],
        },
        # 5 問哪一類
        "categories": sorted(topics.values(), key=lambda x: -x["count"]),
    }
