// 檢查導覽式說明（web/tour.js）：用測試站把每一個導覽的每一步走一遍（1280×550），
// 確認每一步都框得到畫面上的東西、說明卡沒有超出畫面或蓋住框、沒有程式錯誤。改了畫面之後跑一次。
// 先啟動 .claude/launch.json 的 aiwb-test，再執行：
//   npm run tour-check                    三種身分的導覽全部檢查
//   npm run tour-check -- staff chat,kb   只檢查某個身分的某幾個導覽
//   加 --shots 會把每一步截圖存到 server/test/tour-shots
// 需要 Microsoft Edge。帳號密碼從測試站的帳號檔讀，不會印出來。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(fs.readFileSync(path.join(here, '..', 'test', 'test.env'), 'utf8')
  .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const BASE = `http://127.0.0.1:${env.PORT || 18810}`;
const accountsFile = path.join(env.APP_DATA_DIR || path.join(os.tmpdir(), 'aiwb-browser-test'), '初始帳號.txt');
if (!fs.existsSync(accountsFile)) { console.error(`找不到測試站的帳號檔：${accountsFile}，請先啟動測試站（aiwb-test）`); process.exit(1); }
const acc = Object.fromEntries(fs.readFileSync(accountsFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('\t'))
  .map((l) => l.split('\t')).map(([e, p]) => [e.split('@')[0], [e, p.trim()]]));

// 每個導覽從哪一頁開始；各身分要檢查的導覽
const START = { start: 'index.html', chat: 'AI對話助理.html', folders: 'AI對話助理.html', tools: '全部工具.html', kb: '知識庫.html', templates: 'Prompt範本庫.html', history: '歷史紀錄.html', account: 'index.html', liaison: '管理後台.html', admin: '管理後台.html' };
const ROLE_TOURS = { staff: ['start', 'chat', 'folders', 'tools', 'kb', 'templates', 'history', 'account'], liaison: ['liaison'], admin: ['admin'] };
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const SHOTS = process.argv.includes('--shots');
const OUT = path.join(here, '..', 'test', 'tour-shots');
if (SHOTS) fs.mkdirSync(OUT, { recursive: true });
const roles = args[0] ? [args[0]] : Object.keys(ROLE_TOURS);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!edge) { console.error('找不到 Microsoft Edge'); process.exit(1); }
try { await fetch(`${BASE}/healthz`); } catch { console.error(`測試站沒有開（${BASE}），請先啟動 aiwb-test`); process.exit(1); }
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-shots-'));
const PORT = 9300 + Math.floor(Math.random() * 600);
const proc = spawn(edge, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const problems = [];
let checked = 0;
try {
  let ver;
  for (let i = 0; i < 40 && !ver; i++) { await wait(250); try { ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch {} }
  const sock = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => sock.addEventListener('open', r));
  let id = 0;
  const waiting = new Map();
  const events = [];
  sock.addEventListener('message', (m) => { const msg = JSON.parse(m.data); if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } else if (msg.method) events.push(msg); });
  const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; waiting.set(n, r); sock.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); });
  for (const role of roles) {
    const tours = (args[1] ? args[1].split(',') : ROLE_TOURS[role]).filter((t) => START[t]);
    // 每個身分一個獨立的瀏覽環境（登入分開）
    const { result: ctx } = await send('Target.createBrowserContext');
    const { result: t } = await send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
    const { result: a } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    const S = a.sessionId;
    await send('Runtime.enable', {}, S);
    await send('Page.enable', {}, S);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 550, deviceScaleFactor: 1, mobile: false }, S);
    const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, S); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
    await send('Page.navigate', { url: `${BASE}/login` }, S);
    await wait(1800);
    await ev(`(()=>{document.getElementById('email').value=${JSON.stringify(acc[role][0])};document.getElementById('password').value=${JSON.stringify(acc[role][1])};document.getElementById('form').requestSubmit();return 1})()`);
    await wait(2500);
    const base = await ev("(location.pathname.match(/^\\/u\\/[a-z0-9]+/)||[''])[0]");
    for (const tour of tours) {
      events.length = 0;
      await send('Page.navigate', { url: `${BASE}${base}/${encodeURI(START[tour])}?tour=${tour}` }, S);
      await wait(2500);
      for (let step = 0; step < 20; step++) {
        const st = await ev(`(()=>{
          const c = document.querySelector('.tour-card'); if (!c) return null;
          const r = c.getBoundingClientRect(); const s = document.querySelector('.tour-spot');
          const sp = s && !s.hidden ? s.getBoundingClientRect() : null;
          return { n: c.querySelector('.tour-n').textContent, title: c.querySelector('h3').textContent, page: decodeURIComponent(location.pathname).split('/').pop(),
            framed: Boolean(sp), centered: !sp && !!document.querySelector('.tour-dim') && document.querySelector('.tour-dim').style.display !== 'none',
            inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            overlap: sp ? !(r.right <= sp.left || r.left >= sp.right || r.bottom <= sp.top || r.top >= sp.bottom) : false,
            last: c.querySelector('[data-tour-next]').textContent };
        })()`);
        if (!st) { problems.push(`${role}／${tour}：第 ${step + 1} 步沒有出現說明卡`); break; }
        checked += 1;
        const errs = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => (e.params.exceptionDetails.exception?.description || '').split('\n')[0]);
        events.length = 0;
        const where = `${role}／${tour} 第 ${st.n} 步「${st.title}」`;
        if (!st.inView) problems.push(`${where}：說明卡超出畫面`);
        if (st.overlap) problems.push(`${where}：說明卡蓋住了框起來的地方`);
        if (errs.length) problems.push(`${where}：程式錯誤 ${errs.join(' | ')}`);
        console.log(`${where} ${st.framed ? '框到了' : '置中說明（沒有要框的東西，或找不到）'}`);
        if (SHOTS) { const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }, S); fs.writeFileSync(path.join(OUT, `${role}-${tour}-${step + 1}.jpg`), Buffer.from(shot.result.data, 'base64')); }
        const before = st.page;
        await ev("document.querySelector('[data-tour-next]').click(), 1");
        await wait(900);
        if (st.last === '完成') {
          if (await ev("!!document.querySelector('.tour-card')")) problems.push(`${where}：按「完成」後說明卡沒有關掉`);
          break;
        }
        if (await ev("decodeURIComponent(location.pathname).split('/').pop()") !== before) await wait(2000); // 換頁
      }
    }
    await send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId });
  }
  sock.close();
} catch (e) {
  problems.push(`檢查中斷：${e.stack || e}`);
} finally {
  spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
  const tag = path.basename(prof);
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${tag}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
}
console.log(problems.length ? `\n發現 ${problems.length} 個問題：\n${problems.join('\n')}` : `\n✓ 檢查了 ${checked} 步，都沒有問題`);
process.exit(problems.length ? 1 : 0);
