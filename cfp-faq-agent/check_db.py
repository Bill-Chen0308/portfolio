# -*- coding: utf-8 -*-
"""
check_db.py — 對話紀錄資料庫連線自檢

用途：設定 DATABASE_URL（PostgreSQL）後執行一次，確認每個操作都正常，
      再上線使用。會寫入幾筆測試資料，跑完自動清除。

執行：
    python check_db.py

檢查項目：連線 → 建表 → 寫入 → 讀取 → 評價更新 → 統計查詢 → 分頁查詢
          → CSV 匯出 → 清除測試資料
"""
import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from agent import analytics, config

OK, FAIL = "✅", "❌"
_TEST_SESSION = "__selfcheck__"


def main() -> int:
    backend = "PostgreSQL" if analytics.IS_POSTGRES else "SQLite"
    print("=" * 58)
    print(f"對話紀錄資料庫自檢　後端：{backend}")
    if analytics.IS_POSTGRES:
        # 只顯示主機名，不印出密碼
        host = config.DATABASE_URL.split("@")[-1].split("/")[0]
        print(f"　　主機：{host}")
    else:
        print(f"　　檔案：{config.ANALYTICS_DB_PATH}")
        print("　　⚠️ 本機 SQLite 模式。部署到雲端時若未設定 DATABASE_URL，")
        print("　　　 紀錄會在每次重新部署後消失。")
    keep = config.ANALYTICS_RETENTION_DAYS
    print(f"　　保留天數：{'永久保留' if keep <= 0 else f'{keep} 天'}")
    print("=" * 58)

    steps = []

    # 1. 連線與建表
    try:
        ready = analytics.init()
        steps.append((ready, "連線與建表", "" if ready else "init() 回傳 False"))
        if not ready:
            _report(steps)
            return 1
    except Exception as exc:
        steps.append((False, "連線與建表", str(exc)[:120]))
        _report(steps)
        return 1

    turn_id = None
    try:
        # 2. 寫入
        turn_id = analytics.record_turn(
            _TEST_SESSION, "selfcheck", "自檢用測試提問", "自檢用測試回覆",
            {"status": "ANSWERED", "route": "llm",
             "faq_ids": ["faq_001"], "top_score": 99.5}, 123.4, False)
        steps.append((turn_id is not None, "寫入紀錄",
                      f"turn_id={turn_id}" if turn_id else "回傳 None"))

        # 3. 讀取
        rows = analytics.list_turns(limit=5, session_id=_TEST_SESSION)
        found = any(r["id"] == turn_id for r in rows["rows"])
        steps.append((found, "讀取紀錄", f"查到 {rows['total']} 筆"))

        # 4. 評價：他人不可改、本人可改
        rejected = analytics.set_feedback(turn_id, -1, "someone-else") is False
        accepted = analytics.set_feedback(turn_id, 1, _TEST_SESSION) is True
        steps.append((rejected and accepted, "評價更新與歸屬驗證",
                      f"拒絕他人={rejected} 接受本人={accepted}"))

        # 5. 統計
        s = analytics.summary(days=1)
        ok = s.get("enabled") and s.get("total", 0) >= 1
        steps.append((bool(ok), "統計查詢",
                      f"近 1 天 {s.get('total')} 筆，好評 {s.get('feedback_up')}"))

        # 6. 待改進清單（寫一筆 NO_MATCH 再查）
        analytics.record_turn(_TEST_SESSION, "selfcheck", "自檢用查無問題",
                              "查無資料", {"status": "NO_MATCH", "route": "llm",
                                          "faq_ids": [], "top_score": None},
                              50.0, False)
        gaps = analytics.summary(days=1).get("knowledge_gaps", [])
        hit = any("自檢用查無問題" in g["user_message"] for g in gaps)
        steps.append((hit, "待改進清單彙整", f"{len(gaps)} 項"))

        # 7. CSV 匯出
        csv_text = analytics.export_csv()
        steps.append((csv_text.count("\n") >= 2, "CSV 匯出",
                      f"{max(0, len(csv_text.splitlines()) - 1)} 筆資料列"))
    except Exception as exc:
        steps.append((False, "操作測試", f"{type(exc).__name__}: {str(exc)[:110]}"))

    # 8. 清除自檢資料（只刪自檢 session，不動真實紀錄）
    try:
        removed = _purge_selfcheck()
        steps.append((True, "清除自檢資料", f"刪除 {removed} 筆"))
    except Exception as exc:
        steps.append((False, "清除自檢資料", str(exc)[:110]))

    return _report(steps)


def _purge_selfcheck() -> int:
    """刪除本腳本寫入的測試紀錄（保留其他真實資料）。"""
    with analytics._lock, analytics._db() as conn:
        cur = conn.execute(
            analytics._q("DELETE FROM turns WHERE session_id=?"),
            (_TEST_SESSION,))
        return cur.rowcount or 0


def _report(steps) -> int:
    print()
    failed = 0
    for ok, name, detail in steps:
        mark = OK if ok else FAIL
        print(f"{mark} {name}" + (f"　{detail}" if detail else ""))
        if not ok:
            failed += 1
    print("=" * 58)
    if failed:
        print(f"{FAIL} {failed} 項未通過，請檢查 DATABASE_URL 是否正確、"
              "資料庫是否允許連線。")
        return 1
    if analytics.IS_POSTGRES:
        print(f"{OK} 全部通過。對話紀錄已存入 PostgreSQL，"
              "重新部署不會遺失。")
    else:
        print(f"{OK} 全部通過（SQLite 本機模式）。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
