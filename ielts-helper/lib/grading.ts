import { z } from "zod";

// 作文批改結果的結構定義：後端用來約束模型輸出，前端用來取得型別
const CriterionSchema = z.object({
  band: z.number().describe("0-9，以 0.5 為單位"),
  comment: z.string().describe("繁體中文評語，2-4 句，具體指出達標與不足之處"),
});

export const GradeResultSchema = z.object({
  transcription: z
    .string()
    .describe(
      "作文全文（英文）。若來源是照片，請逐字轉錄，保留原始拼字與文法錯誤，不要修正；段落之間以空行分隔"
    ),
  wordCount: z.number().describe("作文字數"),
  overallBand: z.number().describe("整體分數 0-9，以 0.5 為單位"),
  criteria: z.object({
    taskResponse: CriterionSchema.describe("Task Response / Task Achievement"),
    coherence: CriterionSchema.describe("Coherence and Cohesion"),
    lexical: CriterionSchema.describe("Lexical Resource"),
    grammar: CriterionSchema.describe("Grammatical Range and Accuracy"),
  }),
  corrections: z
    .array(
      z.object({
        original: z
          .string()
          .describe(
            "原文中有錯誤的片段，必須與 transcription 中的文字「一字不差」地完全相同（含大小寫與標點），以便前端定位標記"
          ),
        corrected: z.string().describe("修正後的正確寫法（英文）"),
        type: z.enum(["grammar", "vocabulary", "spelling", "punctuation", "style"]),
        explanation: z.string().describe("繁體中文，一句話說明為什麼要改"),
      })
    )
    .describe("逐項錯誤修正，依原文出現順序排列，涵蓋所有影響分數的錯誤"),
  strengths: z.array(z.string()).describe("繁體中文，2-4 點做得好的地方"),
  improvements: z
    .array(z.string())
    .describe("繁體中文，3-5 點依優先順序排列、要達到 7.0 最該改進的具體行動"),
  band7Rewrite: z
    .string()
    .describe("以 Band 7 水準改寫的完整範文（英文），保留考生原本的論點與結構，段落以空行分隔"),
  summary: z.string().describe("繁體中文，3-4 句總評，語氣像一位專業但鼓勵人的雅思老師"),
  recommendedVocab: z
    .array(
      z.object({
        term: z.string().describe("推薦的單字或片語（英文）"),
        partOfSpeech: z.string().describe("詞性，如 n. / v. / adj. / phr."),
        meaning: z.string().describe("繁體中文釋義"),
        example: z.string().describe("一句貼近這篇作文主題、Band 7 水準的英文例句，必須包含該單字或片語"),
        tip: z.string().describe("繁體中文，一句話說明這個字在這篇作文哪裡可以用、能取代原本哪個較弱的表達"),
      })
    )
    .describe("3-5 個能讓這篇作文升級的實用單字或片語，必須是考生原文沒用過、且與題目主題相關的"),
  encouragement: z
    .string()
    .describe("繁體中文，1-2 句真誠、有活力的鼓勵，要提到這篇作文一個具體的亮點；稱呼一律用「妳」"),
});

export type GradeResult = z.infer<typeof GradeResultSchema>;
export type Correction = GradeResult["corrections"][number];

export const CORRECTION_TYPE_LABEL: Record<Correction["type"], string> = {
  grammar: "文法",
  vocabulary: "用字",
  spelling: "拼字",
  punctuation: "標點",
  style: "風格",
};
