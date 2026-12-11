# -*- coding: utf-8 -*-
"""設計缺口 A（第五版）：入口 A 如何取得 case_id —— 換一個問法。

前四版都在問「怎麼從題幹認出是哪個案例」，最好 66.2%，不足以靜默使用。
但入口 A 的真實情境是「學員拍一張**題庫裡本來就有的題目**」。
那麼該做的不是案例比對，而是**題目比對**——
認出是第幾題，case_id 就跟著 question_id 來了，和入口 B 走同一條路。

本版量測題目層近似比對的可靠度，並模擬 OCR 雜訊：
  乾淨題幹、刪字 10%、換字 10%、只拍到前 60%／後 60%

公開版改動：知識庫路徑改由 _paths 提供，結果輸出到 out/。
"""
import collections
import io
import json
import math
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402
con = _paths.connect()
random.seed(20261023)

N = 4


def grams(t):
    t = re.sub(r"[^一-鿿A-Za-z0-9]", "", t or "")
    return [t[i:i + N] for i in range(len(t) - N + 1)]


rows = [dict(r) for r in con.execute(
    "SELECT question_id, document_title, number, stem, metadata_json "
    "FROM questions")]
docs = {r["question_id"]: r["stem"] or "" for r in rows}
label = {r["question_id"]: f"{r['document_title']} 第{r['number']}題"
         for r in rows}
case_of = {r["question_id"]: (json.loads(r["metadata_json"]) or {}).get("case_id")
           for r in rows}

df = collections.Counter()
for qid, s in docs.items():
    for g in set(grams(s)):
        df[g] += 1
ND = len(docs)
idf = {g: math.log(ND / v) + 1.0 for g, v in df.items()}

# 倒排索引
inv = collections.defaultdict(list)
vecs = {}
for qid, s in docs.items():
    tf = collections.Counter(grams(s))
    v = {g: (1 + math.log(n)) * idf[g] for g, n in tf.items()}
    nm = math.sqrt(sum(x * x for x in v.values())) or 1.0
    v = {g: x / nm for g, x in v.items()}
    vecs[qid] = v
    for g in v:
        inv[g].append(qid)


def search(text):
    tf = collections.Counter(grams(text))
    qv = {}
    for g, n in tf.items():
        w = idf.get(g)
        if w is None:
            continue
        qv[g] = (1 + math.log(n)) * w
    nm = math.sqrt(sum(x * x for x in qv.values())) or 1.0
    qv = {g: x / nm for g, x in qv.items()}
    acc = collections.defaultdict(float)
    for g, x in qv.items():
        for qid in inv.get(g, ()):
            acc[qid] += x * vecs[qid].get(g, 0.0)
    best = sorted(acc.items(), key=lambda kv: -kv[1])[:3]
    return best


def drop(s, p):
    return "".join(c for c in s if random.random() > p)


def swap(s, p):
    pool = "日月水火木金土一二三四五六七八九十的了是在有和與及或為之其"
    return "".join(random.choice(pool) if random.random() < p else c for c in s)


def head(s, f):
    return s[:max(8, int(len(s) * f))]


def tail(s, f):
    return s[-max(8, int(len(s) * f)):]


VARIANTS = [("乾淨題幹", lambda s: s),
            ("刪字 10%", lambda s: drop(s, 0.10)),
            ("換字 10%", lambda s: swap(s, 0.10)),
            ("刪字 20%", lambda s: drop(s, 0.20)),
            ("只拍到前 60%", lambda s: head(s, 0.6)),
            ("只拍到後 60%", lambda s: tail(s, 0.6))]

sample = [r["question_id"] for r in rows]
print(f"題目層近似比對：{len(sample)} 題全測，索引 {ND} 題，字元 {N}-gram TF-IDF\n")
print(f"{'情境':<14}{'題目 top-1':>11}{'case_id 正確':>13}{'top1分數中位數':>15}"
      f"{'分數≥0.6通過率':>15}{'通過者正確率':>13}")

results = {}
for name, fn in VARIANTS:
    ok = okc = 0
    scores, gated_ok, gated_n = [], 0, 0
    for qid in sample:
        text = fn(docs[qid])
        best = search(text)
        if not best:
            scores.append(0.0)
            continue
        top, sc = best[0]
        scores.append(sc)
        ok += (top == qid)
        okc += (case_of.get(top) == case_of.get(qid))
        if sc >= 0.6:
            gated_n += 1
            gated_ok += (top == qid)
    scores.sort()
    med = scores[len(scores) // 2]
    results[name] = dict(top1=ok, case_ok=okc, median=round(med, 3),
                         gated=gated_n, gated_ok=gated_ok)
    print(f"{name:<14}{ok/len(sample)*100:>10.1f}%{okc/len(sample)*100:>12.1f}%"
          f"{med:>15.3f}{gated_n/len(sample)*100:>14.1f}%"
          f"{(gated_ok/gated_n*100 if gated_n else 0):>12.1f}%")

print("\n門檻掃描（乾淨題幹 vs 刪字 20%，看分數門檻能不能分開「認得出」與「認不出」）")
for name, fn in [("乾淨題幹", lambda s: s), ("刪字 20%", lambda s: drop(s, 0.20))]:
    print(f"\n  {name}")
    print(f"  {'門檻':>6}{'通過率':>9}{'通過者題目正確率':>18}")
    pairs = []
    for qid in sample:
        best = search(fn(docs[qid]))
        if best:
            pairs.append((best[0][1], best[0][0] == qid))
        else:
            pairs.append((0.0, False))
    for th in (0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
        p = [v for v in pairs if v[0] >= th]
        acc = (sum(1 for _, o in p if o) / len(p) * 100) if p else 0.0
        print(f"  {th:>6.1f}{len(p)/len(pairs)*100:>8.1f}%{acc:>17.1f}%")

# 不在題庫裡的題目會怎樣？用「把題幹換掉一半的字」當 OOV 代理
print("\n不在題庫的題目（以換字 50% 代理）落在哪個分數帶：")
oov = []
for qid in sample[:300]:
    best = search(swap(docs[qid], 0.5))
    oov.append(best[0][1] if best else 0.0)
oov.sort()
print(f"  中位數 {oov[len(oov)//2]:.3f}　"
      f"90 百分位 {oov[int(len(oov)*0.9)]:.3f}　最大 {oov[-1]:.3f}")

json.dump(results, io.open(_paths.out("sim_question_match.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print("\n結果 → out/sim_question_match.json")
