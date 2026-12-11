// AI 工作台伺服器：提供 API，並在送出頁面時帶入登入者的資料。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { db, DATA_DIR, now, audit } from './db.js';
import { setupLog } from './log.js';
import { forkSession, knownAccounts, newSlot, publicUser, sessionUser } from './auth.js';
import { aiStatus } from './ai.js';
import { dailyBackup, lastBackupAt } from './backup.js';
import { cleanDeep } from './scan.js';
import { speechStatus } from './speech.js';
import { ORG, statsView } from './stats.js';
import { canRead } from './kb.js';
import { adminView, api, historyView, liaisonView, notificationsView, sharedFoldersView, spacesView, templateView } from './routes.js';

// 記錄檔：預設放在資料夾的 logs，保留 30 天
if (process.env.APP_LOG !== '0') setupLog(process.env.APP_LOG_DIR || path.join(DATA_DIR, 'logs'));

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'web'); // 網頁（HTML 與 platform.js）都放在 web 資料夾
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.APP_HOST || '127.0.0.1';

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  console.error('還沒有帳號，請先執行：npm run seed');
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
// 每個分頁各自登入：/u/<編號>/… 是同一套頁面與 API，只是改用那個編號自己的登入（見 auth.js）。
// 先把編號記在 req.slot，再把網址還原成一般路徑，後面的路由不用改
app.use((req, res, next) => {
  const m = /^\/u\/([a-z0-9]{1,12})(?=[/?]|$)/.exec(req.url);
  req.slot = m ? m[1] : '';
  if (!m) return next();
  const rest = req.url.slice(m[0].length);
  if (!rest.startsWith('/')) return res.redirect(`/u/${req.slot}/${rest}`); // 少了結尾的 /，頁面裡的相對連結會跑掉
  req.url = rest;
  next();
});
const base = (req) => (req.slot ? `/u/${req.slot}` : '');
// 瀏覽器直接打開頁面（網址列、書籤、新分頁）才換編號；程式呼叫與內嵌框架不換
const isNav = (req) => {
  const dest = req.get('sec-fetch-dest');
  return dest ? dest === 'document' : (req.get('accept') || '').includes('text/html');
};
// 沒有編號的網址換成新編號；next 參數也跟著換，登入後才回得到原本的頁面
function toNewSlot(req, res) {
  const slot = newSlot();
  const url = new URL(req.originalUrl, 'http://x');
  const next = url.searchParams.get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) url.searchParams.set('next', `/u/${slot}${next}`);
  return { slot, to: `/u/${slot}${url.pathname}${url.search}` };
}
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
// 所有送進來的文字先清掉看不見的控制字元（例如會讓文字順序顛倒的方向字元）
app.use('/api', express.json({ limit: '12mb' }), (req, res, next) => { if (req.body) req.body = cleanDeep(req.body); next(); }, api);
app.use('/api', (err, req, res, next) => {
  const size = err.code === 'LIMIT_FILE_SIZE' || err.type === 'entity.too.large';
  if (!size) console.error(err);
  res.status(size ? 413 : 500).json({ error: size ? '檔案太大：一般檔案上限 20 MB，錄音檔上限 200 MB' : '伺服器發生錯誤' });
});

