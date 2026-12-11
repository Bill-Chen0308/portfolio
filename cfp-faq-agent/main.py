# -*- coding: utf-8 -*-
"""
main.py — CFP 課程小助手（CLI 互動入口）

執行方式：
    python main.py            # 互動式對話（有 API 金鑰時走完整 LLM 流程）
    python main.py --offline  # 強制離線模式（不呼叫 LLM，僅檢索 + 資料庫原文）
    python main.py --quiet    # 不顯示中間思考過程，只顯示最終回答

輸入 exit / quit / 離開 可結束對話。
"""
import sys

# Windows 傳統終端機預設 cp950 編碼，印 emoji 會當掉 → 強制改用 UTF-8 輸出
if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
# 管線輸入（如自動化測試）也以 UTF-8 解讀；互動輸入走 console API 不受影響
if not sys.stdin.isatty():
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")

from agent import config
from agent.orchestrator import AgentSession
from agent.retrieval import load_faq


def main():
    force_offline = "--offline" in sys.argv
    verbose = "--quiet" not in sys.argv
    if not verbose:
        # 靜音所有模組的 INFO 級過程紀錄，只留警告與錯誤
        import logging
        logging.getLogger("cfp").setLevel(logging.WARNING)

    offline = force_offline or not config.has_credentials()

    print("=" * 60)
    print("💬 CFP 課程小助手（FAQ Agent）")
    print("=" * 60)

    # 啟動時先載入 FAQ，順便驗證資料檔可讀
    try:
        entries = load_faq()
        n_cfp = sum(1 for e in entries if e.is_cfp)
        print(f"📚 FAQ 資料庫載入完成：共 {len(entries)} 筆"
              f"（CFP {n_cfp} 筆 / 一般課程 {len(entries) - n_cfp} 筆）")
    except Exception as exc:
        print(f"❌ 無法讀取 FAQ 資料庫（{config.FAQ_PATH}）：{exc}")
        sys.exit(1)

    if offline:
        if force_offline:
            print("🔌 已指定 --offline：離線模式（不呼叫 LLM）")
        else:
            print("⚠️ 未偵測到 Azure OpenAI 金鑰（請設定 .env），"
                  "改以【離線模式】執行：")
        print("   離線模式僅提供關鍵字檢索與資料庫原文回答，"
              "不含意圖分類與答案精煉。")
    else:
        print(f"🤖 模型部署：{config.DEPLOYMENT_NAME}（完整 LLM 流程）")

    print("💡 輸入 exit / quit / 離開 可結束對話。")
    print("-" * 60)

    session = AgentSession(offline=offline, verbose=verbose)

    while True:
        try:
            user_input = input("\n👤 您：").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n👋 感謝使用，再見！")
            break

        if not user_input:
            continue
        if user_input.lower() in ("exit", "quit") or user_input in ("離開", "結束"):
            print("👋 感謝使用，再見！")
            break

        try:
            answer = session.handle(user_input)
        except Exception as exc:
            # 雲端內容安全攔截或 API 異常時的友善提示
            if "content_filter" in str(exc) or "cyber_policy" in str(exc):
                answer = ("您好，此提問涉及敏感內容，已被安全機制攔截，"
                          "無法提供相關答覆。")
            else:
                answer = f"❌ 系統發生異常：{exc}"

        print(f"\n🤖 小助手：\n{answer}")


if __name__ == "__main__":
    main()
