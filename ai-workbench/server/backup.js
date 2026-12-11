// 資料庫備份：用 SQLite 的 VACUUM INTO 產生完整快照，伺服器不用停。
// 伺服器每天自動備份一次；也可以手動執行 npm run backup。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, DATA_DIR } from './db.js';

export const BACKUP_DIR = process.env.APP_BACKUP_DIR || path.join(DATA_DIR, 'backups');
const KEEP = Math.max(1, Number(process.env.APP_BACKUP_KEEP) || 14); // 保留最近幾份
const NAME = /^aiwb-(\d{8})-(\d{6})\.db$/;

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR).filter((f) => NAME.test(f)).sort();
}

// 最近一次備份的時間（毫秒），沒有備份回傳 null
export function lastBackupAt() {
  const last = listBackups().at(-1);
  return last ? fs.statSync(path.join(BACKUP_DIR, last)).mtimeMs : null;
}

export function backup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = path.join(BACKUP_DIR, `aiwb-${stamp()}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  // 只留最近 KEEP 份
  const all = listBackups();
  all.slice(0, Math.max(0, all.length - KEEP)).forEach((f) => fs.rmSync(path.join(BACKUP_DIR, f)));
  return file;
}

// 今天還沒備份才備份
export function dailyBackup() {
  const today = stamp().slice(0, 8);
  return listBackups().some((f) => f.startsWith(`aiwb-${today}`)) ? null : backup();
}

// 手動執行：npm run backup
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = backup();
  console.log(`已備份到：${file}`);
  console.log(`備份資料夾共 ${listBackups().length} 份（保留最近 ${KEEP} 份）`);
}
