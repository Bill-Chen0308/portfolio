/* AI 工作台：導覽式說明。
   在真的畫面上一次框出一個地方，告訴同仁看哪裡、按哪裡，一步一步帶著操作。
   - 開始：網址加 ?tour=<導覽代號>（使用說明頁的按鈕就是這樣連過來），或呼叫 APP_TOUR.start('chat')。
   - 跨頁：下一步在別的頁面時，進度暫存在這個分頁的 sessionStorage，換頁後接著走。
   - 找不到要框的元素（例如那一區目前沒有資料、手機版收起來了）就改成置中的說明卡，導覽不會卡住。
   - 看完的導覽記在個人偏好 aiwb-tours（換電腦也記得），使用說明頁會標「已看過」。
   由 platform.js 在需要時載入。 */
(() => {
  if (window.APP_TOUR) return;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const LIVE = window.AIWB || null;
  const role = LIVE ? LIVE.user.role : (['liaison', 'admin'].includes(document.documentElement.dataset.role) ? document.documentElement.dataset.role : 'staff');
  const here = () => decodeURIComponent(location.pathname).split('/').pop() || 'index.html';
  const PREF = 'aiwb-tours';
  const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch (e) { return {}; } };
  const setPref = (id, v) => { try { localStorage.setItem(PREF, JSON.stringify({ ...prefs(), [id]: v })); } catch (e) {} };
  const l3Ready = LIVE ? LIVE.aiReady(3) : true;
  const l3Note = l3Ready ? '' : '（L3 要等機構內地端模型上線才能用。）';
  const clickTab = (k) => () => { const b = $(`[data-tab="${k}"]`); if (b && b.getAttribute('aria-selected') !== 'true') b.click(); };

  /* ---------- 導覽內容：sel 是要框出的地方（可給多個，用第一個看得到的），page 是這一步所在的頁面 ---------- */
  const TOURS = [
    { id: 'start', title: '認識平台', desc: '第一次使用：問 AI、選資料等級、左側選單、搜尋與帳號', steps: [
      { page: 'index.html', title: '歡迎使用 AI 工作台', text: '接下來大約 1 分鐘，帶你認識平台最常用的地方。隨時可以按右上角的 × 結束；之後在左下角「使用說明」可以再看一次。' },
      { page: 'index.html', sel: '#promptInput', title: '直接問 AI', text: '想請 AI 幫忙的事，直接打在這裡，按 Enter 送出。例如：「幫我把這段話改得正式一點」。' },
      { page: 'index.html', sel: '#lvBtn', title: '送出前先選資料等級', text: `一般內部工作選 L2；要寫對外內容選 L1；有個資、成績、人事或財務資料選 L3。不確定就選高一級。${l3Note}` },
      { page: 'index.html', sel: '#addBtn', title: '讓 AI 讀你的檔案', text: '按這裡加入 PDF、Word、純文字或 CSV 檔，AI 會讀完再回答。' },
      { page: 'index.html', sel: '.sidebar .nav', title: '左側選單', text: '「AI 對話助理」適合來回討論；「全部工具」有做好的專用工具；「知識庫」是機構內文件；「Prompt 範本庫」是整理好的問法；「歷史紀錄」可以找回以前的成果。' },
      { page: 'index.html', sel: ['#tabs', '#tools'], title: '常用工具', text: '首頁下方列出工具。在工具卡片按星號加入「常用」，下次一進來就找得到。' },
      { page: 'index.html', sel: ['.topbar .gs-box', '#bellBtn'], title: '站內搜尋', text: '找工具、Prompt 範本、知識庫文件或自己的對話，都在這裡搜尋；按 Ctrl＋K 也可以。' },
      { page: 'index.html', sel: ['#bellBtn', '.topbar [aria-label^="通知"]'], title: '通知', text: '範本審核結果、工具需求的回覆、資料夾分享等，都會出現在這裡。有紅點表示有新通知。' },
      { page: 'index.html', sel: '.side-foot .user', title: '帳號選單', text: '點自己的名字可以換密碼、切換深淺色、登出。第一次登入，記得先換成自己的密碼。' },
      { page: 'index.html', sel: '.side-help a', title: '還有其他導覽', text: '問 AI、用工作資料夾、找工具、查知識庫……都有一步一步的導覽，在「使用說明」最上面就能開始。' },
    ] },
    { id: 'chat', title: '問 AI、讓 AI 讀檔案', desc: 'AI 對話助理：開新對話、選等級、加入檔案、找回對話', steps: [
      { page: 'AI對話助理.html', sel: '[data-go="new"]', title: '每件事開一個新對話', text: '要問不同的事，先按「新對話」，AI 才不會把前面的內容混在一起。' },
      { page: 'AI對話助理.html', sel: 'textarea[aria-label="輸入訊息"]', title: '輸入問題', text: '打完按 Enter 送出；要換行請按 Shift＋Enter。AI 回答的下方有「複製」「重新產生」可以用。' },
      { page: 'AI對話助理.html', sel: '[data-menu-btn="lv"]', title: '確認資料等級', text: `送出前看一下等級：一般內部工作 L2、對外內容 L1、個資或機密 L3。${l3Note}` },
      { page: 'AI對話助理.html', sel: '[data-menu-btn="add"]', title: '加入檔案或錄音', text: '可以放 PDF、Word（.docx）、純文字、CSV，一個檔案 20 MB 以內。錄音轉文字目前只開放 L1，只能放可以公開的錄音。' },
      { page: 'AI對話助理.html', sel: '[data-fill]', title: '不知道怎麼問？', text: '點這些範例，會幫你填好問法，再改成自己的內容就好。' },
      { page: 'AI對話助理.html', sel: ['#chatList', '#csSearch'], title: '找回以前的對話', text: '做過的對話都在左邊清單；按對話右邊的「⋯」可以重新命名或刪除。對話多了，用上面的搜尋框找標題。' },
    ] },
    { id: 'folders', title: '用工作資料夾', desc: '持續好幾天的工作：建資料夾、放檔案、寫給 AI 的指示', steps: [
      { page: 'AI對話助理.html', sel: '[data-new-folder]', title: '建一個工作資料夾', text: '一件會持續好幾天的工作（例如年度招生、研究案），按這個「＋」建資料夾，填名稱、資料等級、誰看得到，和給 AI 的指示（例如「回答用條列、語氣正式」）。' },
      { page: 'AI對話助理.html', sel: '#folderList', title: '點資料夾開始對話', text: '點資料夾，就會在裡面開新對話。AI 會記得資料夾的檔案和指示，不用每次重講。' },
      { page: 'AI對話助理.html', sel: '[data-menu-btn="add"]', title: '把檔案放進資料夾', text: '在資料夾裡按「加入資料」→「上傳到『資料夾名稱』」，檔案會留在資料夾，之後每段對話都會參考。' },
      { page: 'AI對話助理.html', title: '分享給同單位', text: '資料夾頁面右側的「資料安全」可以把「誰看得到」改成「我的單位」：同單位同仁能用這個資料夾開始對話，但不能修改；每個人的對話只有自己看得到。' },
    ] },
    { id: 'tools', title: '找工具並使用', desc: '全部工具：搜尋與篩選，再以「文件摘要」實際走一次', steps: [
      { page: '全部工具.html', sel: '#q', title: '用工作內容找工具', text: '輸入你要做的事，例如「摘要」「翻譯」「問卷」，下方會只列出相關的工具。' },
      { page: '全部工具.html', sel: '#status', title: '看工具能不能用', text: '「可使用」是正式上線；「Beta」是試用中，結果要多核對；「規劃中」還不能用，需要的話可以按「我也需要」。' },
      { page: '全部工具.html', sel: '#out article[data-code]', title: '打開工具卡片', text: '點卡片可以看用途、適用單位、資料等級和負責窗口，按「開啟工具」開始用；按卡片右上角的星號加入常用。' },
      { page: '全部工具.html', sel: '[data-open-request]', title: '找不到需要的工具', text: '按「提出新需求」，說明想解決的工作。平台管理員和你單位的窗口都會收到，回覆後你會收到通知。' },
      { page: '文件摘要.html', sel: '#drop', title: '以「文件摘要」為例：放入檔案', text: '把 PDF、Word 或純文字檔拖進來，或點一下選擇檔案。' },
      { page: '文件摘要.html', sel: '#samples', title: '先看看效果', text: '想先知道產出長什麼樣子，點這些示範檔案。這是內建範例，不會送給 AI。' },
      { page: '文件摘要.html', sel: ['[data-group="len"]', '#startBtn'], title: '選摘要的長度和呈現方式', text: '選「精簡／標準／詳細」，以及條列、段落或簡報大綱。' },
      { page: '文件摘要.html', sel: '#startBtn', title: '開始摘要', text: '選好檔案後按這裡。完成的結果可以複製、下載，也會存到「歷史紀錄」。' },
      { page: '文件摘要.html', sel: ['.report-btn', '.page-h'], title: '結果怪怪的？', text: '每個工具頁右上角都有「回報問題」，平台管理員和工具的負責單位都會收到。' },
    ] },
    { id: 'kb', title: '查知識庫', desc: '知識空間、文件、上傳，以及怎麼請 AI 引用', steps: [
      { page: '知識庫.html', sel: '#spaces', title: '知識空間', text: '機構內文件依主題分成幾個空間，每個空間都標出負責單位。只會列出你有權限看的空間。' },
      { page: '知識庫.html', sel: '#detail', title: '空間裡的文件', text: '右邊是這個空間的文件，最上面寫著資料等級、負責單位、誰可以查。文件旁的標籤會提醒「超過 2 年未更新」。' },
      { page: '知識庫.html', sel: '#docFilter', title: '找文件', text: '輸入關鍵字，只列出相關的文件。' },
      { page: '知識庫.html', sel: '[data-upload]', title: '上傳文件', text: '有新文件可以上傳。要經過負責單位確認，確認後 AI 才會引用；確認前你看得到它標著「待負責單位確認」。' },
      { page: '知識庫.html', title: '要問問題時', text: '到「AI 對話助理」選 L2 直接問，AI 會從知識庫找資料並標出出處。答不出來的問題會匿名轉給負責單位補上。' },
    ] },
    { id: 'templates', title: '用 Prompt 範本', desc: '找範本、填空後帶進對話，以及分享自己的範本', steps: [
      { page: 'Prompt範本庫.html', sel: '#q', title: '找範本', text: '輸入關鍵字找整理好的問法，例如「會議」「改寫」「英文」。' },
      { page: 'Prompt範本庫.html', sel: '#src', title: '官方與同仁分享', text: '「官方推薦」是各單位整理的；「同仁分享」是同仁分享、經窗口審核的；「我分享的」是你自己分享的範本和審核進度。' },
      { page: 'Prompt範本庫.html', sel: ['#out article.tp', '#out'], title: '使用範本', text: '點範本看內容，在「填空」填好每個空格，按「用這個範本」就會帶到 AI 對話助理。常用的按星號收藏。' },
      { page: 'Prompt範本庫.html', sel: '[data-share]', title: '分享你的好問法', text: '按「分享範本」，填標題、分類、內容；要讓別人填的地方用 {大括號} 包起來。單位窗口審核通過後，全機構都看得到。' },
    ] },
    { id: 'history', title: '找回以前的結果', desc: '歷史紀錄：分類、搜尋、匯出與刪除', steps: [
      { page: '歷史紀錄.html', sel: '#tabs', title: '對話和工具成果', text: '「全部」「對話」「工具成果」分開列，只有你自己看得到。' },
      { page: '歷史紀錄.html', sel: '#q', title: '搜尋紀錄', text: '用關鍵字找以前的對話或工具結果。' },
      { page: '歷史紀錄.html', sel: ['#out [data-more]', '#out'], title: '更多操作', text: '每一筆右邊的「⋯」可以匯出或刪除；刪除後幾秒內可以按「復原」。' },
      { page: '歷史紀錄.html', title: '保存多久', text: 'L3 的紀錄保存 30 天，其他保存 1 年，到期自動刪除。要長期留存的成果，請匯出後存到公務資料夾。' },
    ] },
    { id: 'account', title: '帳號、通知與畫面設定', desc: '換密碼、通知、搜尋、收起側邊欄、深淺色', steps: [
      { page: 'index.html', sel: '.side-foot .user', title: '帳號選單', text: '點自己的名字：可以變更密碼、用其他帳號開新分頁、登出。忘記密碼請洽資訊部的平台管理員。' },
      { page: 'index.html', sel: ['#bellBtn', '.topbar [aria-label^="通知"]'], title: '通知', text: '有紅點表示有新通知。點通知會直接帶你到相關的頁面。' },
      { page: 'index.html', sel: '.topbar .gs-box', title: '站內搜尋', text: '一次找工具、範本、文件和對話；第一個結果是「問 AI」，按 Enter 就直接拿這句話去問。' },
      { page: 'index.html', sel: '.side-handle', title: '讓畫面寬一點', text: '側邊欄右邊緣中間的細長條可以把側邊欄收起來；收起後按畫面左邊緣的長條展開。平台會記住你的選擇。' },
      { page: 'index.html', sel: '#themeBtn', title: '深色與淺色', text: '按月亮切換成深色，再按一下切回淺色，平台會記住你的選擇。' },
    ] },
    { id: 'liaison', title: '窗口工作台', desc: '單位窗口：審核範本、處理回報、補知識庫', roles: ['liaison'], steps: [
      { page: '管理後台.html', sel: '[data-tab="todo"]', before: clickTab('todo'), title: '待辦', text: '本單位要處理的事都在這裡，分頁上的數字是還沒處理的件數。' },
      { page: '管理後台.html', sel: ['[aria-label="待辦總覽"]', '#out'], before: clickTab('todo'), title: '一眼看完待辦', text: '待審核的 Prompt 範本、範本回報、AI 答不出來的問題、待確認的上傳，各有幾件。' },
      { page: '管理後台.html', sel: ['#review .sec-h', '#reports .sec-h'], before: clickTab('todo'), title: '審核與回報', text: '同仁分享的範本確認沒有個資、內容正確後按「核准公開」，不適合就「退回」並選原因。範本被回報時，處理完按「標為已處理」，有疑慮可以先下架。' },
      { page: '管理後台.html', sel: '#gaps .sec-h', before: clickTab('todo'), title: '知識庫待補充', text: '同仁問了、但 AI 在你負責的空間找不到資料的問題（不記提問人）。可以直接按「補上文件」，或補好後按「已補上」。' },
      { page: '管理後台.html', sel: '[data-tab="use"]', before: clickTab('use'), title: '使用情形與效益', text: '本單位的使用率、成員各自的使用情形，以及本單位工具收到的回饋。' },
    ] },
    { id: 'admin', title: '管理後台', desc: '平台管理員：使用情形、單位待辦、工具上線、帳號與稽核', roles: ['admin'], steps: [
      { page: '管理後台.html', sel: ['[aria-label="統計範圍"]', '[data-tab="use"]'], before: clickTab('use'), title: '使用情形', text: '選期間和單位，看使用率、趨勢、工具效益和 AI 用量。' },
      { page: '管理後台.html', sel: '[data-tab="todo"]', before: clickTab('todo'), title: '單位待辦', text: '各單位的範本審核、回報與知識庫問題。標著「由○○窗口處理」的由那個單位的窗口負責；分頁上的數字只算要你處理的。' },
      { page: '管理後台.html', sel: ['#launch .sec-h', '[data-tab="tools"]'], before: clickTab('tools'), title: '讓試用中的工具上線', text: '每個試用中的工具要達成正確率、資安審查、使用說明、試用回報四個條件。按該列的「更新條件」填入抽樣核對結果，四個都達成就能改為可使用。' },
      { page: '管理後台.html', sel: ['#accounts .sec-h', '[data-tab="audit"]'], before: clickTab('audit'), title: '帳號管理', text: '新增帳號、改身分、停用、重設密碼。改身分和停用會先確認；重設密碼的臨時密碼只顯示一次，請當面或電話交給本人。' },
      { page: '管理後台.html', sel: ['#audit .sec-h', '[data-tab="audit"]'], before: clickTab('audit'), title: '稽核紀錄', text: '平台上的重要操作都記在這裡，每頁 10 筆。' },
    ] },
  ];
  const available = () => TOURS.filter((t) => !t.roles || t.roles.includes(role));

  /* ---------- 畫面元件 ---------- */
  const css = document.createElement('style');
  css.textContent = `
.tour-spot{position:fixed;z-index:200;border-radius:12px;box-shadow:0 0 0 9999px rgba(20,18,14,.55);outline:2px solid var(--brand,#A9A41D);outline-offset:2px;pointer-events:none;transition:top .2s,left .2s,width .2s,height .2s}
.tour-spot[hidden]{display:none}
.tour-block{position:fixed;z-index:200;background:transparent}
.tour-dim{position:fixed;inset:0;z-index:200;background:rgba(20,18,14,.55)}
.tour-card{position:fixed;z-index:201;width:min(340px,calc(100vw - 24px));padding:16px 18px 14px;border-radius:14px;background:var(--surface,#fff);color:var(--text,#3E3A39);border:1px solid var(--border,#E6E3D8);box-shadow:0 18px 50px -12px rgba(0,0,0,.45);font-family:inherit}
.tour-top{display:flex;align-items:center;gap:8px;margin-bottom:6px}
.tour-tag{flex:1;font-size:12px;font-weight:600;color:var(--accent,#767010)}
.tour-x{width:28px;height:28px;border:0;border-radius:8px;background:none;color:var(--text-3,#6A645D);font-size:18px;line-height:1;cursor:pointer}
.tour-x:hover{background:var(--surface-3,#F0EEE6);color:var(--text,#3E3A39)}
.tour-card h3{margin:0 0 6px;font-size:16px;line-height:1.45}
.tour-card p{margin:0;font-size:14px;line-height:1.75;color:var(--text-2,#5C5752)}
.tour-bar{height:3px;border-radius:2px;background:var(--surface-3,#F0EEE6);margin:14px 0 10px;overflow:hidden}
.tour-bar i{display:block;height:100%;background:var(--accent,#767010);border-radius:2px}
.tour-foot{display:flex;align-items:center;gap:8px}
.tour-n{flex:1;font:600 12.5px Inter,sans-serif;color:var(--text-3,#6A645D)}
.tour-btn{height:34px;padding:0 14px;border-radius:9px;border:1px solid var(--border-2,#D6D2C4);background:var(--surface,#fff);color:var(--text,#3E3A39);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer}
.tour-btn:hover{border-color:var(--accent,#767010)}
.tour-btn.go{background:var(--accent,#767010);border-color:var(--accent,#767010);color:var(--on-accent,#fff)}
.tour-btn[hidden]{display:none}
.tour-hello{position:fixed;right:20px;bottom:20px;z-index:150;width:min(360px,calc(100vw - 24px));padding:16px 18px;border-radius:14px;background:var(--surface,#fff);border:1px solid var(--border,#E6E3D8);box-shadow:0 18px 50px -12px rgba(0,0,0,.35);color:var(--text,#3E3A39)}
.tour-hello b{display:block;font-size:15px;margin-bottom:4px}
.tour-hello p{margin:0 0 12px;font-size:13.5px;line-height:1.7;color:var(--text-2,#5C5752)}
.tour-hello div{display:flex;gap:8px;justify-content:flex-end}
.tour-card.nudge{animation:tourNudge .4s ease}
@keyframes tourNudge{25%{transform:translateX(-6px)}50%{transform:translateX(6px)}75%{transform:translateX(-3px)}}
.tour-btn:focus-visible,.tour-x:focus-visible{outline:2px solid var(--accent,#767010);outline-offset:1px}
@media (prefers-reduced-motion:reduce){.tour-spot{transition:none}.tour-card.nudge{animation:none}}`;
  document.head.appendChild(css);

  let byKeyboard = false;
  addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Enter') byKeyboard = true; }, true);
  addEventListener('pointerdown', () => { byKeyboard = false; }, true);
  let tour = null;
  let steps = [];
  let idx = 0;
  let ui = null;
  let sideWasHidden = false;
  const KEY = 'aiwb-tour';
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ id: tour.id, step: idx })); } catch (e) {} };
  const clearSaved = () => { try { sessionStorage.removeItem(KEY); } catch (e) {} };

  function build() {
    if (ui) return;
    ui = {
      spot: document.createElement('div'),
      dim: document.createElement('div'),
      blocks: [0, 1, 2, 3].map(() => document.createElement('div')),
      card: document.createElement('div'),
    };
    ui.spot.className = 'tour-spot';
    ui.dim.className = 'tour-dim';
    ui.blocks.forEach((b) => { b.className = 'tour-block'; });
    ui.card.className = 'tour-card';
    ui.card.setAttribute('role', 'dialog');
    ui.card.setAttribute('aria-live', 'polite');
    // 擋住框外的點擊（避免一不小心點到別的地方離開導覽）；框內的東西照常可以點、可以打字
    // 點到框外：輕輕晃一下說明卡，提醒按「下一步」或 × 結束
    [ui.dim, ...ui.blocks].forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      ui.card.classList.remove('nudge');
      void ui.card.offsetWidth;
      ui.card.classList.add('nudge');
    }));
    document.body.append(ui.dim, ...ui.blocks, ui.spot, ui.card);
    ui.card.addEventListener('click', (e) => {
      if (e.target.closest('.tour-x')) end(false);
      else if (e.target.closest('[data-tour-prev]')) show(idx - 1);
      else if (e.target.closest('[data-tour-next]')) { if (idx >= steps.length - 1) end(true); else show(idx + 1); }
    });
    addEventListener('resize', place);
    addEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (!tour) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault();
      if (e.key === 'ArrowRight') { if (idx >= steps.length - 1) end(true); else show(idx + 1); } else if (idx > 0) show(idx - 1);
    }
  }
  // 畫面上方固定不動的列（頂部列、管理後台的分頁列）的下緣：捲動時要避開，免得目標被蓋住
  // （黏在上方的列，用它「黏住之後」的位置算：CSS 的 top 加上自己的高度）
  const stickyBottom = () => [...document.querySelectorAll('.topbar, .jump, .m-head, nav[aria-label="分頁"]')].reduce((m, n) => {
    const cs = getComputedStyle(n);
    if (cs.position === 'fixed') return Math.max(m, n.getBoundingClientRect().bottom);
    if (cs.position === 'sticky') return Math.max(m, (parseFloat(cs.top) || 0) + n.offsetHeight);
    return m;
  }, 0);
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden]'); };
  function target(step) {
    if (!step.sel) return null;
    for (const s of [].concat(step.sel)) { const el = [...document.querySelectorAll(s)].find(visible); if (el) return el; }
    return null;
  }
  function place(again) {
    if (!tour || !ui) return;
    const step = steps[idx];
    const el = target(step);
    const vw = innerWidth;
    const vh = innerHeight;
    const card = ui.card;
    if (!el) {
      ui.spot.hidden = true;
      ui.blocks.forEach((b) => { b.style.display = 'none'; });
      ui.dim.style.display = '';
      card.style.left = `${Math.max(12, (vw - card.offsetWidth) / 2)}px`;
      card.style.top = `${Math.max(12, (vh - card.offsetHeight) / 2)}px`;
      return;
    }
    ui.dim.style.display = 'none';
    // 高度超過畫面的大區塊（例如整個側邊欄選單）就對齊上緣，其他捲到中間
    const pre = el.getBoundingClientRect();
    if (pre.top < 8 || pre.bottom > vh - 8) el.scrollIntoView({ block: pre.height > vh - 120 ? 'start' : 'center', inline: 'nearest' });
    const r0 = el.getBoundingClientRect();
    const pad = 6;
    const r = { left: Math.max(4, r0.left - pad), top: Math.max(4, r0.top - pad), right: Math.min(vw - 4, r0.right + pad), bottom: Math.min(vh - 4, r0.bottom + pad) };
    Object.assign(ui.spot.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
    ui.spot.hidden = false;
    const [b1, b2, b3, b4] = ui.blocks;
    const box = (b, x, y, w, h) => Object.assign(b.style, { display: '', left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, h)}px` });
    box(b1, 0, 0, vw, r.top);
    box(b2, 0, r.bottom, vw, vh - r.bottom);
    box(b3, 0, r.top, r.left, r.bottom - r.top);
    box(b4, r.right, r.top, vw - r.right, r.bottom - r.top);
    // 說明卡：先放右邊，放不下換左邊、下面、上面；都放不下就放在畫面右下角
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const gap = 14;
    const clampY = (y) => Math.min(Math.max(12, y), vh - ch - 12);
    const clampX = (x) => Math.min(Math.max(12, x), vw - cw - 12);
    let pos;
    if (r.right + gap + cw <= vw - 12) pos = [r.right + gap, clampY(r.top)];
    else if (r.left - gap - cw >= 12) pos = [r.left - gap - cw, clampY(r.top)];
    else if (r.bottom + gap + ch <= vh - 12) pos = [clampX(r.left), r.bottom + gap];
    else if (r.top - gap - ch >= 12) pos = [clampX(r.left), r.top - gap - ch];
    else if (!again && r0.height + ch + gap + stickyBottom() + 30 <= vh) {
      // 很寬的區塊、上下都放不下說明卡：把它捲到頂部列（和後台的分頁列）下方，說明卡放在它下面（只試一次）
      window.scrollBy(0, r0.top - stickyBottom() - 14);
      place(true);
      return;
    } else pos = [vw - cw - 16, vh - ch - 16];
    card.style.left = `${pos[0]}px`;
    card.style.top = `${pos[1]}px`;
  }
  function show(i) {
    if (!tour) return;
    idx = Math.max(0, Math.min(i, steps.length - 1));
    const step = steps[idx];
    save();
    // 這一步在別的頁面：換過去再接著走
    if (step.page && here() !== step.page.split('?')[0]) { location.href = step.page; return; }
    build();
    const last = idx === steps.length - 1;
    ui.card.setAttribute('aria-label', `導覽：${tour.title}，第 ${idx + 1} 步`);
    ui.card.innerHTML = `<div class="tour-top"><span class="tour-tag">導覽 · ${esc(tour.title)}</span><button type="button" class="tour-x" aria-label="結束導覽" title="結束導覽">×</button></div>
      <h3>${esc(step.title)}</h3><p>${esc(step.text)}</p>
      <div class="tour-bar" aria-hidden="true"><i style="width:${((idx + 1) / steps.length) * 100}%"></i></div>
      <div class="tour-foot"><span class="tour-n">${idx + 1} / ${steps.length}</span>
        <button type="button" class="tour-btn" data-tour-prev ${idx ? '' : 'hidden'}>上一步</button>
        <button type="button" class="tour-btn go" data-tour-next>${last ? '完成' : '下一步'}</button></div>`;
    if (step.before) { try { step.before(); } catch (e) {} }
    // 用鍵盤操作的同仁才把焦點移到「下一步」（滑鼠點的不移，免得出現粗外框）
    requestAnimationFrame(() => { place(); setTimeout(place, 250); if (byKeyboard) ui.card.querySelector('.tour-btn.go').focus({ preventScroll: true }); });
  }
  function start(id, at = 0) {
    const t = available().find((x) => x.id === id);
    if (!t) return false;
    closeHello();
    tour = t;
    steps = t.steps.filter((s) => !s.roles || s.roles.includes(role));
    // 側邊欄被同仁收起來了：導覽期間先打開（不改同仁的設定），結束時收回
    if (document.documentElement.dataset.side === 'hidden') { sideWasHidden = true; delete document.documentElement.dataset.side; }
    show(at);
    return true;
  }
  function end(done) {
    if (tour && done) setPref(tour.id, Date.now());
    if (tour && tour.id === 'start' && !done && !prefs().start) setPref('start', 'skip'); // 歡迎導覽看一半關掉：不要每次都再邀請
    tour = null;
    clearSaved();
    if (ui) { [ui.dim, ...ui.blocks, ui.spot, ui.card].forEach((n) => n.remove()); ui = null; }
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    if (sideWasHidden) { document.documentElement.dataset.side = 'hidden'; sideWasHidden = false; }
    if (done) toastDone();
  }
  function toastDone() {
    const t = document.createElement('div');
    t.className = 'tour-hello';
    t.setAttribute('role', 'status');
    t.innerHTML = '<b>導覽完成</b><p>之後在左下角「使用說明」最上面，可以再看一次，或選其他導覽。</p>';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  /* ---------- 第一次登入：在首頁邀請看「認識平台」導覽（只問一次） ---------- */
  let hello = null;
  function closeHello() { if (hello) { hello.remove(); hello = null; } }
  function offerWelcome() {
    if (here() !== 'index.html' || prefs().start) return;
    hello = document.createElement('div');
    hello.className = 'tour-hello';
    hello.setAttribute('role', 'dialog');
    hello.setAttribute('aria-label', '平台導覽');
    hello.innerHTML = `<b>第一次使用 AI 工作台嗎？</b><p>跟著 1 分鐘的導覽，認識怎麼問 AI、怎麼選資料等級、工具在哪裡。</p>
      <div><button type="button" class="tour-btn" data-hello-skip>不用了</button><button type="button" class="tour-btn go" data-hello-go>開始導覽</button></div>`;
    hello.addEventListener('click', (e) => {
      if (e.target.closest('[data-hello-go]')) start('start');
      else if (e.target.closest('[data-hello-skip]')) { setPref('start', 'skip'); closeHello(); }
    });
    document.body.appendChild(hello);
  }

  window.APP_TOUR = {
    start,
    end: () => end(false),
    list: () => available().map((t) => ({ id: t.id, title: t.title, desc: t.desc, steps: t.steps.filter((s) => !s.roles || s.roles.includes(role)).length, page: t.steps[0].page, done: Boolean(prefs()[t.id] && prefs()[t.id] !== 'skip') })),
  };

  // 網址帶 ?tour=代號（&step=第幾步）就開始；否則看這個分頁有沒有走到一半的導覽
  const params = new URLSearchParams(location.search);
  const want = params.get('tour');
  if (want) {
    params.delete('tour');
    const at = Number(params.get('step')) || 0;
    params.delete('step');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
    if (!start(want, at)) clearSaved();
    return;
  }
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) {}
  if (saved && saved.id) { if (!start(saved.id, saved.step || 0)) clearSaved(); return; }
  if (LIVE || window.APP_DEMO) offerWelcome(); // 正式平台，或給主管試看的展示版（build-demo 設的）
})();
