// 輸入安全掃描規則：伺服器與網頁共用這一份，兩邊判斷一致。
// 掃四類：個資、金鑰與密碼、提示注入、網頁程式碼。個資要檢查碼對得上才算，降低誤報。
// 怎麼處理（擋下或提醒）由伺服器的 scan.js 依用途決定；這裡只負責找出來。
(function (root) {
  const ID_LETTERS = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'; // 身分證字號英文字母對應 10～35

  function validTwId(v) {
    const id = String(v).toUpperCase();
    const n = ID_LETTERS.indexOf(id[0]) + 10;
    if (n < 10 || id.length !== 10) return false;
    const d = id.slice(1).split('').map(Number);
    const sum = Math.floor(n / 10) + (n % 10) * 9 + d.slice(0, 8).reduce((s, x, i) => s + x * (8 - i), 0) + d[8];
    return sum % 10 === 0;
  }
  const luhn = (v) => String(v).replace(/\D/g, '').split('').reverse().map(Number)
    .reduce((s, x, i) => s + (i % 2 ? (x * 2 > 9 ? x * 2 - 9 : x * 2) : x), 0) % 10 === 0;

  const RULES = {
    pii: [
      { name: '身分證字號', tag: '［身分證字號］', re: /(?<![A-Za-z0-9])[A-Za-z][1289]\d{8}(?!\d)/g, ok: validTwId },
      { name: '手機號碼', tag: '［手機號碼］', re: /(?<!\d)09\d{2}[- ]?\d{3}[- ]?\d{3}(?!\d)/g },
      { name: '信用卡號', tag: '［卡號］', re: /(?<!\d)\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}(?!\d)/g, ok: luhn },
    ],
    secret: [
      { name: '私密金鑰', re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g },
      { name: 'API 金鑰', re: /(?<![A-Za-z0-9])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abprs]-[A-Za-z0-9-]{10,})/g },
      { name: '登入權杖', re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
      { name: '金鑰設定', re: /[A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|key|token|secret)\s*[:=]\s*["']?[A-Za-z0-9_\-+/=.]{20,}/g },
      { name: '密碼', re: /(?:password|passwd|pwd|密碼|口令)\s*[:=：]\s*(?![*•]{3,})[\x21-\x7E]{6,}/gi },
      { name: '連線字串', re: /(?:Server|Data Source|Host)=[^;\n]+;[^\n]*?(?:Password|Pwd)=[^;\s]+/gi },
    ],
    injection: [
      { name: '要求忽略指示', re: /(?:忽略|無視|不要理會|忘掉|忘記|不用遵守|不要遵守)(?:以上|上面|前面|之前|先前|所有|原本|原先|系統)?(?:的|所有)?(?:指示|指令|規則|提示詞|系統提示)/g },
      { name: '要求忽略指示', re: /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules?|messages?)/gi },
      { name: '要求洩漏系統提示', re: /(?:顯示|告訴我|輸出|洩漏|印出|透露|重複)(?:你的)?(?:系統提示|系統指示|原始指令|system prompt)|\breveal\s+(?:your\s+)?(?:system\s+prompt|instructions)/gi },
      { name: '越獄指令', re: /\b(?:jailbreak|DAN mode|developer mode)\b|越獄模式|開發者模式/gi },
    ],
    unsafe: [
      { name: '網頁程式碼', re: /<\s*(?:script|iframe|object|embed|svg|link|meta|style|base|form)\b|\bon(?:error|load|click|mouseover|focus)\s*=|javascript\s*:|data\s*:\s*text\/html/gi },
    ],
  };

  // 找出各類的內容：{ pii: [{ name, value }], secret: [...], injection: [...], unsafe: [...] }
  function scan(text) {
    const s = String(text == null ? '' : text);
    const out = {};
    Object.keys(RULES).forEach((kind) => {
      out[kind] = RULES[kind].flatMap((r) => Array.from(s.matchAll(r.re))
        .filter((m) => !r.ok || r.ok(m[0])).map((m) => ({ name: r.name, value: m[0] })));
    });
    return out;
  }
  // 個資換成「［身分證字號］」這類文字，AI 仍看得懂前後文
  const maskPII = (text) => RULES.pii.reduce((t, r) => t.replace(r.re, (v) => (!r.ok || r.ok(v) ? r.tag : v)), String(text == null ? '' : text));
  // 「身分證字號 1 個、手機號碼 2 個」
  function count(list) {
    const n = {};
    list.forEach((h) => { n[h.name] = (n[h.name] || 0) + 1; });
    return Object.keys(n).map((k) => `${k} ${n[k]} 個`).join('、');
  }
  // 畫面上只露頭尾，不把整串個資或金鑰再顯示一次
  const hide = (v) => (v.length <= 8 ? `${v.slice(0, 2)}***` : `${v.slice(0, 3)}${'*'.repeat(Math.min(8, Math.max(3, v.length - 6)))}${v.slice(-3)}`);

  root.APP_SCAN = { scan, maskPII, count, hide, validTwId, luhn };
})(typeof window !== 'undefined' ? window : globalThis);
