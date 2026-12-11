# -*- coding: utf-8 -*-
"""
run_test.py — 批次跑測試題目，產出問答品質報告

直接呼叫 agent（不經 HTTP），因此不受網頁的流量限制影響。
每題使用獨立 session，避免前一題的對話記憶影響後一題。

執行：
    python run_test.py                      # 跑預設題庫（data/sample_questions.json）
    python run_test.py 題目檔.json           # 指定題庫（JSON 陣列，含 question 欄）

輸出：
    reports/測試報告_YYYYMMDD_HHMM.md
"""
import io
import json
import sys
import time
from datetime import datetime
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import logging

from agent import analytics
from agent.orchestrator import AgentSession
from agent.retrieval import get_faq_by_id

logging.getLogger("cfp").setLevel(logging.WARNING)  # 只留警告，保持輸出乾淨

BASE = Path(__file__).resolve().parent
# 公開版附的是合成示範題目；原專案的題目抽自真實客服案例，不公開
DEFAULT_QUESTIONS = BASE / "data" / "sample_questions.json"
REPORT_DIR = BASE / "reports"

STATUS_LABEL = {
    "ANSWERED": "已回答", "CLARIFY": "追問中", "NO_MATCH": "查無資料",
    "REJECTED": "已拒答", "ERROR": "系統異常",
}
ROUTE_LABEL = {
    "curated": "內建追問", "fast_path": "快速通道", "verbatim": "原文直通",
    "llm": "完整流程", "clarify_reply": "追問回覆", "degraded": "降級模式",
    "guard": "安全攔截",
}


def load_questions(path: Path) -> list[dict]:
    with io.open(path, encoding="utf-8") as f:
        data = json.load(f)
    return [{"no": i, "question": d["question"], "topic": d.get("topic", "")}
            for i, d in enumerate(data, 1)]


def run_one(item: dict, run_id: str) -> dict:
    session = AgentSession(verbose=False)   # 每題獨立，不帶上下文
    t0 = time.time()
    try:
        reply = session.handle(item["question"])
        error = ""
    except Exception as exc:
        reply, error = "", f"{type(exc).__name__}: {exc}"
        session.last_meta["status"] = "ERROR"
    elapsed = time.time() - t0
    meta = session.last_meta or {}
    # 寫入對話紀錄，讓這些測試在維運後台看得到。
    # （批次測試直接呼叫 agent，不經 web 層，所以要在這裡自己記錄）
    analytics.record_turn(
        session_id=f"batch-{run_id}-{item['no']:02d}",
        request_id=f"batch-{run_id}",
        user_message=item["question"],
        reply=reply,
        meta=meta,
        latency_ms=elapsed * 1000,
        clarifying=session.pending is not None,
    )
    faq_ids = meta.get("faq_ids") or []
    return {
        **item,
        "reply": reply,
        "error": error,
        "status": meta.get("status", "UNKNOWN"),
        "route": meta.get("route", ""),
        "faq_ids": faq_ids,
        "faq_titles": [(get_faq_by_id(f).question[:26] if get_faq_by_id(f) else f)
                       for f in faq_ids[:3]],
        "top_score": meta.get("top_score"),
        "seconds": round(elapsed, 1),
    }


def main() -> int:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_QUESTIONS
    if not src.exists():
        print(f"找不到題庫檔：{src}")
        return 1
    questions = load_questions(src)
    run_id = f"{datetime.now():%m%d%H%M}"
    backend = "PostgreSQL" if analytics.IS_POSTGRES else "本機 SQLite"
    print(f"開始測試 {len(questions)} 題（每題獨立 session）")
    print(f"結果會寫入對話紀錄（{backend}），可在 /admin 後台檢視，"
          f"session 前綴 batch-{run_id}\n")

    results = []
    t_start = time.time()
    for item in questions:
        r = run_one(item, run_id)
        results.append(r)
        mark = {"ANSWERED": "✅", "CLARIFY": "❓", "NO_MATCH": "📭",
                "REJECTED": "🛡️", "ERROR": "❌"}.get(r["status"], "•")
        score = f"{r['top_score']:.0f}分" if r["top_score"] is not None else "—"
        print(f"{mark} {r['no']:2d}. [{r['seconds']:4.1f}s {score:>5}] "
              f"{r['question'][:26]}")
        if r["error"]:
            print(f"      ⚠ {r['error'][:90]}")

    total_time = time.time() - t_start
    report = build_report(results, total_time)
    REPORT_DIR.mkdir(exist_ok=True)
    out = REPORT_DIR / f"測試報告_{datetime.now():%Y%m%d_%H%M}.md"
    with io.open(out, "w", encoding="utf-8") as f:
        f.write(report)

    # 終端摘要
    print("\n" + "=" * 58)
    counts = {}
    for r in results:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    for k, v in sorted(counts.items(), key=lambda x: -x[1]):
        print(f"  {STATUS_LABEL.get(k, k)}：{v} 題（{v * 100 // len(results)}%）")
    print(f"  平均耗時：{total_time / len(results):.1f} 秒／題"
          f"　總計 {total_time / 60:.1f} 分鐘")
    print("=" * 58)
    print(f"\n報告已存：{out.name}")
    return 0


