# AI 工作台：機構內部 AI 工具平台（展示版）

*An internal AI tools platform that routes every request by data sensitivity (L1–L3), with role-based access, audit logging, a cited knowledge base and PII/secret scanning (Node.js 24 + Express 5 + SQLite FTS5).*

> 本 repo 是去識別化的作品集版本：機構名稱、單位名稱與人數、示範人名、測試帳號網域都已換成中性的佔位值，所有截圖都以本 repo 的合成資料與假模型重新截取。平台**尚未正式上線**。詳見文末〈去識別化說明〉。

![首頁](docs/screenshots/home.jpg)

## 背景與目標

機構同仁開始各自使用不同的 AI 服務整理文件、寫信、查資料，但沒有統一的地方，也無法控管「什麼資料可以送到哪個模型」。這個專案要做一個全機構共用的 AI 工作台：

- 一個網站整合 AI 對話、文件與內容工具、知識庫與 Prompt 範本庫。
- 每一段內容都標示**資料等級**（L1 公開／L2 內部／L3 機密），由伺服器依等級決定能不能送出、送到哪個模型。
- 知識庫回答要附出處；找不到就說找不到，並把問題匿名轉給負責單位補資料。
- 留下稽核紀錄，並在輸入送出前掃描個資、金鑰與提示注入。

## 我的角色與貢獻

我在實習期間（2026 年 8 月起），負責這個平台從需求盤點、規格、介面原型到伺服器實作、測試與使用說明的完整開發。程式碼是在我主導下以 Claude Code 協作撰寫（原專案保留 Claude Code 的開發與預覽設定）。

- **產品設計**：整理出 27 個工具的目錄（依功能類型分組，標示等級、狀態與負責窗口），並設計三種身分（一般同仁、單位窗口、平台管理員）的操作流程。
- **資料等級與模型分流**：設計「等級先行」規則：L3 一律只走地端模型、設定錯誤也會被強制改回；模型沒設定就明確標示「示範回答」或停用按鈕，不假裝是 AI。
- **後端**：Express API、SQLite 資料表與 FTS5 全文索引、登入與權限、稽核、用量限制、每日備份、檔案轉文字、政府開放資料查詢、語音轉文字。
- **安全**：輸入安全掃描（個資含身分證與信用卡檢查碼驗證、金鑰、提示注入、網頁程式碼），依用途決定擋下或只留稽核；開放資料下載限定政府網域，避免被導向內部網路。
- **測試與文件**：用假模型跑完整流程的自動測試；內建使用說明與一步一步的導覽，並用無頭瀏覽器自動重截說明截圖、檢查導覽每一步。

## 技術棧

- **後端**：Node.js 24（內建 `node:sqlite`、`node:test`、`fetch`）、Express 5、multer、mammoth（Word）、pdf-parse（PDF）
- **資料庫**：SQLite 單一檔案＋FTS5 全文索引（中文以雙字切詞）
- **模型**：Anthropic SDK（雲端 Claude）與 OpenAI 相容的 chat completions 介面（雲端 GPT／Azure AI Foundry、機構內 vLLM／Ollama）；選配 Azure AI Speech 語音轉文字
- **前端**：原生 HTML／CSS／JavaScript，無框架、無建置步驟；同一份頁面直接開是原型、透過伺服器開是正式版
- **工具鏈**：無頭 Microsoft Edge（Chrome DevTools Protocol）自動截圖與導覽檢查

## 主要功能與架構

