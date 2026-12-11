// 雲端語音轉文字：Azure AI Speech 的「快速轉錄」（上傳錄音檔，直接拿回逐字稿）。
// 預設只開放 L1；L2 要等資安單位確認後，把 APP_SPEECH_MAX_LEVEL 設成 2。
// L3 機密（例如內部會議）一律不送，就算設定寫成 3 也會改回 2。
const BASE = (process.env.APP_SPEECH_URL || '').replace(/\/$/, '');
const KEY = process.env.APP_SPEECH_KEY || '';
const LOCALE = process.env.APP_SPEECH_LOCALE || 'zh-TW';
const API_VERSION = '2024-11-15';

export const SPEECH_MAX_LEVEL = Math.min(2, Math.max(1, Number(process.env.APP_SPEECH_MAX_LEVEL) || 1));
export const AUDIO_EXT = ['.mp3', '.wav', '.ogg', '.opus', '.flac', '.wma', '.aac', '.webm', '.amr'];
export const MAX_AUDIO = 200 * 1024 * 1024; // 語音服務上限是 2 小時；200 MB 約可放 2 小時的 MP3

// 給頁面用：只說能不能用、最高等級、機房所在地，不含金鑰
export const speechStatus = () => ({
  ready: Boolean(BASE && KEY),
  maxLevel: SPEECH_MAX_LEVEL,
  region: (BASE.match(/^https:\/\/([a-z0-9]+)\.api\.cognitive\.microsoft\.com/i) || [])[1] || '',
});

// 錄音檔的內容要和副檔名相符，避免把其他檔案改副檔名送出去
export function audioSignatureOk(buf, ext) {
  const s = (a, b) => buf.subarray(a, b).toString('latin1');
  switch (ext) {
    case '.wav': return s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE';
    case '.mp3': return s(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    case '.ogg':
    case '.opus': return s(0, 4) === 'OggS';
    case '.flac': return s(0, 4) === 'fLaC';
    case '.webm': return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    case '.wma': return buf[0] === 0x30 && buf[1] === 0x26 && buf[2] === 0xb2 && buf[3] === 0x75;
    case '.aac': return buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0;
    case '.amr': return s(0, 5) === '#!AMR';
    default: return false;
  }
}

const fail = (message, status, code = 'speech') => Object.assign(new Error(message), { status, code });
const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const t = Math.floor((ms || 0) / 1000);
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`;
};

// 整理成逐字稿：分得出講者時，同一位講者連續說的話併成一段，段落前標時間與講者
export function formatTranscript(data) {
  const phrases = (Array.isArray(data?.phrases) ? data.phrases : []).filter((p) => p && p.text);
  const order = [];
  phrases.forEach((p) => { if (p.speaker !== undefined && !order.includes(p.speaker)) order.push(p.speaker); });
  const named = order.length > 1;
  const blocks = [];
  for (const p of phrases) {
    const who = named ? order.indexOf(p.speaker) + 1 : 0;
    const last = blocks.at(-1);
    if (last && named && last.who === who) last.text += p.text;
    else blocks.push({ who, at: p.offsetMilliseconds, text: p.text });
  }
  const text = blocks.length
    ? blocks.map((b) => `[${clock(b.at)}] ${b.who ? `講者 ${b.who}：` : ''}${b.text}`).join('\n')
    : (data?.combinedPhrases || []).map((c) => c.text).join('\n');
  return { text: text.trim(), minutes: Math.max(1, Math.round((data?.durationMilliseconds || 0) / 60000)), speakers: order.length };
}

export async function transcribe(buffer, filename) {
  if (!BASE || !KEY) throw fail('語音服務尚未設定，請洽平台管理員', 503, 'not_configured');
  const form = new FormData();
  form.append('audio', new Blob([buffer]), filename);
  form.append('definition', JSON.stringify({ locales: [LOCALE], diarization: { enabled: true, maxSpeakers: 6 } }));
  let res;
  try {
    res = await fetch(`${BASE}/speechtotext/transcriptions:transcribe?api-version=${API_VERSION}`, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': KEY },
      body: form,
      signal: AbortSignal.timeout(20 * 60 * 1000),
    });
  } catch (err) {
    throw fail('連不上語音服務，請稍後再試', 502);
  }
  if (res.status === 401 || res.status === 403) throw fail('語音服務的金鑰無效，請洽平台管理員', 502);
  if (res.status === 429) throw fail('語音服務目前使用量過高，請稍後再試', 503, 'busy');
  if (!res.ok) {
    console.warn(`[語音] 轉文字失敗（${res.status}）：${(await res.text()).slice(0, 300)}`);
    if (res.status === 400 || res.status === 415 || res.status === 422) throw fail('語音服務讀不了這個檔案，請確認是錄音檔，或轉成 MP3、WAV 再試（最長 2 小時）', 422);
    throw fail(`語音服務發生錯誤（${res.status}），請稍後再試`, 502);
  }
  return formatTranscript(await res.json());
}
