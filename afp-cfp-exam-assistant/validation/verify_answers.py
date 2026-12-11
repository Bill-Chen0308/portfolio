# -*- coding: utf-8 -*-
"""答案層驗證 v1：比對「解析算出的數值」與「公布答案選項的數值」。

V1 答案標籤必須存在於選項中
V2 解析自稱的答案（正確答案：(N)）必須與公布答案一致
V3 解析算出的最終數值 必須與公布答案選項的數值一致   ← 核心
V4 選項是否有重複文字／空白
所有標記皆逐筆人工覆核後才採認。
公開版改動：知識庫路徑改由 _paths 提供，輸出到 out/answer_check_v1.json。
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

# ── 標籤正規化：①⑴(1)１ → "1" ──────────────────────────────
CIRCLED = {"①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5",
           "⑴": "1", "⑵": "2", "⑶": "3", "⑷": "4", "⑸": "5",
           "❶": "1", "❷": "2", "❸": "3", "❹": "4",
           "Ａ": "A", "Ｂ": "B", "Ｃ": "C", "Ｄ": "D"}


def norm_label(x):
    if x is None:
        return None
    s = str(x).strip()
    s = re.sub(r"^(正確答案|答案|Ans)\s*[:：]?\s*", "", s)
    for k, v in CIRCLED.items():
        s = s.replace(k, v)
    m = re.search(r"[（(]?\s*([1-5A-Da-d])\s*[）)]?", s)
    return m.group(1).upper() if m else (s or None)


# ── 數值擷取（含萬／億換算） ────────────────────────────────
NUM = re.compile(r"(-?[\d,，]+(?:\.\d+)?)\s*(億|萬|千)?")
FW = str.maketrans({"，": ",", "．": ".", "－": "-", "\u2212": "-"})
SC = {"億": 1e8, "萬": 1e4, "千": 1e3, None: 1.0, "": 1.0}


def values(text):
    """回傳 text 中所有 (數值, 原始片段)，已依萬／億換算成基本單位。"""
    out = []
    for m in NUM.finditer((text or "").translate(FW)):
        raw = m.group(1).replace(",", "")
        try:
            v = float(raw)
        except ValueError:
            continue
        out.append((v * SC.get(m.group(2), 1.0), m.group(0).strip()))
    return out


def sole_value(text):
    """選項若是『單一數值＋單位』型，回傳該數值；否則 None。"""
    t = (text or "").strip()
    if not t:
        return None
    vs = values(t)
    if len(vs) != 1:
        return None
    # 去掉數字、單位、修飾詞後若幾乎沒剩字，才視為純數值選項
    rest = re.sub(r"[\d,，.\s億萬千元％%年月期個人倍口張件歲約為是的以上下左右"
                  r"新臺台幣NTD$：:，,、。()（）~～－-]", "", t)
    return vs[0][0] if len(rest) <= 1 else None


DECL = re.compile(r"(?:正確答案|答案)\s*[:：]\s*([^\s，。\n]{1,8})")


def final_value(expl):
    """解析的『結論數值』：取最後一個出現在 ＝ 之後的數值。"""
    if not expl:
        return None
    segs = re.split(r"[＝=]", expl.translate(FW))
    for seg in reversed(segs[1:]):
        vs = values(seg[:40])
        if vs:
            return vs[0][0]
    return None


rows = []
stat = Counter()
for q in con.execute("SELECT * FROM questions"):
    md = json.loads(q["metadata_json"] or "{}")
    sq = md.get("source_question") or {}
    opts = sq.get("options") or []
    ans_raw = sq.get("answer")
    ans = norm_label(ans_raw)
    expl = q["explanation"] or ""
    base = dict(qid=q["question_id"], doc=q["document_title"], num=q["number"],
                cat=q["category_id"], ans_raw=ans_raw, stem=(q["stem"] or "")[:160])
    labels = {norm_label(o.get("label")): (o.get("text") or "") for o in opts}

    # V1 ── 答案標籤是否存在於選項
    if ans is None:
        rows.append(dict(base, code="V1-答案缺漏", detail="source_question.answer 為空"))
        stat["V1"] += 1
    elif ans not in labels:
        rows.append(dict(base, code="V1-答案標籤不在選項中",
                         detail=f"answer={ans_raw!r}（正規化為 {ans}），"
                                f"選項只有 {sorted(k for k in labels if k)}"))
        stat["V1"] += 1

    # V2 ── 解析自稱的答案 vs 公布答案
    m = DECL.search(expl)
    if m and ans:
        d = norm_label(m.group(1))
        if d and d != ans:
            rows.append(dict(base, code="V2-解析與公布答案不一致",
                             detail=f"解析寫「{m.group(0)}」，但公布答案是 {ans_raw!r}"))
            stat["V2"] += 1

    # V3 ── 解析算出的值 vs 公布答案選項的值（核心）
    if ans in labels:
        opt_v = sole_value(labels[ans])
        if opt_v is not None and opt_v != 0:
            fin = final_value(expl)
            if fin is not None and fin != 0:
                # 兩側單位可能一為萬、一為元，接受倍率 1 或 10^4
                ratios = [abs(fin - opt_v) / abs(opt_v),
                          abs(fin * 1e4 - opt_v) / abs(opt_v),
                          abs(fin / 1e4 - opt_v) / abs(opt_v)]
                if min(ratios) > 0.02:        # 容許 2%（選項常寫「約」）
                    # 若解析任一數值命中選項值，視為只是結尾取數不準，不算錯
                    allv = [v for v, _ in values(expl)]
                    hit = any(min(abs(v - opt_v), abs(v * 1e4 - opt_v),
                                  abs(v / 1e4 - opt_v)) <= abs(opt_v) * 0.02
                              for v in allv)
                    if not hit:
                        rows.append(dict(
                            base, code="V3-解析結果與答案選項不符",
                            detail=f"公布答案 {ans_raw} =「{labels[ans].strip()[:40]}」"
                                   f"（{opt_v:,.4g}），解析結論值 {fin:,.4g}"))
                        stat["V3"] += 1

    # V4 ── 選項重複或空白
    texts = [(o.get("text") or "").strip() for o in opts]
    if any(not t for t in texts):
        rows.append(dict(base, code="V4-選項有空白", detail=f"{texts}"))
        stat["V4"] += 1
    dup = [t for t, n in Counter(texts).items() if t and n > 1]
    if dup:
        rows.append(dict(base, code="V4-選項重複", detail=f"重複：{dup}"))
        stat["V4"] += 1

json.dump(rows, io.open(_paths.out("answer_check_v1.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print("答案層驗證 v1")
for k in sorted(stat):
    print(f"  {k}: {stat[k]} 筆")
print(f"  合計標記 {len(rows)} 筆，涉及 {len({r['qid'] for r in rows})} 題")
