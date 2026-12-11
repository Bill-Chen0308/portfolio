# -*- coding: utf-8 -*-
"""輸出留存題的「盲測版」：只有題幹與選項，不含答案與解析。

依架構文件的 Skill 驗收方式：
  拿 Skill 去解留存題 → 比對答案與步驟 → 一致率達門檻才上線
盲測是為了讓一致率有意義；揭曉用 holdout_reveal.py。
公開版改動：讀 out/skill_split.json，輸出到 out/holdout_blind.txt。
"""
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

con = _paths.connect()
split = json.load(io.open(_paths.out("skill_split.json"), encoding="utf-8"))

out = io.open(_paths.out("holdout_blind.txt"), "w", encoding="utf-8")
out.write("留存題盲測卷　—　只有題幹與選項，答案與解析未附\n")
out.write("作答方式：套用對應的 Skill 方法卡，寫下選項與判斷步驟\n")
n = 0
for mid, info in [(k, v) for k, v in split.items() if not k.startswith("_")]:
    out.write("\n" + "=" * 76 + "\n")
    out.write(f"method {mid}　{info['name']}　留存題 {len(info['holdout'])} 題\n")
    out.write("=" * 76 + "\n")
    for qid in info["holdout"]:
        q = dict(con.execute("SELECT * FROM questions WHERE question_id=?",
                             (qid,)).fetchone())
        md = json.loads(q["metadata_json"])
        sq = md.get("source_question") or {}
        n += 1
        out.write(f"\n【{n}】{q['document_title']} 第{q['number']}題　[{qid}]\n")
        out.write(f"題幹：{(q['stem'] or '').strip()}\n")
        for o in (sq.get("options") or []):
            out.write(f"   {o.get('label')} {(o.get('text') or '').strip()}\n")
        # 案例題需要背景事實才能作答，標註出來
        if md.get("case_id"):
            out.write("   （本題屬案例題，需案例背景事實）\n")
out.close()
print(f"盲測卷已輸出 out/holdout_blind.txt（{n} 題）")
print("答案與解析未包含在內")
