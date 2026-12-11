# 陳騏英 程式開發作品集｜Chi-Ying Chen — Software Portfolio

*LLM applications for financial education and compliance. M.A. student in Economics at National Taiwan University.*

國立台灣大學經濟學研究所碩士生。這裡收錄我開發的 AI 應用程式：四個是在金融訓練機構實習期間做的專案（已去識別化），一個是個人專案。每個資料夾都有自己的 README，說明背景、我的角色、架構與執行方式。

| 專案 | 內容 | 技術 | 狀態 |
| --- | --- | --- | --- |
| [CFP 課程小助手](cfp-faq-agent/) | 只依官方 FAQ 回答的學員客服 Agent：混合檢索、三層安全防護、追問釐清、轉人工信件草稿、維運後台 | Python、FastAPI、Azure OpenAI | 測試部署 |
| [AI 工作台](ai-workbench/) | 機構內部 AI 工具平台：依資料機敏等級（L1–L3）分流模型、角色權限、稽核紀錄、附出處的知識庫、個資與金鑰偵測 | Node.js、Express、SQLite FTS5 | 展示版，尚未正式上線 |
| [AFP／CFP 解題助手](afp-cfp-exam-assistant/) | 解題助手的架構設計，以及驗證題庫正確性的決定性檢查工具 | Python | 架構與題庫驗證完成 |
| [AI 聊天機器人工作坊](ai-chatbot-workshop/) | 給初學者的 AI 聊天機器人範本與教學指南（AI 營養師「小綠」） | Flask、Gemini API | 已授課 |
| [雅思小幫手 IELTS Helper](ielts-helper/) | 單字練習、測驗、限時寫作模考與 AI 作文批改（個人專案） | Next.js、TypeScript、Claude API | 個人使用中 |

## 關於這個作品集

- **開發方式：** 由我負責需求定義、架構設計、測試與驗收，程式碼以 Claude Code 輔助撰寫。
- **去識別化：** 實習期間的專案已移除機構名稱、內部資料、真實個案、官方知識庫內容、金鑰、內部網址與人名；單位名稱、示範資料與截圖皆為虛構或以去識別化後的程式重新擷取。
- **著作權：** 未另外標示授權的內容保留所有權利。
