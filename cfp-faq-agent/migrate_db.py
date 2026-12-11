# -*- coding: utf-8 -*-
"""
migrate_db.py — 把本機 SQLite 的對話紀錄搬到 PostgreSQL

用途：改用雲端資料庫時，把先前累積在本機的紀錄一併帶過去，歷史不中斷。

執行（需先在 .env 設好 DATABASE_URL）：
    python migrate_db.py              # 預覽要搬幾筆
    python migrate_db.py --confirm    # 實際執行

特性：
  - 以「時間＋對話視窗＋提問」判斷重複，重跑不會產生重複資料
  - 只讀取本機 SQLite，不會刪除任何東西
"""
import sqlite3
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from agent import analytics, config

COLUMNS = ("ts", "session_id", "request_id", "user_message", "reply",
           "status", "route", "faq_ids", "top_score", "latency_ms",
           "clarifying", "feedback")


def read_sqlite(path: Path) -> list[dict]:
    if not path.exists():
        return []
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            f"SELECT {', '.join(COLUMNS)} FROM turns ORDER BY id").fetchall()
        return [dict(r) for r in rows]
    except sqlite3.Error as exc:
        print(f"讀取本機資料庫失敗：{exc}")
        return []
    finally:
        conn.close()


def main() -> int:
    if not analytics.IS_POSTGRES:
        print("尚未設定 DATABASE_URL（或不是 PostgreSQL 連線字串）。")
        print("請先在 .env 加入：DATABASE_URL=postgresql://...")
        return 1

    src = Path(config.ANALYTICS_DB_PATH)
    rows = read_sqlite(src)
    if not rows:
        print(f"本機資料庫沒有紀錄可搬：{src}")
        return 0

    host = config.DATABASE_URL.split("@")[-1].split("/")[0]
    print(f"來源：{src.name}（{len(rows)} 筆）")
    print(f"目標：PostgreSQL @ {host}")

    if "--confirm" not in sys.argv:
        print("\n這是預覽。確認無誤請執行：python migrate_db.py --confirm")
        return 0

    if not analytics.init():
        print("目標資料庫連線失敗，請先執行 python check_db.py 檢查。")
        return 1

    inserted = skipped = 0
    with analytics._lock, analytics._db() as conn:
        for r in rows:
            dup = conn.execute(
                analytics._q("SELECT 1 FROM turns WHERE ts=? AND session_id=?"
                             " AND user_message=? LIMIT 1"),
                (r["ts"], r["session_id"], r["user_message"])).fetchone()
            if dup:
                skipped += 1
                continue
            conn.execute(
                analytics._q(
                    f"INSERT INTO turns ({', '.join(COLUMNS)})"
                    f" VALUES ({', '.join('?' * len(COLUMNS))})"),
                tuple(r[c] for c in COLUMNS))
            inserted += 1

    print(f"\n搬移完成：新增 {inserted} 筆" +
          (f"，略過 {skipped} 筆重複" if skipped else ""))
    total = analytics.summary(days=3650).get("total", "?")
    print(f"雲端資料庫現有 {total} 筆紀錄。")
    print("本機 SQLite 檔案未更動，仍保留一份。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
