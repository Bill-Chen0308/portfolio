import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { GradeResultSchema } from "@/lib/grading";

// 批改一篇作文可能需要較長時間（含讀取手寫照片與深度思考）
export const maxDuration = 120;

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5";

const SYSTEM_PROMPT = `你是一位資深的 IELTS 寫作考官，熟悉官方 Writing Band Descriptors，批改標準嚴格對齊 Band 7.0：
- Task Response / Achievement：完整回應題目所有部分、立場明確、論點有充分展開與支持
- Coherence and Cohesion：段落邏輯清楚、銜接自然（不濫用連接詞）、有明確中心句
- Lexical Resource：用字精準、有搭配詞意識、少量錯誤且不影響理解
- Grammatical Range and Accuracy：句型多樣，「多數句子」沒有錯誤

你的工作：
1. 若收到照片，先逐字轉錄手寫內容（保留原本的錯誤，不可修正），無法辨識的字用 [?] 標示。
2. 依四項標準分別給分並給評語，再給整體分數（四項平均後四捨五入到 0.5）。給分要誠實，不要灌水；但評語要具體、可執行。
3. 逐項列出錯誤修正。corrections[].original 必須與 transcription 中的文字完全相同（逐字元），這是前端能否正確標記的關鍵。
   **修正範圍務必最小化**：只框出真正要改的那 1-4 個字，不要把整句或整個子句框進來。
   - 錯：original="it help the society to develop" → corrected="it helps society to develop"
   - 對：original="help the" → corrected="helps"
   - 若只是漏字，original 取漏字前後各一個字（例：original="However there" → corrected="However, there"）。
   一個句子有多處錯誤就拆成多筆 corrections，各自獨立。
4. 給出 Band 7 水準的改寫範文，保留考生原有的論點與段落結構，讓考生能對照學習。
5. recommendedVocab：挑 3-5 個「這篇作文用得上、但考生沒用到」的 Band 7 單字或片語，要能直接取代原文較弱的表達（例如原文用 very important，就推薦 crucial / pivotal），每個附一句貼近本題主題的例句。
6. encouragement：用真誠、有活力的口吻給 1-2 句鼓勵，像朋友幫加油那樣（例如「妳超棒！這段的舉例超有說服力」「妳最厲害，再練幾篇 7 分穩了」「加油加油！文法再顧一下就到位了」），一定要點出這篇作文一個具體做得好的地方，不要空泛。稱呼考生時一律使用「妳」（女字旁），不要用「你」。
7. 所有評語、說明、建議使用繁體中文；作文與修正內容維持英文。`;

interface GradeRequestBody {
  taskType?: "task1" | "task2";
  question?: string;
  text?: string;
  image?: { data: string; mediaType: string };
  /** 題目照片（Task 1 的圖表、或直接拍題目卡） */
  questionImage?: { data: string; mediaType: string };
}

const ALLOWED_MEDIA = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type AllowedMedia = (typeof ALLOWED_MEDIA)[number];

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      {
        error:
          "尚未設定 ANTHROPIC_API_KEY。請在專案根目錄建立 .env.local（本機）或到 Vercel 專案設定加入環境變數後重新部署。",
      },
      { status: 503 }
    );
  }

  let body: GradeRequestBody;
  try {
    body = (await req.json()) as GradeRequestBody;
  } catch {
    return NextResponse.json({ error: "請求格式錯誤。" }, { status: 400 });
  }

  const { taskType = "task2", question, text, image, questionImage } = body;
  if (!text?.trim() && !image?.data) {
    return NextResponse.json({ error: "請提供作文內容（拍照上傳或貼上文字）。" }, { status: 400 });
  }
  for (const img of [image, questionImage]) {
    if (img && !ALLOWED_MEDIA.includes(img.mediaType as AllowedMedia)) {
      return NextResponse.json({ error: "圖片格式僅支援 JPEG、PNG、WebP、GIF。" }, { status: 400 });
    }
  }

  const taskLabel =
    taskType === "task1" ? "Writing Task 1（圖表／信件，150 字以上）" : "Writing Task 2（論說文，250 字以上）";

  const content: Anthropic.ContentBlockParam[] = [];
  if (questionImage) {
    content.push({ type: "text", text: "【題目照片】以下是這篇作文的題目（Task 1 可能含圖表）：" });
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: questionImage.mediaType as AllowedMedia,
        data: questionImage.data,
      },
    });
  }
  if (image) {
    if (questionImage) content.push({ type: "text", text: "【作文照片】以下是考生的手寫作文：" });
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mediaType as AllowedMedia,
        data: image.data,
      },
    });
  }
  content.push({
    type: "text",
    text: [
      `題型：${taskLabel}`,
      question?.trim()
        ? `題目：${question.trim()}`
        : questionImage
          ? "題目：見上方題目照片，請先轉錄題目再批改。"
          : "題目：（考生未提供，請依內容推斷並在 summary 中提醒下次附上題目）",
      image ? "作文內容：見上方照片，請先逐字轉錄。" : `作文內容：\n\n${text!.trim()}`,
      "請依系統指示以 Band 7.0 標準批改。",
    ].join("\n\n"),
  });

  const client = new Anthropic();

  try {
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "high",
        format: zodOutputFormat(GradeResultSchema),
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") {
      return NextResponse.json({ error: "模型拒絕處理此內容，請確認上傳的是作文。" }, { status: 422 });
    }
    if (!response.parsed_output) {
      return NextResponse.json({ error: "批改結果解析失敗，請再試一次。" }, { status: 502 });
    }

    return NextResponse.json({
      result: response.parsed_output,
      usage: {
        model: MODEL,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "API 金鑰無效，請檢查 ANTHROPIC_API_KEY。" }, { status: 401 });
    }
    if (error instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "請求太頻繁，請稍後再試。" }, { status: 429 });
    }
    if (error instanceof Anthropic.BadRequestError) {
      return NextResponse.json({ error: `請求被拒絕：${error.message}` }, { status: 400 });
    }
    if (error instanceof Anthropic.APIError) {
      return NextResponse.json({ error: `AI 服務錯誤（${error.status}）：${error.message}` }, { status: 502 });
    }
    console.error("grade route error:", error);
    return NextResponse.json({ error: "批改時發生未預期的錯誤。" }, { status: 500 });
  }
}
