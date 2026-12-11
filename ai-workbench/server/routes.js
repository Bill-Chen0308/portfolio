// 所有 API。除了登入，都要先通過 requireLogin。
import express from 'express';
import multer from 'multer';
import { db, now, audit, notify, notifyLiaisons } from './db.js';
import { login, logout, changePassword, publicUser, requireRole, sessionUser, hashPassword, forkSession, newSlot, knownAccounts, chooseAccount } from './auth.js';
import { aiStatus, generate, AiError, BASE_SYSTEM } from './ai.js';
import { canManage, canRead, indexDoc, readableSpaces, recordGap, referenceBlock, search } from './kb.js';
import { docType, extractText, fixName } from './extract.js';
import { RUNNERS, buildPrompt } from './tools-config.js';
import { findOpenData, KEYWORD_PROMPT, PICK_PROMPT, parseIds, parseKeywords, pickList } from './opendata.js';
import { lastBackupAt } from './backup.js';
import { blockMessage, check, clean, cleanName } from './scan.js';
import { AI_PER_DAY, AI_PER_MIN, aiMinute, loginWindow } from './limits.js';
import { AUDIO_EXT, MAX_AUDIO, SPEECH_MAX_LEVEL, audioSignatureOk, speechStatus, transcribe } from './speech.js';
import { ratingLabel, statsView, toolOwner } from './stats.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const seed =JSON.parse(fs.readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8'));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const uploadAudio = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_AUDIO } }); // 錄音檔比較大
const isAudio = (name) => AUDIO_EXT.includes(path.extname(name).toLowerCase());
const MAX_CONTEXT = 300000; // 單次送給 AI 的文字上限，超過就請同仁分批，不靜默截斷
const USER_KEYS = /^aiwb-[a-z0-9-]+$/;
const TPL_CATS = ['寫作', '摘要整理', '客服', '分析', '翻譯'];

// 輸入安全掃描：依用途擋下或留紀錄。擋下時回 422；稽核只記類型與數量，不記內容
function guard(req, res, text, { use, level = 2, what }) {
  const c = check(text, { use, level });
  if (c.block.length) {
    audit(req.user, `擋下${what}：${c.block.join('、')}`, { lv: level, kind: 'warn', result: '已擋下' });
    res.status(422).json({ error: blockMessage(c.block, { use, level }), code: 'blocked' });
    return false;
  }
  if (c.warn.length) audit(req.user, `${what}含${c.warn.join('、')}`, { lv: level, kind: 'warn', result: '已送出' });
  return true;
}

