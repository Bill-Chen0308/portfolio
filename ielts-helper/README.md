# 雅思小幫手 IELTS Helper

*An IELTS study companion: vocabulary trainer, quizzes, timed writing mock exams and Claude-powered essay grading.*

## 動機

我自己正在準備雅思，發現背單字、練寫作、找人批改分散在不同工具，而且作文很難即時拿到具體回饋。因此做了這個網頁，把「背單字 → 測驗 → 寫作模擬考 → AI 批改」串成一個每天都能用的練習流程。

## 主要功能

- **單字學習**：依字庫來源抽 10 字、全字庫搜尋、發音與例句朗讀、收藏
- **同義替換**：單字卡可展開整組同義字，逐字顯示詞性、釋義與例句；每個同義字都能單獨收藏
- **多義字收藏**：多義字可只勾選需要的義項，收藏清單只顯示所選意思
- **測驗中心**：例句挖空、聽寫（瀏覽器唸字、紙上作答後對答案）、單字卡自測、選擇題、混合；答錯自動收進錯題本，答對即移出
- **寫作模擬考**：完整 60 分鐘或單考 Task 1／Task 2，倒數計時、即時字數；交卷後 AI 批改並依官方權重（Task 2 為 Task 1 兩倍）計算總分
- **AI 作文批改**：拍照上傳手寫作文或貼上文字（可另附題目照片），以 Band 7.0 標準給四項分數、最小範圍紅筆修正、Band 7 改寫範文與推薦單字
- **學習統計**：連續學習天數、正確率、近 10 回成績走勢
- **我的字庫**：單筆新增或批次匯入 JSON 自訂單字，自動併入學習與測驗

## 技術棧

Next.js 16（App Router）· React 19 · TypeScript · Tailwind CSS 4 · Anthropic SDK（Claude，Structured Outputs + zod）· Web Speech API · lucide-react · localStorage

## 架構

```
app/
  page.tsx              主頁：分頁切換、字庫來源、搜尋、收藏
  api/grade/route.ts    批改 API：伺服器端呼叫 Claude，金鑰不會傳到瀏覽器
  words.json            字庫（公開版為 20 字示範資料）
components/             WordCard、Quiz、MockExam、EssayGrader、Stats、CustomWords
lib/
  grading.ts            批改結果的 zod schema（同時約束模型輸出與前端型別）
  senses.ts             把中文釋義拆成可個別收藏的義項
  storage.ts            localStorage 存取（收藏、錯題本、測驗與批改紀錄）
  examQuestions.ts      模擬考題庫
convert.js              從字彙 PDF 解析出 words.json 的轉檔腳本
```

除了作文批改之外全部在瀏覽器端執行，學習紀錄存在 localStorage（不跨裝置同步）。批改時，照片先在瀏覽器壓縮到長邊 1600px，再由 `/api/grade` 送給 Claude，回傳結構化的分數、修正與範文。

## 開發方式

2026 年 8 月至 10 月開發。功能需求、設計取捨與驗收由我主導，實作使用 Claude Code 協助完成（commit 紀錄中標有 Co-Authored-By）。

## 如何執行

需要 Node.js 20 以上。

```bash
npm install
cp .env.example .env.local   # 填入 ANTHROPIC_API_KEY
npm run dev                  # 開啟 http://localhost:3000
```

| 環境變數 | 說明 |
|---|---|
| `ANTHROPIC_API_KEY` | 作文批改與模擬考批改需要；未設定時只有批改功能無法使用 |
| `ANTHROPIC_MODEL` | 選填，批改使用的模型，預設 `claude-opus-5` |

Windows PowerShell 若遇到執行原則錯誤，改用 `npm.cmd run dev`。

## 資料來源與授權說明

- **字庫**：我自用的版本約 4,981 字，整理自第三方字彙教材 PDF 與補習班講義，著作權不屬於我，因此**公開版沒有收錄**。`app/words.json` 改為 20 字示範資料，釋義與例句是自行撰寫的，只用來展示功能與資料格式。
- **模擬考題目**：Task 1 的 15 題題目與數據為自行編寫的虛構資料；Task 2 原本使用講義收錄的考古題，公開版改為 6 題自行撰寫的範例題。
- **使用自己的字庫**：可在「我的字庫」匯入 JSON，或依相同格式替換 `app/words.json`。每筆欄位：`id`、`word`、`partOfSpeech`、`definition`（`、` 分隔義項，` / n. ` 分隔詞性）、`exampleEn`、`exampleZh`、`tag`（`學術字彙`／`主題高頻字`／`同義替換`），選填 `synonyms`、`synonymGroup`、`topic`。
- AI 批改結果僅供練習參考，不代表官方評分。本專案與 IELTS 官方機構無關。
