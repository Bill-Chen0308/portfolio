// 政府資料開放平臺：找資料集、下載最新的檔案，整理成給 AI 讀的文字。都是公開資料（L1）。
const SEARCH = 'https://data.gov.tw/api/front/dataset/list';
const DETAIL = 'https://data.gov.tw/api/v2/rest/dataset/';
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_CHARS = 40000; // 單次送給 AI 的資料上限，超過就只放前面幾列並註明
const TEXT_FORMATS = /^(csv|json|txt|xml|tsv)$/i;

// 只下載政府網站的檔案，避免被導到內部網路或其他網站
export const allowedHost = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(\.gov\.tw|\.edu\.tw|^data\.taipei)$/i.test(u.hostname) && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname);
  } catch (e) {
    return false;
  }
};

export async function searchDatasets(keyword, limit = 8) {
  const res = await fetch(SEARCH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bool: [{ fulltext: { value: keyword } }], filter: [], page_num: 1, page_limit: limit, tids: [], sort: '_score_desc' }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`開放平臺查詢失敗（${res.status}）`);
  return ((await res.json()).payload?.search_result || []).map((d) => ({ id: String(d.nid), title: d.title, agency: d.agency_name, desc: String(d.content || '').slice(0, 60) }));
}

async function detail(id) {
  const res = await fetch(DETAIL + encodeURIComponent(id), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`開放平臺讀取失敗（${res.status}）`);
  return (await res.json()).result;
}

// 多個年度的檔案時，挑描述裡年份最大的；沒有年份就挑最後一個
// 描述沒有年份的檔案通常是「最新一期」，排最前面；民國與西元年份都換成民國比較；同年份優先 CSV
const yearOf = (r) => {
  const years = (String(r.resourceDescription || '').match(/\d{3,4}/g) || []).map(Number).map((y) => (y > 1911 ? y - 1911 : y)).filter((y) => y >= 60 && y <= 200);
  return years.length ? Math.max(...years) : Infinity;
};
const latest = (list) => [...list].sort((a, b) => yearOf(b) - yearOf(a)
  || /csv/i.test(b.resourceFormat) - /csv/i.test(a.resourceFormat)
  || list.indexOf(b) - list.indexOf(a))[0];

