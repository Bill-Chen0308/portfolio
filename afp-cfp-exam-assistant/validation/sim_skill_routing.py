# -*- coding: utf-8 -*-
"""設計缺口 B（Skill 路由門檻）與 C（函釋語料）的量測。

缺口 B：架構的 ③ 用 top-k 的 method 多數決決定載入哪份 Skill，
       但沒定義「多數決不可信時怎麼辦」。本腳本實測多數決在不同
       method 題數下的可靠度，用來訂「信心條件」的門檻。

       ⚠ 重要限制：正式系統用的是 embedding ＋ pgvector，
       這裡用字元 4-gram TF-IDF 當**代理**（目前沒有向量庫可用）。
       絕對數值不可直接搬，但「method 題數 → 多數決可靠度」的
       趨勢與門檻形狀可以轉移。

缺口 C：量「答案只存在於函釋」的題有多少，以及 legal_basis 收不收。

公開版改動：知識庫路徑改由 _paths 提供；k 可用環境變數 EXAM_K 調整
（原始量測 k=8；合成樣本只有 28 題，示範時用較小的 k）；結果輸出到 out/。
"""
import collections
import io
import json
import math
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
import _paths                                                     # noqa: E402
con = _paths.connect()
rows = [dict(r) for r in con.execute("SELECT * FROM questions")]

# ═══════════════ 缺口 B：method 多數決可靠度 ═══════════════
N = 4


def grams(t):
    t = re.sub(r"[^一-鿿A-Za-z0-9]", "", t or "")
    return [t[i:i + N] for i in range(len(t) - N + 1)]


# 檢索用的文字：題幹（＋解析，模擬索引含解題知識）
text_of = {r["question_id"]: (r["stem"] or "") for r in rows}
meth = {r["question_id"]: r["type_id"] for r in rows}
size = collections.Counter(meth.values())

df = collections.Counter()
for qid, s in text_of.items():
    for g in set(grams(s)):
        df[g] += 1
ND = len(text_of)
idf = {g: math.log(ND / v) + 1.0 for g, v in df.items()}

inv = collections.defaultdict(list)
vecs = {}
for qid, s in text_of.items():
    tf = collections.Counter(grams(s))
    v = {g: (1 + math.log(n)) * idf[g] for g, n in tf.items()}
    nm = math.sqrt(sum(x * x for x in v.values())) or 1.0
    v = {g: x / nm for g, x in v.items()}
    vecs[qid] = v
    for g in v:
        inv[g].append(qid)

K = int(os.environ.get("EXAM_K", 8))
res = []
for qid in text_of:
    acc = collections.defaultdict(float)
    for g, x in vecs[qid].items():
        for o in inv.get(g, ()):
            if o != qid:                      # leave-one-out
                acc[o] += x * vecs[o].get(g, 0.0)
    top = sorted(acc.items(), key=lambda kv: -kv[1])[:K]
    votes = collections.Counter(meth[o] for o, _ in top)
    if not votes:
        res.append(dict(qid=qid, gold=meth[qid], pred=None, votes=0,
                        k=0, size=size[meth[qid]]))
        continue
    win, nv = votes.most_common(1)[0]
    res.append(dict(qid=qid, gold=meth[qid], pred=win, votes=nv,
                    k=len(top), size=size[meth[qid]],
                    ok=win == meth[qid]))

ok = sum(1 for d in res if d.get("ok"))
print(f"═══ 缺口 B：method 多數決（代理量測，k={K}，leave-one-out）═══")
print(f"全庫 {len(res)} 題，多數決命中正解 method　{ok}/{len(res)} "
      f"= {ok/len(res)*100:.1f}%\n")

print("按該題所屬 method 的題數分組：")
print(f"{'method題數':>10}{'題數':>7}{'多數決正確率':>13}{'平均得票':>10}")
bins = [(1, 5), (5, 10), (10, 20), (20, 40), (40, 10**9)]
for lo, hi in bins:
    g = [d for d in res if lo <= d["size"] < hi]
    if not g:
        continue
    a = sum(1 for d in g if d.get("ok")) / len(g) * 100
    av = sum(d["votes"] for d in g) / len(g)
    tag = f"{lo}–{hi-1}" if hi < 10**9 else f"{lo}+"
    print(f"{tag:>10}{len(g):>7}{a:>12.1f}%{av:>10.1f}")