```
瀏覽器（15 個頁面＋登入頁，platform.js 共用側欄／搜尋／通知／帳號）
   │  JSON / SSE，HttpOnly cookie
   ▼
Express 伺服器 ─ index.js 送出頁面時注入登入者資料
   ├─ auth.js     登入（scrypt 雜湊、失敗鎖定）、三種身分、每個分頁各自登入
   ├─ scan.js     輸入安全掃描：個資／金鑰／提示注入／網頁程式碼，依用途擋下或記錄
   ├─ routes.js   對話、工具、範本、知識庫、歷史、通知、管理後台 API
   ├─ kb.js       知識空間權限、文件切段、FTS5 檢索、答不出來的問題匿名轉窗口
   ├─ ai.js       AI 閘道：依資料等級選模型
   │                L1 公開 ─▶ 雲端模型（可設定）
   │                L2 內部 ─▶ 預設機構內模型（改雲端須經資安單位同意）
   │                L3 機密 ─▶ 只走地端模型（設定成雲端也會被改回）
   ├─ opendata.js 政府資料開放平臺：AI 想關鍵字 → 找資料集 → 下載最新檔案
   ├─ speech.js   錄音轉逐字稿（L3 一律不送雲端）
   ├─ stats.js    使用情形與效益（只統計次數與回饋，不讀內容）
   └─ backup.js / log.js / limits.js  每日備份、記錄檔、用量與登入次數限制
   ▼
SQLite（使用者、工具、範本、知識庫、稽核、用量、通知等資料表＋FTS5 全文索引）
```

| 功能 | 說明 |
|---|---|
| AI 對話助理 | 對話時選資料等級；工作資料夾記住檔案與指示，可分享給同單位；可限定知識空間查詢 |
| 工具 | 27 個工具依功能類型分類；通用工具由 `tools-config.js` 一筆設定產生頁面，新增工具不必寫新頁面 |
| 知識庫 | 各單位維護知識空間，上傳文件經負責單位確認後才被引用；回答附文件出處 |
| Prompt 範本庫 | 官方推薦與同仁分享的範本，可收藏、回報、審核 |
| 管理後台 | 使用率（依單位）、單位待辦、工具上線檢核、稽核紀錄、帳號管理 |
| 使用說明 | 依身分顯示的文字說明與互動式導覽 |

### 畫面（以本 repo 的合成資料與假模型截取）

| 選擇資料等級：每個等級對應不同模型 | 全部工具：等級、狀態與類型篩選 |
|---|---|
| ![資料等級](docs/screenshots/chat-data-levels.jpg) | ![全部工具](docs/screenshots/tools.jpg) |
| **通用工具頁：由設定檔產生欄位與說明** | **知識庫：負責單位、文件狀態與過期提醒** |
| ![工具](docs/screenshots/tool-runner.jpg) | ![知識庫](docs/screenshots/knowledge-base.jpg) |
| **Prompt 範本庫** | **單位窗口：知識庫待補充的問題（匿名）** |
| ![範本庫](docs/screenshots/prompt-templates.jpg) | ![窗口工作台](docs/screenshots/liaison-workspace.jpg) |
| **管理後台：各單位使用率** | |
| ![管理後台](docs/screenshots/admin-dashboard.jpg) | |

## 成果與數字

以下數字是直接從本 repo 的程式碼計算（2026-11-23 版本）：

| 項目 | 數字 |
|---|---|
| 工具目錄 | 27 個（可使用 12、Beta 14、規劃中 1） |
| 頁面 | 15 個頁面＋登入頁 |
| API | 45 支（`server/routes.js`） |
| 資料庫 | 21 個資料表＋1 個 FTS5 全文索引 |
| 自動測試 | 42 項，接假模型跑完整流程，全部通過（去識別化後重新執行確認） |
| 使用者身分 | 3 種（一般同仁、單位窗口、平台管理員） |

## 專案狀態

**展示版已完成，尚未正式上線。** 伺服器版與原型展示版都已可運作，並給主管試看；正式上線需要機構內主機與 HTTPS 部署，試辦尚待安排。L3 工具需要地端模型，未設定時會自動停用。

## 如何執行

需要 Node.js 24 以上。

```bash
cd server
npm install
cp .env.example .env     # 依需要填模型設定；不填也能啟動，AI 功能會標示「模型尚未設定」
npm run seed             # 建立工具、範本、知識空間與三個測試帳號（admin／liaison／staff @example.org）
npm start                # http://127.0.0.1:8765
```

- 測試帳號的密碼是隨機產生的，存在資料位置（預設 `~/.ai-workbench`）的 `初始帳號.txt`。
- **自動測試**：`npm test`（自帶假模型，不需要任何金鑰）。
- **原型模式**：不啟動伺服器，直接用瀏覽器開 `web/index.html`，所有資料都是假的。
- **接假模型手動試用**：另開視窗執行 `node test/fake-models.js`，再用 `node --env-file=test/test.env index.js` 啟動測試站（先把 `test/test.env` 的 `APP_DATA_DIR` 改成自己的暫存資料夾）。