// 簡單的 CSV 解析（處理引號與逗號）
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const num = (v) => {
  const s = String(v).replace(/[,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

// 大檔案只送得出前面幾列，所以先在這裡算好全部資料的加總，AI 才答得出整體數字
export function summarize(rows, topN = 25) {
  const [head, ...data] = rows;
  if (!head || data.length < 2) return '';
  let body = data.filter((r) => r.length === head.length);
  const isYearCol = (i) => /年度|學年|年別|^年$|year/i.test(head[i].trim());
  // 空白不算：大部分有填的值都是數字，就是數字欄
  const numeric = head.map((h, i) => {
    if (isYearCol(i)) return false;
    const vals = body.map((r) => String(r[i]).trim()).filter(Boolean);
    return vals.length > 0 && vals.filter((v) => num(v) !== null).length >= vals.length * 0.9;
  });
  const metricIdx = head.findIndex((h, i) => numeric[i] && /總計|合計|總數|人數|數量|金額/.test(h));
  const metric = metricIdx >= 0 ? metricIdx : numeric.indexOf(true);
  if (metric < 0) return '';
  const sumBy = (rowsIn, i) => {
    const m = new Map();
    for (const r of rowsIn) m.set(r[i], (m.get(r[i]) || 0) + (num(r[metric]) || 0));
    return m;
  };
  const out = [];
  // 有年度欄時，先列各年度合計，其他分組只算最新一年，避免把不同年度加在一起
  const yearCol = head.findIndex((h, i) => isYearCol(i) && new Set(body.map((r) => r[i])).size >= 2);
  if (yearCol >= 0) {
    const byYear = [...sumBy(body, yearCol).entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'zh-Hant', { numeric: true }));
    out.push(`依「${head[yearCol]}」的合計（以「${head[metric]}」加總）：`, ...byYear.map(([k, v]) => `${k}：${v.toLocaleString()}`));
    const last = byYear.at(-1)[0];
    body = body.filter((r) => r[yearCol] === last);
    out.push(`\n以下只算最新的「${head[yearCol]} ${last}」，共 ${body.length} 列：`);
  } else {
    const total = body.reduce((s, r) => s + (num(r[metric]) || 0), 0);
    out.push(`全部 ${body.length} 列，以「${head[metric]}」加總，合計 ${total.toLocaleString()}：`);
  }
  // 類別少的欄位優先；名稱類欄位（學校、科系、縣市）一定列出
  const groups = head.map((h, i) => i).filter((i) => !numeric[i] && i !== yearCol)
    .map((i) => ({ i, distinct: new Set(body.map((r) => r[i])).size, named: /名稱|名$|縣市|地區|類別|別$/.test(head[i]) }))
    .filter((g) => g.distinct >= 2 && g.distinct <= 5000)
    .sort((a, b) => b.named - a.named || a.distinct - b.distinct)
    .slice(0, 8);
  for (const g of groups) {
    const top = [...sumBy(body, g.i).entries()].sort((a, b) => b[1] - a[1]);
    out.push(`\n依「${head[g.i]}」（共 ${top.length} 類${top.length > topN ? `，列出最多的 ${topN} 類` : ''}）：`);
    top.slice(0, topN).forEach(([k, v]) => out.push(`${k || '(空白)'}：${v.toLocaleString()}`));
  }
  return out.join('\n');
}

async function download(url, encoding) {
  let target = url;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!allowedHost(target)) throw new Error('資料檔案不在政府網站上，沒有下載');
    const res = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      target = new URL(res.headers.get('location'), target).href;
      continue;
    }
    if (!res.ok) throw new Error(`資料檔案下載失敗（${res.status}）`);
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      chunks.push(chunk);
      if (size > MAX_BYTES) break;
    }
    const buf = Buffer.concat(chunks).subarray(0, MAX_BYTES);
    const big5 = /big5/i.test(encoding || '');
    let text = new TextDecoder(big5 ? 'big5' : 'utf-8').decode(buf);
    // 標示 UTF-8 但讀出一堆亂碼時，改用 Big5 再試一次
    if (!big5 && (text.match(/�/g) || []).length > 20) text = new TextDecoder('big5').decode(buf);
    return { text: text.replace(/^﻿/, ''), partial: size > MAX_BYTES };
  }
  throw new Error('資料檔案轉址太多次，沒有下載');
}

const link = (x, space) => ({ name: `${x.title}（${x.agency}）`, space, url: `https://data.gov.tw/dataset/${x.id}` });

// 政府網站偶爾逾時，失敗就再試一次
async function retry(fn) {
  try {
    return await fn();
  } catch (err) {
    return fn();
  }
}

async function collect(keywords) {
  const seen = new Map();
  const add = async (k) => { for (const d of await searchDatasets(k)) if (!seen.has(d.id)) seen.set(d.id, d); };
  for (const k of keywords) await add(k);
  // 關鍵字組合太細常常一筆都找不到，拆成單詞再找一次
  if (!seen.size) {
    const words = [...new Set(keywords.flatMap((k) => k.split(/\s+/)).filter((w) => w.length >= 2))].slice(0, 4);
    for (const w of words) await add(w);
  }
  return seen;
}

