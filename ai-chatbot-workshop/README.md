# AI 聊天機器人工作坊教學範本：AI 營養師「小綠」聊天機器人

*A beginner-friendly Flask + Gemini chatbot template and a hands-on workshop on building chatbots with AI agents (2026)*

## 背景與目標

AI 聊天機器人入門工作坊，對象是**沒有程式背景**的學員，範例以金融業的工作情境為主。課程目標不是教寫程式，而是讓學員理解：

- AI Chatbot 給答案、AI Agent 給結果——差在會拆解、會用工具、會檢查修正、會做到完成；
- 一個聊天機器人由「前端（用餐區）＋後端（廚房）＋AI 大腦（外聘主廚）」組成；
- 只要把需求說清楚（目標／背景／限制／產出），寫程式可以交給 Agent。

為此需要一個「雙擊就能跑、沒有金鑰也能示範、改一個檔案就能換角色」的範本，讓學員現場改成自己的機器人。

## 我的角色與貢獻

- 規劃整門課與**講義**：四個部分——AI Agent 是什麼、用 Agent 做機器人（前後端概念、需求描述範本、合作技巧）、範例拆解、動手做（框架工作單、換角色練習、使用 AI 的四個提醒）。
- 定義範本的功能與限制（三種「用 AI 的方式」對照、示範模式、初學者啟動流程），並負責試用與驗收。
- 範本程式是依我的需求描述以 Claude Code 撰寫——這也正是課程要示範的做法：「一段需求 → 前端 4 個檔案＋後端 4 個檔案＋README」。

## 技術棧

- **後端**：Python、Flask、requests、python-dotenv、qrcode
- **AI 服務**：Google Gemini（預設，有免費額度）、OpenAI 或任何相容 OpenAI 格式的服務、Azure OpenAI（三選一，可在網頁上切換）
- **前端**：原生 HTML／CSS／JavaScript（無框架）；SVG 動畫；瀏覽器內建語音朗讀（Web Speech API）
- **部署**：本機執行，`0.0.0.0` 監聽＋QR code，讓同一區網的人用手機掃碼使用

## 方法／架構

三個功能刻意對應三種「用 AI 的方式」：

| 功能 | 用 AI 的方式 | 做法 |
|---|---|---|
| 💬 營養諮詢 | 純聊天 | 後端把「人設（system prompt）＋整段對話」送給 AI；記憶來自每次重送對話紀錄 |
| 🎯 目標規劃 | 程式先算、AI 再想 | 後端先用公式算 BMI、BMR（Mifflin-St Jeor）、TDEE、安全減重速度（每週 ≤ 體重 1%、熱量不低於 BMR），再把數據交給 AI 產生 JSON 格式的飲食／運動／作息建議 |
| 🏋️ 虛擬教練 | 完全不用 AI | 前端以關鍵影格畫出火柴人示範 6 個動作、計次、語音口令 |

```
瀏覽器 ──▶ app.py（櫃台：路由、驗證輸入）──▶ ai.py（統一介面：Gemini／OpenAI 相容／Azure）
             │                                  ▲
             ├─▶ health.py（公式，不用 AI）      │ prompts.py（人設，最常改的檔案）
             └─▶ /api/share、/api/qr.svg（區網分享）
```

為初學者設計的防呆：

- **示範模式**：沒有金鑰也能跑；聊天會提示設定方式，目標規劃改用規則產生的備用方案。
- **金鑰檢查**：依金鑰長相判斷是哪一家服務，選錯時直接提示；儲存前先實際呼叫一次，失敗就還原設定。
- **錯誤翻譯**：把服務回傳的錯誤 JSON 濃縮成一句看得懂的話（金鑰無效、找不到部署、請求太頻繁）。
- **AI 輸出容錯**：AI 回傳的 JSON 外包了說明文字也能解析；AI 失敗時退回規則方案並附上原因。
- **金鑰只放後端**：`.env` 或網頁 ⚙️ 臨時設定（只存在記憶體，關掉程式即清除）。

## 成果與數字

- 完成整套講義與一套可直接上課使用的範本：後端 4 個 Python 檔、前端 4 個檔案、Windows 雙擊安裝／啟動檔與初學者說明（[GUIDE.md](GUIDE.md)）。
- 課堂練習設計：換人設（5 分鐘）、換名字與配色（5 分鐘）、換快速提問（3 分鐘）、進階新增運動動作。

## 專案狀態

教材與範本於 2026 年 9 月完成，作為工作坊的示範與練習範本。講義目前只有 .pptx 版本，未收錄於本 repo。

## 如何執行

需要 Python 3.10 以上。

```bash
pip install -r requirements.txt
cp .env.example .env        # 填入 GEMINI_API_KEY；不填也能用示範模式
python app.py               # 自動開啟 http://localhost:5000
```

Windows 初學者：雙擊 `安裝.bat`，再雙擊 `啟動.bat`。換成 OpenAI 相容服務或 Azure OpenAI，見 `.env.example` 的方案 B／C，或在網頁右上角 ⚙️ 設定。

```
├─ app.py          櫃台：接收網頁請求，轉交給 AI
├─ ai.py           打電話給 AI（Gemini／OpenAI 相容／Azure）
├─ prompts.py      人設與工作說明書（換角色只改這裡）
├─ health.py       BMI、熱量等公式（不用 AI）
├─ static/         index.html、style.css、app.js、coach.js
├─ 安裝.bat／啟動.bat
├─ .env.example    金鑰設定範本
└─ GUIDE.md        給學員的三步驟啟動與改造說明
```

## 去識別化說明

- 不含 `.env`、任何金鑰或雲端資源名稱；`.env.example` 只有佔位文字（Azure 端點以「你的資源名」示意）。
- 程式與介面本身不含機構或個人資訊，原樣收錄；未收錄 `__pycache__`。
- README 不提主辦機構與內部活動名稱，講義也只描述大綱、不列頁數等內部細節。
- 講義只有 .pptx 版本，未轉檔收錄，僅在上方描述大綱；若日後要公開 PDF，請先確認主辦單位同意。
