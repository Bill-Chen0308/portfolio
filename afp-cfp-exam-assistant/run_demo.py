# -*- coding: utf-8 -*-
"""一鍵示範：建立合成樣本知識庫，依序跑完所有驗證腳本（公開版新增）。

用法：python run_demo.py
全部只用 Python 標準函式庫；輸出寫到 out/。
"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 合成樣本只有 28 題，k 與留存題數用較小的值（原始量測：k=8、每 method 留存 5 題）
ENV = dict(os.environ, PYTHONIOENCODING="utf-8",
           EXAM_K="3", EXAM_HOLDOUT_N="2", EXAM_TRAIN_MAX="6")

STEPS = [
    ("建立合成樣本知識庫", "sample_data/build_sample_db.py"),
    ("內容層：8 項分批檢查（C1–C8）", "validation/validate_batches.py"),
    ("內容層：上標遺失自驗證掃描", "validation/scan_superscript.py"),
    ("答案層 v1：標籤／自稱答案／結論值／選項重複", "validation/verify_answers.py"),
    ("答案層 v2：結論值命中哪個選項", "validation/verify_answer_hit.py"),
    ("答案層：區間型選項", "validation/verify_range.py"),
    ("答案層：可驗證涵蓋度", "validation/coverage.py"),
    ("AI 列出的算式逐筆重算", "validation/verify_ai_calcs.py"),
    ("內容閘門（含基準線）", "validation/validate_content.py"),
    ("設計缺口 A：題目層比對＋OCR 雜訊模擬", "validation/sim_question_match.py"),
    ("設計缺口 B／C：Skill 路由信心訊號與函釋語料", "validation/sim_skill_routing.py"),
    ("Skill 驗收：切留存題", "validation/holdout_split.py"),
    ("Skill 驗收：輸出盲測卷", "validation/holdout_blind.py"),
    ("Skill 驗收：揭曉與一致率", "validation/holdout_reveal.py"),
    ("計算層獨立測試（需原始模組，否則略過）", "validation/test_calc_models.py"),
    ("答案引擎獨立測試（需原始模組，否則略過）", "validation/test_answer_engine.py"),
]

failed = []
for title, script in STEPS:
    print(f"\n{'━' * 72}\n▶ {title}　({script})\n{'━' * 72}", flush=True)
    r = subprocess.run([sys.executable, str(ROOT / script)], cwd=ROOT, env=ENV)
    if r.returncode != 0:
        failed.append(script)

print("\n" + "=" * 72)
print("全部完成" if not failed else f"有 {len(failed)} 支回傳非 0：{failed}")
print("輸出檔在 out/")
sys.exit(1 if failed else 0)
