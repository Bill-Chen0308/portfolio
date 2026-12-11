# CFP 課程小助手：學員 FAQ 智慧客服 Agent

*A grounded FAQ customer-service agent for course learners: hybrid retrieval, layered safety guard, clarification loop, and an ops dashboard (FastAPI + Azure OpenAI).*

> 本 repo 是去識別化的作品集版本：官方 FAQ 知識庫、真實客服案例與所有連線設定都已移除，改附合成的示範資料（`data/`）。詳見文末〈去識別化說明〉。

![回答畫面](docs/screenshots/chat-answer.jpg)

## 背景與目標

某金融訓練機構的 CFP 認證課程與一般課程，學員常反覆詢問報名、繳費、發票、退費、補課、證書、抵免等行政問題。客服人力有限，同一類問題每天重複回覆。

目標是做一個「只根據官方核定 FAQ 回答」的客服 Agent：

- 答得出來就直接回答，答案不能超出 FAQ 內容。
- 問題模糊就追問，不硬猜。
- 題庫沒有就誠實說查無資料，並幫學員準備寫給承辦單位的信件草稿。
- 惡意或離題的輸入直接拒答。
- 維運人員能從後台看出題庫缺口，持續改進。

## 我的角色與貢獻

我在一家金融訓練機構實習（2026 年 8 月起），本專案由我負責從需求整理、架構設計、實作、測試到測試部署。程式碼是在我主導下以 Claude Code 協作撰寫（commit 紀錄含 Claude 共同作者標記）。

- **架構設計**：參考團隊內部的架構建議，落地成「規則防護 → 問題理解／拆解 → 混合檢索 → 追問或生成 → 組裝」的流程，並加入快速通道與固定答案直通，減少不必要的 LLM 呼叫。
- **檢索調校**：設計 rapidfuzz 與字元 bigram/IDF 的混合計分、雜訊候選過濾、三態判定（CLEAR / AMBIGUOUS / NO_MATCH），並用回歸測試鎖住行為。
- **安全防護**：建立分層防禦（機密探測、Prompt Injection／越獄規則、選配的 Azure AI Content Safety，最後由 LLM 分類把關），並為每個曾經漏網的寫法補上測試。
- **測試與資料品質**：從真實客服案例中抽題做批次測試；把 FAQ 與實際客服回覆交叉比對，整理出 FAQ 本身的問題清單交給業務單位確認。
- **維運工具**：對話紀錄、學員行為分析後台、CSV 匯出、轉人工信件草稿與收件路由設定。

## 技術棧

- **後端**：Python 3.10+、FastAPI、uvicorn、Server-Sent Events 串流
- **LLM**：Azure OpenAI（openai SDK，JSON 結構化輸出）；可選 Azure Embeddings 向量檢索、Azure AI Content Safety
- **檢索**：rapidfuzz 模糊比對＋字元 bigram/IDF 關鍵詞計分（自行實作，離線可用）
- **資料**：pandas 讀取 FAQ（Excel 或 CSV）；對話紀錄用 SQLite 或 PostgreSQL（psycopg 3）；Session 用記憶體或 Redis
- **前端**：純 HTML／CSS／JavaScript，無框架、無建置步驟

## 主要功能與架構

```
使用者提問
   │
   ▼
① 規則防護 guard.py ──命中──▶ 固定拒答（不送進 LLM）
   │  機密探測 → Prompt Injection／越獄 → Azure Content Safety（選配）
   ▼
② 問題理解 understanding.py（一次 LLM 呼叫，JSON 輸出）
   │  安全分類 SAFE / MALICIOUS / OFF_TOPIC、CFP / 一般課程分類、
   │  多問題拆解、補全省略主詞的追問
   │  ※ 常見問法走「內建追問表」或「快速通道」，可跳過這一步
   ▼
③ 混合檢索 retrieval/（可插拔：fuzzy_idf 預設、azure_vector 選配）
   │  依分類縮小題庫，分數太低自動回退全庫
   ├─ CLEAR      ──▶ ④ 生成 generator.py
   │                   固定回答：只刪不增的「精煉」；可重組：自然語氣改寫
   │                   參考連結由程式端附加，不經 LLM
   ├─ AMBIGUOUS  ──▶ 列出候選讓使用者選編號（同一題最多追問 2 輪，超過轉人工）
   └─ NO_MATCH   ──▶ 誠實告知查無資料 ＋ 轉人工信件草稿（mailto，系統不代寄）
   ▼
⑤ 組裝回覆 orchestrator.py ──▶ SSE 逐字串流到前端
   └─ 每一輪寫入 analytics.py（狀態、路徑、命中 FAQ、分數、耗時、評價）
```

