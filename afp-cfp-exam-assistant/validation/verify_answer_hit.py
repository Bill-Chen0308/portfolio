# -*- coding: utf-8 -*-
"""答案層驗證 v2：數值命中比對。

核心判準：把「解析算出的結論值」拿去比對四個選項，
若它明確命中某一個選項、而那個不是公布答案 → 真實衝突。

已處理的表示法差異（避免誤判）：
  正負號慣例（財務計算機 PMT/PV 輸出負值）、百分比 vs 小數、萬／億、
  全形與 en-dash 負號、計數題（「N 項」）、區間型選項（「X 元以上」）。
區間型選項另由 verify_range.py 處理；coverage.py 統計哪些題可被驗證。
公開版改動：知識庫路徑改由 _paths 提供；主流程包進 main()，
供 verify_range.py／coverage.py 匯入共用函式時不會重跑；輸出到 out/。
"""
import io
import json
import re
import sys
from pathlib import Path
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402

con = _paths.connect()

CIRCLED = {"①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5",
           "⑴": "1", "⑵": "2", "⑶": "3", "⑷": "4", "⑸": "5",
           "❶": "1", "❷": "2", "❸": "3", "❹": "4"}
FW = str.maketrans({"，": ",", "．": ".", "－": "-", "\u2212": "-",
                    "\u2013": "-", "\u2014": "-", "％": "%", "　": " "})


def norm_label(x):
    if x is None:
        return None
    s = str(x).strip()
    s = re.sub(r"^(正確答案|答案|Ans)\s*[:：]?\s*", "", s)
    for k, v in CIRCLED.items():
        s = s.replace(k, v)
    m = re.search(r"[（(]?\s*([1-5A-Da-d])\s*[）)]?", s)
    return m.group(1).upper() if m else None


NUM = re.compile(r"(-?[\d,]+(?:\.\d+)?)\s*(億|萬|千)?\s*(%)?")
SC = {"億": 1e8, "萬": 1e4, "千": 1e3, None: 1.0}
# 計數題／區間題不做數值命中比對
COUNTING = re.compile(r"^\s*[\d一二三四五六七八九十]+\s*項\s*$")
RANGEY = re.compile(r"以上|以下|至|~|～|之間")


def nums(text):
    out = []
    for m in NUM.finditer((text or "").translate(FW)):
        try:
            v = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        v *= SC.get(m.group(2), 1.0)
        out.append((v, bool(m.group(3))))      # (值, 是否帶 %)
    return out


def opt_value(text):
    """選項若是單一數值型，回傳 (值, 是否百分比)；計數／區間／敘述型回 None。"""
    t = (text or "").strip()
    if not t or COUNTING.match(t) or RANGEY.search(t):
        return None
    vs = nums(t)
    if len(vs) != 1:
        return None
    rest = re.sub(r"[\d,.\s億萬千元%年月期個人倍口張件歲約為是的新臺台幣NTD$:：，,、。"
                  r"()（）+-]", "", t.translate(FW))
    return vs[0] if len(rest) <= 1 else None


def final_values(expl):
    """解析的結論候選值：最後 3 個出現在 ＝ 之後的數值。"""
    if not expl:
        return []
    segs = re.split(r"[＝=]", expl.translate(FW))
    out = []
    for seg in reversed(segs[1:]):
        for v, pct in nums(seg[:40]):
            out.append((v, pct))
        if len(out) >= 3:
            break
    return out[:3]


def same(a, b):
    """容許 2% 誤差，並自動吸收正負號、百分比/小數、萬元單位的表示差異。"""
    if not b:
        return False
    for x in (a, abs(a)):
        for y in (x, x * 100, x / 100, x * 1e4, x / 1e4):
            if abs(y - b) <= abs(b) * 0.02:
                return True
    return False


def main():
    rows, stat = [], Counter()
    checked = 0
    for q in con.execute("SELECT * FROM questions"):
        md = json.loads(q["metadata_json"] or "{}")
        sq = md.get("source_question") or {}
        opts = sq.get("options") or []
        ans = norm_label(sq.get("answer"))
        expl = q["explanation"] or ""
        ovals = {norm_label(o.get("label")): opt_value(o.get("text")) for o in opts}
        otext = {norm_label(o.get("label")): (o.get("text") or "").strip() for o in opts}
        numeric = {k: v[0] for k, v in ovals.items() if k and v is not None}
        # 至少 3 個數值選項才做命中比對（確保是數值型題目）
        if len(numeric) < 3 or ans not in numeric:
            continue
        fins = final_values(expl)
        if not fins:
            continue
        checked += 1
        hits = sorted({k for k, ov in numeric.items()
                       for fv, _ in fins if same(fv, ov)})
        if not hits:
            continue                       # 沒命中任何選項：結論值可能不是最終答案，不下判斷
        if ans in hits:
            continue                       # 命中公布答案 → 一致
        if len(hits) == 1:
            h = hits[0]
            rows.append(dict(qid=q["question_id"], doc=q["document_title"],
                             num=q["number"], cat=q["category_id"],
                             code="解析算出的值指向別的選項",
                             ans=ans, ans_text=otext[ans], hit=h, hit_text=otext[h],
                             fins=[f"{v:,.4g}" for v, _ in fins],
                             stem=(q["stem"] or "")[:200],
                             expl=expl[:600]))
            stat["conflict"] += 1

    json.dump(rows, io.open(_paths.out("answer_check_v2.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(f"可做數值命中比對的題目：{checked} 題")
    print(f"解析結論值指向非公布答案：{stat['conflict']} 題")
    for r in rows:
        print(f"  {r['doc']} 第{r['num']}題：公布 {r['ans']}「{r['ans_text'][:22]}」"
              f" ← 解析指向 {r['hit']}「{r['hit_text'][:22]}」")


if __name__ == "__main__":
    main()
