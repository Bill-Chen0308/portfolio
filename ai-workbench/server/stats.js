// 使用情形與使用效益：依期間、單位統計。管理員看全機構或指定單位；窗口只看自己的單位。
// 只統計次數、人數、工具名稱與回饋，不讀對話或文件內容。
import fs from 'node:fs';
import { db } from './db.js';

const seed = JSON.parse(fs.readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8'));

// 正式組織架構（總處 → 處）；工具資料裡的負責單位用處的代碼
export const ORG = [
  ['培訓事業群', [['dev', '培訓發展部'], ['fin', '創新科技部'], ['dl', '數位學習部'], ['ops', '客服營運部']]],
  ['測評事業群', [['cert', '認證業務部'], ['career', '職涯服務部'], ['exam', '測驗行政部']]],
  ['推廣事業群', [['pub', '出版傳播部'], ['edu', '金融教育部']]],
  ['營運管理群', [['intl', '國際交流部'], ['adm', '行政管理部'], ['pr', '公共關係部']]],
  ['研究部', [['res', '研究部']]],
  ['資訊部', [['it', '資訊部']]],
];
const UNIT_NAME = Object.fromEntries(ORG.flatMap(([, units]) => units));
// 各處人數（算使用率的分母）
const HEADCOUNT = Object.fromEntries(seed.units.map(([unit, , people]) => [unit, people]));
export const UNITS = Object.keys(HEADCOUNT);

// 工具的負責單位：有 owner 用 owner，否則用第一個適用單位；全機構通用的工具由資訊部維護
const OWNER = Object.fromEntries(seed.tools.map((t) => [t.code, UNIT_NAME[t.owner || t.depts[0]] || '資訊部']));
export const toolOwner = (code) => OWNER[code] || '資訊部';

const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

// 期間：from、to 是 YYYY-MM-DD（含當天）；沒給或格式不對就用本月 1 日到今天，最長一年
export function parseRange(q = {}) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let from = parseDay(q.from) || new Date(today.getFullYear(), today.getMonth(), 1);
  let to = parseDay(q.to) || today;
  if (to > today) to = today;
  if (from > to) [from, to] = [to, from];
  if (to - from > 366 * DAY) from = new Date(to.getTime() - 366 * DAY);
  return { from, to, start: from.getTime(), end: to.getTime() + DAY };
}

const RATING = { good: '有幫助', fix: '要再修改', no: '沒幫助' };
export const ratingLabel = (r) => RATING[r] || r;