// AI 使用次數：每分鐘、每天各有上限，控管費用與濫用
function aiQuota(req, res) {
  if (!aiMinute(req.user.id)) {
    res.status(429).json({ error: `使用太頻繁：每分鐘最多 ${AI_PER_MIN} 次，請稍等一下再試`, code: 'busy' });
    return false;
  }
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const n = db.prepare('SELECT COUNT(*) n FROM usage_log WHERE user_id = ? AND at >= ?').get(req.user.id, day.getTime()).n;
  if (n >= AI_PER_DAY) {
    res.status(429).json({ error: `今天的 AI 使用次數已達上限（${AI_PER_DAY} 次），明天會自動恢復；需要調高請洽平台管理員`, code: 'quota' });
    return false;
  }
  return true;
}
const clampLevel = (v) => Math.min(3, Math.max(1, Number(v) || 2));
// 歷史紀錄的摘要用純文字，去掉 Markdown 符號與換行
const plain = (md) => md.replace(/<[^>]+>/g, ' ').replace(/[#*|`>_~]+|-{2,}/g, ' ').replace(/\s+/g, ' ').trim();

export const api = express.Router();
const STATUS_LABEL = { ok: '可使用', beta: '試用中', plan: '規劃中' };

/* ---------- 登入 ---------- */
api.post('/login', (req, res) => {
  // 同一個來源 15 分鐘內的登入次數有上限，減少暴力猜密碼（帳號本身另有連錯 5 次鎖定）
  if (!loginWindow(req.ip)) return res.status(429).json({ error: '登入嘗試太多次，請 15 分鐘後再試' });
  const out = login(req.body?.email || '', req.body?.password || '', res, req.slot || '', req);
  res.status(out.error ? 401 : 200).json(out);
});
// 新分頁選帳號：列出這個瀏覽器登入過、還有效的帳號（只看得到這個瀏覽器自己的 cookie）
const ROLE_LABEL = { staff: '一般同仁', liaison: '單位窗口', admin: '平台管理員' };
api.get('/accounts', (req, res) => {
  res.json({ accounts: knownAccounts(req).map((u) => ({ id: u.id, name: u.name, unit: u.unit, role: ROLE_LABEL[u.role] || u.role })) });
});
api.post('/choose', (req, res) => {
  if (req.get('X-AIWB') !== '1') return res.status(403).json({ error: '請求來源不正確' });
  const user = chooseAccount(req, res, req.body?.id);
  if (!user) return res.status(401).json({ error: '這個帳號已經登出，請重新登入' });
  res.json({ user: publicUser(user) });
});

export function requireLogin(req, res, next) {
  req.user = sessionUser(req);
  if (!req.user) return res.status(401).json({ error: '請先登入' });
  next();
}
api.use(requireLogin);
// 會改資料的請求要帶自訂標頭，別的網站無法跨站偽造
api.use((req, res, next) => {
  if (req.method !== 'GET' && req.get('X-AIWB') !== '1') return res.status(403).json({ error: '請求來源不正確' });
  next();
});

api.post('/logout', (req, res) => { audit(req.user, '登出'); logout(req, res); res.json({ ok: true }); });
// 用連結另開的分頁（Ctrl＋點、中鍵）會帶著原分頁的編號；頁面發現同一個編號已有別的分頁在用時，呼叫這裡換一份自己的登入
api.post('/fork', (req, res) => {
  const slot = newSlot();
  forkSession(req.user, res, slot);
  res.json({ slot });
});
api.get('/me', (req, res) => res.json({ user: publicUser(req.user), ai: aiStatus() }));
api.post('/password', (req, res) => {
  const out = changePassword(req.user, req.body?.current || '', req.body?.next || '');
  res.status(out.error ? 400 : 200).json(out);
});

/* ---------- 個人偏好（常用、深淺色、對話） ---------- */
api.put('/state/:key', (req, res) => {
  if (!USER_KEYS.test(req.params.key)) return res.status(400).json({ error: '欄位不正確' });
  const value = String(req.body?.value ?? '');
  if (value.length > 8 * 1024 * 1024) return res.status(413).json({ error: '資料太大' });
  // 同一個人開好幾個分頁時，各分頁手上的資料版本不同：帶了 base（上次讀到的版本時間）就先比對，
  // 伺服器上的比較新就回 409 和最新的內容，由頁面合併後再存，不會互相覆蓋（見 client.js）
  const cur = db.prepare('SELECT value, updated_at FROM user_state WHERE user_id = ? AND key = ?').get(req.user.id, req.params.key);
  const base = req.body?.base;
  if (base !== undefined && (cur ? cur.updated_at : 0) !== Number(base || 0)) return res.status(409).json({ error: '資料已在別的分頁更新', value: cur ? cur.value : null, at: cur ? cur.updated_at : 0 });
  const at = Math.max(now(), (cur ? cur.updated_at : 0) + 1);
  db.prepare(`INSERT INTO user_state (user_id, key, value, updated_at) VALUES (?,?,?,?)
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(req.user.id, req.params.key, value, at);
  res.json({ ok: true, at });
});
api.delete('/state/:key', (req, res) => {
  db.prepare('DELETE FROM user_state WHERE user_id = ? AND key = ?').run(req.user.id, req.params.key);
  res.json({ ok: true });
});

/* ---------- 檔案轉文字 ---------- */
api.post('/files/extract', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '沒有收到檔案' });
  try {
    const text = await extractText(req.file);
    if (!text) return res.status(422).json({ error: '這個檔案讀不到文字，可能是掃描檔' });
    // 檔案裡的金鑰、密碼先擋；個資等要送出時依等級判斷
    if (!guard(req, res, text, { use: 'own', level: 3, what: '上傳的檔案' })) return;
    res.json({ name: cleanName(fixName(req.file.originalname)), chars: text.length, text });
  } catch (err) {
    res.status(422).json({ error: err.message });
  }
});

/* ---------- 語音轉文字（雲端，只給 L1、L2） ---------- */
// 檢查等級、格式、次數後轉成逐字稿；不能轉時直接回應錯誤並回傳 null
async function audioToText(req, res, file, name, level) {
  const sp = speechStatus();
  if (!sp.ready) { res.status(503).json({ error: '語音服務尚未設定，請洽平台管理員', code: 'not_configured' }); return null; }
  if (level > SPEECH_MAX_LEVEL) {
    audit(req.user, `擋下語音轉文字：L${level} 錄音不能送到雲端`, { lv: level, kind: 'warn', result: '已擋下' });
    const where = sp.region === 'eastus' ? '美國東部' : '機構外';
    const msg = level >= 3
      ? `L3 的錄音不能送到雲端語音服務（機房在${where}）。機密會議請貼上整理好的逐字稿，或等機構內語音辨識上線。`
      : `語音轉文字目前只開放 L1 公開錄音；L2 錄音要等資安單位確認（機房在${where}）。請先貼上逐字稿，或洽平台管理員。`;
    res.status(403).json({ error: msg, code: 'level' });
    return null;
  }
  const ext = path.extname(name).toLowerCase();
  if (!AUDIO_EXT.includes(ext)) { res.status(422).json({ error: '錄音請用 MP3、WAV、OGG、FLAC、WMA、AAC、WebM 或 AMR；影片請先轉成 MP3' }); return null; }
  if (!audioSignatureOk(file.buffer, ext)) { res.status(422).json({ error: '檔案內容不是錄音檔，可能是改了副檔名，為了安全沒有送出' }); return null; }
  if (!aiQuota(req, res)) return null;
  try {
    const r = await transcribe(file.buffer, name);
    if (!r.text) { res.status(422).json({ error: '這段錄音聽不到說話內容' }); return null; }
    db.prepare('INSERT INTO usage_log (at, user_id, unit, feature, code, provider, lv, in_tokens, out_tokens, minutes) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(now(), req.user.id, req.user.unit, 'speech', null, 'azure-speech', level, 0, 0, r.minutes);
    audit(req.user, `語音轉文字（L${level}，約 ${r.minutes} 分鐘）`, { lv: level });
    return r;
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message, code: err.code || 'speech' });
    return null;
  }
}

api.post('/speech/transcribe', uploadAudio.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '沒有收到檔案' });
  const name = cleanName(fixName(req.file.originalname));
  const r = await audioToText(req, res, req.file, name, clampLevel(req.body?.level));
  if (!r) return;
  res.json({ name, text: r.text, chars: r.text.length, minutes: r.minutes, speakers: r.speakers });
});

/* ---------- AI ---------- */
function sse(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  return (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
}
function abortOnClose(res) {
  const ctrl = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
  return ctrl.signal;
}
// 用量紀錄：每次 AI 呼叫的輸入、輸出 token；extra 是同一次操作裡的其他小呼叫（例如開放資料挑關鍵字）
function logUsage(user, feature, code, lv, r, extra = { in: 0, out: 0 }) {
  db.prepare('INSERT INTO usage_log (at, user_id, unit, feature, code, provider, lv, in_tokens, out_tokens) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(now(), user.id, user.unit, feature, code, r.provider, lv, (r.inTokens || 0) + extra.in, (r.outTokens || 0) + extra.out);
}
const aiFail = (send, err) => send({ error: err instanceof AiError ? err.message : 'AI 處理時發生錯誤', code: err.code || 'error' });

/* ---------- AI 對話：工作資料夾分享給同單位 ---------- */
// 同單位、仍在職的同仁分享的資料夾
const sharedFor = (user, id) => db.prepare(`SELECT f.*, u.name AS owner FROM shared_folders f JOIN users u ON u.id = f.owner_id
  WHERE f.id = ? AND u.unit = ? AND u.active = 1`).get(id, user.unit);

// 給頁面用：別人分享給我的單位的資料夾，只有檔名與大小，檔案內容留在伺服器
export function sharedFoldersView(user) {
  return db.prepare(`SELECT f.*, u.name AS owner FROM shared_folders f JOIN users u ON u.id = f.owner_id
    WHERE u.unit = ? AND u.active = 1 AND f.owner_id != ? ORDER BY f.updated_at DESC`).all(user.unit, user.id)
    .map((f) => ({ id: f.id, name: f.name, desc: f.descr, instr: f.instr, lv: f.lv, owner: f.owner, at: f.updated_at,
      files: JSON.parse(f.files).map(([n, s]) => [n, s]) }));
}

// 分享或更新：擁有者每次改檔案、指示或等級都會送一次
api.put('/folders/:id/share', (req, res) => {
  if (!/^[a-z0-9]{2,40}$/i.test(req.params.id)) return res.status(400).json({ error: '資料夾編號不正確' });
  const id = `${req.user.id}-${req.params.id}`;
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: '資料夾名稱不能空白' });
  const lv = clampLevel(b.lv);
  const files = (Array.isArray(b.files) ? b.files : [])
    .filter((x) => Array.isArray(x) && x[0] && typeof x[2] === 'string')
    .map(([n, s, t]) => [String(n).slice(0, 200), /^\d{1,6}(\.\d{1,2})?\s?(B|KB|MB|GB)$/i.test(String(s || '').trim()) ? String(s).trim() : '', t]);
  if (files.reduce((n, x) => n + x[2].length, 0) > MAX_CONTEXT) return res.status(413).json({ error: '資料夾的檔案內容太多，請先移除一些檔案' });
  // 分享出去的內容同單位都會用到：擋金鑰、提示注入、網頁程式碼，L1、L2 擋個資
  const all = [name, b.desc, b.instr, ...files.flatMap(([n, , t]) => [n, t])].join('\n');
  if (!guard(req, res, all, { use: 'shared', level: lv, what: '分享資料夾' })) return;
  const old = db.prepare('SELECT * FROM shared_folders WHERE id = ?').get(id);
  db.prepare(`INSERT INTO shared_folders (id, owner_id, name, descr, instr, lv, files, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, descr = excluded.descr, instr = excluded.instr, lv = excluded.lv, files = excluded.files, updated_at = excluded.updated_at`)
    .run(id, req.user.id, name, String(b.desc || '').slice(0, 60), String(b.instr || '').slice(0, 4000), lv, JSON.stringify(files), now(), now());
  if (!old) {
    audit(req.user, `分享資料夾「${name}」給${req.user.unit}`, { lv, kind: lv === 3 ? 'warn' : 'ok' });
    const peers = db.prepare('SELECT id FROM users WHERE unit = ? AND active = 1 AND id != ?').all(req.user.unit, req.user.id);
    peers.forEach((p) => notify(p.id, `${req.user.name}分享了資料夾「${name}」`, `AI對話助理.html?open=s-${encodeURIComponent(id)}`, 'folder'));
  } else if (old.lv !== lv) {
    audit(req.user, `分享中的資料夾「${name}」改為 L${lv}`, { lv, kind: lv < old.lv ? 'warn' : 'ok' });
  }
  res.json({ ok: true, id });
});

api.delete('/folders/:id/share', (req, res) => {
  const id = `${req.user.id}-${req.params.id}`;
  const row = db.prepare('SELECT * FROM shared_folders WHERE id = ?').get(id);
  if (row) {
    db.prepare('DELETE FROM shared_folders WHERE id = ?').run(id);
    audit(req.user, `停止分享資料夾「${row.name}」`, { lv: row.lv });
  }
  res.json({ ok: true });
});

api.post('/chat', async (req, res) => {
  const { messages = [], space = null } = req.body || {};
  let { instr = '', files = [] } = req.body || {};
  let level = clampLevel(req.body?.level);
  const history = messages.filter((m) => m && m.text && ['user', 'assistant'].includes(m.role)).slice(-30);
  const question = history.at(-1)?.role === 'user' ? history.at(-1).text : '';
  if (!question) return res.status(400).json({ error: '沒有收到問題' });
  if (!aiQuota(req, res)) return;

  // 同單位分享的資料夾：檔案與指示由伺服器帶入，等級不得低於資料夾
  if (req.body?.shared) {
    const sf = sharedFor(req.user, String(req.body.shared));
    if (!sf) return res.status(404).json({ error: '這個資料夾已經停止分享，或你沒有權限使用' });
    level = Math.max(level, sf.lv);
    instr = sf.instr;
    files = [...JSON.parse(sf.files).map(([name, , text]) => ({ name, text })), ...(Array.isArray(files) ? files : [])];
  }

  // 指定知識空間時，等級不得低於該空間
  let spaces = readableSpaces(req.user, level);
  if (space) {
    const s = db.prepare('SELECT * FROM kb_spaces WHERE id = ?').get(space);
    if (!s || !canRead(s, req.user)) return res.status(403).json({ error: '沒有這個知識空間的權限' });
    level = Math.max(level, s.lv);
    spaces = [s];
  }
  const fileText = files.map((f) => `《${f.name}》\n${f.text}`).join('\n\n');
  if (fileText.length > MAX_CONTEXT) return res.status(413).json({ error: '檔案內容太長，請分批處理' });
  // 安全掃描：金鑰、密碼擋下；L1、L2 的個資（畫面已先提醒）與提示注入留稽核
  if (!guard(req, res, `${question}\n${instr}\n${fileText}`, { use: 'own', level, what: `L${level} AI 對話` })) return;

  const hits = search(question, spaces.map((s) => s.id));
  const parts = [BASE_SYSTEM];
  if (instr) parts.push(`這個資料夾的工作指示：\n${String(instr).slice(0, 4000)}`);
  if (fileText) parts.push(`同仁提供的檔案（參考資料）：\n${fileText}`);
  if (hits.length) parts.push(`知識庫的參考資料，回答時用 [編號] 標示出處：\n${referenceBlock(hits)}`);
  if (space && !hits.length) parts.push('知識庫裡找不到相關資料。請直接告訴同仁查無資料，不要憑印象回答。');
  // 這個等級找不到資料時，看同仁讀得到、等級較高的空間有沒有相關文件。
  // 只用來提示「改用較高等級再問」，文件內容不會送給這次的模型
  let higher = null;
  if (!space && !hits.length && level < 3) {
    const up = db.prepare('SELECT * FROM kb_spaces').all().filter((s) => s.lv > level && canRead(s, req.user));
    const found = up.length ? search(question, up.map((s) => s.id), 3) : [];
    if (found.length) {
      const need = Math.min(...found.map((h) => up.find((s) => s.id === h.space_id).lv));
      const names = [...new Set(found.filter((h) => up.find((s) => s.id === h.space_id).lv === need).map((h) => h.space))];
      higher = { level: need, spaces: names };
      parts.push(`機構內知識庫在 L${need} 的「${names.join('」「')}」可能有相關文件，但這段對話是 L${level}，不能使用。請告訴同仁改用 L${need} 再問，就能查機構內資料；不要用一般規定或印象回答機構內的規定。`);
    }
  }

  const send = sse(res);
  try {
    const r = await generate({ level, system: parts.join('\n\n'), messages: history, effort: 'medium', onDelta: (delta) => send({ delta }), signal: abortOnClose(res) });
    if (space && !hits.length) recordGap(space, question);
    logUsage(req.user, 'chat', null, level, r);
    if (level >= 2) audit(req.user, `AI 對話（L${level}）`, { lv: level });
    send({ done: true, level, provider: r.provider, truncated: r.truncated, gap: Boolean(space && !hits.length),
      sources: [...new Map(hits.map((h) => [h.doc_id, { name: h.name, space: h.space }])).values()], ...(higher ? { higher } : {}) });
  } catch (err) {
    if (err.code !== 'aborted') aiFail(send, err);
  }
  res.end();
});

/* ---------- 工具 ---------- */
const toolRow = (code) => db.prepare('SELECT * FROM tools WHERE code = ?').get(code);

api.get('/tools/:code/config', (req, res) => {
  const t = toolRow(req.params.code);
  const cfg = RUNNERS[req.params.code];
  if (!t || !cfg) return res.status(404).json({ error: '找不到這個工具' });
  const { system, ...pub } = cfg;
  res.json({ tool: t, ...pub });
});

// 專屬內頁的工具用 instructions 帶入提示；其他工具用 tools-config.js 的設定
api.post('/tools/:code/run', async (req, res) => {
  const t = toolRow(req.params.code);
  if (!t) return res.status(404).json({ error: '找不到這個工具' });
  if (t.status === 'plan') return res.status(403).json({ error: '這個工具還在規劃中' });
  const cfg = RUNNERS[t.code];
  const fields = req.body?.fields || {};
  const level = Math.max(t.lv, clampLevel(req.body?.level ?? t.lv));
  let prompt;
  let system = BASE_SYSTEM;
  if (cfg) {
    const miss = cfg.fields.find((f) => f.required && !String(fields[f.key] ?? '').trim());
    if (miss) return res.status(400).json({ error: `請填寫「${miss.label}」` });
    prompt = buildPrompt(cfg, fields);
    if (!prompt) return res.status(400).json({ error: '請至少填寫一項' });
    system += `\n\n${cfg.system}`;
  } else {
    prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: '沒有收到內容' });
    if (req.body?.instructions) system += `\n\n${String(req.body.instructions).slice(0, 6000)}`;
  }
  if (prompt.length > MAX_CONTEXT) return res.status(413).json({ error: '內容太長，請分批處理' });
  if (!aiQuota(req, res)) return;
  // 安全掃描：金鑰、密碼擋下；L1、L2 的個資與提示注入留稽核
  if (!guard(req, res, `${prompt}\n${req.body?.instructions || ''}`, { use: 'own', level, what: `「${t.name}」（L${level}）` })) return;
  let hits = [];
  if (cfg?.space) {
    const s = db.prepare('SELECT * FROM kb_spaces WHERE id = ?').get(cfg.space);
    if (s && canRead(s, req.user)) {
      hits = search(prompt, [s.id]);
      if (hits.length) system += `\n\n參考資料：\n${referenceBlock(hits)}`;
    }
  }
  // 開放資料查詢：沒有貼資料時，先請 AI 想搜尋關鍵字，再到政府資料開放平臺找資料
  const OPEN_FAIL = {
    none: '在政府資料開放平臺找不到相關的資料集。請換個說法，用統計資料常見的名稱（例如「人口數」「學生數」），或直接貼上資料',
    unfit: '有找到資料集，但看起來都回答不了這個問題。請換個說法，或從下面的資料集找找看',
    unreadable: '找到的資料集沒有可以直接讀取的檔案（例如只有 Excel）。請從下面的連結下載，再貼到「自己的資料」',
    download: '政府網站的資料檔案暫時下載不了。請稍後再試，或從下面的連結下載，再貼到「自己的資料」',
  };
  let opened = [];
  const helper = { in: 0, out: 0, provider: '' }; // 開放資料挑關鍵字、挑資料集的小呼叫，一起算進這次用量
  if (cfg?.opendata && !String(fields.data ?? '').trim()) {
    try {
      const topic = String(fields.topic);
      const ask = async (sys, text) => {
        const r = await generate({ level, system: sys, messages: [{ role: 'user', text }], effort: 'low' });
        helper.in += r.inTokens || 0;
        helper.out += r.outTokens || 0;
        helper.provider = r.provider;
        return r.text;
      };
      const keywords = parseKeywords(await ask(KEYWORD_PROMPT, topic));
      const choose = async (list) => parseIds(await ask(PICK_PROMPT, `問題：${topic}\n\n候選資料集：\n${pickList(list)}`));
      const found = keywords.length ? await findOpenData(keywords, choose) : { reason: 'none', links: [] };
      if (!found.block) {
        console.warn(`[開放資料] 沒有取得資料（${found.reason}），關鍵字：${keywords.join('、') || '（無）'}`);
        logUsage(req.user, 'tool', t.code, level, { provider: helper.provider }, helper); // 沒查到也有用到 AI
        return res.status(found.reason === 'download' ? 502 : 404).json({ error: OPEN_FAIL[found.reason], code: `opendata_${found.reason}`, links: found.links });
      }
      prompt += `\n\n【政府資料開放平臺的資料】\n${found.block}`;
      opened = [found.used, ...found.others];
    } catch (err) {
      if (err instanceof AiError) return res.status(err.code === 'not_configured' ? 503 : 502).json({ error: err.message, code: err.code });
      return res.status(502).json({ error: `查詢政府資料開放平臺時發生問題：${err.message}` });
    }
  }
  const send = sse(res);
  try {
    const r = await generate({ level, system, messages: [{ role: 'user', text: prompt }], effort: 'medium', onDelta: (delta) => send({ delta }), signal: abortOnClose(res) });
    const title = String(req.body?.title || Object.values(fields).find((v) => String(v).trim()) || t.name).replace(/[<>]/g, '').trim().slice(0, 60);
    // 歷史紀錄的連結只接受平台內的頁面，避免被塞進 javascript: 這類網址
    const href = /^[^:<>"'\s\\]+\.html(\?[^<>"'\s]*)?$/.test(String(req.body?.href || '')) ? req.body.href : (t.page || '');
    const run = db.prepare('INSERT INTO tool_runs (user_id, code, title, summary, output, lv, href, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(req.user.id, t.code, title, plain(r.text).slice(0, 120), r.text, level, href, now());
    logUsage(req.user, 'tool', t.code, level, r, helper);
    audit(req.user, `使用「${t.name}」`, { lv: level });
    // rate：用完後請同仁回饋效益，告訴他回饋會交給哪個單位的窗口（沒有窗口時是平台管理員）
    send({ done: true, level, provider: r.provider, truncated: r.truncated, runId: Number(run.lastInsertRowid), sources: [...hits.map((h) => ({ name: h.name, space: h.space })), ...opened],
      rate: { tool: t.name, owner: toolOwner(t.code), to: tplHandler(toolOwner(t.code)) } });
  } catch (err) {
    if (err.code !== 'aborted') aiFail(send, err);
  }
  res.end();
});

api.post('/tools/:code/vote', (req, res) => {
  const tv = toolRow(req.params.code);
  if (!tv) return res.status(404).json({ error: '找不到這個工具' });
  if (tv.status !== 'plan') return res.status(409).json({ error: '這個工具已經可以使用，不用再表達需要' });
  const on = !db.prepare('SELECT 1 FROM tool_votes WHERE user_id = ? AND code = ?').get(req.user.id, req.params.code);
  if (on) db.prepare('INSERT INTO tool_votes (user_id, code) VALUES (?,?)').run(req.user.id, req.params.code);
  else db.prepare('DELETE FROM tool_votes WHERE user_id = ? AND code = ?').run(req.user.id, req.params.code);
  res.json({ voted: on });
});
api.post('/tools/:code/feedback', (req, res) => {
  const t = toolRow(req.params.code);
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  if (!t || !text) return res.status(400).json({ error: '請描述發生了什麼事' });
  const type = String(req.body?.type || '其他').slice(0, 20);
  if (!guard(req, res, `${type}\n${text}`, { use: 'display', what: '試用回報' })) return;
  db.prepare('INSERT INTO tool_feedback (code, user_id, unit, type, text, created_at) VALUES (?,?,?,?,?,?)')
    .run(t.code, req.user.id, req.user.unit, type, text, now());
  const msg = `「${t.name}」收到試用回報：${type}（${req.user.unit}）。`;
  db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().forEach((a) => notify(a.id, msg, '管理後台.html#feedback', 'tool'));
  const owner = toolOwner(t.code);
  if (owner) notifyLiaisons(owner, msg, '管理後台.html#feedback', 'tool');
  res.json({ ok: true });
});
api.post('/requests', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: '請填寫想解決的問題' });
  const unit = String(req.body?.unit || req.user.unit).slice(0, 30);
  const descr = String(req.body?.descr || '').slice(0, 2000);
  if (!guard(req, res, `${name}\n${unit}\n${descr}`, { use: 'display', what: '工具需求' })) return;
  const r = db.prepare('INSERT INTO tool_requests (user_id, unit, name, descr, lv, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.user.id, unit, name, descr, clampLevel(req.body?.lv), now());
  // 資訊部（平台管理員）負責評估；需求單位的窗口也通知，方便掌握本單位提了什麼
  const text = `${req.user.name}（${unit}）提出工具需求「${name}」。`;
  db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().forEach((a) => notify(a.id, text, '管理後台.html#requests', 'tool'));
  db.prepare("SELECT id FROM users WHERE role = 'liaison' AND unit = ? AND active = 1").all(unit).forEach((l) => notify(l.id, text, '管理後台.html#requests', 'tool'));
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});
// 資訊部評估工具需求：排入規劃，或暫不採用並附原因；結果通知提出的同仁
api.post('/requests/:id/decide', requireRole('admin'), (req, res) => {
  const r = db.prepare('SELECT * FROM tool_requests WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: '找不到這個需求' });
  const plan = req.body?.action === 'plan';
  const reason = plan ? '' : String(req.body?.reason || '').trim().slice(0, 300);
  if (!plan && !reason) return res.status(400).json({ error: '請選擇暫不採用的原因' });
  if (!plan && !guard(req, res, reason, { use: 'display', what: '暫不採用的原因' })) return;
  db.prepare('UPDATE tool_requests SET status = ?, note = ?, handled_at = ? WHERE id = ?').run(plan ? 'planned' : 'declined', reason, now(), r.id);
  audit(req.user, `${plan ? '工具需求排入規劃' : '工具需求暫不採用'}「${r.name}」`);
  if (r.user_id) notify(r.user_id, plan ? `你提出的工具需求「${r.name}」已排入規劃，資訊部會再和你聯絡。` : `你提出的工具需求「${r.name}」暫不採用：${reason}`, '全部工具.html', 'tool');
  res.json({ ok: true });
});

/* ---------- 範本 ---------- */
export function templateView(t, user) {
  const useRow = db.prepare('SELECT COUNT(*) n FROM template_uses WHERE tpl_id = ?').get(t.id);
  const likes = db.prepare('SELECT COUNT(*) n FROM template_likes WHERE tpl_id = ?').get(t.id);
  const liked = db.prepare('SELECT 1 FROM template_likes WHERE tpl_id = ? AND user_id = ?').get(t.id, user.id);
  return { id: t.id, title: t.title, cat: t.cat, unit: t.unit, src: t.src, by: t.by_name, desc: t.descr, body: t.body, ex: t.ex,
    users: t.users_base + useRow.n, adopt: t.adopt_base, likes: t.likes_base + likes.n, liked: Boolean(liked), status: t.status, down: Boolean(t.down),
    // own：本人分享的，可以撤回；canHandle：窗口（同單位）與管理員，可以下架
    own: Boolean(t.owner_id) && t.owner_id === user.id, canHandle: canHandleTpl(t, user), canDown: canDownTpl(t, user),
    hasOwner: Boolean(t.owner_id), // 有分享的同仁可以通知（官方範本沒有）
    // 回報與審核由範本所屬單位的窗口處理；那個單位還沒有窗口時改由平台管理員處理
    ownerUnit: t.owner_unit, handler: reportHandler(t.owner_unit, user.unit) };
}
const hasLiaison = (unit) => Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'liaison' AND unit = ? AND active = 1").get(unit));
const tplHandler = (unit) => (hasLiaison(unit) ? `${unit}的單位窗口` : '平台管理員');
// 範本回報由誰處理：範本所屬單位的窗口；那個單位還沒有窗口時，由回報同仁所屬單位的窗口代為處理；兩邊都沒有窗口才交給平台管理員
const reportUnit = (ownerUnit, reporterUnit) => (hasLiaison(ownerUnit) ? ownerUnit : hasLiaison(reporterUnit) ? reporterUnit : '');
const reportHandler = (ownerUnit, reporterUnit) => { const u = reportUnit(ownerUnit, reporterUnit); return u ? `${u}的單位窗口` : '平台管理員'; };
const canHandleReport = (r, user) => user.role === 'admin' || (user.role === 'liaison' && reportUnit(r.owner_unit, r.unit) === user.unit);
// 下架：範本所屬單位的窗口；代為處理回報的窗口也可以（範本所屬單位沒有窗口、而且有本單位同仁的回報）
const canDownTpl = (t, user) => canHandleTpl(t, user) || (user.role === 'liaison' && !hasLiaison(t.owner_unit)
  && Boolean(db.prepare('SELECT 1 FROM template_reports WHERE tpl_id = ? AND unit = ?').get(t.id, user.unit)));
const tplRow = (id) => db.prepare('SELECT * FROM templates WHERE id = ?').get(id);
const canHandleTpl = (t, user) => user.role === 'admin' || (user.role === 'liaison' && t.owner_unit === user.unit);

api.post('/templates', (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 30);
  const body = String(b.body || '').trim().slice(0, 8000);
  const desc = String(b.desc || '').trim().slice(0, 200);
  const cat = TPL_CATS.includes(b.cat) ? b.cat : '寫作';
  if (!title || !body) return res.status(400).json({ error: '請填寫名稱和內容' });
  // 範本會給全機構用：擋金鑰、個資、提示注入、網頁程式碼。個資請改成 {大括號} 空格
  if (!guard(req, res, `${title}\n${desc}\n${body}`, { use: 'shared', level: 2, what: 'Prompt 範本' })) return;
  // 退回、撤回、封存的範本修改後重新送審：改原本那一筆，不另外多一筆，用過的人數和讚也留著
  const from = b.from ? tplRow(String(b.from)) : null;
  if (from && from.owner_id === req.user.id && ['returned', 'withdrawn', 'archived'].includes(from.status)) {
    db.prepare("UPDATE templates SET title = ?, cat = ?, descr = ?, body = ?, status = 'review', note = '', down = 0 WHERE id = ?").run(title, cat, desc, body, from.id);
    notifyLiaisons(req.user.unit, `${req.user.name}重新送審 Prompt 範本「${title}」，等你審核。`, '管理後台.html#review', 'tpl');
    return res.json({ id: from.id });
  }
  const id = `u${now()}${Math.floor(Math.random() * 1000)}`;
  db.prepare(`INSERT INTO templates (id, title, cat, unit, src, by_name, owner_unit, owner_id, descr, body, status, created_at)
    VALUES (?,?,?,?, 'peer',?,?,?,?,?, 'review',?)`)
    .run(id, title.trim().slice(0, 30), cat, req.user.unit, `${req.user.unit} · ${req.user.name}`, req.user.unit, req.user.id, desc, body, now());
  notifyLiaisons(req.user.unit, `${req.user.name}分享的 Prompt 範本「${title.trim()}」等你審核。`, '管理後台.html#review', 'tpl');
  res.json({ id });
});
api.post('/templates/:id/like', (req, res) => {
  const on = !db.prepare('SELECT 1 FROM template_likes WHERE tpl_id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (on) db.prepare('INSERT INTO template_likes (user_id, tpl_id) VALUES (?,?)').run(req.user.id, req.params.id);
  else db.prepare('DELETE FROM template_likes WHERE tpl_id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ liked: on });
});
api.post('/templates/:id/use', (req, res) => {
  db.prepare(`INSERT INTO template_uses (user_id, tpl_id, last_at) VALUES (?,?,?)
    ON CONFLICT (user_id, tpl_id) DO UPDATE SET uses = uses + 1, last_at = excluded.last_at`).run(req.user.id, req.params.id, now());
  res.json({ ok: true });
});
api.post('/templates/:id/report', (req, res) => {
  const t = tplRow(req.params.id);
  const text = String(req.body?.text || '').trim().slice(0, 2000);
  if (!t || !text) return res.status(400).json({ error: '請描述發生了什麼事' });
  const type = String(req.body?.type || '其他').slice(0, 20);
  if (!guard(req, res, `${type}\n${text}`, { use: 'display', what: 'Prompt 範本回報' })) return;
  const handlerUnit = reportUnit(t.owner_unit, req.user.unit);
  const handler = handlerUnit ? `${handlerUnit}的單位窗口` : '平台管理員';
  // 同一個人對同一個範本還沒處理的回報只留一筆：再送一次就改成新的內容，不重複通知
  const open = db.prepare("SELECT id FROM template_reports WHERE tpl_id = ? AND user_id = ? AND status = 'open'").get(t.id, req.user.id);
  if (open) {
    db.prepare('UPDATE template_reports SET type = ?, text = ?, created_at = ? WHERE id = ?').run(type, text, now(), open.id);
    return res.json({ ok: true, updated: true, handler });
  }
  db.prepare('INSERT INTO template_reports (tpl_id, user_id, unit, type, text, created_at) VALUES (?,?,?,?,?,?)').run(t.id, req.user.id, req.user.unit, type, text, now());
  notifyLiaisons(handlerUnit || t.owner_unit, `Prompt 範本「${t.title}」收到回報：${type}。${handlerUnit && handlerUnit !== t.owner_unit ? `（${t.owner_unit}還沒有窗口，請代為處理）` : ''}`, '管理後台.html#reports', type === '含個資或機密' ? 'shield' : 'tpl');
  if (t.owner_id) notify(t.owner_id, `你分享的 Prompt 範本「${t.title}」收到回報：${type}。`, `Prompt範本庫.html?src=mine&tpl=${t.id}`, 'tpl');
  res.json({ ok: true, handler });
});
api.post('/templates/:id/review', requireRole('liaison', 'admin'), (req, res) => {
  const t = tplRow(req.params.id);
  if (!t || !canHandleTpl(t, req.user)) return res.status(403).json({ error: '沒有權限' });
  if (t.status !== 'review') return res.status(409).json({ error: '這個範本已經撤回或處理過了，請重新整理頁面' });
  const approve = req.body?.action === 'approve';
  const reason = String(req.body?.reason || '').slice(0, 500);
  if (!approve && !guard(req, res, reason, { use: 'display', what: '退回原因' })) return;
  db.prepare('UPDATE templates SET status = ?, note = ? WHERE id = ?').run(approve ? 'public' : 'returned', approve ? '' : reason, t.id);
  audit(req.user, `${approve ? '核准' : '退回'} Prompt 範本「${t.title}」`);
  if (t.owner_id) notify(t.owner_id, approve ? `你分享的 Prompt 範本「${t.title}」已通過審核。` : `你分享的 Prompt 範本「${t.title}」被退回：${reason}`, 'Prompt範本庫.html?src=mine', 'tpl');
  res.json({ ok: true });
});
api.post('/templates/:id/down', requireRole('liaison', 'admin'), (req, res) => {
  const t = tplRow(req.params.id);
  if (!t || !canDownTpl(t, req.user)) return res.status(403).json({ error: '沒有權限' });
  const down = req.body?.down !== false;
  db.prepare('UPDATE templates SET down = ? WHERE id = ?').run(down ? 1 : 0, t.id);
  audit(req.user, `${down ? '下架' : '恢復上架'} Prompt 範本「${t.title}」`, { kind: down ? 'warn' : 'ok' });
  if (t.owner_id) notify(t.owner_id, `你分享的 Prompt 範本「${t.title}」已${down ? '暫時下架' : '恢復上架'}。`, 'Prompt範本庫.html?src=mine', 'tpl');
  res.json({ down });
});
// 本人撤回：審核中的不再送審，已公開的停止分享；之後可以修改後重新送審
api.post('/templates/:id/withdraw', (req, res) => {
  const t = tplRow(req.params.id);
  if (!t || t.owner_id !== req.user.id) return res.status(403).json({ error: '只有分享的人可以撤回' });
  if (!['review', 'public'].includes(t.status)) return res.status(400).json({ error: '這個範本目前沒有在審核或公開' });
  db.prepare("UPDATE templates SET status = 'withdrawn', note = '' WHERE id = ?").run(t.id);
  audit(req.user, `撤回 Prompt 範本「${t.title}」`);
  res.json({ ok: true });
});
api.post('/reports/:id/done', requireRole('liaison', 'admin'), (req, res) => {
  const r = db.prepare('SELECT r.*, t.owner_unit, t.title FROM template_reports r JOIN templates t ON t.id = r.tpl_id WHERE r.id = ?').get(req.params.id);
  if (!r || !canHandleReport(r, req.user)) return res.status(403).json({ error: '沒有權限' });
  db.prepare("UPDATE template_reports SET status = 'done', handled_by = ?, handled_at = ? WHERE id = ?").run(req.user.id, now(), r.id);
  audit(req.user, `處理 Prompt 範本回報「${r.title}」`);
  if (r.user_id) notify(r.user_id, `你回報的 Prompt 範本「${r.title}」已處理。`, `Prompt範本庫.html?tpl=${r.tpl_id}`, 'tpl');
  res.json({ ok: true });
});

/* ---------- 知識庫 ---------- */
// 文件狀態：更新日期超過 2 年才標「超過 2 年未更新」（日期寫成 2022/05/02、2022-05 這類格式）
function docHealth(d) {
  const m = String(d.updated || '').match(/(\d{4})[/.-](\d{1,2})(?:[/.-](\d{1,2}))?/);
  if (!m) return 'ok';
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1)).getTime();
  return now() - at > 2 * 365 * 864e5 ? 'stale' : 'ok';
}
export function spacesView(user) {
  return db.prepare('SELECT * FROM kb_spaces').all().filter((s) => canRead(s, user)).map((s) => {
    const docs = db.prepare('SELECT * FROM kb_docs WHERE space_id = ? ORDER BY created_at DESC, id').all(s.id).map((d) => ({ ...d, health: docHealth(d), mine: Boolean(d.uploaded_by) && d.uploaded_by === user.id }));
    const gaps = db.prepare("SELECT * FROM kb_gaps WHERE space_id = ? AND status = 'open' ORDER BY n DESC").all(s.id);
    const manage = canManage(s, user);
    return { ...s, manage, total: s.total_base + docs.filter((d) => d.uploaded_by && d.review !== 'returned').length,
      docs: docs.filter((d) => d.review === 'published' || d.mine || (manage && d.review !== 'returned')),
      gaps: canManage(s, user) ? gaps : [] };
  });
}
api.post('/kb/:space/docs', uploadAudio.single('file'), async (req, res) => {
  const s = db.prepare('SELECT * FROM kb_spaces WHERE id = ?').get(req.params.space);
  if (!s || !canRead(s, req.user)) return res.status(403).json({ error: '沒有這個知識空間的權限' });
  if (!req.file) return res.status(400).json({ error: '沒有收到檔案' });
  let name = cleanName(fixName(req.file.originalname));
  let text;
  if (isAudio(name)) {
    // 錄音（例如課程錄影）先轉成逐字稿再放進知識庫；L3 空間不能用雲端語音服務
    const r = await audioToText(req, res, req.file, name, s.lv);
    if (!r) return;
    text = r.text;
    name = `${name}（逐字稿）`;
  } else {
    if (req.file.size > 20 * 1024 * 1024) return res.status(413).json({ error: '檔案太大（上限 20 MB）' });
    try { text = await extractText(req.file); } catch (err) { return res.status(422).json({ error: err.message }); }
    if (!text) return res.status(422).json({ error: '這個檔案讀不到文字，可能是掃描檔' });
  }
  const version = clean(String(req.body?.version || '')).slice(0, 30);
  // 知識庫會被全機構的 AI 回答引用：擋金鑰、提示注入、網頁程式碼；L1、L2 空間擋個資
  if (!guard(req, res, `${name}\n${version}\n${text}`, { use: 'shared', level: s.lv, what: `知識庫文件（${s.name}）` })) return;
  const review = canManage(s, req.user) ? 'published' : 'pending';
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '/');
  const doc = db.prepare(`INSERT INTO kb_docs (space_id, name, type, version, updated, excerpt, review, uploaded_by, uploader, chars, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(s.id, name, docType(name), version, date, text.slice(0, 120), review, req.user.id, `${req.user.unit} · ${req.user.name}`, text.length, now());
  indexDoc(Number(doc.lastInsertRowid), s.id, `${name}\n${text}`);
  audit(req.user, `上傳文件到「${s.name}」`, { lv: s.lv });
  if (review === 'pending') s.owner.split('、').forEach((unit) => notifyLiaisons(unit, `${req.user.name}上傳了「${name}」到「${s.name}」，等你確認。`, '管理後台.html#docs', 'doc'));
  res.json({ id: Number(doc.lastInsertRowid), name, review, chars: text.length });
});
api.post('/kb/docs/:id/review', (req, res) => {
  const d = db.prepare('SELECT d.*, s.owner, s.name AS space FROM kb_docs d JOIN kb_spaces s ON s.id = d.space_id WHERE d.id = ?').get(req.params.id);
  if (!d || !canManage(d, req.user)) return res.status(403).json({ error: '沒有權限' });
  const ok = req.body?.action === 'approve';
  db.prepare('UPDATE kb_docs SET review = ? WHERE id = ?').run(ok ? 'published' : 'returned', d.id);
  if (!ok) db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(d.id);
  audit(req.user, `${ok ? '確認發布' : '退回'}文件「${d.name}」`);
  if (d.uploaded_by) notify(d.uploaded_by, `你上傳的「${d.name}」${ok ? '已發布到' : '被退回，未加入'}「${d.space}」。`, '知識庫.html', 'doc');
  res.json({ ok: true });
});
api.delete('/kb/docs/:id', (req, res) => {
  const d = db.prepare('SELECT d.*, s.owner FROM kb_docs d JOIN kb_spaces s ON s.id = d.space_id WHERE d.id = ?').get(req.params.id);
  if (!d || !canManage(d, req.user)) return res.status(403).json({ error: '沒有權限' });
  db.prepare('DELETE FROM kb_chunks WHERE doc_id = ?').run(d.id);
  db.prepare('DELETE FROM kb_docs WHERE id = ?').run(d.id);
  audit(req.user, `刪除文件「${d.name}」`);
  res.json({ ok: true });
});
api.post('/kb/gaps/:id', (req, res) => {
  const g = db.prepare('SELECT g.*, s.owner FROM kb_gaps g JOIN kb_spaces s ON s.id = g.space_id WHERE g.id = ?').get(req.params.id);
  if (!g || !canManage(g, req.user)) return res.status(403).json({ error: '沒有權限' });
  db.prepare('UPDATE kb_gaps SET status = ? WHERE id = ?').run(req.body?.status === 'done' ? 'done' : 'skip', g.id);
  res.json({ ok: true });
});
api.post('/kb/:space/test', (req, res) => {
  const s = db.prepare('SELECT * FROM kb_spaces WHERE id = ?').get(req.params.space);
  if (!s || !canRead(s, req.user)) return res.status(403).json({ error: '沒有權限' });
  res.json({ hits: search(String(req.body?.q || ''), [s.id]).map((h) => ({ name: h.name, text: h.raw.slice(0, 200) })) });
});

/* ---------- 歷史紀錄 ---------- */
export function historyView(user) {
  const runs = db.prepare(`SELECT r.*, t.name AS tool FROM tool_runs r LEFT JOIN tools t ON t.code = r.code WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 500`).all(user.id);
  return runs.map((r) => ({ id: r.id, code: r.code, tool: r.tool || r.code, title: r.title, summary: r.summary, lv: r.lv, href: r.href, at: r.created_at }));
}
api.get('/history/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM tool_runs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!r) return res.status(404).json({ error: '找不到這筆紀錄' });
  res.json(r);
});
api.delete('/history/:id', (req, res) => {
  db.prepare('DELETE FROM tool_runs WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});
// 使用效益回饋：只能評自己跑出來的結果；同一次結果再送就更新。有留言才通知負責單位的窗口，避免通知太多
const SAVED = [0, 10, 30, 60, 240];
api.post('/history/:id/rating', (req, res) => {
  const run = db.prepare('SELECT * FROM tool_runs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!run) return res.status(404).json({ error: '找不到這筆紀錄' });
  const rating = String(req.body?.rating || '');
  if (!['good', 'fix', 'no'].includes(rating)) return res.status(400).json({ error: '請選擇有沒有幫上忙' });
  const saved = SAVED.includes(Number(req.body?.saved)) ? Number(req.body.saved) : 0;
  const text = String(req.body?.text || '').trim().slice(0, 500);
  if (text && !guard(req, res, text, { use: 'display', what: '使用回饋' })) return;
  const owner = toolOwner(run.code);
  const before = db.prepare('SELECT text FROM tool_ratings WHERE run_id = ?').get(run.id);
  db.prepare(`INSERT INTO tool_ratings (run_id, code, user_id, unit, owner_unit, rating, saved, text, created_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT (run_id) DO UPDATE SET rating = excluded.rating, saved = excluded.saved, text = excluded.text`)
    .run(run.id, run.code, req.user.id, req.user.unit, owner, rating, saved, text, now());
  if (text && text !== before?.text) {
    const name = db.prepare('SELECT name FROM tools WHERE code = ?').get(run.code)?.name || run.code;
    notifyLiaisons(owner, `「${name}」收到使用回饋（${ratingLabel(rating)}）：${text.slice(0, 40)}${text.length > 40 ? '…' : ''}`, '管理後台.html#benefit', 'tool');
  }
  res.json({ ok: true, to: tplHandler(owner) });
});

// 使用情形與效益：管理員可以選期間與單位，窗口只看自己的單位
api.get('/stats', requireRole('liaison', 'admin'), (req, res) => res.json(statsView(req.user, req.query)));

/* ---------- 通知 ---------- */
export const notificationsView = (user) => db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(user.id);
api.post('/notifications/read', (req, res) => {
  if (req.body?.id) db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(req.body.id, req.user.id);
  else db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

/* ---------- 窗口工作台與管理後台 ---------- */
export function liaisonView(user) {
  const unitClause = user.role === 'admin' ? '' : 'AND t.owner_unit = ?';
  const args = user.role === 'admin' ? [] : [user.unit];
  const templates = db.prepare(`SELECT t.* FROM templates t WHERE t.status = 'review' ${unitClause} ORDER BY t.created_at`).all(...args);
  const noOwnerLiaison = "NOT EXISTS (SELECT 1 FROM users u WHERE u.role = 'liaison' AND u.active = 1 AND u.unit = t.owner_unit)";
  const reports = (user.role === 'admin'
    ? db.prepare('SELECT r.*, t.title, t.by_name, t.down, t.owner_unit FROM template_reports r JOIN templates t ON t.id = r.tpl_id ORDER BY r.status DESC, r.created_at DESC LIMIT 100').all()
    : db.prepare(`SELECT r.*, t.title, t.by_name, t.down, t.owner_unit FROM template_reports r JOIN templates t ON t.id = r.tpl_id
      WHERE t.owner_unit = ? OR (r.unit = ? AND ${noOwnerLiaison}) ORDER BY r.status DESC, r.created_at DESC LIMIT 100`).all(user.unit, user.unit))
    .map((r) => ({ ...r, proxy: user.role !== 'admin' && r.owner_unit !== user.unit }));
  const spaces = db.prepare('SELECT * FROM kb_spaces').all().filter((s) => canManage(s, user));
  const ids = spaces.map((s) => s.id);
  const marks = ids.map(() => '?').join(',');
  const gaps = ids.length ? db.prepare(`SELECT g.*, s.name AS space FROM kb_gaps g JOIN kb_spaces s ON s.id = g.space_id WHERE g.status = 'open' AND g.space_id IN (${marks}) ORDER BY g.n DESC`).all(...ids) : [];
  const uploads = ids.length ? db.prepare(`SELECT d.*, s.name AS space FROM kb_docs d JOIN kb_spaces s ON s.id = d.space_id WHERE d.review = 'pending' AND d.space_id IN (${marks})`).all(...ids) : [];
  // 窗口看本單位提出的工具需求和評估結果（由資訊部處理）；管理員在管理後台另外看全機構的
  const requests = user.role === 'admin' ? [] : requestRows('WHERE r.unit = ?', user.unit);
  // 本單位同仁回報「其他單位」的範本：由負責單位處理，窗口只看進度
  const sentReports = user.role === 'admin' ? [] : db.prepare(`SELECT r.id, r.type, r.text, r.status, r.created_at, t.title, t.owner_unit
    FROM template_reports r JOIN templates t ON t.id = r.tpl_id WHERE r.unit = ? AND t.owner_unit != ? AND NOT ${noOwnerLiaison}
    ORDER BY r.status DESC, r.created_at DESC LIMIT 50`).all(user.unit, user.unit).map((r) => ({ ...r, handler: tplHandler(r.owner_unit) }));
  if (user.role === 'admin') {
    // 知識空間可能由好幾個單位共同負責（「、」分隔）：有任何一個單位有窗口，就由那個窗口處理
    const spaceLiaison = (owner) => String(owner || '').split(/[、,，]/).map((u) => u.trim()).find((u) => u && hasLiaison(u)) || '';
    templates.forEach((t) => { t.liaison = hasLiaison(t.owner_unit) ? t.owner_unit : ''; });
    reports.forEach((r) => { r.liaison = reportUnit(r.owner_unit, r.unit); });
    const owners = Object.fromEntries(spaces.map((x) => [x.id, x.owner]));
    gaps.forEach((g) => { g.liaison = spaceLiaison(owners[g.space_id]); });
    uploads.forEach((d) => { d.liaison = spaceLiaison(owners[d.space_id]); });
  }
  return { templates, reports, gaps, uploads, requests, sentReports };
}
function requestRows(where = '', ...args) {
  return db.prepare(`SELECT r.*, u.name AS by_name FROM tool_requests r LEFT JOIN users u ON u.id = r.user_id ${where}
    ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 50`).all(...args);
}

export function adminView() {
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const since = month.getTime();
  const active = db.prepare('SELECT unit, COUNT(DISTINCT user_id) n FROM usage_log WHERE at >= ? GROUP BY unit').all(since);
  const units = seed.units.map(([unit, , people]) => {
    const used = active.find((a) => a.unit === unit)?.n || 0;
    return { unit, people, used, pct: Math.round((used / people) * 100) };
  });
  const totals = db.prepare('SELECT COUNT(*) calls, COUNT(DISTINCT user_id) users, COALESCE(SUM(in_tokens),0) inT, COALESCE(SUM(out_tokens),0) outT FROM usage_log WHERE at >= ?').get(since);
  const fb = db.prepare("SELECT f.*, t.name AS tool FROM tool_feedback f LEFT JOIN tools t ON t.code = f.code ORDER BY f.status DESC, f.created_at DESC LIMIT 100").all();
  const tools = db.prepare("SELECT * FROM tools WHERE status IN ('beta','plan')").all().map((t) => {
    // 上線條件：管理員更新過就用管理員填的，沒有就用導入評估時的初始資料（畫面會標出來）
    const g = db.prepare('SELECT * FROM tool_gates WHERE code = ?').get(t.code);
    const s = seed.beta[t.code];
    const b = g ? { fb: [0, 0], ...s, rate: Math.round((g.correct / g.sampled) * 100), target: g.target, review: Boolean(g.review), docs: Boolean(g.docs), n: g.sampled } : s;
    const open = db.prepare("SELECT COUNT(*) n FROM tool_feedback WHERE code = ? AND status = 'open'").get(t.code).n;
    const done = db.prepare("SELECT COUNT(*) n FROM tool_feedback WHERE code = ? AND status = 'done'").get(t.code).n;
    const votes = db.prepare('SELECT COUNT(*) n FROM tool_votes WHERE code = ?').get(t.code).n;
    return { code: t.code, name: t.name, status: t.status, votes: t.votes_base + votes, rate: b?.rate, target: b?.target, review: b?.review, docs: b?.docs,
      sampled: b?.n, correct: g ? g.correct : (b?.n && b?.rate != null ? Math.round((b.n * b.rate) / 100) : null), gateBy: g?.updated_by || null, gateAt: g?.updated_at || null,
      fbTotal: (b?.fb[0] || 0) + open + done, fbDone: (b?.fb[1] || 0) + done };
  });
  // 稽核紀錄先帶最近 100 筆（畫面每頁 10 筆），更早的用 /api/audits 分頁拿
  const audits = db.prepare('SELECT * FROM audit_log ORDER BY at DESC, id DESC LIMIT 100').all();
  const auditTotal = db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
  const users = db.prepare('SELECT id, email, name, unit, title, role, active FROM users ORDER BY unit, name').all();
  const requests = requestRows();
  // AI 用量：本月依功能、單位、工具分組，以及單次用量最大的幾次（用來找出特別耗費的用法）
  const sum = 'COUNT(*) calls, COALESCE(SUM(in_tokens),0) inT, COALESCE(SUM(out_tokens),0) outT, COALESCE(SUM(minutes),0) mins';
  const usage = {
    total: db.prepare(`SELECT ${sum} FROM usage_log WHERE at >= ?`).get(since),
    byFeature: db.prepare(`SELECT feature, ${sum} FROM usage_log WHERE at >= ? GROUP BY feature`).all(since),
    byUnit: db.prepare(`SELECT unit, ${sum} FROM usage_log WHERE at >= ? GROUP BY unit ORDER BY SUM(in_tokens) + SUM(out_tokens) DESC, COUNT(*) DESC LIMIT 8`).all(since),
    byTool: db.prepare(`SELECT u.code, t.name, ${sum.replace(/in_tokens/g, 'u.in_tokens').replace(/out_tokens/g, 'u.out_tokens').replace(/minutes/g, 'u.minutes')}
      FROM usage_log u LEFT JOIN tools t ON t.code = u.code WHERE u.at >= ? AND u.code IS NOT NULL GROUP BY u.code ORDER BY SUM(u.in_tokens) + SUM(u.out_tokens) DESC LIMIT 6`).all(since),
    heaviest: db.prepare(`SELECT u.at, u.feature, u.code, t.name, u.unit, u.lv, u.in_tokens inT, u.out_tokens outT
      FROM usage_log u LEFT JOIN tools t ON t.code = u.code WHERE u.at >= ? AND u.in_tokens > 0 ORDER BY u.in_tokens DESC LIMIT 5`).all(since),
    // 開始記錄用量之前的 GPT 呼叫沒有 token 數，數字會偏低
    missing: db.prepare("SELECT COUNT(*) n FROM usage_log WHERE at >= ? AND provider = 'openai' AND in_tokens = 0").get(since).n,
    // 單價（每百萬 token、每小時錄音）由 .env 設定；沒設定就只顯示用量
    price: {
      in: Number(process.env.APP_PRICE_IN_PER_1M) || 0,
      out: Number(process.env.APP_PRICE_OUT_PER_1M) || 0,
      speechHour: Number(process.env.APP_PRICE_SPEECH_PER_HOUR) || 0,
      currency: process.env.APP_PRICE_CURRENCY || 'NT$',
    },
  };
  return { units, totals, feedback: fb, tools, audits, auditTotal, users, requests, usage, lastBackup: lastBackupAt() };
}
// 稽核紀錄分頁：每頁 10 筆，新的在前
api.get('/audits', requireRole('admin'), (req, res) => {
  const total = db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
  const pages = Math.max(1, Math.ceil(total / 10));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(req.query.page)) || 1));
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY at DESC, id DESC LIMIT 10 OFFSET ?').all((page - 1) * 10);
  res.json({ rows, total, page, pages });
});
api.post('/admin/feedback/:id/done', requireRole('admin'), (req, res) => {
  const f = db.prepare('SELECT * FROM tool_feedback WHERE id = ?').get(req.params.id);
  if (!f) return res.status(404).json({ error: '找不到這則回報' });
  db.prepare("UPDATE tool_feedback SET status = 'done' WHERE id = ?").run(f.id);
  if (f.user_id) notify(f.user_id, '你的試用回報已處理，感謝回饋。', `全部工具.html?tool=${f.code}`, 'tool');
  res.json({ ok: true });
});
api.post('/admin/tools/:code/status', requireRole('admin'), (req, res) => {
  const t = toolRow(req.params.code);
  const status = req.body?.status;
  if (!t || !['ok', 'beta', 'plan'].includes(status)) return res.status(400).json({ error: '狀態不正確' });
  db.prepare('UPDATE tools SET status = ? WHERE code = ?').run(status, t.code);
  audit(req.user, `把「${t.name}」改為${STATUS_LABEL[status]}`);
  if (t.status === 'plan' && status !== 'plan') {
    db.prepare('SELECT user_id FROM tool_votes WHERE code = ?').all(t.code).forEach((v) => notify(v.user_id, `你表達需要的「${t.name}」${status === 'ok' ? '已經上線' : '開放試用了'}，可以開始使用。`, t.page || `全部工具.html?tool=${t.code}`, 'tool'));
  }
  res.json({ ok: true });
});
// 更新試用中工具的上線條件：抽樣核對了幾筆、幾筆正確、目標正確率、資安審查、使用說明
api.post('/admin/tools/:code/gates', requireRole('admin'), (req, res) => {
  const t = toolRow(req.params.code);
  if (!t || t.status !== 'beta') return res.status(400).json({ error: '只有試用中的工具可以更新上線條件' });
  const int = (v) => (Number.isInteger(Number(v)) && String(v).trim() !== '' ? Number(v) : NaN);
  const sampled = int(req.body?.sampled);
  const correct = int(req.body?.correct);
  const target = int(req.body?.target);
  if (!(sampled >= 1 && sampled <= 100000)) return res.status(400).json({ error: '核對的筆數要是 1 以上的整數' });
  if (!(correct >= 0 && correct <= sampled)) return res.status(400).json({ error: '正確的筆數要在 0 到核對筆數之間' });
  if (!(target >= 50 && target <= 100)) return res.status(400).json({ error: '目標正確率要在 50% 到 100% 之間' });
  const review = req.body?.review ? 1 : 0;
  const docs = req.body?.docs ? 1 : 0;
  db.prepare(`INSERT INTO tool_gates (code, sampled, correct, target, review, docs, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT (code) DO UPDATE SET sampled = excluded.sampled, correct = excluded.correct, target = excluded.target,
    review = excluded.review, docs = excluded.docs, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(t.code, sampled, correct, target, review, docs, req.user.name, now());
  const rate = Math.round((correct / sampled) * 100);
  audit(req.user, `更新「${t.name}」上線條件：正確率 ${rate}%（${correct}/${sampled}，目標 ${target}%）、資安審查${review ? '通過' : '未通過'}、使用說明${docs ? '完成' : '撰寫中'}`);
  res.json({ ok: true, rate });
});
api.post('/admin/users', requireRole('admin'), (req, res) => {
  const { email = '', name = '', unit = '', role = 'staff', title = '', password = '' } = req.body || {};
  if (!email.trim() || !name.trim() || !unit.trim() || String(password).length < 10) return res.status(400).json({ error: '請填寫完整，密碼至少 10 個字元' });
  if (!['staff', 'liaison', 'admin'].includes(role)) return res.status(400).json({ error: '身分不正確' });
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email.trim()) || email.length > 120) return res.status(400).json({ error: 'email 格式不正確' });
  if (name.length > 30 || unit.length > 30 || String(title).length > 30) return res.status(400).json({ error: '姓名、單位、職稱各最多 30 個字' });
  if (!guard(req, res, `${name}\n${unit}\n${title}`, { use: 'display', what: '帳號資料' })) return;
  try {
    const r = db.prepare('INSERT INTO users (email, name, unit, title, role, pass_hash, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(email.trim().toLowerCase(), name.trim(), unit.trim(), title, role, hashPassword(password), now());
    audit(req.user, `新增帳號 ${email.trim()}（${ROLE_LABEL[role]}）`);
    res.json({ id: Number(r.lastInsertRowid) });
  } catch (err) {
    res.status(409).json({ error: '這個 email 已經有帳號' });
  }
});
// 忘記密碼：管理員重設成一組臨時密碼（只回傳這一次），交給本人登入後自己改；舊的登入全部失效
api.post('/admin/users/:id/password', requireRole('admin'), (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: '找不到帳號' });
  // 常要用電話念給本人聽：不用 0/O、1/l/I 這些容易看錯的字，四個一組，例如 Kp7m-Xw3a-Hn9e
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const password = [0, 1, 2].map(() => Array.from({ length: 4 }, () => ABC[crypto.randomInt(ABC.length)]).join('')).join('-');
  db.prepare('UPDATE users SET pass_hash = ?, failed = 0, locked_until = 0 WHERE id = ?').run(hashPassword(password), u.id);
  if (u.id !== req.user.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  audit(req.user, `重設 ${u.email} 的密碼`, { kind: 'warn' });
  res.json({ password });
});
api.post('/admin/users/:id', requireRole('admin'), (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: '找不到帳號' });
  const role = ['staff', 'liaison', 'admin'].includes(req.body?.role) ? req.body.role : u.role;
  const active = req.body?.active === undefined ? u.active : (req.body.active ? 1 : 0);
  if (u.id === req.user.id && (!active || role !== 'admin')) return res.status(400).json({ error: '不能停用或降級自己的帳號' });
  db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?').run(role, active, u.id);
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  audit(req.user, `調整帳號 ${u.email}：${ROLE_LABEL[role] || role}${active ? '' : '（停用）'}`);
  res.json({ ok: true });
});
