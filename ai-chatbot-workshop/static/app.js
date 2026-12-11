/* ==========================================================
   app.js ── 網頁的「大腦」：處理按鈕、送出請求、顯示結果
   ----------------------------------------------------------
   三大功能：
   1. 營養諮詢：把對話紀錄送到 /api/chat，顯示 AI 回覆
   2. 目標規劃：把表單送到 /api/plan，顯示數據與計畫
   3. 運動課程：交給 coach.js 的虛擬教練
   ========================================================== */

const $ = s => document.querySelector(s);

/* ───────── 小工具：把 Markdown 變成 HTML（簡易版）───────── */
function md(text) {
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  const lines = String(text).split("\n");
  let html = "", list = null;
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    let m;
    if ((m = line.match(/^#{1,3}\s+(.*)/))) { closeList(); html += `<h3>${inline(m[1])}</h3>`; }
    else if ((m = line.match(/^[-*•]\s+(.*)/))) { if (list !== "ul") { closeList(); html += "<ul>"; list = "ul"; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^\d+[.)]\s+(.*)/))) { if (list !== "ol") { closeList(); html += "<ol>"; list = "ol"; } html += `<li>${inline(m[1])}</li>`; }
    else { closeList(); html += `<p>${inline(line)}</p>`; }
  }
  closeList();
  return html;
}

/* ───────── 分頁切換 ───────── */
function showTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("active", p.id === `tab-${name}`));
}
document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => showTab(t.dataset.tab)));

/* ───────── 狀態列與設定 ───────── */
async function refreshStatus() {
  try {
    const s = await (await fetch("/api/status")).json();
    const pill = $("#statusPill");
    if (s.has_key) { pill.className = "pill pill-ok"; pill.textContent = `● 已連線 ${s.model}`; }
    else { pill.className = "pill pill-warn"; pill.textContent = "● 示範模式（未設定金鑰）"; }
  } catch { $("#statusPill").textContent = "無法連到伺服器"; }
}
$("#settingsBtn").addEventListener("click", () => { $("#settingsModal").hidden = false; });

/* ───────── 分享：QR code ───────── */
$("#shareBtn").addEventListener("click", async () => {
  $("#shareModal").hidden = false;
  try {
    const s = await (await fetch("/api/share")).json();
    $("#shareUrl").textContent = s.url;
    $("#qrImg").src = "/api/qr.svg?t=" + Date.now();   // 加時間戳避免瀏覽器用舊圖
  } catch { $("#shareUrl").textContent = "無法取得網址，請確認後端有在執行"; }
});
$("#shareClose").addEventListener("click", () => { $("#shareModal").hidden = true; });
$("#copyUrl").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#shareUrl").textContent); $("#copyUrl").textContent = "已複製 ✓"; }
  catch { $("#copyUrl").textContent = "請手動選取複製"; }
  setTimeout(() => ($("#copyUrl").textContent = "複製網址"), 1500);
});
$("#setCancel").addEventListener("click", () => { $("#settingsModal").hidden = true; });
// 依照選的服務，顯示對應的欄位
const PROVIDER_UI = {
  gemini: { model: "模型名稱（可留空用預設）", ph: "例如 gemini-2.5-flash", help: "🔑 Gemini 免費金鑰：<a href='https://aistudio.google.com/apikey' target='_blank'>aistudio.google.com/apikey</a>" },
  azure:  { model: "部署名稱（Deployment，必填）", ph: "例如 gpt-4o 或公司給的部署名稱", help: "Azure：金鑰與 Endpoint 在 Azure Portal 的「金鑰與端點」頁；部署名稱在 Azure AI Foundry 的「部署」清單。" },
  openai: { model: "模型名稱（可留空用預設）", ph: "例如 gpt-4o-mini", help: "OpenAI 金鑰：platform.openai.com/api-keys（需綁定付款）" },
};
function updateProviderUI() {
  const p = $("#setProvider").value, ui = PROVIDER_UI[p];
  $("#setEndpointWrap").hidden = p !== "azure";
  $("#setVersionWrap").hidden = p !== "azure";
  $("#setBaseWrap").hidden = p !== "openai";
  $("#setModelLabel").textContent = ui.model;
  $("#setModel").placeholder = ui.ph;
  $("#setHelp").innerHTML = ui.help;
}
$("#setProvider").addEventListener("change", updateProviderUI);
updateProviderUI();

