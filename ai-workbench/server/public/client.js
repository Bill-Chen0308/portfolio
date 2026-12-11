/* AI 工作台：頁面和伺服器之間的橋接。
   由伺服器注入在 <head> 最前面，先把登入者的偏好放回 localStorage，再讓頁面照常運作。
   直接開 HTML 檔時沒有這支程式，window.AIWB 不存在，頁面維持原型行為。 */
(() => {
  const boot = window.APP_BOOT;
  const store = window.localStorage;
  const proto = Storage.prototype;
  const nativeGet = proto.getItem;
  const nativeSet = proto.setItem;
  const nativeRemove = proto.removeItem;

  // 每個分頁用自己的網址 /u/<編號>/ 和自己的登入（見 server/auth.js），API 也要走同一個網址
  const base = (location.pathname.match(/^\/u\/[a-z0-9]{1,12}(?=\/)/) || [''])[0];
  const slot = base.slice(3);
  const apiUrl = (path) => `${base}/api${path}`;

  // 登入者的偏好與對話（aiwb- 開頭）只放在這個分頁的記憶體，不寫進瀏覽器共用的 localStorage：
  // 同一個瀏覽器的不同分頁可能登入不同帳號，共用的話會互相覆蓋，甚至把別人的對話存進自己的帳號。
  // 頁面照常用 localStorage 讀寫，這裡攔下來改用記憶體，寫入時同步回伺服器
  Object.keys(store).filter((k) => k.startsWith('aiwb-')).forEach((k) => nativeRemove.call(store, k)); // 清掉舊版留在這台電腦的資料
  const mem = new Map(Object.entries(boot.state));
  mem.set('aiwb-role', boot.user.role);
  const mine = (self, key) => self === store && String(key).startsWith('aiwb-');
  // 同仁把側邊欄隱藏過：畫面畫出來之前就套用，不會先閃一下再收起來（按鈕在 platform.js）
  if (mem.get('aiwb-side') === 'hidden') {
    document.documentElement.dataset.side = 'hidden';
    const css = document.createElement('style');
    css.textContent = '@media (min-width:961px){html[data-side="hidden"] .sidebar{display:none}html[data-side="hidden"] .app{grid-template-columns:minmax(0,1fr)}}';
    document.head.appendChild(css);
  }

  // 登入逾時就回登入頁，登入後回到原本的頁面
  const toLogin = (res) => { if (res.status === 401) location.href = `${base}/login?next=${encodeURIComponent(location.pathname + location.search)}`; };

  async function api(method, path, body) {
    const res = await fetch(apiUrl(path), {
      method,
      headers: { 'Content-Type': 'application/json', 'X-AIWB': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    toLogin(res);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '發生錯誤，請稍後再試');
    return data;
  }

  // 上傳檔案：path 例如 /files/extract、/kb/reg/docs
  async function upload(path, file, fields = {}) {
    const form = new FormData();
    form.append('file', file);
    Object.entries(fields).forEach(([k, v]) => form.append(k, v));
    const res = await fetch(apiUrl(path), { method: 'POST', headers: { 'X-AIWB': '1' }, body: form });
    toLogin(res);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '上傳失敗');
    return data;
  }

  const rated = new Set(); // 這一頁已經問過回饋的工具
  // AI 串流：onDelta 收到每段文字，結束時回傳完整結果 { text, level, provider, sources, ... }
  async function stream(path, body, onDelta = () => {}, signal) {
    const res = await fetch(apiUrl(path), {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'X-AIWB': '1' },
      body: JSON.stringify(body),
    });
    toLogin(res);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(data.error || 'AI 處理時發生錯誤');
      err.code = data.code || 'http';
      err.links = data.links || [];
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let text = '';
    let last = {};
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        const msg = JSON.parse(part.slice(6));
        if (msg.delta) { text += msg.delta; onDelta(msg.delta, text); }
        if (msg.error) {
          const err = new Error(msg.error);
          err.code = msg.code;
          throw err;
        }
        if (msg.done) last = msg;
      }
    }
    // 工具跑完：請同仁回饋這次有沒有幫上忙（每個工具頁共用，不用各頁自己做）
    // 同一頁同一個工具只問一次（客服草稿、換語氣這類會一直重跑的，不要每次都跳）
    if (last.runId && last.rate && !rated.has(last.rate.tool)) { rated.add(last.rate.tool); setTimeout(() => rate(last.runId, last.rate), 500); }
    return { ...last, text };
  }

  /* ---------- 使用效益回饋：有沒有幫上忙、大約省多少時間、想對負責單位說的話 ---------- */
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const RATES = [['good', '有幫助'], ['fix', '要再修改'], ['no', '沒幫助']];
  const SAVES = [[0, '沒有省'], [10, '10 分鐘'], [30, '30 分鐘'], [60, '1 小時'], [240, '半天以上']];
  function rateStyle() {
    if (document.getElementById('aiwb-rate-css')) return;
    const css = document.createElement('style');
    css.id = 'aiwb-rate-css';
    css.textContent = `.aiwb-rate{position:fixed;right:20px;bottom:20px;z-index:90;width:340px;max-width:calc(100vw - 32px);padding:14px 16px;border-radius:14px;background:var(--surface,#fff);border:1px solid var(--border,#e6e2da);box-shadow:var(--shadow-md,0 10px 30px rgba(0,0,0,.14));color:var(--text,#2b2826);font-size:13px;line-height:1.5;animation:aiwbRateIn .25s ease both}
@keyframes aiwbRateIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.aiwb-rate b{display:block;font-size:14px;padding-right:22px}
.aiwb-rate p{margin:4px 0 10px;color:var(--text-3,#8a847b);font-size:12.5px}
.aiwb-rate .r-row{display:flex;flex-wrap:wrap;gap:6px}
.aiwb-rate button{height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--border,#e6e2da);background:var(--surface,#fff);color:var(--text-2,#57524b);font:inherit;font-size:13px;cursor:pointer}
.aiwb-rate button:hover{color:var(--text,#2b2826);border-color:var(--border-2,#cfc9bf)}
.aiwb-rate button[aria-pressed="true"]{border-color:var(--accent,#6f6a12);color:var(--text,#2b2826);font-weight:600;background:color-mix(in srgb,var(--accent,#6f6a12) 12%,var(--surface,#fff))}
.aiwb-rate .r-x{position:absolute;top:8px;right:8px;width:28px;height:28px;padding:0;border:0;font-size:18px;line-height:28px;color:var(--text-3,#8a847b);background:none}
.aiwb-rate .r-more{margin-top:12px;padding-top:10px;border-top:1px solid var(--border,#e6e2da)}
.aiwb-rate .r-more span{display:block;margin-bottom:6px;font-weight:600}
.aiwb-rate textarea{width:100%;height:56px;margin-top:10px;padding:7px 9px;border-radius:8px;border:1px solid var(--border,#e6e2da);background:var(--surface,#fff);color:inherit;font:inherit;font-size:13px;resize:none;box-sizing:border-box}
.aiwb-rate .r-act{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:8px}
.aiwb-rate .r-act em{flex:1;font-style:normal;color:var(--err,#c0392b);font-size:12.5px}
.aiwb-rate .r-act .r-ok{border-color:var(--accent,#6f6a12);background:var(--accent,#6f6a12);color:var(--on-accent,#fff);font-weight:600}`;
    document.head.appendChild(css);
  }
  function rate(runId, info) {
    rateStyle();
    document.querySelectorAll('.aiwb-rate').forEach((x) => x.remove());
    const box = document.createElement('aside');
    box.className = 'aiwb-rate';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', '使用回饋');
    box.innerHTML = `<button class="r-x" type="button" aria-label="關閉">×</button>
      <b>這次「${esc(info.tool)}」的結果有幫上忙嗎？</b>
      <p>回饋會交給${esc(info.to)}，用來評估這個工具的效益。</p>
      <div class="r-row" data-k="rating">${RATES.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="false">${t}</button>`).join('')}</div>
      <div class="r-more" hidden><span>大約幫你省下多少時間？</span>
        <div class="r-row" data-k="saved">${SAVES.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="false">${t}</button>`).join('')}</div>
        <textarea maxlength="500" placeholder="想告訴負責單位的話（選填），例如哪裡還要再改"></textarea>
        <div class="r-act"><em role="alert"></em><button class="r-ok" type="button">送出</button></div></div>`;
    document.body.appendChild(box);
    const val = { rating: '', saved: 0, text: '' };
    let sentText = null; // 最後一次送出的內容，關閉時有改動才補送
    const $ = (s) => box.querySelector(s);
    const send = () => api('POST', `/history/${runId}/rating`, { rating: val.rating, saved: val.saved, text: val.text });
    const close = () => {
      val.text = $('textarea').value.trim();
      const changed = val.rating && JSON.stringify(val) !== sentText;
      if (changed) send().catch(() => {});
      box.remove();
    };
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('r-x')) { close(); return; }
      if (b.classList.contains('r-ok')) {
        val.text = $('textarea').value.trim();
        b.disabled = true;
        send().then(() => {
          sentText = JSON.stringify(val);
          box.innerHTML = `<b>謝謝你的回饋</b><p>已交給${esc(info.to)}。</p>`;
          setTimeout(() => box.remove(), 2200);
        }, (err) => { b.disabled = false; $('.r-act em').textContent = err.message; });
        return;
      }
      const row = b.closest('[data-k]');
      if (!row) return;
      row.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      if (row.dataset.k === 'saved') { val.saved = Number(b.dataset.v); return; }
      // 選了有沒有幫上忙就先存起來，就算之後直接關掉也算數
      val.rating = b.dataset.v;
      $('.r-more').hidden = false;
      send().then(() => { sentText = JSON.stringify({ ...val, text: '' }); }, (err) => { $('.r-act em').textContent = err.message; });
    });
  }

  /* ---------- 頁面寫入 localStorage 時同步回伺服器 ----------
     同一個人可能開好幾個分頁，各分頁手上的資料版本不同。每個欄位記三份：
     - pageBase：這個分頁的頁面上一次「看到或寫入」的內容
     - serverVal／serverAt：最後知道的伺服器內容與版本
     存檔時帶上 serverAt；伺服器上的比較新（別的分頁存過）就回 409，這裡用「三方合併」：
     以 id 對齊清單（例如每段對話），這個分頁新增、修改的留下，這個分頁刪掉的拿掉，別的分頁新增的也留下，再存一次。
     不是清單的值（例如外觀設定）以這次寫入的為準。 */
  const serverAt = { ...(boot.stateAt || {}) };
  const serverVal = new Map(Object.entries(boot.state));
  const pageBase = new Map(Object.entries(boot.state));
  const parse = (v) => { try { return v == null ? null : JSON.parse(v); } catch (e) { return undefined; } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isList = (a) => Array.isArray(a) && a.every((x) => x && typeof x === 'object' && 'id' in x);
  function mergeList(b = [], m = [], t = []) {
    const byId = (arr) => new Map(arr.map((x) => [String(x.id), x]));
    const B = byId(b); const M = byId(m); const T = byId(t);
    const out = [];
    // 這個分頁新增的放前面（清單多半是新的在前）
    m.forEach((x) => { if (!B.has(String(x.id)) && !T.has(String(x.id))) out.push(x); });
    t.forEach((x) => {
      const id = String(x.id);
      if (M.has(id)) out.push(same(M.get(id), B.get(id)) ? x : M.get(id)); // 這個分頁改過的用這個分頁的
      else if (!B.has(id)) out.push(x); // 別的分頁新增的
      // 原本有、這個分頁刪掉了 → 不放
    });
    // 別的分頁刪掉、但這個分頁剛改過的，保留
    m.forEach((x) => { const id = String(x.id); if (B.has(id) && !T.has(id) && !same(x, B.get(id))) out.push(x); });
    return out;
  }
  function merge3(base, mineV, theirs) {
    const b = parse(base); const m = parse(mineV); const t = parse(theirs);
    if (m === undefined || t === undefined || t === null || m === null) return mineV;
    if (isList(m) && isList(t)) return JSON.stringify(mergeList(isList(b) ? b : [], m, t));
    if (typeof m !== 'object' || typeof t !== 'object' || Array.isArray(m) || Array.isArray(t)) return mineV;
    const bo = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    const out = { ...t };
    new Set([...Object.keys(m), ...Object.keys(t), ...Object.keys(bo)]).forEach((k) => {
      if (isList(m[k]) && isList(t[k] || [])) out[k] = mergeList(isList(bo[k]) ? bo[k] : [], m[k], t[k] || []);
      else if (!(k in m)) { if (k in bo) delete out[k]; } // 這個分頁刪掉的欄位
      else if (!same(m[k], bo[k])) out[k] = m[k]; // 這個分頁改過的欄位
    });
    return JSON.stringify(out);
  }
  // 要送出的內容：伺服器有這個頁面沒看到的變更時，先合併
  const outgoing = (key, mineV) => (serverVal.get(key) === pageBase.get(key) ? mineV : merge3(pageBase.get(key), mineV, serverVal.get(key)));
  // 存檔失敗（網路、伺服器重開…）就通知頁面，由 platform.js 顯示提醒，不要默默沒存到
  const saveFailed = (key, message) => window.dispatchEvent(new CustomEvent('aiwb-save-failed', { detail: { key, message } }));
  async function putState(key, mineV, tries = 0) {
    const value = outgoing(key, mineV);
    const res = await fetch(apiUrl(`/state/${key}`), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-AIWB': '1' }, body: JSON.stringify({ value, base: serverAt[key] || 0 }) });
    toLogin(res);
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && tries < 3) {
      serverVal.set(key, data.value);
      serverAt[key] = data.at || 0;
      return putState(key, mineV, tries + 1);
    }
    if (!res.ok) throw new Error(data.error || '存檔失敗');
    serverVal.set(key, value);
    serverAt[key] = data.at;
    pageBase.set(key, mineV);
    // 合併進了別的分頁的變更：通知頁面，需要的話可以重新讀一次
    if (value !== mineV) window.dispatchEvent(new CustomEvent('aiwb-state-merged', { detail: { key } }));
  }
  const timers = {};
  function push(key) {
    clearTimeout(timers[key]);
    timers[key] = setTimeout(() => {
      delete timers[key];
      const value = store.getItem(key);
      if (value === null) {
        api('DELETE', `/state/${key}`).then(() => { serverVal.delete(key); pageBase.delete(key); delete serverAt[key]; }, (err) => saveFailed(key, err.message));
        return;
      }
      putState(key, value).catch((err) => saveFailed(key, err.message));
    }, 300);
  }
  proto.getItem = function getItem(key) {
    if (!mine(this, key)) return nativeGet.call(this, key);
    return mem.has(String(key)) ? mem.get(String(key)) : null;
  };
  proto.setItem = function setItem(key, value) {
    if (!mine(this, key)) { nativeSet.call(this, key, value); return; }
    mem.set(String(key), String(value));
    if (key !== 'aiwb-role') push(key);
  };
  proto.removeItem = function removeItem(key) {
    if (!mine(this, key)) { nativeRemove.call(this, key); return; }
    mem.delete(String(key));
    if (key !== 'aiwb-role') push(key);
  };
  // 離開頁面前，把還沒送出的變更送完
  window.addEventListener('pagehide', () => {
    Object.keys(timers).forEach((key) => {
      clearTimeout(timers[key]);
      const mineV = store.getItem(key);
      if (mineV === null) return;
      // 離開時來不及處理 409，先用已知的伺服器內容合併；瀏覽器限制 keepalive 的內容要小於 64KB（以位元組算）
      const body = JSON.stringify({ value: outgoing(key, mineV), base: serverAt[key] || 0 });
      fetch(apiUrl(`/state/${key}`), { method: 'PUT', keepalive: new Blob([body]).size < 60000, headers: { 'Content-Type': 'application/json', 'X-AIWB': '1' }, body });
    });
  });

  // 各等級實際用的模型與資料去向，依伺服器設定顯示（L2 經資安單位同意可改用雲端）
  const lvAi = (lv) => boot.ai[lv] || {};
  const sp = (s) => (/[A-Za-z0-9]$/.test(s) ? `${s} ` : s); // 英文結尾後面接中文時空一格
  const where = (lv) => (lvAi(lv).cloud ? `用${sp(lvAi(lv).label)}處理` : lv === 3 ? '只用地端模型處理' : '只在機構內環境處理');
  const whereLong = (lv) => (lvAi(lv).cloud
    ? `${lv === 2 ? '經資安單位同意，' : ''}${where(lv)}`
    : `${where(lv)}，不會傳到外部`);

  window.AIWB = {
    user: boot.user,
    ai: boot.ai,
    model: (lv) => lvAi(lv).label || '',
    // 語音轉文字：能不能用、最高可用的資料等級（L3 一律不行）
    speech: boot.speech || { ready: false, maxLevel: 0 },
    // 錄音等級太高時的說明：L3 是機密不能送；L2 是等資安確認
    speechBlocked: (lv) => (lv >= 3
      ? 'L3 的錄音不能送到雲端語音服務。機密會議請貼上整理好的逐字稿'
      : '語音轉文字目前只開放 L1 公開錄音，L2 錄音要等資安單位確認；請先貼上逐字稿'),
    audioExt: /\.(mp3|wav|ogg|opus|flac|wma|aac|webm|amr)$/i,
    audioAccept: '.mp3,.wav,.ogg,.opus,.flac,.wma,.aac,.webm,.amr',
    sp,
    where,
    whereLong,
    data: boot,
    api,
    upload,
    stream,
    aiReady: (level) => Boolean(boot.ai[level] && boot.ai[level].ready),
    apiUrl,
    slot, // 這個分頁的登入編號（空字串是舊網址、沒有編號）
    logout: async () => {
      await api('POST', '/logout');
      location.href = `${base}/login`;
    },
    // 用其他帳號開新分頁：新分頁用一個新編號，直接到登入頁
    openOtherAccount: () => {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
      window.open(`/u/${id}/login`, '_blank', 'noopener');
    },
  };

  /* ---------- 複製出來的分頁也要各自登入 ----------
     Ctrl＋點、中鍵、「複製索引標籤」開出來的分頁，網址和原分頁一樣，會共用同一份登入（一邊登出，另一邊也被登出）。
     不能靠 sessionStorage 判斷（瀏覽器複製分頁時會一起複製），改成每次載入都問其他分頁「這個編號現在有人在用嗎？」：
     同一個分頁換頁時，上一頁已經關掉不會回答；有人回答就表示是複製出來的，向伺服器換一份自己的登入、網址換成新編號
     （同一個人、同一頁，只是分開了）。背景分頁被暫停後回來、或從上一頁快取回來時再確認一次。 */
  if (slot && 'BroadcastChannel' in window) {
    const me = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16)).join('');
    const ch = new BroadcastChannel('aiwb-tabs');
    let settled = false;
    let forking = false;
    const fork = () => {
      if (forking) return;
      forking = true;
      api('POST', '/fork').then(({ slot: s }) => {
        location.replace(`/u/${s}${location.pathname.slice(base.length)}${location.search}${location.hash}`);
      }, () => { forking = false; settled = true; });
    };
    const check = () => {
      settled = false;
      ch.postMessage({ ask: slot, from: me });
      setTimeout(() => { if (!forking) settled = true; }, 400);
    };
    ch.onmessage = (e) => {
      const m = e.data || {};
      if (m.ask === slot && m.from !== me && settled) ch.postMessage({ taken: slot, to: m.from });
      if (m.taken === slot && m.to === me && !settled) fork();
    };
    check();
    document.addEventListener('resume', check);
    window.addEventListener('pageshow', (e) => { if (e.persisted) check(); });
  }
})();
