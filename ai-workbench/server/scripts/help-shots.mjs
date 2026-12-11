// 重新截取「使用說明」頁的畫面（web/help/*.jpg）。
// 用的是測試站（假資料，不含真實同仁的內容）：先在 .claude/launch.json 啟動 aiwb-fake-models 與 aiwb-test，再執行
//   npm run help-shots            全部重截
//   npm run help-shots -- tools   只截某幾張（用逗號分隔：home,chat,tools,tool,kb,tpl,liaison,admin）
// 需要 Microsoft Edge；截圖為 1280×720、淺色。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', '..', 'web', 'help');
const env = Object.fromEntries(fs.readFileSync(path.join(here, '..', 'test', 'test.env'), 'utf8')
  .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const BASE = `http://127.0.0.1:${env.PORT || 18810}`;
const accountsFile = path.join(env.APP_DATA_DIR || path.join(os.tmpdir(), 'aiwb-browser-test'), '初始帳號.txt');
if (!fs.existsSync(accountsFile)) { console.error(`找不到測試站的帳號檔：${accountsFile}\n請先啟動測試站（aiwb-test）。`); process.exit(1); }
// 帳號檔一行一個：email<Tab>密碼；依 email 開頭（staff、liaison、admin）找身分。密碼不會印出來
const accounts = Object.fromEntries(fs.readFileSync(accountsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('\t'))
  .map((l) => l.split('\t')).map(([e, p]) => [e.split('@')[0], [e, p.trim()]]));

const SHOTS = [
  ['home', 'staff', 'index.html'],
  ['chat', 'staff', 'AI對話助理.html'],
  ['tools', 'staff', '全部工具.html'],
  ['tool', 'staff', '工具.html?code=FIN-01'],
  ['kb', 'staff', '知識庫.html'],
  ['tpl', 'staff', 'Prompt範本庫.html'],
  ['liaison', 'liaison', '管理後台.html'],
  ['admin', 'admin', '管理後台.html'],
];
const only = (process.argv[2] || '').split(',').filter(Boolean);
const list = SHOTS.filter(([n]) => !only.length || only.includes(n));

async function cookieFor(role) {
  if (!accounts[role]) throw new Error(`帳號檔裡沒有 ${role} 開頭的帳號`);
  const [email, password] = accounts[role];
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIWB': '1' }, body: JSON.stringify({ email, password }) });
  if (!r.ok) throw new Error(`${role} 登入失敗（${r.status}）`);
  const [name, value] = (r.headers.get('set-cookie') || '').split(';')[0].split('=');
  return { name, value };
}

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!edge) { console.error('找不到 Microsoft Edge'); process.exit(1); }
try { await fetch(`${BASE}/healthz`); } catch { console.error(`測試站沒有開（${BASE}），請先啟動 aiwb-test`); process.exit(1); }

fs.mkdirSync(OUT, { recursive: true });
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-shots-'));
const PORT = 9300 + Math.floor(Math.random() * 600);
const proc = spawn(edge, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let ws;
  for (let i = 0; i < 40 && !ws; i++) {
    await wait(250);
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page');
      if (page) ws = page.webSocketDebuggerUrl;
    } catch {}
  }
  if (!ws) throw new Error('Edge 沒有啟動');
  const sock = new WebSocket(ws);
  await new Promise((r) => sock.addEventListener('open', r));
  let id = 0;
  const waiting = new Map();
  const events = [];
  sock.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } else if (msg.method) events.push(msg);
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  let lastRole = '';
  for (const [name, role, page] of list) {
    if (role !== lastRole) {
      await send('Network.clearBrowserCookies');
      const c = await cookieFor(role);
      await send('Network.setCookie', { name: c.name, value: c.value, url: BASE });
      lastRole = role;
    }
    const [file, query] = page.split('?');
    await send('Page.navigate', { url: 'about:blank' });
    await wait(150);
    events.length = 0;
    await send('Page.navigate', { url: `${BASE}/${encodeURI(file)}${query ? `?${query}` : ''}` });
    for (let i = 0; i < 40 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await wait(150);
    await send('Runtime.evaluate', { expression: "try{localStorage.removeItem('aiwb-theme')}catch(e){};document.documentElement.dataset.theme='light'" });
    await wait(1200);
    const errs = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(OUT, `${name}.jpg`), Buffer.from(shot.result.data, 'base64'));
    console.log(`${name}.jpg${errs.length ? `  頁面錯誤：${errs.join(' | ')}` : ''}`);
  }
  sock.close();
} finally {
  // 連同子程序一起結束，避免留下無頭 Edge：主程序結束後子程序可能已脫離，再依這次專用的設定檔資料夾找出來關掉
  spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
  const tag = path.basename(prof);
  spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${tag}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
}