| 模組 | 職責 |
|---|---|
| `web_app.py` | FastAPI 端點、SSE 串流、每 IP 限流、Request ID、管理後台 API |
| `agent/orchestrator.py` | 主流程狀態機：規劃→執行、追問狀態、子問題佇列、Session 序列化 |
| `agent/guard.py` | 可擴充的防禦管線（`BaseGuard`） |
| `agent/understanding.py` | LLM 問題理解與拆解；「M1–M6 分別是什麼」這類範圍問題由程式確定性展開 |
| `agent/retrieval/` | `BaseRetriever` 介面、FuzzyIDF 與 Azure 向量混合檢索、歧義判定 |
| `agent/generator.py` | 精煉／重組／多項合併生成，失敗時退回資料庫原文 |
| `agent/escalation.py` | 依「CFP／一般 × 主題」決定收件單位，產生信件草稿；導向外部單位時改顯示聯絡卡 |
| `agent/analytics.py` | 對話紀錄（SQLite／PostgreSQL 雙後端）、摘要統計、學員行為分析 |
| `static/` | 聊天介面與維運後台 |
| `evaluate.py` | 檢索與安全防護的回歸測試（免 LLM、秒級） |
| `run_test.py` | 批次問答測試，產出 Markdown 報告 |

### 畫面（皆以本 repo 的合成資料、離線模式截取）

| 追問：問題模糊時列出選項 | 安全防護：索取金鑰與 Prompt Injection 直接拒答 |
|---|---|
| ![追問](docs/screenshots/chat-clarify.jpg) | ![拒答](docs/screenshots/chat-guard.jpg) |
| **查無資料：產生寫給承辦單位的信件草稿** | **維運後台：處理結果與路徑分佈** |
| ![信件草稿](docs/screenshots/chat-escalation-draft.jpg) | ![後台](docs/screenshots/admin-dashboard.jpg) |

## 成果與數字

以下數字取自原專案的測試報告與技術文件（測試對象為官方 FAQ，非本 repo 的示範資料）：

- **知識庫**：機構的官方 FAQ，每題標記為「固定回答」或「可重組」，決定生成時能否改寫。
- **批次測試**：從真實客服案例中抽出 500 道題目（已排除帳密、個資與需查後台的個案），分 4 批執行，共 650 筆測試紀錄。其中 4.3% 完全不需要呼叫模型。
- **最後一批 200 題的結果**：直接回答 6%、追問 62%、查無資料 31%，平均每題 3.1 秒。追問率偏高，主因是 FAQ 本身有多組答案相同或高度重疊的題目；查無資料中約六成是 FAQ 根本沒有該主題。
- **資料品質發現**：把 FAQ 與歷史客服回覆交叉比對，發現 13 題共用的一段答案與實際客服回覆不一致，已整理成檢視清單提報業務單位確認。轉人工信件要學員補充的欄位，則依歷史客服回覆中「請提供…」的要求歸納而成。
- **回歸測試**：原專案維護 24 個檢索案例與 14 個安全防護案例，全數通過。本 repo 的 `evaluate.py` 保留同樣 14 個安全案例，檢索案例改寫成 13 個對應示範資料的案例（13/13、14/14 通過）。

## 專案狀態

**測試部署**。曾部署於 Render 免費方案（搭配 PostgreSQL 保存對話紀錄）供內部試用與批次測試，尚未正式對外上線。已知待辦：身分驗證、向量檢索（需建立 embedding 部署）、FAQ 資料層的重複與矛盾整理。

