# -*- coding: utf-8 -*-
"""
config.py — 全域設定
集中管理環境變數、模型部署名稱、FAQ 檔案路徑與各項門檻參數。
"""
import os
from pathlib import Path

from dotenv import load_dotenv

# 版本號：每次功能調整遞增，/api/status 會回傳，用於確認部署版本
VERSION = "3.3.0"

# 專案根目錄（my_agent/）
BASE_DIR = Path(__file__).resolve().parent.parent

# 載入 .env（機密資訊一律放 .env，不寫死在程式碼中）
load_dotenv(BASE_DIR / ".env")

# ── Azure OpenAI 連線設定 ─────────────────────────────────────
AZURE_OPENAI_API_KEY = os.getenv("AZURE_OPENAI_API_KEY", "")
AZURE_OPENAI_ENDPOINT = os.getenv("AZURE_OPENAI_ENDPOINT", "")
AZURE_OPENAI_API_VERSION = os.getenv("AZURE_OPENAI_API_VERSION", "2024-10-21")
DEPLOYMENT_NAME = os.getenv("AZURE_OPENAI_DEPLOYMENT", "YOUR_CHAT_DEPLOYMENT")
# 「問題理解」可指定較小較快的模型（未設定則沿用主模型）——
# 分類/拆解是簡單任務，小模型可大幅縮短每題的前置延遲
UNDERSTANDING_DEPLOYMENT = (
    os.getenv("AZURE_OPENAI_UNDERSTANDING_DEPLOYMENT", "") or DEPLOYMENT_NAME)

# ── 資料檔 ───────────────────────────────────────────────────
# 公開版預設讀取 data/sample_faq.csv（合成的示範資料，非官方 FAQ）；
# 也可用環境變數 FAQ_PATH 指向自己的 .csv 或 .xlsx（欄位格式見 README）。
FAQ_PATH = Path(os.getenv("FAQ_PATH", "") or BASE_DIR / "data" / "sample_faq.csv")

# ── 轉人工信件（Escalation）──────────────────────────────────
# 查無資料需要人工處理時，回覆附上「寫信給承辦單位」的信件草稿。
# 本系統只產生草稿（mailto 連結），由使用者自己的郵件程式寄出；
# 系統本身不代為寄信——測試期間尤其如此，避免誤寄給真實承辦單位。
ESCALATION_ROUTES_PATH = BASE_DIR / "data" / "escalation_routes.json"  # 主題 → 承辦單位信箱（後台可編輯）
ESCALATION_TEST_MODE = os.getenv("ESCALATION_TEST_MODE", "true").lower() in ("1", "true", "yes")
ESCALATION_TEST_EMAIL = os.getenv("ESCALATION_TEST_EMAIL", "test-inbox@example.org")
# 測試模式：不論路由表寫什麼，收件者一律改導到測試信箱（雙重保險）。
# 正式上線時把 ESCALATION_TEST_MODE 設為 false，並在後台把路由表改成真實信箱。
MAIL_SEND_ENABLED = False   # 硬性關閉：本系統不執行任何 SMTP 寄信

# ── 檢索器（Retriever）────────────────────────────────────────
# fuzzy_idf：rapidfuzz + bigram/IDF（預設，離線可用）
# azure_vector：Azure OpenAI Embeddings 向量檢索 + fuzzy 的 Hybrid Search
RETRIEVER_TYPE = os.getenv("RETRIEVER_TYPE", "fuzzy_idf")
AZURE_OPENAI_EMBEDDING_DEPLOYMENT = os.getenv(
    "AZURE_OPENAI_EMBEDDING_DEPLOYMENT", "text-embedding-3-small")
EMBEDDING_CACHE_PATH = BASE_DIR / ".embedding_cache.json"  # FAQ 向量快取（避免重啟重算）
VECTOR_WEIGHT = float(os.getenv("VECTOR_WEIGHT", "0.6"))   # Hybrid 分數中向量的權重

