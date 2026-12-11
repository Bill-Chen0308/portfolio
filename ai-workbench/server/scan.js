// 輸入安全掃描：所有會送進 AI、存進資料庫或顯示給別人看的輸入，都先經過這裡。
// 規則在 public/scan.js（網頁也用同一份）；這裡依「用途」決定擋下或只留紀錄。
import './public/scan.js';

const S = globalThis.APP_SCAN;
export const { scan, maskPII, count, validTwId, luhn } = S;

// 用途：
//   own     自己的 AI 對話與工具：擋金鑰；L1、L2 的個資與提示注入只留稽核（畫面會先提醒）
//   shared  知識庫、範本、分享資料夾（別人也會用到）：擋金鑰、提示注入、網頁程式碼；L1、L2 擋個資
//   display 回報、需求、名稱（會顯示給別人看）：擋金鑰、網頁程式碼
export function check(text, { use, level = 2 }) {
  const r = scan(text);
  const block = [];
  const warn = [];
  if (r.secret.length) block.push(`金鑰或密碼（${count(r.secret)}）`);
  if (use !== 'own' && r.unsafe.length) block.push(`網頁程式碼（${count(r.unsafe)}）`);
  if (r.injection.length) (use === 'shared' ? block : warn).push(`提示注入（${count(r.injection)}）`);
  if (level < 3 && r.pii.length && use !== 'display') (use === 'shared' ? block : warn).push(`個資（${count(r.pii)}）`);
  return { block, warn };
}

// 擋下時給同仁看的說明：講發現什麼、為什麼不行、怎麼改
export function blockMessage(block, { use, level }) {
  const why = [];
  if (block.some((b) => b.startsWith('金鑰'))) why.push('金鑰、密碼不能送到任何地方，請刪掉後再試');
  if (block.some((b) => b.startsWith('提示注入'))) why.push('要求 AI 忽略指示的文字會影響其他同仁的回答');
  if (block.some((b) => b.startsWith('個資'))) why.push(`L${level} 的內容不能放個資，請先遮罩或刪除`);
  if (block.some((b) => b.startsWith('網頁程式碼'))) why.push('網頁程式碼可能在別人的畫面上執行');
  return `沒有通過安全檢查：發現${block.join('、')}。${why.join('；')}。`;
}

// 清掉看不見的控制字元：會讓文字順序顛倒的方向字元、零寬字元、NUL 等；保留換行與 Tab
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​‌‎‏‪-‮⁦-⁩﻿]/g;
export const clean = (s) => (typeof s === 'string' ? s.replace(HIDDEN, '') : s);
export function cleanDeep(v, depth = 0) {
  if (depth > 20) return v;
  if (typeof v === 'string') return clean(v);
  if (Array.isArray(v)) return v.map((x) => cleanDeep(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanDeep(x, depth + 1)]));
  return v;
}

// 檔名：去掉控制字元與路徑符號，避免偽裝成別的檔案
export const cleanName = (name) => clean(String(name)).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || '未命名';