模型設定（`server/.env`）：

| 變數 | 說明 |
|---|---|
| `APP_L1_PROVIDER`／`APP_L2_PROVIDER`／`APP_L3_PROVIDER` | `claude`、`openai`、`local` 或 `none`；L3 設成雲端也會被改回 `local` |
| `ANTHROPIC_API_KEY` | 雲端 Claude |
| `APP_OPENAI_URL`／`APP_OPENAI_MODEL`／`APP_OPENAI_KEY` | OpenAI 或相容服務（Azure AI Foundry 填 `YOUR_AZURE_OPENAI_ENDPOINT`） |
| `APP_LOCAL_LLM_URL`／`APP_LOCAL_LLM_MODEL` | 機構內 vLLM、Ollama 等 |
| `APP_SPEECH_URL`／`APP_SPEECH_KEY` | 選配：Azure AI Speech（`YOUR_AZURE_SPEECH_ENDPOINT`） |

## 去識別化說明

這個 repo 會公開，為了不透露實習單位，做了以下處理：

| 原專案內容 | 本 repo 的處理 | 原因 |
|---|---|---|
| 機構的中英文名稱與縮寫（產品名稱、AI 的系統提示、示範信件與簡訊署名、招生頁頁尾） | 產品名稱改為「AI 工作台」；示範內容的署名改為「示範機構」；指稱機構的用語改為「機構內」「全機構」「本機構」 | 可直接辨識實習單位 |
| 以機構縮寫開頭的程式識別碼（環境變數、cookie、localStorage 鍵、CSS class、請求標頭、資料檔名） | 環境變數改為 `APP_` 開頭（例如 `APP_HOST`、`APP_DATA_DIR`），其餘改為 `aiwb` 開頭，預設資料位置改為 `~/.ai-workbench` | 同上 |
| 各單位人數（管理後台使用率的分母） | 換成虛構的整數（每個單位 8～30 人） | 內部人力資訊 |
| 示範內容中的測驗與刊物名稱、上課地點、官網頁面路徑 | 換成通用名稱 | 可間接辨識實習單位 |
| 機構實際的單位名稱與組織層級（散見於種子資料、權限設定、原型頁面與測試） | 全部換成中性名稱，例如「培訓發展部」「資訊部」「培訓事業群」 | 內部組織資訊；原專案也註明畫面上的單位名稱不宜外流 |
| 原型與種子資料中的示範人名 | 換成「王小明」、「示範講師甲／乙／丙／丁」等明顯的佔位名稱 | 避免與真實人物同名 |
| 測試帳號網域、機構官網網址 | 改為 `example.org` | 機構網址 |
| `.env`、模型與語音服務的端點 | 不收錄；`.env.example` 只留變數名稱與 `YOUR_…` 佔位符 | 機密與雲端資源資訊 |
| `test/test.env` 的本機路徑 | 改為通用的暫存路徑 | 本機環境資訊 |
| 一段描述目前資安核准狀態的程式註解 | 改寫成中性的設定範例 | 內部核准紀錄 |
| 主管導入建議書、規格說明書、給資訊單位的部署需求、給單位窗口的上傳說明、啟動與上線說明 | 不收錄，本 README 另寫架構摘要 | 含預算、試辦規劃、核准狀態與內部流程 |
| 原型展示站（靜態打包、雲端展示網址、兩版差異說明與其建置腳本） | 不收錄 | 部署資訊與內部比較文件 |
| 原始使用說明截圖 | 不收錄；`web/help/` 與 `docs/screenshots/` 全部以去識別化後的程式、合成資料與假模型重新截取 | 舊截圖含原始機構名稱、單位名稱、人數與示範人名 |
| `node_modules`、資料庫、備份、記錄檔、初始帳號檔 | 不收錄 | 建置產物與執行資料 |

原型頁面中的示範內容（工具說明、範本、會議逐字稿、問卷意見等）原本就是為展示而編寫的假資料，本 repo 只替換了上述名稱，沒有改動功能。