print("\n按「最高票的票數」分組（這是可用的信心訊號）：")
print(f"{'得票':>6}{'題數':>7}{'佔比':>8}{'正確率':>9}")
for v in range(1, K + 1):
    g = [d for d in res if d["votes"] == v]
    if not g:
        continue
    a = sum(1 for d in g if d.get("ok")) / len(g) * 100
    print(f"{v:>6}{len(g):>7}{len(g)/len(res)*100:>7.1f}%{a:>8.1f}%")

print("\n雙條件門檻掃描（票數 ≥ v 且 method 題數 ≥ m）：")
print(f"{'票數≥':>6}{'題數≥':>6}{'通過':>7}{'通過率':>8}{'通過者正確率':>13}"
      f"{'落到通用解題':>14}")
for v in (2, 3, 4):
    for m in (1, 10, 20):
        p = [d for d in res if d["votes"] >= v and d["size"] >= m]
        a = (sum(1 for d in p if d.get("ok")) / len(p) * 100) if p else 0.0
        print(f"{v:>6}{m:>6}{len(p):>7}{len(p)/len(res)*100:>7.1f}%"
              f"{a:>12.1f}%{len(res)-len(p):>14}")

thin = [m for m, n in size.items() if n < 10]
print(f"\n題數 <10 的 method：{len(thin)} 個，共 "
      f"{sum(size[m] for m in thin)} 題")
g = [d for d in res if d["size"] < 10]
print(f"  這些題的多數決正確率："
      f"{sum(1 for d in g if d.get('ok'))/len(g)*100:.1f}%")
g2 = [d for d in res if d["size"] >= 10]
print(f"  題數 ≥10 的題：{sum(1 for d in g2 if d.get('ok'))/len(g2)*100:.1f}%")

# ═══════════════ 缺口 C：函釋語料 ═══════════════
print("\n\n═══ 缺口 C：函釋（行政規則）語料 ═══")
RULING = re.compile(
    r"(台財稅|臺財稅|財政部[^。；\n]{0,12}?(?:令|函|公告|釋)"
    r"|直接稅處|解釋令|訓令|字第\s*\d+\s*號|第\s*\d+\s*號\s*(?:令|函|訓令)"
    r"|司法院釋字|大法官解釋|最高法院[^。；\n]{0,10}?判例)")

hit, examples = [], []
for r in rows:
    e = r["explanation"] or ""
    m = RULING.findall(e)
    if m:
        hit.append(r["question_id"])
        if len(examples) < 14:
            k = RULING.search(e)
            examples.append((f"{r['document_title']} 第{r['number']}題",
                             e[max(0, k.start() - 22):k.end() + 26]
                             .replace("\n", " ")))

print(f"解析中引用函釋／判例／釋字的題目：{len(hit)} / {len(rows)} "
      f"= {len(hit)/len(rows)*100:.1f}%")

# legal_basis 收了哪些 source
src = collections.Counter()
has_ruling_field = 0
for r in rows:
    md = json.loads(r["metadata_json"])
    for lb in (md.get("legal_basis") or []):
        src[lb.get("source") or "—"] += 1
        if re.search(r"令|函|訓令|釋字", str(lb.get("source") or "")):
            has_ruling_field += 1
print(f"legal_basis 條目總數 {sum(src.values())}，"
      f"其中 source 看得出是函釋的：{has_ruling_field}")
print("legal_basis 的 source 前 12 名：")
for s, n in src.most_common(12):
    print(f"  {n:>5}  {s}")

both = [q for q in hit
        if (json.loads(next(r for r in rows if r['question_id'] == q)
                       ['metadata_json']).get('legal_basis') or [])]
print(f"\n解析引用了函釋、但 legal_basis 只收到法規條號的題目："
      f"{len(both)} 題 ← 這些題檢索撈不到真正的依據")

print("\n實例：")
for lab, frag in examples:
    print(f"  {lab:<22} …{frag}…")

json.dump(dict(gapB=dict(k=K, total=len(res), correct=ok,
                         by_votes={v: [len([d for d in res if d['votes'] == v]),
                                       sum(1 for d in res
                                           if d['votes'] == v and d.get('ok'))]
                                   for v in range(1, K + 1)},
                         thin_methods=len(thin)),
               gapC=dict(ruling_questions=len(hit),
                         ruling_in_legal_basis=has_ruling_field,
                         mismatch=len(both))),
          io.open(_paths.out("sim_skill_routing.json"), "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print("\n結果 → out/sim_skill_routing.json")
