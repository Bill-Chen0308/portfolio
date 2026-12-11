/* AI 工作台：各頁共用的站內搜尋（Ctrl K）與通知清單。
   各頁在 </body> 前載入；樣式沿用各頁的設計變數（--surface、--accent…）。內容皆為示意。 */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const PATHS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    tool: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    tpl: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    spark: '<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    page: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    book: '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    swap: '<path d="M4 8h15l-4-4"/><path d="M20 16H5l4 4"/>',
  };
  const svg = (n, cls = 'p-ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[n]}</svg>`;

  /* ---------- 示範身分：同一套介面，依身分顯示不同內容（頁首的 script 已把身分寫進 data-role） ---------- */
  const ROLES = {
    staff: { name: '一般同仁', sub: '培訓發展部 · 專員', desc: '找工具、問 AI、查知識庫與 Prompt 範本' },
    liaison: { name: '單位窗口', sub: '培訓發展部 · 單位窗口', desc: '另外負責本單位的知識庫與 Prompt 範本審核' },
    admin: { name: '平台管理員', sub: '資訊部 · 平台管理員', desc: '另外看使用量、上線檢核、權限與稽核' },
  };
  const role = ROLES[document.documentElement.dataset.role] ? document.documentElement.dataset.role : 'staff';
  // 透過伺服器開啟時才有 window.AIWB：身分、搜尋與通知都用真實資料；直接開 HTML 檔時維持示範內容
  const LIVE = window.AIWB || null;
  const me = LIVE ? { name: LIVE.user.name, sub: [LIVE.user.unit, LIVE.user.title].filter(Boolean).join(' · ') } : { name: '王小明', sub: ROLES[role].sub };
  const initial = me.name.length === 3 ? me.name[1] : me.name[0];
  const ADMIN_PAGE = { liaison: '窗口工作台', admin: '管理後台' };

  /* ---------- 搜尋資料（與各頁的示範資料一致） ---------- */
  const PAGES = [
    ['首頁', 'index.html', '工具總覽、常用工具'], ['AI 對話助理', 'AI對話助理.html', '提問、改寫、翻譯，依工作分資料夾'],
    ['全部工具', '全部工具.html', '依功能類型、狀態、資料等級篩選'], ['知識庫', '知識庫.html', 'AI 回答時引用的機構內文件'],
    ['Prompt 範本庫', 'Prompt範本庫.html', '官方與同仁分享的好用問法'], ['歷史紀錄', '歷史紀錄.html', '過去的對話與工具成果'],
    ['使用說明', '使用說明.html', '操作教學 資料等級 錄音 個資 密碼 常見問題'],
  ];
  if (role === 'liaison') PAGES.push(['窗口工作台', '管理後台.html', 'Prompt 範本審核與回報、知識庫待補充、文件更新']);
  if (role === 'admin') PAGES.push(['管理後台', '管理後台.html', '使用量、上線檢核、試用回報、權限與稽核']);
  const TOOLS = [
    ['GEN-01', 'AI 對話助理', '內部版 AI 助理 提問 改寫 翻譯', 'AI對話助理.html'], ['GEN-02', '行政小幫手', '內規 福利 分機 請假 出差', 'AI對話助理.html?space=reg'],
    ['GEN-03', '文件摘要', 'PDF Word 簡報 重點摘要 待辦', '文件摘要.html'], ['GEN-04', '錄影與會議整理', '逐字稿 英譯 決議 待辦', '錄影與會議整理.html'],
    ['GEN-05', '開放資料查詢', '少子化 人口 學校科系 薪資 國定假日'], ['IT-01', '網站運作監控', '服務 主機負載 訂單 告警', '網站運作監控.html'],
    ['IT-02', '資安事件分析', 'log 黑名單 存取行為'], ['IT-03', '需求單分析', '需求單 分類 趨勢'],
    ['FIN-01', '開班企劃助理', '時事 報名趨勢 開班主題'], ['FIN-02', '課程 AI 助教', '上課錄影 學員提問 課後練習'],
    ['RES-01', '研究資料庫檢索', '報告 講義 訪談紀錄 全文檢索', 'AI對話助理.html?space=research'], ['PUB-01', '廣告成效分析', 'GA YouTube IG LINE 受眾'],
    ['PUB-02', '自動通知與提醒', '續訂提醒 補課通知'], ['PUB-03', '履歷初篩', '職缺條件 履歷 符合度 招募'],
    ['INT-01', '國際交流知識庫', '國際機構 人物 議題 訪談提綱'], ['ADM-01', '收支報表與預測', '收入 支出 MIS 會計'],
    ['PR-01', '新聞與輿情追蹤', '新聞 主管機關公告 正負面'], ['PR-02', '公關名單更新', '媒體 公關客戶 名單'],
    ['TRN-01', '客服回覆助理', '學員 考生 詢問 回覆', '客服回覆助理.html'], ['TRN-02', '招生網頁產生', '招生 網頁 宣傳文案', '招生網頁產生.html'],
    ['TRN-03', '課程成效與滿意度', '問卷 講師 滿意度', '課程成效與滿意度.html'], ['EXM-02', '題庫健檢', '題庫 重複 過時 鑑別度'],
    ['EXM-03', '評閱與評鑑輔助', '申論題 試教影片 評分'], ['EXM-04', '報名預測與場次規劃', '報名人數 CBT 場次'],
    ['EXM-05', '測評數據分析', '報到率 面試 信度 委辦機構'], ['CAR-01', '徵才文案與合規檢查', '職缺說明 就業服務法 歧視用語'],
    ['EDU-01', '金融素養教案助理', '教案 國小 中學 銀髮族 宣導'],
  ];
  const TEMPLATES = [
    ['t1', '報告重點給主管版', '摘要整理'], ['t2', '會議逐字稿整理成決議追蹤表', '摘要整理'], ['t3', '學員詢問回覆草稿', '客服'],
    ['t4', '主管機關新聞稿看重點與影響單位', '分析'], ['t5', '簽呈說明段落改寫', '寫作'], ['t6', '課程簡介改寫成三種語氣 EDM', '寫作'],
    ['t7', '問卷開放意見歸納', '分析'], ['t8', '英文講者邀請信', '翻譯'], ['t9', '訪談提綱產生', '寫作'], ['t10', '新聞報導正負面判斷', '分析'],
  ];
  const SPACES = { reg: '內規與行政', faq: '對外客服 FAQ', course: '課程講義與錄影', research: '研究資料庫', intl: '國際交流', law: '法規與主管機關公告' };
  const DOCS = [
    ['reg', '人事管理規章'], ['reg', '國內出差旅費報支要點'], ['reg', '採購作業要點'], ['reg', '分機與座位表'],
    ['faq', '報名與繳費常見問題'], ['faq', '退費與轉班規定'], ['faq', '補課申請說明'],
    ['course', '永續金融課程簡報'], ['course', '金融 AI 應用講義'], ['course', '第 3 堂上課錄影逐字稿'],
    ['research', '2026 金融科技趨勢報告'], ['research', '金融業人才需求調查'], ['research', '銀行業永續揭露訪談紀錄'],
    ['intl', '海外合作機構備忘錄彙整'], ['intl', '國際講者訪談紀錄'],
    ['law', '金融業運用人工智慧（AI）指引'], ['law', '主管機關新聞稿（近 30 天）'],
  ];
  const CHAT_DEFAULT = [['c1', '課程大綱調整建議', ''], ['c4', '決議追蹤表', ''], ['c6', '各單位需求整理', ''], ['c8', '國內出差住宿費上限？', ''], ['c2', '招生 EDM 標題三種語氣', ''], ['c9', '英文 email 潤稿', '']];
  function chats() {
    const v = store.get('aiwb-chat-v2', null);
    if (v && Array.isArray(v.chats)) return v.chats.map((x) => [x.id, x.title, (x.msgs || []).filter((m) => m.r === 'u').map((m) => m.t).join(' ')]);
    return CHAT_DEFAULT;
  }

  /* ---------- 樣式 ---------- */
  const css = document.createElement('style');
  css.textContent = `
.p-ic{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.gs-box{flex:1;max-width:420px;height:38px;margin-left:auto;position:relative;display:flex;align-items:center;gap:8px;padding:0 10px 0 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text-3);transition:border-color .15s,box-shadow .15s}
.gs-box:hover{border-color:var(--border-2)}
.gs-box:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 14%,transparent)}
.gs-box input{flex:1;min-width:0;height:100%;border:0;outline:0;background:none;font:inherit;font-size:13.5px;color:var(--text)}
.gs-box input::placeholder{color:var(--text-3)}
.gs-box kbd{flex:none;font:500 11.5px Inter,sans-serif;color:var(--text-3);border:1px solid var(--border);border-radius:5px;padding:1px 5px;background:var(--surface)}
.gs-box:focus-within kbd{display:none}
.gs-box.rail-mode{display:none;position:fixed;top:12px;z-index:100;flex:none;width:min(460px,calc(100vw - 24px));max-width:none;margin:0;box-shadow:var(--shadow-md)}
.gs-box.rail-mode.float{display:flex}
.gs-rail{color:var(--side-text-2,var(--text-3))}
.gs-drop{position:absolute;top:calc(100% + 6px);right:0;z-index:30;width:max(100%,min(520px,calc(100vw - 24px)));max-height:calc(100vh - 76px);display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow-md);overflow:hidden;color:var(--text)}
.gs-drop[hidden]{display:none}
.rail-mode .gs-drop{left:0;right:auto;width:100%}
.gs-list{flex:1;overflow-y:auto;padding:6px}
.gs-h{padding:8px 10px 4px;font-size:12.5px;font-weight:600;color:var(--text-3)}
.gs-item{display:flex;align-items:center;gap:11px;padding:8px 10px;border-radius:10px;color:var(--text);text-decoration:none}
.gs-item[aria-selected="true"]{background:color-mix(in srgb,var(--accent) 10%,var(--surface))}
.gs-item .p-ic{color:var(--text-3)}
.gs-item[aria-selected="true"] .p-ic{color:var(--accent)}
.gs-t{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.45}
.gs-t b{font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gs-t small{font-size:12.5px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gs-t mark{background:color-mix(in srgb,var(--brand,var(--accent)) 28%,transparent);color:inherit;border-radius:3px}
.nt{position:fixed;z-index:90;width:min(360px,calc(100vw - 24px));background:var(--surface);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow-md);color:var(--text);overflow:hidden}
.tool-state{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;font-size:13.5px;line-height:1.6;color:var(--text-2);border:1px solid var(--border)}
.tool-state .p-ic{width:17px;height:17px;flex:none}
.tool-state span{flex:1}
.tool-state a{flex:none;font-weight:600;color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.tool-state.beta{background:color-mix(in srgb,var(--beta,#645A98) 8%,var(--surface));border-color:color-mix(in srgb,var(--beta,#645A98) 30%,var(--border))}
.tool-state.beta .p-ic{color:var(--beta,#645A98)}
.tool-state.plan{background:color-mix(in srgb,var(--warn) 8%,var(--surface));border-color:color-mix(in srgb,var(--warn) 30%,var(--border))}
.tool-state.plan .p-ic{color:var(--warn)}
.save-fail{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:120;display:flex;align-items:center;gap:10px;width:min(620px,calc(100vw - 24px));padding:11px 12px 11px 16px;border-radius:12px;background:var(--err);color:#fff;font-size:13.5px;line-height:1.55;box-shadow:var(--shadow-md)}
.save-fail .p-ic{width:17px;height:17px;flex:none}
.save-fail span{flex:1}
.save-fail button{flex:none;width:28px;height:28px;border:0;border-radius:8px;background:rgba(255,255,255,.18);color:#fff;font-size:18px;cursor:pointer}
/* AI 對話助理標題列右邊的搜尋、通知、深淺色（和其他頁頂部列右上角一樣） */
.m-global{display:flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0;margin-left:12px}
.m-global .gs-box{flex:0 1 300px;width:300px;max-width:300px;margin-left:0}
.g-btn{width:38px;height:38px;border:0;border-radius:10px;display:grid;place-items:center;background:none;color:var(--text-2);position:relative;flex:none;cursor:pointer;transition:background .15s,color .15s}
.g-btn:hover{background:var(--surface-3);color:var(--text)}
.g-btn .p-ic{width:17px;height:17px}
.g-btn .badge-dot{position:absolute;top:9px;right:10px;width:7px;height:7px;border-radius:50%;background:var(--err)}
.g-theme .i-sun{display:none}
[data-theme="dark"] .g-theme .i-moon{display:none}
[data-theme="dark"] .g-theme .i-sun{display:block}
@media (max-width:1100px){.m-global .gs-box{flex-basis:200px;width:200px}}
.nt{display:flex;flex-direction:column;max-height:calc(100vh - 24px)}
.nt-list{flex:1;min-height:0;overflow-y:auto}
.nt-h{flex:none;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--border)}
.nt-h b{font-size:14.5px}
.nt-h button{font-size:12.5px;font-weight:600;color:var(--accent);background:none;border:0;cursor:pointer}
.nt-item{display:grid;grid-template-columns:30px minmax(0,1fr) 8px;gap:10px;align-items:start;padding:11px 14px;color:var(--text);text-decoration:none;border-bottom:1px solid var(--border)}
.nt-item:hover{background:var(--surface-2)}
.nt-item .nt-ic{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,var(--surface))}
.nt-item p{margin:0;font-size:13.5px;line-height:1.55}
.nt-item small{display:block;margin-top:2px;font-size:12px;color:var(--text-3)}
.nt-item i{width:8px;height:8px;border-radius:50%;margin-top:7px;background:var(--err)}
.nt-item.read i{visibility:hidden}
.nt-item.read p{color:var(--text-2)}
.nt-f{padding:9px 14px;font-size:12px;color:var(--text-3);text-align:center}
.acct{position:fixed;z-index:95;width:260px;padding:8px;background:var(--surface);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow-md);color:var(--text)}
.acct-h{display:flex;align-items:center;gap:10px;padding:6px 6px 10px;border-bottom:1px solid var(--border)}
.acct-av{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px;color:#2B2826;background:var(--brand,var(--accent));flex:none}
.acct-h b{display:block;font-size:14px}
.acct-h small{font-size:12.5px;color:var(--text-3)}
.acct-sec{padding:10px 6px;border-bottom:1px solid var(--border)}
.acct-l{display:block;font-size:12.5px;font-weight:600;color:var(--text-3);margin-bottom:6px}
.acct-l em{font-style:normal;font-weight:400;margin-left:6px}
.acct-roles{display:flex;flex-direction:column;gap:4px}
.acct-roles button{display:flex;flex-direction:column;gap:1px;padding:7px 10px;border:1px solid var(--border);border-radius:10px;background:var(--surface);text-align:left;font:inherit;color:var(--text);cursor:pointer}
.acct-roles button:hover{border-color:var(--border-2)}
.acct-roles button[aria-checked="true"]{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,var(--surface))}
.acct-roles b{font-size:13.5px}
.acct-roles small{font-size:12px;color:var(--text-3)}
.role-chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;margin-left:auto;border-radius:99px;border:1px dashed var(--border-2);background:var(--surface);font:inherit;font-size:12.5px;font-weight:600;color:var(--text-2);white-space:nowrap;cursor:pointer}
.role-chip .p-ic{width:14px;height:14px}
.role-chip.liaison{color:var(--l2);border-color:color-mix(in srgb,var(--l2) 45%,transparent);background:color-mix(in srgb,var(--l2) 7%,var(--surface))}
.role-chip.admin{color:var(--l3);border-color:color-mix(in srgb,var(--l3) 45%,transparent);background:color-mix(in srgb,var(--l3) 7%,var(--surface))}
.role-chip + .gs-box{margin-left:8px}
.acct-sec:last-child{border-bottom:0}
.acct-other{display:flex;flex-direction:column;padding-top:6px;border-top:1px solid var(--border);margin-top:6px}
.acct-h + .acct-other{border-top:0;margin-top:0}
.acct-other button{display:flex;align-items:flex-start;gap:10px;padding:9px 8px;border:0;border-radius:9px;background:none;font:inherit;font-size:13.5px;color:var(--text);text-align:left;cursor:pointer}
.acct-other button:hover{background:var(--surface-2)}
.acct-other .p-ic{margin-top:2px;color:var(--text-3)}
.acct-other small{display:block;font-size:12px;color:var(--text-3)}
@media (max-height:620px){.acct-other button{padding:7px 8px}.acct-sec{padding:8px 6px}.acct-h{padding:4px 6px 8px}}
.acct-out{border-bottom:0;border-top:1px solid var(--border);margin-top:6px;padding:8px 6px 2px;display:flex;flex-direction:column;gap:2px}
.acct-out>button{padding:7px 2px;border:0;background:none;font:inherit;font-size:13.5px;color:var(--text);text-align:left;cursor:pointer}
.acct-out form{display:flex;flex-direction:column;gap:6px;margin-bottom:6px}
.acct-out form[hidden]{display:none}
.acct-out input{height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border-2);background:var(--surface);color:var(--text);font:inherit;font-size:13px;outline:none}
.acct-out input:focus{border-color:var(--accent)}
.acct-out form button{height:32px;border:0;border-radius:8px;background:var(--accent);color:var(--on-accent,#fff);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.acct-out p{margin:0;font-size:12.5px;color:var(--text-3)}
.acct-out p:empty{display:none}
.side-help{margin-bottom:4px}
/* 側邊欄不顯示捲軸（會蓋到右邊緣的隱藏長條）；視窗矮時（例如螢幕放大 150%）每頁一起收緊一點，內容放得下、項目位置各頁一致 */
.sidebar{scrollbar-width:none}
.sidebar::-webkit-scrollbar{display:none}
@media (min-width:961px) and (max-height:620px){
  .sidebar{padding-top:14px;padding-bottom:10px}
  .sidebar .brand{padding-bottom:12px}
  .sidebar .nav a{padding-top:7px;padding-bottom:7px}
  .sidebar .side-foot{padding-top:8px}
}
/* 側邊欄隱藏／展開：側邊欄右邊緣正中間的半透明長條；收起後貼在畫面左邊緣正中間 */
.side-handle{position:fixed;z-index:30;top:50%;left:229px;width:10px;height:56px;margin-top:-28px;padding:0;border:0;border-radius:6px;display:grid;place-items:center;background:rgba(255,255,255,.07);color:var(--side-text-2);cursor:pointer;transition:background .15s,color .15s}
.side-handle:hover{background:rgba(255,255,255,.16);color:var(--side-active)}
.side-handle .p-ic{width:11px;height:11px;stroke-width:2.4}
.side-handle:focus-visible{outline:1.5px solid var(--side-text-2);outline-offset:-1.5px}
html[data-side="hidden"] .side-handle{left:0;width:12px;border-radius:0 6px 6px 0;background:color-mix(in srgb,var(--text) 7%,transparent);color:var(--text-3)}
html[data-side="hidden"] .side-handle:hover{background:color-mix(in srgb,var(--text) 15%,transparent);color:var(--text)}
html[data-side="hidden"] .side-handle:focus-visible{outline-color:var(--text-3)}
@media (min-width:961px){
  html[data-side="hidden"] .sidebar{display:none}
  html[data-side="hidden"] .app{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:960px){.side-handle{display:none}}
@media (max-height:620px){.rail-btn[data-label]{height:42px}.rail .logo{margin-bottom:4px}}
.skip-link{position:fixed;left:12px;top:-60px;z-index:200;padding:10px 14px;border-radius:10px;background:var(--accent);color:var(--on-accent,#fff);font-weight:600;text-decoration:none;transition:top .15s}
.skip-link:focus{top:12px}
.topbar .crumb{overflow:hidden;text-overflow:ellipsis}
@media (max-width:600px){.role-chip{width:34px;padding:0;justify-content:center}.role-chip .rc-t{display:none}.gs-box:not(.float){flex:none;width:38px;padding:0;justify-content:center;border-color:transparent;background:none;box-shadow:none;margin-left:auto;cursor:pointer}.gs-box:not(.float) input,.gs-box:not(.float) kbd{display:none}.gs-box.float:not(.rail-mode){position:fixed;top:11px;left:12px;right:12px;max-width:none;margin:0;z-index:5}.gs-box.float kbd{display:none}}
`;
  document.head.appendChild(css);

  /* ---------- 站內搜尋 ---------- */
  // 直接在頂部搜尋框打字，結果列在框的下方；還沒打字時不顯示任何東西
  const box = document.createElement('div');
  box.className = 'gs-box';
  box.innerHTML = `${svg('search')}<input id="gsInput" type="text" placeholder="搜尋工具、Prompt 範本、文件、對話…" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="gsList" aria-label="站內搜尋"><kbd>Ctrl K</kbd>
    <div class="gs-drop" id="gsDrop" hidden><div class="gs-list" id="gsList" role="listbox"></div></div>`;
  // 頂部列：取代各頁原本的搜尋框。AI 對話助理沒有頂部列：搜尋、通知、深淺色放在主畫面的標題列右邊，
  // 和其他頁頂部列右上角的位置與樣子一樣（標題列會隨對話重畫，下面用 MutationObserver 每次放回去）
  const topbar = $('.topbar');
  const rail = $('.rail');
  const chatMain = !topbar && $('#cmain');
  const globalBar = chatMain ? document.createElement('div') : null;
  if (globalBar) globalBar.className = 'm-global';
  const oldSearch = $('.topbar .search');
  if (oldSearch) {
    oldSearch.style.display = 'none';
    topbar.insertBefore(box, oldSearch);
  } else if (topbar) {
    topbar.insertBefore(box, $('.topbar .icon-btn[aria-label="通知"]') || topbar.lastElementChild);
  } else if (globalBar) {
    globalBar.appendChild(box);
  } else {
    box.classList.add('rail-mode');
    document.body.appendChild(box);
  }
  // 在搜尋框裡找（AI 對話助理的搜尋框要等標題列畫好才放進頁面，這時用 #id 在整頁找不到）
  const input = $('#gsInput', box);
  const drop = $('#gsDrop', box);
  const list = $('#gsList', box);
  let items = [];
  let active = 0;

  const hl = (text, q) => {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q);
    return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
  };
  function results(q) {
    const has = (...xs) => xs.join(' ').toLowerCase().includes(q);
    const groups = [
      ['問 AI', [{ icon: 'spark', t: `問 AI：「${q}」`, sub: '在 AI 對話助理開始新對話', href: `AI對話助理.html?q=${encodeURIComponent(q)}`, raw: true }]],
      ['工具', TOOLS.filter(([, n, k]) => has(n, k)).map(([code, n, k, page]) => ({ icon: 'tool', t: n, sub: k.split(' ').slice(0, 4).join('、'), href: (LIVE && LIVE.data.tools[code] && LIVE.data.tools[code].page) || page || (!LIVE && (window.APP_DEMO_TOOLS || []).includes(code) ? `工具.html?code=${code}` : `全部工具.html?tool=${code}`) }))],
      ['Prompt 範本', (LIVE ? LIVE.data.search.templates : TEMPLATES).filter(([id, n, c]) => has(n, c) && (LIVE || !store.get('aiwb-tpl-down', []).includes(id))).map(([id, n, c]) => ({ icon: 'tpl', t: n, sub: c, href: `Prompt範本庫.html?tpl=${id}` }))],
      ['知識庫文件', (LIVE ? LIVE.data.search.docs : DOCS).filter(([s, n]) => has(n, SPACES[s])).map(([s, n]) => ({ icon: 'doc', t: n, sub: `知識庫 · ${SPACES[s]}`, href: `知識庫.html?space=${s}` }))],
      ['對話', chats().filter(([, n, body]) => has(n, body)).map(([id, n]) => ({ icon: 'chat', t: n, sub: 'AI 對話助理', href: `AI對話助理.html?chat=${id}` }))],
      ['頁面', PAGES.filter(([t, , sub]) => has(t, sub)).map(([t, href, sub]) => ({ icon: 'page', t, sub, href }))],
    ];
    return groups.map(([g, xs]) => [g, xs.slice(0, 5)]).filter(([, xs]) => xs.length);
  }
  function renderList() {
    const q = input.value.trim().toLowerCase();
    drop.hidden = !q;
    input.setAttribute('aria-expanded', !!q);
    const groups = q ? results(q) : [];
    items = [];
    list.innerHTML = groups.map(([g, xs]) => `<div class="gs-h">${g}</div>${xs.map((x) => {
      const i = items.push(x) - 1;
      return `<a class="gs-item" role="option" id="gs-${i}" data-i="${i}" href="${esc(x.href)}" aria-selected="${i === active}">${svg(x.icon)}<span class="gs-t"><b>${x.raw ? esc(x.t) : hl(x.t, q)}</b><small>${esc(x.sub)}</small></span></a>`;
    }).join('')}`).join('');
    input.setAttribute('aria-activedescendant', items.length ? `gs-${active}` : '');
  }
  function setActive(i) {
    if (!items.length) return;
    active = (i + items.length) % items.length;
    $$('.gs-item', list).forEach((a) => a.setAttribute('aria-selected', Number(a.dataset.i) === active));
    const el = $(`#gs-${active}`);
    if (el) el.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', `gs-${active}`);
  }
  // 手機和 AI 對話助理平常只有圖示，要用時才展開成搜尋框
  const collapsed = () => (!topbar && !globalBar) || matchMedia('(max-width:600px)').matches;
  function openSearch() {
    if (collapsed()) {
      box.classList.add('float');
      const edge = rail || $('.sidebar'); // 沒有頂部列的頁面（AI 對話助理）：搜尋框開在側邊欄右邊
      if (!topbar) box.style.left = edge && edge.offsetWidth ? `${edge.getBoundingClientRect().right + 12}px` : '12px';
    }
    input.focus();
    input.select();
  }
  function closeSearch() {
    drop.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    box.classList.remove('float');
  }
  input.addEventListener('focus', () => { closeNotif(); closeAcct(); renderList(); });
  input.addEventListener('input', () => { active = 0; renderList(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter' && !e.isComposing && items[active]) { e.preventDefault(); location.href = items[active].href; }
  });
  list.addEventListener('mousemove', (e) => { const a = e.target.closest('.gs-item'); if (a && Number(a.dataset.i) !== active) setActive(Number(a.dataset.i)); });
  box.addEventListener('click', (e) => { if (e.target !== input && !e.target.closest('.gs-drop')) openSearch(); });
  document.addEventListener('mousedown', (e) => { if (!box.contains(e.target) && !e.target.closest('.gs-rail')) closeSearch(); });

  // AI 對話助理沒有頂部列：在圖示列加一個搜尋按鈕
  if (rail && !topbar) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rail-btn gs-rail';
    btn.dataset.tip = '搜尋 Ctrl K';
    btn.dataset.label = '搜尋';
    btn.setAttribute('aria-label', '站內搜尋');
    btn.innerHTML = svg('search', 'ic');
    btn.addEventListener('click', () => { if (box.classList.contains('float')) closeSearch(); else openSearch(); });
    const sp = $('.rail .sp');
    rail.insertBefore(btn, sp);
  }

  /* ---------- 通知 ---------- */
  // 每個身分收到的通知不同：窗口多了審核與待補充，管理員多了回報、需求與稽核
  const ago = (at) => {
    const m = Math.floor((Date.now() - at) / 60000);
    return m < 1 ? '剛剛' : m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.floor(m / 60)} 小時前` : `${Math.floor(m / 1440)} 天前`;
  };
  const NOTES = LIVE ? LIVE.data.notifications.map((n) => ({ id: n.id, icon: PATHS[n.icon] ? n.icon : 'bell', t: n.text, time: ago(n.created_at), href: n.href || '#', read: n.read })) : [
    ...(role === 'liaison' ? [
      { id: 'w1', icon: 'tpl', t: '2 個同仁分享的 Prompt 範本等你審核，最早的一個已經等了 3 天。', time: '30 分鐘前', href: '管理後台.html#review' },
      { id: 'w3', icon: 'shield', t: 'Prompt 範本「問卷開放意見歸納」被回報可能含個資或機密，請優先確認。', time: '1 小時前', href: '管理後台.html#reports' },
      { id: 'w2', icon: 'doc', t: '「課程講義與錄影」有個問題本週被問了 7 次，AI 還答不出來。', time: '2 小時前', href: '管理後台.html#gaps' },
    ] : []),
    ...(role === 'admin' ? [
      { id: 'a1', icon: 'shield', t: '王小明（培訓發展部）申請「測評報名系統」查詢權限，等待審核。', time: '20 分鐘前', href: '管理後台.html#audit' },
      { id: 'a2', icon: 'tool', t: '「評閱與評鑑輔助」有 6 則試用回報還沒處理。', time: '1 小時前', href: '管理後台.html#feedback' },
      { id: 'a3', icon: 'tool', t: '「收支報表與預測」已有 23 位同仁表達需要，是規劃中最多的。', time: '昨天', href: '管理後台.html#launch' },
    ] : []),
    { id: 'n1', icon: 'doc', t: '知識庫「內規與行政」新增 3 份文件，包含員工福利措施說明。', time: '1 小時前', href: '知識庫.html?space=reg' },
    { id: 'n2', icon: 'tpl', t: '你分享的 Prompt 範本「問卷開放意見歸納」本週有 12 位同仁使用。', time: '3 小時前', href: 'Prompt範本庫.html?tpl=t7' },
    { id: 'n3', icon: 'tool', t: '新工具開放試用：「徵才文案與合規檢查」，結果請人工核對，有問題可以在工具頁按「回報問題」。', time: '昨天', href: '全部工具.html?tool=CAR-01' },
    { id: 'n4', icon: 'lock', t: '「11 月處務會議」資料夾有 2 段 L3 機密對話，將在 30 天後自動刪除。', time: '2 天前', href: '歷史紀錄.html' },
  ];
  const READ_KEY = 'aiwb-notif-read';
  let read = new Set(LIVE ? NOTES.filter((n) => n.read).map((n) => n.id) : store.get(READ_KEY, []));
  let bell = $('.topbar .icon-btn[aria-label="通知"]');
  // AI 對話助理：標題列右邊放鈴鐺和深淺色切換，和其他頁頂部列右上角一樣
  if (!bell && globalBar) {
    bell = document.createElement('button');
    bell.type = 'button';
    bell.className = 'g-btn';
    bell.setAttribute('aria-label', '通知');
    bell.innerHTML = `${svg('bell')}<span class="badge-dot" hidden></span>`;
    const theme = document.createElement('button');
    theme.type = 'button';
    theme.className = 'g-btn g-theme';
    theme.setAttribute('aria-label', '切換深淺色');
    theme.innerHTML = `${svg('moon', 'p-ic i-moon')}${svg('sun', 'p-ic i-sun')}`;
    theme.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('aiwb-theme', next); } catch (e) {}
    });
    globalBar.append(bell, theme);
    const place = () => { const h = $('#cmain .m-head'); if (h && globalBar.parentNode !== h) h.appendChild(globalBar); };
    new MutationObserver(place).observe(chatMain, { childList: true });
    place();
  }
  const panel = document.createElement('div');
  panel.className = 'nt';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '通知');
  document.body.appendChild(panel);

  function syncDot() {
    const unread = NOTES.filter((n) => !read.has(n.id)).length;
    if (!bell) return;
    const dot = $('.badge-dot', bell);
    if (dot) dot.hidden = !unread;
    bell.setAttribute('aria-label', unread ? `通知（${unread} 則未讀）` : '通知');
  }
  function renderNotif() {
    const unread = NOTES.filter((n) => !read.has(n.id)).length;
    panel.innerHTML = `<div class="nt-h"><b>通知${unread ? `（${unread}）` : ''}</b>${unread ? '<button type="button" data-nt-all>全部標為已讀</button>' : ''}</div>
      <div class="nt-list">${NOTES.map((n) => `<a class="nt-item ${read.has(n.id) ? 'read' : ''}" href="${esc(n.href)}" data-nt="${n.id}"><span class="nt-ic">${svg(n.icon)}</span><span><p>${esc(n.t)}</p><small>${n.time}</small></span><i aria-label="${read.has(n.id) ? '' : '未讀'}"></i></a>`).join('') || '<div class="nt-f">目前沒有通知</div>'}</div>
      ${NOTES.length ? `<div class="nt-f">${LIVE ? '顯示最近 30 則通知' : '顯示近 7 天的通知'}</div>` : ''}`;
  }
  function closeNotif() { if (!panel.hidden) { panel.hidden = true; if (bell) bell.setAttribute('aria-expanded', 'false'); } }
  function openNotif() {
    closeAcct();
    renderNotif();
    panel.hidden = false;
    // 對齊鈴鐺右緣，但不超出畫面左右兩側
    const r = bell.getBoundingClientRect();
    const w = panel.offsetWidth;
    panel.style.top = `${r.bottom + 8}px`;
    panel.style.left = `${Math.max(12, Math.min(r.right - w, innerWidth - w - 12))}px`;
    bell.setAttribute('aria-expanded', 'true');
  }
  if (bell) {
    // 原本各頁的通知只跳提示，改成通知清單
    bell.removeAttribute('data-toast');
    bell.removeAttribute('data-toast-msg');
    bell.setAttribute('aria-haspopup', 'dialog');
    bell.setAttribute('aria-expanded', 'false');
    bell.addEventListener('click', (e) => { e.stopPropagation(); if (panel.hidden) openNotif(); else closeNotif(); });
    syncDot();
  }
  panel.addEventListener('click', (e) => {
    if (e.target.closest('[data-nt-all]')) {
      NOTES.forEach((n) => read.add(n.id));
      if (LIVE) LIVE.api('POST', '/notifications/read', {}).catch(() => {});
      else store.set(READ_KEY, [...read]);
      renderNotif();
      syncDot();
      return;
    }
    const a = e.target.closest('[data-nt]');
    if (!a) return;
    if (LIVE) {
      read.add(Number(a.dataset.nt));
      LIVE.api('POST', '/notifications/read', { id: Number(a.dataset.nt) }).catch(() => {});
    } else {
      read.add(a.dataset.nt);
      store.set(READ_KEY, [...read]);
    }
    // 關掉面板、更新紅點；連到同一頁的其他分頁（例如在管理後台點 #reports）時直接切過去，不重新載入
    closeNotif();
    syncDot();
    const to = new URL(a.getAttribute('href'), location.href);
    if (to.pathname === location.pathname && to.search === location.search && to.hash) {
      e.preventDefault();
      if (location.hash === to.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
      else location.hash = to.hash;
    }
  });
  document.addEventListener('click', (e) => { if (!panel.hidden && e.target.isConnected && !e.target.closest('.nt')) closeNotif(); });
  window.addEventListener('resize', closeNotif);

  /* ---------- 帳號選單（原本點頭像只會跳「尚未製作」） ---------- */
  const acctBtn = $('.side-foot .user') || $('.rail [aria-label="個人設定"]');
  const acct = document.createElement('div');
  acct.className = 'acct';
  acct.hidden = true;
  acct.setAttribute('role', 'dialog');
  acct.setAttribute('aria-label', '帳號');
  document.body.appendChild(acct);
  // 只放帳號本身的事。深淺色用右上角的月亮；常用工具、範本、歷史紀錄在各自的頁面就有，不在這裡重複放入口
  function renderAcct() {
    acct.innerHTML = `<div class="acct-h"><span class="acct-av">${esc(initial)}</span><span><b>${esc(me.name)}</b><small>${esc(me.sub)}</small></span></div>
      ${LIVE ? '' : `<div class="acct-sec"><span class="acct-l">示範身分<em>簡報用，切換後重新載入</em></span><div class="acct-roles" role="radiogroup" aria-label="示範身分">${Object.entries(ROLES).map(([k, r]) => `<button type="button" role="radio" data-role-set="${k}" aria-checked="${k === role}"><b>${r.name}</b><small>${r.desc}</small></button>`).join('')}</div></div>`}
      ${LIVE && LIVE.openOtherAccount ? `<nav class="acct-other"><button type="button" data-other-acct>${svg('user')}<span>用其他帳號開新分頁<small>這個分頁不受影響</small></span></button></nav>` : ''}
      ${LIVE ? `<div class="acct-sec acct-out"><form id="pwForm" hidden><input type="password" id="pwOld" placeholder="目前的密碼" autocomplete="current-password" required><input type="password" id="pwNew" placeholder="新密碼（至少 10 個字元）" autocomplete="new-password" minlength="10" required><p id="pwMsg" role="status"></p><button type="submit">儲存新密碼</button></form><button type="button" data-pw-toggle>變更密碼</button><button type="button" data-logout>登出</button></div>` : ''}`;
  }
  function closeAcct() { if (!acct.hidden) { acct.hidden = true; acctBtn.setAttribute('aria-expanded', 'false'); } }
  function openAcct() {
    renderAcct();
    acct.hidden = false;
    const r = acctBtn.getBoundingClientRect();
    const w = acct.offsetWidth;
    const narrow = r.width < 64; // AI 對話助理的圖示列：選單開在右側
    acct.style.left = `${Math.min(narrow ? r.right + 8 : r.left, innerWidth - w - 12)}px`;
    acct.style.bottom = `${innerHeight - (narrow ? r.bottom : r.top - 8)}px`;
    acct.style.top = '';
    // 視窗矮時不要超出畫面上緣（名字被切掉）：改成從上緣往下放
    if (acct.getBoundingClientRect().top < 8) { acct.style.bottom = 'auto'; acct.style.top = '8px'; }
    acctBtn.setAttribute('aria-expanded', 'true');
  }
  if (acctBtn) {
    ['data-toast', 'data-toast-msg', 'data-nav'].forEach((a) => acctBtn.removeAttribute(a));
    acctBtn.setAttribute('aria-haspopup', 'dialog');
    acctBtn.setAttribute('aria-expanded', 'false');
    acctBtn.setAttribute('aria-label', '帳號設定');
    acctBtn.addEventListener('click', (e) => { e.stopPropagation(); if (acct.hidden) { closeNotif(); openAcct(); } else closeAcct(); });
  }
  acct.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#pwMsg');
    try {
      await LIVE.api('POST', '/password', { current: $('#pwOld').value, next: $('#pwNew').value });
      msg.textContent = '已變更密碼';
      e.target.reset();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  acct.addEventListener('click', (e) => {
    if (e.target.closest('[data-logout]')) { LIVE.logout(); return; }
    if (e.target.closest('[data-other-acct]')) { closeAcct(); LIVE.openOtherAccount(); return; }
    if (e.target.closest('[data-pw-toggle]')) { $('#pwForm').hidden = !$('#pwForm').hidden; return; }
    const r = e.target.closest('[data-role-set]');
    if (r) {
      if (r.dataset.roleSet === role) return;
      try {
        if (r.dataset.roleSet === 'staff') localStorage.removeItem('aiwb-role');
        else localStorage.setItem('aiwb-role', r.dataset.roleSet);
      } catch (err) {}
      location.reload();
    }
  });

  // 側欄名牌、圖示列提示換成目前身分；窗口與管理員多一個「窗口工作台／管理後台」入口
  const sideSub = $('.side-foot .user small');
  if (sideSub) sideSub.textContent = me.sub;
  const sideName = $('.side-foot .user b');
  if (sideName) sideName.textContent = me.name;
  const railAv = $('.rail [aria-label="帳號設定"]');
  if (railAv) railAv.dataset.tip = `${me.name} · ${ROLES[role].name}`;
  if (LIVE) {
    const av = $('.side-foot .user .avatar') || $('.rail .avatar');
    if (av) av.textContent = initial;
  }
  const onAdminPage = /管理後台\.html$/.test(decodeURIComponent(location.pathname));
  if (role !== 'staff') {
    const nav = $('.sidebar .nav');
    if (nav) {
      const a = document.createElement('a');
      a.href = '管理後台.html';
      if (onAdminPage) a.className = 'active';
      a.innerHTML = `${svg('shield', 'ic')}${ADMIN_PAGE[role]}`;
      nav.appendChild(a);
    }
    if (rail && !topbar) {
      const a = document.createElement('a');
      a.className = 'rail-btn';
      a.href = '管理後台.html';
      a.dataset.tip = ADMIN_PAGE[role];
      a.dataset.label = role === 'admin' ? '後台' : '工作台';
      a.setAttribute('aria-label', ADMIN_PAGE[role]);
      a.innerHTML = svg('shield', 'ic');
      rail.insertBefore(a, $('.rail .gs-rail') || $('.rail .sp'));
    }
    // 頂部列標示目前的示範身分，簡報時一眼看得出來；點一下打開帳號選單切換
    if (topbar && acctBtn && !LIVE) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `role-chip ${role}`;
      chip.setAttribute('aria-label', `示範身分：${ROLES[role].name}（切換）`);
      chip.innerHTML = `${svg('user')}<span class="rc-t">示範身分：${ROLES[role].name}</span>`;
      chip.addEventListener('click', (e) => { e.stopPropagation(); closeNotif(); openAcct(); });
      topbar.insertBefore(chip, $('.gs-box', topbar) || $('.icon-btn[aria-haspopup="dialog"]', topbar));
    }
  }
  document.addEventListener('click', (e) => { if (!acct.hidden && e.target.isConnected && !e.target.closest('.acct')) closeAcct(); });
  window.addEventListener('resize', closeAcct);

  /* ---------- 側邊欄隱藏／展開：同仁自己決定，換頁也記得（登入時存在個人偏好，換電腦也一樣） ---------- */
  const SIDE_KEY = 'aiwb-side';
  const sidebarEl = $('.sidebar');
  if (sidebarEl) {
    const html = document.documentElement;
    try { if (localStorage.getItem(SIDE_KEY) === 'hidden') html.dataset.side = 'hidden'; } catch (e) {}
    // 同一個長條按鈕：展開時在側邊欄右邊緣正中間（‹），收起時貼在畫面左邊緣正中間（›）。
    // 只換方向不換按鈕，鍵盤焦點留在原地
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'side-handle';
    const paint = () => {
      const hidden = html.dataset.side === 'hidden';
      const label = hidden ? '展開側邊欄' : '隱藏側邊欄';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-expanded', String(!hidden));
      btn.innerHTML = svg(hidden ? 'right' : 'left');
    };
    btn.addEventListener('click', () => {
      const hidden = html.dataset.side !== 'hidden';
      if (hidden) html.dataset.side = 'hidden'; else delete html.dataset.side;
      try { if (hidden) localStorage.setItem(SIDE_KEY, 'hidden'); else localStorage.removeItem(SIDE_KEY); } catch (e) {}
      paint();
    });
    paint();
    document.body.appendChild(btn);
  }

  /* ---------- 使用說明：從哪一頁點都一樣，從說明書開頭打開（使用者不要依頁面跳到不同章節） ---------- */
  const onHelp = /使用說明\.html$/.test(decodeURIComponent(location.pathname));
  const helpHref = '使用說明.html';
  const sideFoot = $('.sidebar .side-foot');
  if (sideFoot) {
    const nav = document.createElement('nav');
    nav.className = 'nav side-help';
    nav.setAttribute('aria-label', '說明');
    nav.innerHTML = `<a href="${helpHref}"${onHelp ? ' class="active" aria-current="page"' : ''}>${svg('book', 'ic')}使用說明</a>`;
    sideFoot.prepend(nav);
  }
  if (rail && !topbar) {
    const a = document.createElement('a');
    a.className = 'rail-btn';
    a.href = helpHref;
    a.dataset.tip = '使用說明';
    a.dataset.label = '說明';
    a.setAttribute('aria-label', '使用說明');
    a.innerHTML = svg('book', 'ic');
    rail.insertBefore(a, $('.rail .sp'));
  }
  // 原型展示版有兩個版本（build-demo 設定 APP_DEMO_SWITCH）：切換到另一個版本的同一頁，方便對照
  const swap = !LIVE && window.APP_DEMO_SWITCH;
  if (swap) {
    const href = `../${swap.dir}/${location.pathname.split('/').pop() || 'index.html'}${location.search}`;
    const nav = $('.side-help');
    if (nav) nav.insertAdjacentHTML('beforeend', `<a href="${href}" data-demo-swap>${svg('swap', 'ic')}${swap.label}</a>`);
    if (rail && !topbar) {
      const a = document.createElement('a');
      a.className = 'rail-btn';
      a.href = href;
      a.dataset.tip = swap.label;
      a.dataset.label = '切換';
      a.setAttribute('aria-label', swap.label);
      a.innerHTML = svg('swap', 'ic');
      rail.insertBefore(a, $('.rail .sp'));
    }
  }

  /* ---------- 專屬工具頁的狀態：管理員把工具改成規劃中或試用中時，頁面上方跟著提醒 ----------
     （通用的工具頁 工具.html 自己處理；這裡管 文件摘要、錄影與會議整理 這類有自己頁面的工具） */
  if (LIVE && LIVE.data.tools && !['工具.html', 'AI對話助理.html', 'index.html'].includes(decodeURIComponent(location.pathname).split('/').pop())) {
    const here = decodeURIComponent(location.pathname).split('/').pop();
    const hit = Object.entries(LIVE.data.tools).find(([, t]) => t.page && t.page === here);
    const head = $('main .page-h');
    // 頁面自己已經有試用中提示（例如網站運作監控）就不重複
    if (hit && head && hit[1].status !== 'ok' && !(hit[1].status === 'beta' && $('.beta-bar, .beta-note'))) {
      const [code, t] = hit;
      const plan = t.status === 'plan';
      const bar = document.createElement('div');
      bar.className = `tool-state ${plan ? 'plan' : 'beta'}`;
      bar.setAttribute('role', 'status');
      bar.innerHTML = plan
        ? `${svg('lock')}<span><b>這個工具還在規劃中，目前不能使用。</b>需要的話可以到全部工具按「我也需要」，上線時會通知你。</span><a href="全部工具.html?tool=${encodeURIComponent(code)}">到全部工具</a>`
        : `${svg('shield')}<span><b>試用中：</b>結果可能有誤，重要內容請人工核對；有問題請按右上角「回報問題」。</span>`;
      head.after(bar);
    }
  }

  /* ---------- 導覽式說明（tour.js）：網址帶 ?tour=、這個分頁有走到一半的導覽、或還沒看過歡迎導覽的首頁才載入 ---------- */
  {
    let need = /[?&]tour=/.test(location.search);
    try { need = need || Boolean(sessionStorage.getItem('aiwb-tour')); } catch (e) {}
    const file = decodeURIComponent(location.pathname).split('/').pop() || 'index.html';
    if (!need && (LIVE || window.APP_DEMO) && file === 'index.html') { const p = store.get('aiwb-tours', {}); need = !(p && p.start); }
    if (need) {
      const s = document.createElement('script');
      s.src = 'tour.js';
      document.body.appendChild(s);
    }
  }

  /* ---------- 存檔失敗提醒：偏好、對話沒有存到伺服器時告訴同仁（見 client.js），不要默默遺失 ---------- */
  let saveBar = null;
  window.addEventListener('aiwb-save-failed', (e) => {
    if (saveBar) return;
    saveBar = document.createElement('div');
    saveBar.className = 'save-fail';
    saveBar.setAttribute('role', 'alert');
    saveBar.innerHTML = `${svg('bell')}<span>剛才的變更沒有存到伺服器${e.detail && e.detail.message ? `（${esc(e.detail.message)}）` : ''}。請確認網路正常，再重新整理頁面；重新整理前先把重要內容複製起來。</span><button type="button" aria-label="關閉提醒">×</button>`;
    saveBar.querySelector('button').addEventListener('click', () => { saveBar.remove(); saveBar = null; });
    document.body.appendChild(saveBar);
  });

  /* ---------- 鍵盤使用者：跳到主要內容 ---------- */
  const main = $('main') || $('#cmain');
  if (main) {
    if (!main.id) main.id = 'main';
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    const skip = document.createElement('a');
    skip.className = 'skip-link';
    skip.href = `#${main.id}`;
    skip.textContent = '跳到主要內容';
    document.body.prepend(skip);
  }

  // Ctrl K 跳到搜尋框、Esc 清空並離開；在捕獲階段處理，避免各頁原本的快捷鍵搶先
  const leaveSearch = () => { input.value = ''; closeSearch(); input.blur(); };
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      e.stopPropagation();
      if (document.activeElement === input) leaveSearch(); else openSearch();
    } else if (e.key === 'Escape' && (document.activeElement === input || !panel.hidden || !acct.hidden)) {
      e.stopPropagation();
      if (document.activeElement === input) leaveSearch();
      closeNotif();
      if (!acct.hidden) { closeAcct(); acctBtn.focus(); }
    }
  }, true);
})();
