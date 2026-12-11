// 從備份還原資料庫：npm run restore -- <備份檔名或路徑>
// 請先停止伺服器。還原前會把目前的資料庫另存一份，還原錯了可以再換回來。
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = process.env.APP_DATA_DIR || path.join(os.homedir(), '.ai-workbench');
const BACKUP_DIR = process.env.APP_BACKUP_DIR || path.join(DATA_DIR, 'backups');
const DB = path.join(DATA_DIR, 'aiwb.db');

const fail = (msg) => { console.error(msg); process.exit(1); };
const arg = process.argv[2];
if (!arg) {
  const list = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort() : [];
  console.log('用法：npm run restore -- <備份檔名>');
  console.log(list.length ? `可用的備份（${BACKUP_DIR}）：\n${list.map((f) => `  ${f}`).join('\n')}` : `備份資料夾裡沒有備份：${BACKUP_DIR}`);
  process.exit(list.length ? 0 : 1);
}
const src = fs.existsSync(arg) ? path.resolve(arg) : path.join(BACKUP_DIR, arg);
if (!fs.existsSync(src)) fail(`找不到備份檔：${src}`);

// 伺服器還在跑就不還原，避免資料庫被覆蓋到一半
const running = await fetch(`http://127.0.0.1:${process.env.PORT || 8765}/healthz`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
if (running) fail('伺服器還在執行，請先停止伺服器再還原');

// 先確認備份檔是完整的資料庫
try {
  const check = new DatabaseSync(src, { readOnly: true });
  const ok = check.prepare('PRAGMA integrity_check').get();
  const users = check.prepare('SELECT COUNT(*) n FROM users').get().n;
  check.close();
  if (Object.values(ok)[0] !== 'ok') fail('備份檔損毀，沒有還原');
  console.log(`備份檔檢查通過（${users} 個帳號）`);
} catch (err) {
  fail(`備份檔無法讀取，沒有還原：${err.message}`);
}

// 目前的資料庫正在使用中（伺服器沒停）時，改名會失敗
const pad = (n) => String(n).padStart(2, '0');
const d = new Date();
const keep = path.join(BACKUP_DIR, `before-restore-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.db`);
fs.mkdirSync(BACKUP_DIR, { recursive: true });
try {
  if (fs.existsSync(DB)) {
    const cur = new DatabaseSync(DB);
    cur.exec(`VACUUM INTO '${keep.replace(/'/g, "''")}'`);
    cur.close();
    for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) if (fs.existsSync(f)) fs.rmSync(f);
  }
  fs.copyFileSync(src, DB);
} catch (err) {
  fail(`還原失敗，請先停止伺服器再試一次：${err.message}`);
}
console.log(`已還原：${path.basename(src)}`);
if (fs.existsSync(keep)) console.log(`還原前的資料庫另存在：${keep}`);
console.log('請重新啟動伺服器。');
