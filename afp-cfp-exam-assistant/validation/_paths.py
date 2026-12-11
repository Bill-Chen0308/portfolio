# -*- coding: utf-8 -*-
"""共用路徑設定（公開版新增）。

原始腳本把知識庫路徑寫死在程式裡；公開版改成：
  - 預設讀 sample_data/sample_kb.sqlite（合成樣本，見 sample_data/build_sample_db.py）
  - 設定環境變數 EXAM_KB_DB 可改指向任何同結構的 knowledge.sqlite
  - 所有輸出寫到 out/，不寫回資料來源
資料庫一律以唯讀模式開啟：驗證工具不應修改被驗證的資料。
"""
import os
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_DIR = ROOT / "sample_data"
OUT_DIR = ROOT / "out"


def kb_db() -> Path:
    return Path(os.environ.get("EXAM_KB_DB", SAMPLE_DIR / "sample_kb.sqlite"))


def connect() -> sqlite3.Connection:
    path = kb_db()
    if not path.exists():
        sys.exit(f"找不到知識庫 {path}；請先執行 python sample_data/build_sample_db.py")
    con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def sample(name: str) -> Path:
    return SAMPLE_DIR / name


def out(name: str) -> Path:
    OUT_DIR.mkdir(exist_ok=True)
    return OUT_DIR / name
