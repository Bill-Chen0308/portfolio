// 伺服器訊息同時寫進每天一個的記錄檔，常駐執行時看不到主控台也查得到。
// 只記伺服器自己的訊息（啟動、錯誤、開放資料失敗原因等），不記對話或文件內容。
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';

const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const time = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function setupLog(dir, keepDays = 30) {
  fs.mkdirSync(dir, { recursive: true });
  // 刪掉超過保存天數的記錄檔
  const oldest = day(new Date(Date.now() - keepDays * 864e5));
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^server-(\d{8})\.log$/);
    if (m && m[1] < oldest) fs.rmSync(path.join(dir, f));
  }
  for (const level of ['log', 'warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      const d = new Date();
      try {
        fs.appendFileSync(path.join(dir, `server-${day(d)}.log`), `${time(d)} ${level === 'log' ? '' : `[${level}] `}${util.format(...args)}\n`);
      } catch (err) { /* 記錄檔寫不進去不影響服務 */ }
    };
  }
}