// 看金鑰長相，提醒是不是選錯服務
$("#setKey").addEventListener("input", e => {
  const k = e.target.value.trim(), hint = $("#keyHint");
  let guess = null;
  if (k.startsWith("AIza")) guess = "gemini";
  else if (k.startsWith("sk-")) guess = "openai";
  else if (/^[0-9a-fA-F]{32}$|^[0-9a-fA-F]{84}$/.test(k)) guess = "azure";
  const names = { gemini: "Google Gemini", openai: "OpenAI", azure: "Azure OpenAI" };
  if (guess && guess !== $("#setProvider").value) {
    hint.textContent = `⚠️ 這把金鑰看起來是 ${names[guess]} 的，上面的「AI 服務」記得改成它`;
    hint.style.color = "var(--warn)";
  } else { hint.textContent = ""; }
});

$("#setSave").addEventListener("click", async () => {
  const body = {
    provider: $("#setProvider").value,
    api_key: $("#setKey").value,
    model: $("#setModel").value.trim(),
    base_url: $("#setBase").value.trim(),
    endpoint: $("#setEndpoint").value.trim(),
    api_version: $("#setVersion").value.trim(),
  };
  const result = $("#setResult");
  result.hidden = false; result.style.color = "var(--muted)"; result.textContent = "⏳ 測試連線中…";
  $("#setSave").disabled = true;
  try {
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (data.ok) {
      result.style.color = "var(--green-dark)"; result.textContent = `✅ 連線成功（${data.model}）`;
      setTimeout(() => { $("#settingsModal").hidden = true; result.hidden = true; }, 900);
      refreshStatus();
    } else {
      result.style.color = "var(--warn)"; result.textContent = `❌ ${data.error}`;
    }
  } catch (err) {
    result.style.color = "var(--warn)"; result.textContent = `❌ 連不上後端：${err.message}`;
  } finally {
    $("#setSave").disabled = false;
  }
});

/* ==========================================================
   功能一：營養諮詢
   ========================================================== */
const history = [];   // 對話紀錄 ＝ AI 的記憶。每次都整段送出，AI 才知道前面聊了什麼