## 如何執行

需要 Python 3.10 以上。不設定 Azure OpenAI 也能以**離線模式**執行（規則防護＋檢索＋資料庫原文，不做 LLM 理解與精煉）。

```bash
pip install -r requirements.txt
cp .env.example .env          # 要用 LLM 時再填入 YOUR_AZURE_OPENAI_ENDPOINT 等值

python check_setup.py         # 環境自我檢測
python evaluate.py -v         # 檢索與安全防護回歸測試（免金鑰）
python web_app.py             # 聊天介面 http://127.0.0.1:8600 ，後台 /admin
python main.py --offline      # 終端機版
python run_test.py            # 批次測試 data/sample_questions.json，報告輸出到 reports/
```

`.env` 的主要欄位（完整說明見 `.env.example`）：

| 變數 | 說明 |
|---|---|
| `AZURE_OPENAI_API_KEY`、`AZURE_OPENAI_ENDPOINT`、`AZURE_OPENAI_DEPLOYMENT` | Azure OpenAI 連線；填 `YOUR_…` 佔位值以外的實際值才會啟用 LLM |
| `FAQ_PATH` | 自己的 FAQ 檔（`.csv` 或 `.xlsx`）；預設 `data/sample_faq.csv` |
| `DATABASE_URL` | 設定後對話紀錄改存 PostgreSQL；未設則用本機 SQLite |
| `ADMIN_TOKEN` | 後台密碼；未設定時後台只接受本機連線 |
| `ESCALATION_TEST_MODE`、`ESCALATION_TEST_EMAIL` | 測試模式下所有信件草稿都改寄測試信箱 |

FAQ 檔案欄位：`faq_id`、`is_cfp`、`main_category`、`topic_ch`、`subcategory`、`question`、`similar_questions`（以 `/` 分隔）、`answer`、`link`、`AI 回答方式`（`固定回答`／`可重組`）。

## 去識別化說明

這個 repo 會公開，而原專案屬於我的實習單位，因此做了以下處理：

| 原專案內容 | 本 repo 的處理 | 原因 |
|---|---|---|
| 官方 FAQ 知識庫（Excel） | 移除，改附 8 題合成示範資料 `data/sample_faq.csv`（每題答案都標「示範資料」，連結皆為 `example.org`） | FAQ 是機構的業務內容 |
| 真實客服案例、測試題目、測試報告、FAQ 爭議清單 | 全部不收錄；`data/sample_questions.json` 為自擬的 5 題 | 含學員真實提問與內部業務資訊 |
| `.env`、Azure 資源端點與部署名稱 | 不收錄；程式預設值改為 `YOUR_CHAT_DEPLOYMENT` 等佔位符，另附 `.env.example` | 機密與內部雲端資源 |
| 測試信箱、承辦單位信箱、外部單位電話 | 改為 `example.org` 信箱與虛構的「示範認證協會」 | 個人與單位聯絡資訊 |
| 信件草稿欄位模板 | 簡化為通用欄位，移除原本引用的機構客戶名稱與班別期數 | 內部業務細節 |
| 前端客服中心連結、後台信箱佔位字 | 改為 `example.org` | 機構網址 |
| `evaluate.py` 的檢索案例 | 改寫成對應示範資料的案例；安全防護案例保留（僅把一句提到機構名稱的測試句改為中性寫法） | 原案例綁定官方題庫編號 |
| 機構名稱、提示詞與介面中的機構自稱、題庫與客服案例的規模數字 | 改為「金融訓練機構」「本機構」等中性寫法，規模數字一律移除；截圖以去識別化後的介面重新截取 | 避免辨識出實習單位 |
| 測試部署網址、雲端資料庫連線字串 | 不收錄 | 部署資訊 |
| 對話紀錄資料庫、內部架構文件、甘特圖、舊版備份程式與從報告還原紀錄的腳本 | 不收錄 | 含內部資料或與公開版無關 |

除上述之外，程式邏輯與原專案一致（另增加讀取 CSV 的支援，讓示範資料不需要 Excel）。README 中的測試數字來自原專案文件，用示範資料無法重現。
