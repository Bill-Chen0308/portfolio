// 帳號與登入：密碼用 scrypt 雜湊，登入後發 HttpOnly cookie，資料庫只存 token 的雜湊。
import crypto from 'node:crypto';
import { db, now, audit } from './db.js';

const COOKIE = 'aiwb_sid';
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

function checkPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const expected = Buffer.from(key, 'hex');
  return crypto.timingSafeEqual(crypto.scryptSync(password, Buffer.from(salt, 'hex'), 32), expected);
}

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, unit: u.unit, title: u.title, role: u.role });

/* ---------- 每個分頁各自登入 ----------
   瀏覽器同一個網址的分頁本來共用一份登入，一個分頁登出或換帳號，其他分頁也跟著變。
   這裡讓每個分頁用自己的網址 /u/<編號>/…，每個編號有自己的 cookie（aiwb_sid<編號>，Path 限定在該編號，仍是 HttpOnly）。
   另外記下「這個瀏覽器登入過哪些帳號」（每個帳號一個 aiwb_acc<帳號 id> cookie），給新分頁選：
   - 只有一個帳號：新分頁直接用它（不可能弄錯人）。
   - 兩個以上：新分頁先問要用哪一個，不自動套用，避免一個分頁換帳號後，其他分頁一打開就變成別人。
   - 在分頁裡登出：只結束那個分頁的登入，並把這個帳號從清單拿掉（公用電腦登出後，新分頁不會自動登入）。
   網址沒有編號的 aiwb_sid 是舊版與程式呼叫用的，瀏覽器打開頁面時一律換到有編號的網址（見 index.js）。 */
export const newSlot = () => crypto.randomBytes(4).toString('hex'); // 8 個 0-9a-f 字元
const cookieName = (slot) => (slot ? `${COOKIE}${slot}` : COOKIE);
const accName = (uid) => `aiwb_acc${uid}`;
const attrs = (path, maxAgeSec) => `; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${process.env.APP_HTTPS === '1' ? '; Secure' : ''}`;
const cookieHeader = (slot, value, maxAgeSec) => `${cookieName(slot)}=${value}${attrs(slot ? `/u/${slot}` : '/', maxAgeSec)}`;
const accHeader = (uid, value, maxAgeSec) => `${accName(uid)}=${value}${attrs('/', maxAgeSec)}`;

function readCookie(req, name = cookieName(req.slot || '')) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}
const endSession = (token) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
const tokenUser = (token) => db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(hashToken(token), now());

// 發一份新的登入（同一個人可以同時有好幾份，各分頁各一份）
function newToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(hashToken(token), userId, now() + SESSION_MS);
  return token;
}
const issue = (userId, res, slot) => res.append('Set-Cookie', cookieHeader(slot, newToken(userId), SESSION_MS / 1000));

// 這個瀏覽器登入過、還有效的帳號（新分頁選帳號用）
export function knownAccounts(req) {
  const out = new Map();
  for (const [, uid, token] of (req.headers.cookie || '').matchAll(/(?:^|;\s*)aiwb_acc(\d+)=([0-9a-f]+)/g)) {
    const u = tokenUser(token);
    if (u && u.id === Number(uid)) out.set(u.id, u);
  }
  const legacy = readCookie(req, COOKIE); // 舊版沒有編號的登入
  const lu = legacy && tokenUser(legacy);
  if (lu && !out.has(lu.id)) out.set(lu.id, lu);
  return [...out.values()];
}

// 給這個分頁的編號一份登入：新分頁沿用、Ctrl＋點另開的分頁換一份、從清單選帳號
export function forkSession(user, res, slot) {
  issue(user.id, res, slot);
}

export function login(email, password, res, slot = '', req = null) {
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(String(email).trim().toLowerCase());
  const fail = { error: '帳號或密碼不正確' };
  if (!user) return fail;
  if (user.locked_until > now()) return { error: '登入失敗太多次，請 15 分鐘後再試' };
  if (!checkPassword(String(password), user.pass_hash)) {
    const failed = user.failed + 1;
    const locked = failed >= MAX_FAILED ? now() + LOCK_MS : 0;
    db.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE id = ?').run(locked ? 0 : failed, locked, user.id);
    audit(user, '登入失敗', { result: locked ? '已暫時鎖定' : '密碼錯誤', kind: 'warn' });
    return fail;
  }
  db.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE id = ?').run(user.id);
  issue(user.id, res, slot);
  if (slot) {
    // 記進「這個瀏覽器登入過的帳號」；原本有舊的就換掉
    const old = req && readCookie(req, accName(user.id));
    if (old) endSession(old);
    res.append('Set-Cookie', accHeader(user.id, newToken(user.id), SESSION_MS / 1000));
  }
  audit(user, '登入');
  return { user: publicUser(user) };
}

export function logout(req, res) {
  const token = readCookie(req);
  if (token) endSession(token);
  res.append('Set-Cookie', cookieHeader(req.slot || '', '', 0));
  if (!req.slot || !req.user) return;
  // 這個帳號從「這個瀏覽器登入過的帳號」拿掉，新分頁不會再自動用它；其他分頁各自的登入不受影響
  const acc = readCookie(req, accName(req.user.id));
  if (acc) { endSession(acc); res.append('Set-Cookie', accHeader(req.user.id, '', 0)); }
  const legacy = readCookie(req, COOKIE);
  if (legacy && tokenUser(legacy)?.id === req.user.id) { endSession(legacy); res.append('Set-Cookie', cookieHeader('', '', 0)); }
}

// 新分頁從清單選一個帳號：要是這個瀏覽器真的登入過、還有效的帳號
export function chooseAccount(req, res, uid) {
  const user = knownAccounts(req).find((u) => u.id === Number(uid));
  if (!user || !req.slot) return null;
  issue(user.id, res, req.slot);
  return user;
}

export function changePassword(user, current, next) {
  const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id);
  if (!checkPassword(String(current), row.pass_hash)) return { error: '目前的密碼不正確' };
  if (String(next).length < 10) return { error: '新密碼至少要 10 個字元' };
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(next)), user.id);
  audit(user, '變更密碼');
  return { ok: true };
}

export function sessionUser(req) {
  const token = readCookie(req);
  if (!token) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(hashToken(token), now());
  return row || null;
}

export function requireRole(...roles) {
  return (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ error: '沒有權限' }));
}