function addMessage(role, content, extraClass = "") {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role} ${extraClass}`;
  wrap.innerHTML = `<div class="avatar">${role === "user" ? "🙋" : "🥗"}</div><div class="bubble">${md(content)}</div>`;
  $("#messages").appendChild(wrap);
  $("#messages").scrollTop = $("#messages").scrollHeight;
  return wrap;
}

function addTyping() {
  const wrap = document.createElement("div");
  wrap.className = "msg bot";
  wrap.innerHTML = `<div class="avatar">🥗</div><div class="bubble typing"><span></span><span></span><span></span></div>`;
  $("#messages").appendChild(wrap);
  $("#messages").scrollTop = $("#messages").scrollHeight;
  return wrap;
}

async function sendMessage(text) {
  text = text.trim();
  if (!text) return;
  $("#chatInput").value = "";
  addMessage("user", text);
  history.push({ role: "user", content: text });

  const typing = addTyping();
  try {
    const res = await fetch("/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history }),
    });
    const data = await res.json();
    typing.remove();
    if (data.error) {
      addMessage("bot", `😥 出了點問題：${data.error}`, "error");
      history.pop();                       // 失敗的問題不留在記憶裡
    } else {
      addMessage("bot", data.reply);
      if (!data.demo) history.push({ role: "assistant", content: data.reply });
    }
  } catch (err) {
    typing.remove();
    addMessage("bot", "😥 連不上伺服器：後端程式沒有在執行。請雙擊「啟動.bat」（或在黑色視窗執行 python app.py），再重新整理這個網頁。", "error");
    history.pop();
  }
}

$("#chatForm").addEventListener("submit", e => { e.preventDefault(); sendMessage($("#chatInput").value); });
document.querySelectorAll(".chip").forEach(c => c.addEventListener("click", () => sendMessage(c.textContent)));
$("#clearChat").addEventListener("click", () => { history.length = 0; $("#messages").innerHTML = ""; welcome(); });

function welcome() {
  addMessage("bot", "嗨，我是 **AI 營養師 小綠** 🌱\n\n想聊飲食、體重管理、運動搭配都可以問我！\n也可以到 **🎯 目標規劃** 讓我幫你算出專屬計畫，或到 **🏋️ 運動課程** 跟教練一起動一動。");
}

/* ==========================================================
   功能二：目標規劃
   ========================================================== */
const EX_NAME = Object.fromEntries(Coach.EXERCISES.map(e => [e.id, `${e.icon} ${e.name}`]));

$("#goalForm").addEventListener("submit", async e => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(e.target).entries());
  $("#goalEmpty").hidden = true; $("#goalOutput").hidden = true; $("#goalLoading").hidden = false;
  $("#planBtn").disabled = true;
  try {
    const res = await fetch("/api/plan", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    renderPlan(data.metrics, data.plan);
  } catch (err) {
    $("#goalLoading").hidden = true; $("#goalEmpty").hidden = false;
    $("#goalEmpty").querySelector("p").textContent = `😥 規劃失敗：${err.message}`;
  } finally {
    $("#planBtn").disabled = false;
  }
});

function renderPlan(m, plan) {
  const metric = (label, value, unit = "", note = "") =>
    `<div class="metric"><div class="label">${label}</div><div class="value">${value}<span class="unit">${unit}</span></div><div class="note">${note}</div></div>`;
  const diffText = m.goal_type === "維持體重" ? "維持現狀" : `${m.goal_type} ${Math.abs(m.diff)} kg`;
  $("#metricsGrid").innerHTML =
    metric("BMI", m.bmi, "", m.bmi_category) +
    metric("基礎代謝 BMR", m.bmr, "大卡", "躺著不動也會消耗") +
    metric("每日總消耗 TDEE", m.tdee, "大卡", "含日常活動") +
    metric("建議每日攝取", m.daily_target, "大卡", diffText) +
    metric("每週目標", Math.abs(m.per_week), "kg", `${m.weeks} 週達成`);

  $("#planSummary").textContent = plan.summary || "";
  const warn = $("#planWarning");
  warn.hidden = !plan.warning; warn.textContent = plan.warning ? `⚠️ ${plan.warning}` : "";

  $("#planDiet").innerHTML = md(plan.diet || "");
  $("#planExercise").innerHTML = md(plan.exercise || "");
  $("#planSleep").innerHTML = md(plan.sleep || "");

  const rec = (plan.recommended_exercises || []).filter(id => EX_NAME[id]);
  $("#planRecommend").innerHTML = rec.length
    ? `<span class="muted small" style="width:100%">👉 推薦課程，點了直接跟教練練：</span>` +
      rec.map(id => `<button class="btn btn-ghost" data-ex="${id}">${EX_NAME[id]} →</button>`).join("")
    : "";
  $("#planRecommend").querySelectorAll("button").forEach(b =>
    b.addEventListener("click", () => { showTab("coach"); Coach.select(b.dataset.ex); }));

  $("#planSource").textContent = plan.source === "ai"
    ? "✨ 這份計畫由 AI 根據你的數據量身產生（僅供參考，有健康疑慮請諮詢專業人員）"
    : "📐 目前是「示範模式」，這份是用規則產生的基本建議；設定金鑰後會由 AI 量身規劃。";

  $("#goalLoading").hidden = true; $("#goalOutput").hidden = false;
}

/* ==========================================================
   功能三：運動課程（交給 coach.js）
   ========================================================== */
$("#exerciseList").innerHTML = Coach.EXERCISES.map(e => `
  <button class="exercise-item" data-id="${e.id}">
    <span class="icon">${e.icon}</span>
    <span><div class="name">${e.name}</div><div class="sub">${e.mode === "time" ? `${e.target} 秒` : `${e.target} 下`}・${e.desc}</div></span>
  </button>`).join("");
document.querySelectorAll(".exercise-item").forEach(b => b.addEventListener("click", () => Coach.select(b.dataset.id)));

Coach.init({
  svg: $("#coachSvg"), cue: $("#coachCue"), countdown: $("#countdown"),
  name: $("#exName"), desc: $("#exDesc"), muscles: $("#exMuscles"), tips: $("#exTips"),
  count: $("#exCount"), countLabel: $("#exCountLabel"),
  start: $("#startBtn"), reset: $("#resetBtn"), target: $("#targetInput"), targetUnit: $("#targetUnit"),
  speed: $("#speedSelect"), voice: $("#voiceToggle"),
});

$("#askCoachBtn").addEventListener("click", () => {
  const ex = Coach.current();
  showTab("chat");
  sendMessage(`我正在練「${ex.name}」，請告訴我做這個動作要注意什麼？一週做幾次、每次幾組比較好？`);
});

/* ───────── 啟動 ───────── */
welcome();
refreshStatus();

// 小技巧：網址加 #goal 或 #coach 可以直接打開那個分頁（上課示範很方便）
const hash = location.hash.replace("#", "");
if (["chat", "goal", "coach"].includes(hash)) showTab(hash);
if (hash === "goal" && location.search.includes("demo")) $("#goalForm").requestSubmit();
