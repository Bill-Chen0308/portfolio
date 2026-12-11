// 建立初始資料：工具清單、官方範本、知識空間、三個測試帳號。重複執行不會覆蓋已有資料。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR, now } from './db.js';
import { hashPassword } from './auth.js';
import { indexDoc } from './kb.js';
import { RUNNERS } from './tools-config.js';

const seed = JSON.parse(fs.readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8'));

for (const t of seed.tools) {
  const page = t.page || (RUNNERS[t.code] ? `工具.html?code=${t.code}` : null);
  db.prepare(`INSERT OR IGNORE INTO tools (code, type, name, status, lv, uses_base, votes_base, page) VALUES (?,?,?,?,?,?,?,?)`)
    .run(t.code, t.type || 'query', t.name, t.status, t.lv, t.uses || 0, t.votes || 0, page);
  // 已有資料庫時：新做好的工具補上頁面，規劃中的工具做好後改為 Beta（不動管理員改過的其他狀態）
  db.prepare('UPDATE tools SET page = ? WHERE code = ? AND page IS NULL').run(page, t.code);
  if (t.status === 'beta') db.prepare("UPDATE tools SET status = 'beta' WHERE code = ? AND status = 'plan'").run(t.code);
}

for (const t of seed.templates) {
  db.prepare(`INSERT OR IGNORE INTO templates (id, title, cat, unit, src, by_name, owner_unit, descr, body, ex, status, users_base, adopt_base, likes_base, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,'public',?,?,?,?)`)
    .run(t.id, t.title, t.cat, t.unit, t.src, t.by, t.by.split(' · ')[0], t.desc, t.body, t.ex, t.users, t.adopt, t.likes, now());
}

for (const s of seed.spaces) {
  const added = db.prepare(`INSERT OR IGNORE INTO kb_spaces (id, icon, name, owner, lv, total_base, sync, access) VALUES (?,?,?,?,?,?,?,?)`)
    .run(s.id, s.icon, s.name, s.owner, s.lv, s.total, s.sync, s.access);
  if (!added.changes) continue;
  for (const [name, type, version, updated, health, excerpt] of s.docs) {
    const doc = db.prepare(`INSERT INTO kb_docs (space_id, name, type, version, updated, health, excerpt, chars, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(s.id, name, type, version, updated, health, excerpt || '', (excerpt || '').length, now());
    if (excerpt) indexDoc(Number(doc.lastInsertRowid), s.id, `${name}\n${excerpt}`);
  }
  for (const [question, n] of s.gaps) {
    db.prepare('INSERT OR IGNORE INTO kb_gaps (space_id, question, n, updated_at) VALUES (?,?,?,?)').run(s.id, question, n, now());
  }
}

const ACCOUNTS = [
  ['admin@example.org', '平台管理員', '資訊部', '系統管理', 'admin'],
  ['liaison@example.org', '單位窗口', '培訓發展部', '單位窗口', 'liaison'],
  ['staff@example.org', '王小明', '培訓發展部', '專員', 'staff'],
];
const created = [];
for (const [email, name, unit, title, role] of ACCOUNTS) {
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) continue;
  const password = crypto.randomBytes(9).toString('base64url');
  db.prepare('INSERT INTO users (email, name, unit, title, role, pass_hash, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(email, name, unit, title, role, hashPassword(password), now());
  created.push(`${email}\t${password}\t${name}（${role}）`);
}
if (created.length) {
  const file = path.join(DATA_DIR, '初始帳號.txt');
  fs.appendFileSync(file, `${created.join('\n')}\n`);
  console.log(`已建立 ${created.length} 個測試帳號，密碼存在：${file}`);
}
console.log('初始資料完成');
