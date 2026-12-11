/**
 * 將 教材/IELTS 5000 words.pdf 轉為 app/words.json
 *
 * 注意：來源 PDF 為第三方教材，不包含在公開版 repo 中（教材/ 已被 .gitignore 忽略）。
 * 若要執行，請自備有權使用的字彙 PDF 放到 教材/ 並調整檔名；執行後會覆寫 app/words.json 的示範資料。
 *
 * 相較於初版，這一版修正了三個造成大量單字遺漏的問題：
 *   1. 逐行解析而非整篇文字流比對，釋義換行不再導致整筆被丟棄
 *   2. 詞性清單擴充（pron./int./abbr. 等），並支援 "adv. /adj." 這種多詞性標記
 *   3. 處理 PDF 雙欄排版把別筆內容黏進釋義的情況
 *
 * 用法：node convert.js
 */
const fs = require("fs");
const path = require("path");
const PDFParser = require("pdf2json");

const pdfPath = path.join(__dirname, "教材", "IELTS 5000 words.pdf");
const targetPath = path.join(__dirname, "app", "words.json");

const POS =
  "(?:adj|adv|vt|vi|v|n|prep|conj|pron|num|art|aux|int|interj|abbr|phr)\\.";
const WORD = "[a-zA-Z][a-zA-Z\\-'’]*(?:\\s*\\([a-zA-Z\\s/]+\\))?";
const lineEntryRe = new RegExp(
  `^(${WORD})\\s+((?:${POS})(?:\\s*/\\s*${POS})*)\\s*(.*)$`
);
const inlineEntryRe = new RegExp(
  `(?<=[\\u4e00-\\u9fa5）)\\]】]\\s)(${WORD})\\s+((?:${POS})(?:\\s*/\\s*${POS})*)\\s`,
  "g"
);
const POS_TOKEN_RE = new RegExp(`^${POS}$`);

const cleanDef = (d) =>
  d.replace(/\s+/g, " ").replace(/^[\s、,，;；:：]+|[\s、,，;；]+$/g, "").trim();

/** 釋義的合法結構為「內容 [ / 詞性 內容 ]*」，不符者視為跨欄雜訊並截斷 */
function stripColumnNoise(def) {
  const tokens = def.split(/\s+/).filter(Boolean);
  const kept = [];
  let state = "content";
  for (const t of tokens) {
    if (state === "content") {
      kept.push(t);
      state = "slash";
    } else if (state === "slash") {
      if (t === "/") {
        kept.push(t);
        state = "pos";
      } else break;
    } else {
      if (POS_TOKEN_RE.test(t)) {
        kept.push(t);
        state = "content";
      } else break;
    }
  }
  return kept
    .join(" ")
    .replace(/\s*\/\s*(?:[a-z]+\.)?\s*$/, "")
    .replace(/[\s、,，;；\/]+$/, "")
    .trim();
}

function parseEntries(fullText) {
  const entries = [];
  let current = null;

  const push = (word, pos, def) => {
    word = word.replace(/\s*\(.*\)\s*$/, "").trim();
    def = stripColumnNoise(
      cleanDef(def)
        .replace(/\s*\([^)）]*$/, "")
        .replace(/\s+[a-zA-Z][a-zA-Z\s\-'\/]{2,}$/, "")
    );
    if (!word || word.length < 2 || def.length < 2) return;
    if (!/[一-龥]/.test(def)) return;
    if (/^(page|ielts|http|www|com)$/i.test(word)) return;
    entries.push({ word, partOfSpeech: pos.replace(/\s+/g, ""), definition: def });
  };

  const flush = () => {
    if (!current) return;
    const { word, pos, def } = current;
    current = null;

    // 釋義中黏連了下一筆條目時，拆開處理
    const matches = [...def.matchAll(inlineEntryRe)];
    if (matches.length === 0) {
      push(word, pos, def);
      return;
    }
    const first = matches[0];
    push(word, pos, def.slice(0, first.index));
    const rest = def.slice(first.index);
    matches.forEach((m, i) => {
      const startInRest = m.index - first.index;
      const endOfHeader = startInRest + m[0].length;
      const nextStart =
        i + 1 < matches.length ? matches[i + 1].index - first.index : rest.length;
      push(m[1], m[2], rest.slice(endOfHeader, nextStart));
    });
  };

  for (const rawLine of fullText.split(/\r?\n/)) {
    const t = rawLine.trim();
    if (!t) continue;
    if (t.includes("Page (") && t.includes("Break")) continue;
    if (/^IELTS 5000 words$/i.test(t)) continue;

    const m = t.match(lineEntryRe);
    if (m) {
      flush();
      current = { word: m[1].trim(), pos: m[2].trim(), def: m[3] || "" };
    } else if (current) {
      current.def += " " + t;
    }
  }
  flush();
  return entries;
}

function convert() {
  if (!fs.existsSync(pdfPath)) {
    console.error("❌ 找不到 PDF 檔！請確認檔名與位置。");
    return;
  }

  const pdfParser = new PDFParser(this, 1);
  pdfParser.on("pdfParser_dataReady", () => {
    const fullText = decodeURIComponent(pdfParser.getRawTextContent());
    const entries = parseEntries(fullText);

    // 同一單字只留釋義最完整的一筆
    const byWord = new Map();
    for (const e of entries) {
      const key = e.word.toLowerCase();
      const prev = byWord.get(key);
      if (!prev || e.definition.length > prev.definition.length) byWord.set(key, e);
    }

    // 保留既有的例句（若 words.json 已存在）
    const existingExamples = new Map();
    if (fs.existsSync(targetPath)) {
      for (const w of JSON.parse(fs.readFileSync(targetPath, "utf8"))) {
        if (w.exampleEn) existingExamples.set(w.word.toLowerCase(), w);
      }
    }

    const words = [...byWord.values()].map((e, i) => {
      const prev = existingExamples.get(e.word.toLowerCase());
      return {
        id: String(i + 1),
        word: e.word,
        partOfSpeech: e.partOfSpeech,
        definition: e.definition,
        displayHeader: `${e.word} ${e.partOfSpeech} ${e.definition}`,
        exampleEn: prev?.exampleEn || "",
        exampleZh: prev?.exampleZh || "",
        tag: "學術字彙",
      };
    });

    fs.writeFileSync(targetPath, JSON.stringify(words, null, 1), "utf8");
    const withExample = words.filter((w) => w.exampleEn).length;
    console.log(`✅ 共產出 ${words.length} 個單字（其中 ${withExample} 個已有例句）`);
  });

  pdfParser.loadPDF(pdfPath);
}

convert();
