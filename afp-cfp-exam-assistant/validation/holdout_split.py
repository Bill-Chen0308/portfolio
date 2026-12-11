# -*- coding: utf-8 -*-
"""Skill 方法卡的資料準備：先切留存題，再輸出訓練題。

方法論（依架構文件的 Skill 驗收方式）：
  1. 每個 method 先切出 HOLDOUT_N 題留存題，不進歸納（依 question_id 排序後等距取樣，可重現）
  2. 歸納 Skill 只看訓練題（每 method 最多 TRAIN_MAX 題）
  3. 已知誤分類題目列入排除清單——不修改資料庫，只在歸納與驗收時排除
接著用 holdout_blind.py 出盲測卷、holdout_reveal.py 揭曉並算一致率。

公開版改動：目標 method 與排除清單改為合成樣本的代碼；
HOLDOUT_N／TRAIN_MAX 可用環境變數調整；輸出到 out/。
"""
import io
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

con = _paths.connect()

TARGETS = {
    "D03": "退休生活需求與準備缺口",
    "F04": "遺產淨額與稅額估算",
    "B04": "保險利益與契約效力",
}
# 歸納時人工確認的誤分類題；不改資料庫，只在歸納與驗收時排除
EXCLUDE = {
    "s_f05": "示例：答案只存在於函釋的課稅範圍題，與 F04 的稅額計算性質不同",
}
HOLDOUT_N = int(os.environ.get("EXAM_HOLDOUT_N", 5))
TRAIN_MAX = int(os.environ.get("EXAM_TRAIN_MAX", 15))

split = {}
for mid, name in TARGETS.items():
    rows = [dict(r) for r in con.execute(
        "SELECT * FROM questions WHERE type_id=? ORDER BY question_id", (mid,))]
    rows = [r for r in rows
            if (r["explanation"] or "").strip() and r["question_id"] not in EXCLUDE]
    step = max(1, len(rows) // HOLDOUT_N)
    hold_idx = {min(i * step, len(rows) - 1) for i in range(HOLDOUT_N)}
    holdout = [rows[i] for i in sorted(hold_idx)]
    train = [r for i, r in enumerate(rows) if i not in hold_idx][:TRAIN_MAX]
    split[mid] = dict(name=name, total=len(rows),
                      train=[r["question_id"] for r in train],
                      holdout=[r["question_id"] for r in holdout])
    print(f"{mid} {name}：可用 {len(rows)} 題 → 訓練 {len(train)}、留存 {len(holdout)}")

split["_excluded"] = EXCLUDE
json.dump(split, io.open(_paths.out("skill_split.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)

out = io.open(_paths.out("skill_train.txt"), "w", encoding="utf-8")
for mid in TARGETS:
    info = split[mid]
    out.write("=" * 78 + f"\nmethod {mid}　{info['name']}　訓練題 {len(info['train'])} 題\n"
              + "=" * 78 + "\n")
    for qid in info["train"]:
        q = dict(con.execute("SELECT * FROM questions WHERE question_id=?",
                             (qid,)).fetchone())
        md = json.loads(q["metadata_json"])
        sq = md.get("source_question") or {}
        out.write(f"\n── {q['document_title']} 第{q['number']}題　[{qid}]\n")
        out.write(f"【題幹】{(q['stem'] or '').strip()[:420]}\n")
        opts = sq.get("options") or []
        if opts:
            out.write("【選項】" + "　".join(
                f"{o.get('label')}{(o.get('text') or '').strip()[:38]}" for o in opts) + "\n")
        out.write(f"【答案】{sq.get('answer')}\n")
        out.write(f"【解析】{(q['explanation'] or '').strip()[:700]}\n")
        lb = md.get("legal_basis") or []
        if lb:
            out.write("【法源】" + "；".join(
                f"{x.get('source')}{x.get('article')}" for x in lb[:4]) + "\n")
out.close()
print(f"\n訓練題 {sum(len(split[m]['train']) for m in TARGETS)} 題 → out/skill_train.txt")
print(f"排除誤分類 {len(EXCLUDE)} 題（不修改資料庫）")