/* ---------- 頁面 ---------- */
// 只提供這份清單上的檔案，server、.claude 等資料夾不會被讀到
const PAGES = new Set(fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')));

const safe = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');

function toolsMap(user) {
  const rows = db.prepare('SELECT * FROM tools').all();
  const mine = new Set(db.prepare('SELECT code FROM tool_votes WHERE user_id = ?').all(user.id).map((r) => r.code));
  const used = Object.fromEntries(db.prepare("SELECT code, COUNT(*) n FROM usage_log WHERE code IS NOT NULL AND at >= ? GROUP BY code").all(now() - 30 * 864e5).map((r) => [r.code, r.n]));
  return Object.fromEntries(rows.map((t) => {
    const votes = db.prepare('SELECT COUNT(*) n FROM tool_votes WHERE code = ?').get(t.code).n;
    return [t.code, { status: t.status, page: t.page, uses: t.uses_base + (used[t.code] || 0), votes: t.votes_base + votes, voted: mine.has(t.code) }];
  }));
}

function bootData(user, page) {
  const live = db.prepare("SELECT id, title, cat FROM templates WHERE status = 'public' AND down = 0").all();
  const data = {
    user: publicUser(user),
    ai: aiStatus(),
    speech: speechStatus(), // 語音轉文字能不能用、最高等級（不含金鑰）
    state: Object.fromEntries(db.prepare('SELECT key, value FROM user_state WHERE user_id = ?').all(user.id).map((r) => [r.key, r.value])),
    stateAt: Object.fromEntries(db.prepare('SELECT key, updated_at FROM user_state WHERE user_id = ?').all(user.id).map((r) => [r.key, r.updated_at])), // 每個欄位的版本，存檔時比對用
    tools: toolsMap(user),
    notifications: notificationsView(user),
    search: {
      templates: live.map((t) => [t.id, t.title, t.cat]),
      // 只搜得到自己有權限的知識空間裡的文件（文件名稱也可能透露內容）
      docs: (() => { const ok = new Set(db.prepare('SELECT * FROM kb_spaces').all().filter((sp) => canRead(sp, user)).map((sp) => sp.id));
        return db.prepare("SELECT d.space_id, d.name FROM kb_docs d WHERE d.review = 'published'").all().filter((d) => ok.has(d.space_id)).map((d) => [d.space_id, d.name]); })(),
    },
  };
  if (page === 'Prompt範本庫.html') {
    // 已下架的範本（可能含個資或機密）只給管理員和可以處理它的窗口看；分享的本人在「我分享的」看得到
    data.templates = db.prepare("SELECT * FROM templates WHERE status = 'public'").all().map((t) => templateView(t, user))
      .filter((t) => !t.down || user.role === 'admin' || (user.role === 'liaison' && t.canDown));
    data.mine = db.prepare('SELECT * FROM templates WHERE owner_id = ? ORDER BY created_at DESC').all(user.id).map((t) => ({ ...templateView(t, user), note: t.note }));
  }
  if (page === '知識庫.html') data.spaces = spacesView(user);
  if (page === 'AI對話助理.html' || page === 'index.html') data.sharedFolders = sharedFoldersView(user);
  if (page === '歷史紀錄.html') data.history = historyView(user);
  if (page === '管理後台.html' && user.role !== 'staff') {
    data.queue = liaisonView(user);
    if (user.role === 'admin') data.admin = adminView();
    // 使用情形與效益：預設本月；管理員看全機構，窗口看自己的單位。畫面上改期間或單位時再呼叫 /api/stats
    data.stats = statsView(user, {});
    data.org = ORG.map(([group, units]) => [group, units.map(([, name]) => name)]);
  }
  return data;
}

function sendPage(req, res, file) {
  const user = sessionUser(req);
  if (!req.slot && isNav(req)) {
    // 新分頁：這個瀏覽器只登入過一個帳號就直接用它；兩個以上（或沒有）就到這個分頁的登入頁選帳號，不自動套用
    const { slot, to } = toNewSlot(req, res);
    const accounts = knownAccounts(req);
    if (accounts.length === 1) { forkSession(accounts[0], res, slot); return res.redirect(to); }
    return res.redirect(`/u/${slot}/login?next=${encodeURIComponent(to)}`);
  }
  if (!user) return res.redirect(`${base(req)}/login?next=${encodeURIComponent(req.originalUrl)}`);
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const inject = `<script>window.APP_BOOT=${safe(bootData(user, file))}</script><script src="/_app/scan.js"></script><script src="/_app/client.js"></script>`;
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(html.replace(/<head[^>]*>/i, (m) => m + inject));
}

app.get('/', (req, res) => sendPage(req, res, 'index.html'));
app.get('/login', (req, res) => {
  if (sessionUser(req)) return res.redirect(`${base(req)}/`);
  if (!req.slot && isNav(req)) return res.redirect(toNewSlot(req, res).to); // 在這個分頁自己的編號登入
  res.sendFile(path.join(here, 'public', 'login.html'));
});
app.use('/_app', express.static(path.join(here, 'public'), { index: false }));
app.get('/platform.js', (req, res) => res.sendFile(path.join(ROOT, 'platform.js')));
app.get('/tour.js', (req, res) => res.sendFile(path.join(ROOT, 'tour.js'))); // 導覽式說明，需要時由 platform.js 載入
// 使用說明的畫面截圖（web/help）：要登入，檔名只接受英數與 - 的 jpg、png
app.get('/help/:img', (req, res, next) => {
  if (!sessionUser(req)) return res.status(401).end();
  if (!/^[\w-]+\.(jpg|png)$/.test(req.params.img)) return next();
  res.sendFile(path.join(ROOT, 'help', req.params.img), (err) => { if (err) next(); });
});
// 健康檢查：給資訊部的監控用，不需要登入，也不回傳任何使用者資料
app.get('/healthz', (req, res) => {
  let ok = true;
  try { db.prepare('SELECT 1').get(); } catch (err) { ok = false; }
  const last = lastBackupAt();
  res.status(ok ? 200 : 503).json({ ok, time: new Date().toISOString(), lastBackup: last ? new Date(last).toISOString() : null });
});
app.get('/:file', (req, res, next) => (PAGES.has(req.params.file) ? sendPage(req, res, req.params.file) : next()));
app.use((req, res) => res.status(404).type('text').send('找不到這個頁面'));

/* ---------- 定期清理：對話與紀錄到期自動刪除 ---------- */
function purge() {
  const day = 864e5;
  const l3 = db.prepare('DELETE FROM tool_runs WHERE lv = 3 AND created_at < ?').run(now() - 30 * day);
  const rest = db.prepare('DELETE FROM tool_runs WHERE created_at < ?').run(now() - 365 * day);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  let n = Number(l3.changes) + Number(rest.changes);
  // 對話存在每位同仁的偏好資料裡，一樣依等級到期刪除
  for (const row of db.prepare("SELECT user_id, value FROM user_state WHERE key = 'aiwb-chat-v2'").all()) {
    const data = JSON.parse(row.value);
    const keep = (data.chats || []).filter((c) => !c.at || now() - c.at < (c.lv === 3 ? 30 : 365) * day);
    if (keep.length === (data.chats || []).length) continue;
    n += data.chats.length - keep.length;
    db.prepare("UPDATE user_state SET value = ?, updated_at = ? WHERE user_id = ? AND key = 'aiwb-chat-v2'")
      .run(JSON.stringify({ ...data, chats: keep }), now(), row.user_id);
  }
  if (n) audit(null, `到期自動刪除紀錄 ${n} 筆`, { lv: 3 });
}
purge();
setInterval(purge, 6 * 3600 * 1000).unref();

/* ---------- 每天自動備份資料庫 ---------- */
function autoBackup() {
  try {
    const file = dailyBackup();
    if (file) {
      console.log(`已自動備份資料庫：${file}`);
      audit(null, '自動備份資料庫');
    }
  } catch (err) {
    console.error('自動備份失敗：', err.message);
    audit(null, '自動備份資料庫', { result: err.message, kind: 'err' });
  }
}
if (process.env.APP_BACKUP !== '0') {
  autoBackup();
  setInterval(autoBackup, 3600 * 1000).unref(); // 每小時檢查一次，今天還沒備份才備份
}

app.listen(PORT, HOST, () => {
  const s = aiStatus();
  console.log(`AI 工作台：http://${HOST}:${PORT}`);
  console.log(`資料位置：${DATA_DIR}`);
  console.log(`AI 模型：L1 ${s[1].ready ? s[1].provider : '未設定'}／L2 ${s[2].ready ? s[2].provider : '未設定'}／L3 ${s[3].ready ? s[3].provider : '未設定'}`);
  const sp = speechStatus();
  console.log(`語音轉文字：${sp.ready ? `已設定（${sp.region || '雲端'}，L${sp.maxLevel} 以下可用）` : '未設定'}`);
});