// 依關鍵字找候選資料集，由 choose（AI）排出最適合的順序，第一個下載得到的就用；其他候選列在出處，方便同仁改查。
// 找不到時回傳原因與候選連結：none 沒有資料集、unfit AI 判斷都不適合、unreadable 沒有可讀的檔案格式、download 檔案下載不了
export async function findOpenData(keywords, choose = async (list) => list.map((c) => c.id)) {
  const seen = await collect(keywords);
  const candidates = [...seen.values()].slice(0, 20);
  if (!candidates.length) return { reason: 'none', links: [] };
  const order = (await choose(candidates)).map((id) => seen.get(String(id))).filter(Boolean);
  if (!order.length) return { reason: 'unfit', links: candidates.slice(0, 5).map((x) => link(x, '可能相關的資料集')) };
  let failed = false;
  for (const c of order.slice(0, 5)) {
    let d;
    try {
      d = await retry(() => detail(c.id));
    } catch (err) {
      failed = true;
      continue;
    }
    const files = (d.distribution || []).filter((r) => TEXT_FORMATS.test(r.resourceFormat || '') && r.resourceDownloadUrl);
    if (!files.length) continue;
    const file = latest(files);
    let got;
    try {
      got = await retry(() => download(file.resourceDownloadUrl, file.resourceCharacterEncoding));
    } catch (err) {
      failed = true;
      continue;
    }
    const lines = got.text.split(/\r?\n/);
    let body = '';
    let rows = 0;
    for (const line of lines) {
      if (body.length + line.length > MAX_CHARS) break;
      body += `${line}\n`;
      rows += 1;
    }
    const cut = got.partial || rows < lines.filter((l) => l.trim()).length;
    // 只送得出一部分時，附上全部資料的加總
    const stats = cut && /csv/i.test(file.resourceFormat) ? summarize(parseCsv(got.text)) : '';
    const header = [
      `資料集：${d.title}`,
      `提供機關：${c.agency || ''}`,
      `資料更新：${d.modifiedDate || '未標示'}`,
      `檔案：${file.resourceDescription || file.resourceFormat}（${file.resourceFormat}）`,
      `網址：https://data.gov.tw/dataset/${c.id}`,
      got.partial ? '注意：檔案超過 3 MB，只下載前 3 MB，加總只涵蓋這部分' : '',
      cut ? `注意：原始資料太多，下面只列前 ${rows} 列${stats ? '；整體數字請看「全部資料的統計」' : ''}` : '',
    ].filter(Boolean).join('\n');
    return {
      block: `${header}${stats ? `\n\n【全部資料的統計】\n${stats}` : ''}\n\n【原始資料（前 ${rows} 列）】\n${body.trim()}`,
      used: link({ ...c, title: d.title }, '政府資料開放平臺'),
      others: order.filter((x) => x.id !== c.id).slice(0, 2).map((x) => link(x, '其他可能相關的資料集')),
    };
  }
  return { reason: failed ? 'download' : 'unreadable', links: order.slice(0, 5).map((x) => link(x, 'AI 挑選的資料集')) };
}

export const KEYWORD_PROMPT = `你協助把同仁的問題轉成「政府資料開放平臺」的搜尋關鍵字。
平台是全文比對，關鍵字要短、是資料集標題常見的詞，例如「人口數」「大專校院 科系」「國定假日」。
輸出 1 到 3 組關鍵字，每組一行，每組 2 到 8 個字，只輸出關鍵字，不要編號或其他說明。`;

export const PICK_PROMPT = `你協助從政府資料開放平臺的候選資料集中，挑出最能回答同仁問題的資料。
優先選範圍符合問題的資料（問全國就選全國性的統計，不要選單一縣市），其次選中央統計機關（如主計總處、內政部、教育部統計處）提供的資料。
依適合程度列出最多 3 個資料集編號（方括號內的數字），每行一個，只輸出編號；都不適合就只輸出「無」。`;

export const pickList = (candidates) => candidates.map((c) => `[${c.id}] ${c.title}（${c.agency}）${c.desc ? `：${c.desc}` : ''}`).join('\n');
export const parseIds = (text) => (/^\s*無\s*$/.test(text) ? [] : [...new Set(String(text).match(/\d{3,}/g) || [])]);

export const parseKeywords =(text) => [...new Set(String(text).split(/\r?\n/).map((s) => s.replace(/^[-*\d.、\s]+/, '').replace(/[「」"]/g, '').trim()).filter((s) => s && s.length <= 20))].slice(0, 3);