def build_report(results: list[dict], total_time: float) -> str:
    n = len(results)
    counts = {}
    routes = {}
    for r in results:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
        routes[r["route"]] = routes.get(r["route"], 0) + 1

    lines = [
        f"# CFP 小助手　問答測試報告",
        "",
        f"測試時間：{datetime.now():%Y-%m-%d %H:%M}　題目數：{n} 題　"
        f"總耗時：{total_time / 60:.1f} 分鐘",
        "",
        f"題庫檔：{DEFAULT_QUESTIONS.name if len(sys.argv) < 2 else Path(sys.argv[1]).name}",
        "",
        "## 一、結果總覽",
        "",
        "| 處理結果 | 題數 | 佔比 | 說明 |",
        "|---|---|---|---|",
    ]
    desc = {
        "ANSWERED": "直接給出答案",
        "CLARIFY": "需要追問釐清（多個候選或問題模糊）",
        "NO_MATCH": "題庫查無資料，引導人工客服",
        "REJECTED": "安全攔截或判定離題",
        "ERROR": "系統異常",
    }
    for k in ["ANSWERED", "CLARIFY", "NO_MATCH", "REJECTED", "ERROR"]:
        if counts.get(k):
            v = counts[k]
            lines.append(f"| {STATUS_LABEL[k]} | {v} | {v * 100 // n}% | {desc[k]} |")

    lines += ["", "### 處理路徑分佈（效能來源）", "",
              "| 路徑 | 題數 | 意義 |", "|---|---|---|"]
    rdesc = {
        "verbatim": "固定回答原文直通，未呼叫生成模型",
        "fast_path": "快速通道，跳過理解呼叫",
        "curated": "內建追問表，零延遲",
        "llm": "完整流程（理解＋檢索＋生成）",
        "degraded": "模型逾時，降級為規則式處理",
        "guard": "規則層攔截",
        "clarify_reply": "追問回覆處理",
    }
    for k, v in sorted(routes.items(), key=lambda x: -x[1]):
        lines.append(f"| {ROUTE_LABEL.get(k, k)} | {v} | {rdesc.get(k, '')} |")

    avg = total_time / n
    slow = [r for r in results if r["seconds"] > avg * 2]
    lines += ["", f"平均每題 {avg:.1f} 秒" +
              (f"；有 {len(slow)} 題明顯偏慢（可能撞上模型限流）" if slow else ""), ""]

    # 待檢視
    review = [r for r in results
              if r["status"] in ("NO_MATCH", "ERROR")
              or (r["top_score"] is not None and r["top_score"] < 85
                  and r["status"] == "ANSWERED")]
    lines += ["## 二、優先檢視清單", ""]
    if review:
        lines += [f"以下 {len(review)} 題建議人工確認——"
                  "「查無資料」代表題庫缺內容，「低分命中」代表可能答非所問。", "",
                  "| # | 問題 | 結果 | 命中 | 分數 |", "|---|---|---|---|---|"]
        for r in review:
            hit = "、".join(r["faq_titles"]) or "—"
            sc = f"{r['top_score']:.0f}" if r["top_score"] is not None else "—"
            lines.append(f"| {r['no']} | {r['question']} | "
                         f"{STATUS_LABEL.get(r['status'], r['status'])} | {hit} | {sc} |")
    else:
        lines.append("沒有查無資料或低分命中的題目。")

    # 明細
    lines += ["", "## 三、逐題明細", ""]
    for r in results:
        lines += [
            f"### {r['no']}. {r['question']}",
            "",
            f"- **主題**：{r['topic']}　**結果**：{STATUS_LABEL.get(r['status'], r['status'])}"
            f"　**路徑**：{ROUTE_LABEL.get(r['route'], r['route'])}"
            f"　**耗時**：{r['seconds']}s",
        ]
        if r["faq_ids"]:
            sc = f"（{r['top_score']:.0f} 分）" if r["top_score"] is not None else ""
            lines.append(f"- **命中 FAQ**：{', '.join(r['faq_ids'][:3])}{sc}"
                         f"　{' / '.join(r['faq_titles'])}")
        if r["error"]:
            lines.append(f"- **錯誤**：{r['error']}")
        lines += ["", "```", (r["reply"] or "（無回覆）").strip(), "```", ""]

    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())