# ── Session 管理 ─────────────────────────────────────────────
# REDIS_URL 有值（如 redis://localhost:6379/0）→ 使用 Redis 分散式儲存；
# 未設定 → 程序內記憶體儲存（單機開發用）
REDIS_URL = os.getenv("REDIS_URL", "")
SESSION_TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", "1800"))  # 預設 30 分鐘

# ── 進階安全防護（Azure AI Content Safety，未設定則僅用內建規則）──
AZURE_CONTENT_SAFETY_ENDPOINT = os.getenv("AZURE_CONTENT_SAFETY_ENDPOINT", "")
AZURE_CONTENT_SAFETY_KEY = os.getenv("AZURE_CONTENT_SAFETY_KEY", "")
CONTENT_SAFETY_SEVERITY_THRESHOLD = int(
    os.getenv("CONTENT_SAFETY_SEVERITY_THRESHOLD", "2"))  # 0~7，達此嚴重度即攔截

# ── 對話紀錄與管理後台 ───────────────────────────────────────
ANALYTICS_ENABLED = os.getenv("ANALYTICS_ENABLED", "true").lower() != "false"
ANALYTICS_DB_PATH = os.getenv("ANALYTICS_DB_PATH", "") or str(BASE_DIR / "analytics.db")
# 對話紀錄的儲存後端：留空＝SQLite 單檔（本機開發）；
# 填入 PostgreSQL 連線字串＝改用資料庫（雲端必備，紀錄才不會隨部署消失）。
# 例：postgresql://user:pass@host/dbname?sslmode=require
DATABASE_URL = os.getenv("DATABASE_URL", "")
# 紀錄保留天數；設 0 表示永久保留（搭配 PostgreSQL 使用）
ANALYTICS_RETENTION_DAYS = int(os.getenv("ANALYTICS_RETENTION_DAYS", "0"))
# 管理後台密碼：未設定時後台僅接受本機（127.0.0.1）連線，
# 部署到雲端務必設定，否則對話紀錄將無人把關。
ADMIN_TOKEN = os.getenv("ADMIN_TOKEN", "")

# ── 流量限制（保護 Azure 額度：公開網址可能被大量請求打爆）──
# 每個來源 IP 每分鐘允許的問答次數；設 0 停用。
RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "20"))
RATE_LIMIT_MESSAGE = (
    "您的提問有點頻繁，請稍候約一分鐘再試。"
    "若有急需協助的問題，歡迎直接聯繫本機構客戶服務，謝謝！"
)

# ── Logging / Observability ─────────────────────────────────
LOG_FORMAT = os.getenv("LOG_FORMAT", "text")   # text（開發）| json（正式環境）
LOG_FILE = os.getenv("LOG_FILE", "")           # 設定路徑即另存 JSON Lines 檔

# ── 檢索與追問參數（可依實測調整）────────────────────────────
SCORE_ANSWER = 80        # 相似度 >= 此分數：視為明確命中，直接回答
SCORE_CANDIDATE = 52     # 相似度 >= 此分數：列為候選（低於此值視為查無資料）
AMBIGUITY_MARGIN = 8     # Top1 與 Top2 分差小於此值且屬不同主題 → 觸發追問
# 追問只在「至少有一個選項可能是使用者要的」才有意義。最高候選的整句相似度
# 低於此值、且綜合分數也不高時，代表候選只是碰巧共用幾個詞（如「金融」「申請」），
# 列給使用者選只會被當成亂回答——改判查無資料，交給轉人工流程。
CLARIFY_MIN_FZ = float(os.getenv("CLARIFY_MIN_FZ", "45"))
CLARIFY_MIN_SCORE = float(os.getenv("CLARIFY_MIN_SCORE", "70"))
EVIDENCE_KW = float(os.getenv("EVIDENCE_KW", "20"))
EVIDENCE_FZ = float(os.getenv("EVIDENCE_FZ", "50"))
# 候選「實質關聯」門檻：關鍵詞分數低於 EVIDENCE_KW 且整句相似度低於 EVIDENCE_FZ
# 時，該候選的分數純粹來自長句模糊比對的背景雜訊（常見的 60~67 幽靈分數），
# 不得列為追問選項——爛選項比沒有選項更傷信任，應誠實回覆查無資料。
# 實測分佈：真實命中的關鍵詞分數 >= 71，雜訊 <= 11，門檻 20 有充分安全邊際。
TOP_K = 3                # 檢索回傳候選數
MAX_CLARIFY_ROUNDS = 2   # 同一問題追問上限，超過即轉人工
FAST_PATH_SCORE = float(os.getenv("FAST_PATH_SCORE", "90"))
# 快速通道：短問題直接檢索若 >= 此分數且明確命中，跳過「理解分類」LLM 呼叫
# 直接生成（省一次 LLM 往返）。設 101 可停用。
FIXED_VERBATIM_SCORE = float(os.getenv("FIXED_VERBATIM_SCORE", "95"))
# 固定回答直通：命中「固定回答」且相似度 >= 此分數（幾乎就是標準問題本身）時，
# 直接輸出核定答案原文、跳過精煉 LLM 呼叫（立即回覆）。設 101 可停用。

