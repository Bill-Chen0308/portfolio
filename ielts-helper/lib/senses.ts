/**
 * 把中文釋義拆成可individually選取的「義項」。
 *
 * 字庫釋義有三層結構：
 *   " / "  分隔詞性群組        例：土著的；土生土長的 / n. 澳洲原住民
 *   "、"   分隔同詞性的不同義項  例：吸收、消減；緩解（…）、理解；掌握（…）
 *   "；"   分隔同義項內的近義詞  例：憎惡；憎恨；厭惡（視為同一個義項）
 *
 * 括號內的頓號不是分隔符（例：「緩解（衝力、震動、改變等）」是一個義項）。
 */

export interface Sense {
  /** 該義項的詞性，取自釋義中的標記，沒有標記時沿用單字本身的詞性 */
  pos: string;
  /** 義項內容（可能含「；」分隔的近義詞） */
  text: string;
}

const POS_RE = /^((?:n|v|vt|vi|adj|adv|prep|conj|phr|pron)\.)\s*(.*)$/;

/** 以指定分隔符切割，但略過括號內的內容 */
function splitTopLevel(s: string, sep: RegExp): string[] {
  const out: string[] = [];
  let buf = "";
  let depth = 0;
  for (const ch of s) {
    if (ch === "（" || ch === "(") depth++;
    else if (ch === "）" || ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && sep.test(ch)) {
      out.push(buf);
      buf = "";
    } else buf += ch;
  }
  out.push(buf);
  return out;
}

const trimSense = (s: string) =>
  s.trim().replace(/^[；;，,、]+/, "").replace(/[；;，,、]+$/, "").trim();

export function splitSenses(definition?: string, fallbackPos?: string): Sense[] {
  const d = (definition || "").trim();
  if (!d) return [];
  const out: Sense[] = [];
  // 1) 先切詞性群組
  for (const group of d.split(/\s+\/\s+/)) {
    const m = group.match(POS_RE);
    const pos = m ? m[1] : out.length === 0 ? fallbackPos || "" : out[out.length - 1].pos;
    const body = m ? m[2] : group;
    // 2) 再切義項（括號內的頓號不算）
    for (const part of splitTopLevel(body, /、/)) {
      const text = trimSense(part);
      if (text) out.push({ pos, text });
    }
  }
  return out.length ? out : [{ pos: fallbackPos || "", text: d }];
}

/** 組合顯示字串：只取選定的義項；未指定則回傳全部 */
export function formatSenses(senses: Sense[], picked?: number[]): string {
  const list =
    picked && picked.length ? senses.filter((_, i) => picked.includes(i)) : senses;
  if (!list.length) return "";
  // 同詞性的義項以「、」併回，換詞性時插入「 / 詞性 」
  const parts: string[] = [];
  let lastPos = "";
  list.forEach((s, i) => {
    if (i === 0) {
      parts.push(s.text);
      lastPos = s.pos;
    } else if (s.pos === lastPos) {
      parts.push("、" + s.text);
    } else {
      parts.push(` / ${s.pos} ${s.text}`);
      lastPos = s.pos;
    }
  });
  return parts.join("");
}
