// 知識庫：文件切段、中文雙字索引、檢索與權限。
import { db, now } from './db.js';

// 組織架構：判斷同仁能不能讀某個知識空間
export const ORG = {
  培訓事業群: ['培訓發展部', '創新科技部', '數位學習部', '客服營運部'],
  測評事業群: ['認證業務部', '職涯服務部', '測驗行政部'],
  推廣事業群: ['出版傳播部', '金融教育部'],
  營運管理群: ['國際交流部', '行政管理部', '公共關係部'],
  研究部: ['研究部'],
  資訊部: ['資訊部'],
};
const groupOf = (unit) => Object.keys(ORG).find((g) => ORG[g].includes(unit));

export function canRead(space, user) {
  if (user.role === 'admin' || space.access.includes('全機構')) return true;
  return space.access.includes(user.unit) || space.access.includes(groupOf(user.unit) || '\u0000');
}
export const canManage = (space, user) => user.role === 'admin' || (user.role === 'liaison' && space.owner.includes(user.unit));

// 中文沒有空格：連續的中文切成雙字，英數保留整個字
export function tokens(text) {
  const out = [];
  for (const run of String(text).toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) || []) {
    if (/^[a-z0-9]/.test(run)) { out.push(run); continue; }
    const c = [...run];
    if (c.length === 1) out.push(c[0]);
    for (let i = 0; i + 1 < c.length; i += 1) out.push(c[i] + c[i + 1]);
  }
  return out;
}

const CHUNK = 500;
const OVERLAP = 80;

export function indexDoc(docId, spaceId, text) {
  db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(docId);
  const ins = db.prepare('INSERT INTO kb_chunks (tok, doc_id, space_id, raw) VALUES (?,?,?,?)');
  for (let i = 0; i < text.length; i += CHUNK - OVERLAP) {
    const raw = text.slice(i, i + CHUNK);
    ins.run(tokens(raw).join(' '), docId, spaceId, raw);
    if (i + CHUNK >= text.length) break;
  }
}

// 只找同仁讀得到、等級不高於這次對話等級的空間，L2 內容不會流到 L1 模型
export function readableSpaces(user, level) {
  return db.prepare('SELECT * FROM kb_spaces').all().filter((s) => s.lv <= level && canRead(s, user));
}

const STOP = new Set(['請問', '什麼', '怎麼', '如何', '可以', '是否', '多少', '哪些', '一下', '幫我']);

export function search(query, spaceIds, limit = 6) {
  const terms = [...new Set(tokens(query))].filter((t) => !STOP.has(t));
  if (!terms.length || !spaceIds.length) return [];
  const match = terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
  const marks = spaceIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT c.doc_id, c.raw, d.name, d.space_id, s.name AS space, bm25(kb_chunks) AS score
    FROM kb_chunks c JOIN kb_docs d ON d.id = c.doc_id JOIN kb_spaces s ON s.id = d.space_id
    WHERE kb_chunks MATCH ? AND c.space_id IN (${marks}) AND d.review = 'published'
    ORDER BY score LIMIT ?`).all(match, ...spaceIds, limit * 3);
  // 至少要對到兩個詞才算相關，避免只因為一個常見字就硬湊答案
  const need = Math.min(2, terms.length);
  return rows.filter((r) => terms.filter((t) => tokens(r.raw).includes(t)).length >= need).slice(0, limit);
}

export const referenceBlock = (hits) => hits.map((h, i) => `[${i + 1}]《${h.name}》（${h.space}）\n${h.raw}`).join('\n\n');

export function recordGap(spaceId, question) {
  const q = String(question).trim().slice(0, 120);
  if (!q) return;
  db.prepare(`INSERT INTO kb_gaps (space_id, question, updated_at) VALUES (?,?,?)
    ON CONFLICT (space_id, question) DO UPDATE SET n = n + 1, updated_at = excluded.updated_at, status = CASE WHEN status = 'done' THEN 'open' ELSE status END`)
    .run(spaceId, q, now());
}
