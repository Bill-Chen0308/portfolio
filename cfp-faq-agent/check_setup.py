# -*- coding: utf-8 -*-
"""
check_setup.py — 環境自我檢測
執行 `python check_setup.py` 可依序確認：
  1. 必要套件是否安裝
  2. .env 的 Azure OpenAI 連線資訊是否齊全
  3. FAQ 資料庫是否可正常讀取
  4. 檢索功能是否運作（離線即可測）
  5. （若金鑰齊全）實際呼叫一次 Azure OpenAI 確認連線
"""
import sys

# Windows 傳統終端機預設 cp950 編碼，印 emoji 會當掉 → 強制改用 UTF-8 輸出
if sys.stdout.encoding and sys.stdout.encoding.lower() not in ("utf-8", "utf8"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

OK, FAIL, WARN = "✅", "❌", "⚠️"


def check_packages() -> bool:
    print("── 1. 套件檢查 " + "─" * 40)
    ok = True
    for module, pip_name in [("pandas", "pandas"), ("openpyxl", "openpyxl"),
                             ("rapidfuzz", "rapidfuzz"), ("openai", "openai"),
                             ("dotenv", "python-dotenv")]:
        try:
            __import__(module)
            print(f"{OK} {pip_name}")
        except ImportError:
            print(f"{FAIL} {pip_name} 未安裝 → pip install {pip_name}")
            ok = False
    return ok


def check_env() -> bool:
    print("── 2. 環境變數（.env）" + "─" * 34)
    from agent import config

    ok = True
    if config.AZURE_OPENAI_API_KEY:
        print(f"{OK} AZURE_OPENAI_API_KEY 已設定（長度 {len(config.AZURE_OPENAI_API_KEY)}）")
    else:
        print(f"{FAIL} AZURE_OPENAI_API_KEY 未設定")
        ok = False
    if config.AZURE_OPENAI_ENDPOINT:
        print(f"{OK} AZURE_OPENAI_ENDPOINT 已設定")
    else:
        print(f"{FAIL} AZURE_OPENAI_ENDPOINT 未設定")
        ok = False
    print(f"{OK} API 版本：{config.AZURE_OPENAI_API_VERSION}")
    print(f"{OK} 模型部署：{config.DEPLOYMENT_NAME}")
    if not ok:
        print(f"{WARN} 請編輯 my_agent/.env 填入連線資訊（格式見 .env.example）")
    return ok


def check_faq() -> bool:
    print("── 3. FAQ 資料庫 " + "─" * 39)
    from agent import config
    from agent.retrieval import load_faq

    try:
        entries = load_faq()
    except Exception as exc:
        print(f"{FAIL} 讀取失敗（{config.FAQ_PATH}）：{exc}")
        return False
    n_cfp = sum(1 for e in entries if e.is_cfp)
    n_fixed = sum(1 for e in entries if e.answer_mode == "固定回答")
    print(f"{OK} 共 {len(entries)} 筆（CFP {n_cfp} / 一般 {len(entries) - n_cfp}；"
          f"固定回答 {n_fixed} / 可重組 {len(entries) - n_fixed}）")
    return True


def check_retrieval() -> bool:
    print("── 4. 檢索功能（離線測試）" + "─" * 30)
    from agent.retrieval.fuzzy_idf import FuzzyIDFRetriever

    search = FuzzyIDFRetriever().search

    tests = ["如何下載發票", "CFP 學分抵免", "忘記密碼怎麼辦"]
    ok = True
    for query in tests:
        result = search(query)
        best = result.best
        if best:
            print(f"{OK} 「{query}」→ {result.status} | "
                  f"{best.entry.faq_id} {best.entry.question[:25]}（{best.score:.0f} 分）")
        else:
            print(f"{FAIL} 「{query}」→ 無結果")
            ok = False
    return ok


def check_llm() -> bool:
    print("── 5. Azure OpenAI 連線測試 " + "─" * 28)
    from agent import config

    if not config.has_credentials():
        print(f"{WARN} 金鑰未設定，略過（agent 仍可用 --offline 離線模式）")
        return False
    try:
        client = config.get_client()
        response = client.chat.completions.create(
            model=config.DEPLOYMENT_NAME,
            messages=[{"role": "user", "content": "請回覆：連線成功"}],
        )
        print(f"{OK} 呼叫成功：{response.choices[0].message.content[:30]}")
        return True
    except Exception as exc:
        print(f"{FAIL} 呼叫失敗：{exc}")
        print(f"{WARN} 請確認金鑰、endpoint 與部署名稱"
              f"（目前部署名稱：{config.DEPLOYMENT_NAME}）")
        return False


if __name__ == "__main__":
    print("=" * 56)
    print("🔎 CFP 課程小助手 — 環境自我檢測")
    print("=" * 56)
    results = [check_packages(), check_env(), check_faq(),
               check_retrieval(), check_llm()]
    print("=" * 56)
    if all(results):
        print(f"{OK} 全部通過！執行 python main.py 開始使用。")
    elif results[0] and results[2] and results[3]:
        print(f"{WARN} 離線功能正常；補齊 .env 後即可使用完整 LLM 流程。")
        print("   （亦可先執行 python main.py --offline 測試檢索）")
    else:
        print(f"{FAIL} 有基本項目未通過，請依上方訊息修正。")
    sys.exit(0)