# ── 固定話術 ─────────────────────────────────────────────────
REJECT_MESSAGE = (
    "您好，我是 CFP 課程小助手，僅能為您解答 CFP 課程與本機構一般課程的"
    "報名、繳費、發票、學習平台、證書、認證等相關問題，"
    "無法回答此類問題。請問有什麼課程相關問題可以協助您嗎？"
)

NO_MATCH_MESSAGE = (
    "很抱歉，目前 FAQ 資料庫中查無此問題的相關說明。\n"
    "建議您透過本機構官網「客戶服務」聯繫人工客服，"
    "或來電本機構由專人為您服務，謝謝！"
)

HANDOFF_MESSAGE = (
    "很抱歉，經過確認後仍無法明確判斷您的問題，"
    "為避免提供錯誤資訊，將為您引導至人工客服，"
    "請透過本機構官網「客戶服務」與我們聯繫，謝謝！"
)


# 內建追問表：這些「已知模糊」的常見問法（含前端快捷鍵）不需要 LLM 判斷，
# 直接送出預先定義的追問與選項（零延遲）。鍵值比對時忽略結尾問號。
CURATED_CLARIFY = {
    "我想申請退費": {
        "clarify": "請問您要申請退費的是哪一類課程呢？",
        "options": ["CFP 認證課程", "一般課程"],
    },
    "我想退費": {
        "clarify": "請問您要申請退費的是哪一類課程呢？",
        "options": ["CFP 認證課程", "一般課程"],
    },
    "我要退費": {
        "clarify": "請問您要申請退費的是哪一類課程呢？",
        "options": ["CFP 認證課程", "一般課程"],
    },
}

# LLM 呼叫逾時（秒）與重試次數：配額被打滿（429 限流）時 Azure 常要求等 60 秒，
# 與其讓使用者空等，不如快速逾時後走降級路徑（全庫檢索／資料庫原文）
LLM_TIMEOUT_SECONDS = float(os.getenv("LLM_TIMEOUT_SECONDS", "25"))
LLM_MAX_RETRIES = int(os.getenv("LLM_MAX_RETRIES", "1"))


def has_credentials() -> bool:
    """檢查 Azure OpenAI 連線資訊是否齊全（缺少時 agent 會退回離線模式）。"""
    def _real(v: str) -> bool:
        # .env.example 的佔位值（YOUR_...）視為未設定，直接以離線模式執行
        return bool(v) and not v.startswith("YOUR_")
    return _real(AZURE_OPENAI_API_KEY) and _real(AZURE_OPENAI_ENDPOINT)


_client = None


def get_client():
    """延遲初始化 AzureOpenAI client（避免離線模式下也要求金鑰）。"""
    global _client
    if _client is None:
        from openai import AzureOpenAI

        _client = AzureOpenAI(
            api_key=AZURE_OPENAI_API_KEY,
            api_version=AZURE_OPENAI_API_VERSION,
            azure_endpoint=AZURE_OPENAI_ENDPOINT,
            timeout=LLM_TIMEOUT_SECONDS,
            max_retries=LLM_MAX_RETRIES,
        )
    return _client