export function statsView(user, q = {}) {
  const { from, to, start, end } = parseRange(q);
  const isAdmin = user.role === 'admin';
  // 窗口固定看自己的單位；管理員可以選單位，空白是全機構
  const unit = isAdmin ? (UNITS.includes(q.unit) ? q.unit : '') : user.unit;
  const uw = unit ? ' AND unit = ?' : '';
  const args = unit ? [start, end, unit] : [start, end];
  const range = `at >= ? AND at < ?${uw}`;
  const uRange = `u.at >= ? AND u.at < ?${unit ? ' AND u.unit = ?' : ''}`;

  const totals = db.prepare(`SELECT COUNT(*) calls, COUNT(DISTINCT user_id) users,
    COALESCE(SUM(feature = 'chat'), 0) chat, COALESCE(SUM(feature = 'tool'), 0) tool, COALESCE(SUM(feature = 'speech'), 0) speech
    FROM usage_log WHERE ${range}`).get(...args);
  const people = unit ? HEADCOUNT[unit] || 0 : UNITS.reduce((s, u) => s + HEADCOUNT[u], 0);

  // 各單位使用率（全機構時）
  let byUnit = [];
  if (!unit) {
    const rows = db.prepare(`SELECT unit, COUNT(DISTINCT user_id) users, COUNT(*) calls FROM usage_log WHERE ${range} GROUP BY unit`).all(...args);
    byUnit = UNITS.map((u) => {
      const r = rows.find((x) => x.unit === u) || { users: 0, calls: 0 };
      return { unit: u, people: HEADCOUNT[u], users: r.users, calls: r.calls, pct: Math.round((r.users / HEADCOUNT[u]) * 100) };
    });
  }

  // 趨勢：兩個月內逐日，超過就逐月；沒有使用的日子補 0
  const days = Math.round((end - start) / DAY);
  const monthly = days > 62;
  const fmt = monthly ? '%Y-%m' : '%Y-%m-%d';
  const rows = db.prepare(`SELECT strftime('${fmt}', at / 1000, 'unixepoch', 'localtime') k, COUNT(*) calls, COUNT(DISTINCT user_id) users
    FROM usage_log WHERE ${range} GROUP BY k`).all(...args);
  const trend = [];
  for (let d = new Date(from); d <= to; monthly ? d.setMonth(d.getMonth() + 1, 1) : d.setDate(d.getDate() + 1)) {
    const k = monthly ? ymd(d).slice(0, 7) : ymd(d);
    const r = rows.find((x) => x.k === k);
    trend.push({ k, calls: r ? r.calls : 0, users: r ? r.users : 0 });
  }

  // 常用工具（不含 AI 對話，對話另外算次數）
  const byTool = db.prepare(`SELECT u.code, t.name, COUNT(*) calls, COUNT(DISTINCT u.user_id) users
    FROM usage_log u LEFT JOIN tools t ON t.code = u.code WHERE u.feature = 'tool' AND ${uRange}
    GROUP BY u.code ORDER BY calls DESC LIMIT 8`).all(...args);

  // 成員使用情形：指定單位時列出平台帳號，沒用過的排在最後
  let members = [];
  if (unit) {
    const used = Object.fromEntries(db.prepare(`SELECT user_id, COUNT(*) calls, COALESCE(SUM(feature = 'chat'), 0) chat,
      COALESCE(SUM(feature = 'tool'), 0) tool, COALESCE(SUM(feature = 'speech'), 0) speech, MAX(at) last
      FROM usage_log WHERE ${range} GROUP BY user_id`).all(...args).map((r) => [r.user_id, r]));
    const tops = db.prepare(`SELECT u.user_id, t.name, COUNT(*) n FROM usage_log u LEFT JOIN tools t ON t.code = u.code
      WHERE u.feature = 'tool' AND u.at >= ? AND u.at < ? AND u.unit = ? GROUP BY u.user_id, u.code ORDER BY n DESC`).all(start, end, unit);
    members = db.prepare('SELECT id, name, title, role FROM users WHERE unit = ? AND active = 1 ORDER BY name').all(unit).map((m) => {
      const r = used[m.id] || { calls: 0, chat: 0, tool: 0, speech: 0, last: null };
      return { name: m.name, title: m.title, calls: r.calls, chat: r.chat, tool: r.tool, speech: r.speech, last: r.last,
        tools: tops.filter((x) => x.user_id === m.id).slice(0, 3).map((x) => x.name || '工具') };
    }).sort((a, b) => b.calls - a.calls);
  }

  return { from: ymd(from), to: ymd(to), unit, people, users: totals.users, calls: totals, monthly, trend, byUnit, byTool, members,
    benefit: benefitView(start, end, unit), ...(isAdmin ? { usage: usageView(start, end, unit) } : {}) };
}

