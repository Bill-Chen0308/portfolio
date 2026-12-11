// 資料庫：SQLite（Node 內建）。資料放在專案外，避免 OneDrive 同步時損毀資料庫。
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA_DIR = process.env.APP_DATA_DIR || path.join(os.homedir(), '.ai-workbench');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'aiwb.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, title TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff','liaison','admin')),
  pass_hash TEXT NOT NULL, failed INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_state (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL,
  updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS tools (
  code TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, lv INTEGER NOT NULL,
  uses_base INTEGER DEFAULT 0, votes_base INTEGER DEFAULT 0, page TEXT
);
CREATE TABLE IF NOT EXISTS tool_votes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL, PRIMARY KEY (user_id, code)
);
CREATE TABLE IF NOT EXISTS tool_feedback (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, user_id INTEGER, unit TEXT, type TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_requests (
  id INTEGER PRIMARY KEY, user_id INTEGER, unit TEXT, name TEXT NOT NULL, descr TEXT, lv INTEGER DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_runs (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL,
  title TEXT NOT NULL, summary TEXT DEFAULT '', output TEXT DEFAULT '', lv INTEGER NOT NULL, href TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, cat TEXT NOT NULL, unit TEXT NOT NULL, src TEXT NOT NULL, by_name TEXT NOT NULL,
  owner_unit TEXT NOT NULL, owner_id INTEGER, descr TEXT DEFAULT '', body TEXT NOT NULL, ex TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'public' CHECK (status IN ('review','public','returned','archived','withdrawn')),
  note TEXT DEFAULT '', down INTEGER DEFAULT 0, users_base INTEGER DEFAULT 0, adopt_base INTEGER DEFAULT 0,
  likes_base INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS template_likes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, tpl_id TEXT NOT NULL, PRIMARY KEY (user_id, tpl_id)
);
CREATE TABLE IF NOT EXISTS template_uses (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, tpl_id TEXT NOT NULL, uses INTEGER DEFAULT 1,
  last_at INTEGER NOT NULL, PRIMARY KEY (user_id, tpl_id)
);
CREATE TABLE IF NOT EXISTS template_reports (
  id INTEGER PRIMARY KEY, tpl_id TEXT NOT NULL, user_id INTEGER, unit TEXT, type TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, handled_by INTEGER, handled_at INTEGER
);

CREATE TABLE IF NOT EXISTS kb_spaces (
  id TEXT PRIMARY KEY, icon TEXT, name TEXT NOT NULL, owner TEXT NOT NULL, lv INTEGER NOT NULL,
  total_base INTEGER DEFAULT 0, sync TEXT DEFAULT '', access TEXT DEFAULT '全機構同仁'
);
CREATE TABLE IF NOT EXISTS kb_docs (
  id INTEGER PRIMARY KEY, space_id TEXT NOT NULL REFERENCES kb_spaces(id) ON DELETE CASCADE, name TEXT NOT NULL,
  type TEXT DEFAULT 'txt', version TEXT DEFAULT '', updated TEXT DEFAULT '', health TEXT DEFAULT 'ok', excerpt TEXT DEFAULT '',
  review TEXT NOT NULL DEFAULT 'published' CHECK (review IN ('pending','published','returned')),
  uploaded_by INTEGER, uploader TEXT DEFAULT '', chars INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks USING fts5(tok, doc_id UNINDEXED, space_id UNINDEXED, raw UNINDEXED);
CREATE TABLE IF NOT EXISTS kb_gaps (
  id INTEGER PRIMARY KEY, space_id TEXT NOT NULL, question TEXT NOT NULL, n INTEGER DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','skip','done')), updated_at INTEGER NOT NULL,
  UNIQUE (space_id, question)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, user_name TEXT, action TEXT NOT NULL, lv INTEGER,
  result TEXT DEFAULT '成功', kind TEXT DEFAULT 'ok'
);
CREATE TABLE IF NOT EXISTS usage_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, unit TEXT, feature TEXT NOT NULL, code TEXT,
  provider TEXT, lv INTEGER, in_tokens INTEGER DEFAULT 0, out_tokens INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, icon TEXT DEFAULT 'bell',
  text TEXT NOT NULL, href TEXT DEFAULT '', read INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
-- AI 對話的工作資料夾分享給同單位：id 是「擁有者編號-資料夾編號」，檔案內容只留在伺服器
CREATE TABLE IF NOT EXISTS shared_folders (
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, descr TEXT DEFAULT '', instr TEXT DEFAULT '', lv INTEGER NOT NULL,
  files TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
-- 工具的使用效益：同仁用完工具後回饋「有沒有幫上忙、大約省多少分鐘」，交給工具負責單位的窗口與管理員
CREATE TABLE IF NOT EXISTS tool_ratings (
  run_id INTEGER PRIMARY KEY, code TEXT NOT NULL, user_id INTEGER, unit TEXT, owner_unit TEXT,
  rating TEXT NOT NULL CHECK (rating IN ('good','fix','no')), saved INTEGER DEFAULT 0, text TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ratings_at ON tool_ratings (created_at);
-- 試用中工具的上線條件：管理員填的抽樣核對結果、資安審查、使用說明；沒填的工具沿用導入評估時的初始資料
CREATE TABLE IF NOT EXISTS tool_gates (
  code TEXT PRIMARY KEY, sampled INTEGER NOT NULL, correct INTEGER NOT NULL, target INTEGER NOT NULL,
  review INTEGER NOT NULL DEFAULT 0, docs INTEGER NOT NULL DEFAULT 0, updated_by TEXT, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_user ON tool_runs (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_at ON usage_log (at);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications (user_id, read);
`);

// 舊資料庫補欄位：語音轉文字的錄音分鐘數（用來估算語音服務費用）
if (!db.prepare('PRAGMA table_info(usage_log)').all().some((c) => c.name === 'minutes')) {
  db.exec('ALTER TABLE usage_log ADD COLUMN minutes INTEGER DEFAULT 0');
}

// 舊資料庫補欄位：工具需求的處理結果（暫不採用的原因、處理時間）
if (!db.prepare('PRAGMA table_info(tool_requests)').all().some((c) => c.name === 'note')) {
  db.exec("ALTER TABLE tool_requests ADD COLUMN note TEXT DEFAULT ''; ALTER TABLE tool_requests ADD COLUMN handled_at INTEGER;");
}

// 舊資料庫的範本狀態沒有「已撤回」（本人撤回）：SQLite 不能改 CHECK，改名後照新規格重建再搬資料
const tplSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'templates'").get().sql;
if (!tplSql.includes("'withdrawn'")) {
  db.exec(`BEGIN;
    ALTER TABLE templates RENAME TO templates_old;
    ${tplSql.replace("'archived')", "'archived','withdrawn')")};
    INSERT INTO templates SELECT * FROM templates_old;
    DROP TABLE templates_old;
    COMMIT;`);
}

export const now = () => Date.now();

// 操作都留下稽核紀錄；不記錄對話或文件內容
export function audit(user, action, { lv = null, result = '成功', kind = 'ok' } = {}) {
  db.prepare('INSERT INTO audit_log (at, user_id, user_name, action, lv, result, kind) VALUES (?,?,?,?,?,?,?)')
    .run(now(), user ? user.id : null, user ? user.name : '系統', action, lv, result, kind);
}

export function notify(userId, text, href = '', icon = 'bell') {
  db.prepare('INSERT INTO notifications (user_id, icon, text, href, created_at) VALUES (?,?,?,?,?)').run(userId, icon, text, href, now());
}

// 通知某個單位的窗口；沒有窗口時通知平台管理員
export function notifyLiaisons(unit, text, href = '', icon = 'bell') {
  let rows = db.prepare("SELECT id FROM users WHERE role = 'liaison' AND unit = ? AND active = 1").all(unit);
  if (!rows.length) rows = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all();
  rows.forEach((r) => notify(r.id, text, href, icon));
}