// 使用效益：負責單位的工具，執行次數、回饋、有幫助的比例、估計省下的時間與留言
function benefitView(start, end, unit) {
  const mine = (code) => !unit || toolOwner(code) === unit;
  const runs = db.prepare("SELECT code, COUNT(*) n FROM usage_log WHERE feature = 'tool' AND at >= ? AND at < ? GROUP BY code").all(start, end);
  const rates = db.prepare(`SELECT code, COUNT(*) n, SUM(rating = 'good') good, SUM(rating = 'fix') fix, SUM(rating = 'no') no, COALESCE(SUM(saved), 0) saved
    FROM tool_ratings WHERE created_at >= ? AND created_at < ? GROUP BY code`).all(start, end);
  const names = Object.fromEntries(db.prepare('SELECT code, name FROM tools').all().map((t) => [t.code, t.name]));
  const codes = [...new Set([...runs.map((r) => r.code), ...rates.map((r) => r.code)])].filter(mine);
  const tools = codes.map((code) => {
    const r = rates.find((x) => x.code === code) || { n: 0, good: 0, fix: 0, no: 0, saved: 0 };
    return { code, name: names[code] || code, owner: toolOwner(code), runs: runs.find((x) => x.code === code)?.n || 0,
      rated: r.n, good: r.good, fix: r.fix, no: r.no, savedMin: r.saved };
  }).sort((a, b) => b.runs - a.runs || b.rated - a.rated);
  const comments = db.prepare(`SELECT r.code, r.rating, r.saved, r.text, r.unit, r.created_at FROM tool_ratings r
    WHERE r.text != '' AND r.created_at >= ? AND r.created_at < ? ORDER BY r.created_at DESC LIMIT 100`).all(start, end)
    .filter((c) => mine(c.code)).slice(0, 20).map((c) => ({ ...c, name: names[c.code] || c.code, label: ratingLabel(c.rating) }));
  return { tools, comments };
}

// AI 用量（token、語音分鐘數）：依期間與單位，給管理員估算費用
function usageView(start, end, unit) {
  const uw = unit ? ' AND u.unit = ?' : '';
  const args = unit ? [start, end, unit] : [start, end];
  const where = `u.at >= ? AND u.at < ?${uw}`;
  const sum = 'COUNT(*) calls, COALESCE(SUM(u.in_tokens),0) inT, COALESCE(SUM(u.out_tokens),0) outT, COALESCE(SUM(u.minutes),0) mins';
  return {
    total: db.prepare(`SELECT ${sum} FROM usage_log u WHERE ${where}`).get(...args),
    byFeature: db.prepare(`SELECT u.feature, ${sum} FROM usage_log u WHERE ${where} GROUP BY u.feature`).all(...args),
    byUnit: unit ? [] : db.prepare(`SELECT u.unit, ${sum} FROM usage_log u WHERE ${where} GROUP BY u.unit ORDER BY SUM(u.in_tokens) + SUM(u.out_tokens) DESC, COUNT(*) DESC LIMIT 8`).all(...args),
    byTool: db.prepare(`SELECT u.code, t.name, ${sum} FROM usage_log u LEFT JOIN tools t ON t.code = u.code
      WHERE ${where} AND u.code IS NOT NULL GROUP BY u.code ORDER BY SUM(u.in_tokens) + SUM(u.out_tokens) DESC LIMIT 6`).all(...args),
    heaviest: db.prepare(`SELECT u.at, u.feature, u.code, t.name, u.unit, u.lv, u.in_tokens inT, u.out_tokens outT
      FROM usage_log u LEFT JOIN tools t ON t.code = u.code WHERE ${where} AND u.in_tokens > 0 ORDER BY u.in_tokens DESC LIMIT 5`).all(...args),
    // 開始記錄用量之前的 GPT 呼叫沒有 token 數，數字會偏低
    missing: db.prepare(`SELECT COUNT(*) n FROM usage_log u WHERE ${where} AND u.provider = 'openai' AND u.in_tokens = 0`).get(...args).n,
    price: {
      in: Number(process.env.APP_PRICE_IN_PER_1M) || 0,
      out: Number(process.env.APP_PRICE_OUT_PER_1M) || 0,
      speechHour: Number(process.env.APP_PRICE_SPEECH_PER_HOUR) || 0,
      currency: process.env.APP_PRICE_CURRENCY || 'NT$',
    },
  };
}
