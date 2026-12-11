/* ==========================================================
   coach.js ── 虛擬教練：用 SVG 畫一個小人，帶你做運動
   ----------------------------------------------------------
   這個檔案完全不需要 AI！它示範一件事：
   「動畫、計數、計時」這種有固定規則的事情，用程式寫就好，
   把 AI 留給真正需要「理解和思考」的地方（例如聊天、規劃）。

   想新增動作？在下面的 EXERCISES 加一筆就行（照著格式填姿勢角度）。
   角度規則：0 = 朝右、90 = 朝下、-90 = 朝上、180 = 朝左（螢幕座標）
   ========================================================== */

const Coach = (() => {
  // ── 身體各部位長度 ──
  const LEN = { torso: 70, upper: 32, fore: 30, thigh: 40, shin: 40, headR: 15, headOff: 24 };
  const GROUND = 250;
  const COLORS = { skin: "#f3c9a5", shirt: "#1fa37a", shorts: "#1e3a5f", hair: "#3b2a22", shoe: "#2b2b2b", far: 0.55 };

  const rad = d => (d * Math.PI) / 180;
  const step = (x, y, angle, len) => [x + len * Math.cos(rad(angle)), y + len * Math.sin(rad(angle))];
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = t => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t); // 慢進慢出，動作比較自然

  /* ─────────────────────────────────────────
     姿勢（Pose）格式：
     hip:[x,y]       骨盆位置
     torso: 角度     脊椎方向（從骨盆指向脖子）
     armL/armR:[上臂, 前臂]   legL/legR:[大腿, 小腿]
     ───────────────────────────────────────── */
  function lerpPose(a, b, t) {
    const out = {};
    for (const k of Object.keys(a)) {
      out[k] = Array.isArray(a[k]) ? a[k].map((v, i) => lerp(v, b[k][i], t)) : lerp(a[k], b[k], t);
    }
    return out;
  }

  // 依照關鍵影格（keyframes）算出某個時間點的姿勢
  function poseAt(ex, progress) {
    const kf = ex.keyframes;
    for (let i = 0; i < kf.length - 1; i++) {
      if (progress >= kf[i].t && progress <= kf[i + 1].t) {
        const local = (progress - kf[i].t) / (kf[i + 1].t - kf[i].t || 1);
        return lerpPose(ex.poses[kf[i].pose], ex.poses[kf[i + 1].pose], ease(local));
      }
    }
    return ex.poses[kf[kf.length - 1].pose];
  }

  // 把姿勢畫成 SVG
  function render(svg, pose, view) {
    const front = view === "front";
    const shDX = front ? 16 : 4, hipDX = front ? 8 : 3;
    const [hx, hy] = pose.hip;
    const [nx, ny] = step(hx, hy, pose.torso, LEN.torso);
    const [cx, cy] = step(nx, ny, pose.torso, LEN.headOff);

    const limb = (sx, sy, a1, l1, a2, l2) => {
      const [mx, my] = step(sx, sy, a1, l1);
      const [ex, ey] = step(mx, my, a2, l2);
      return { mx, my, ex, ey };
    };
    const armL = limb(nx - shDX, ny + 4, pose.armL[0], LEN.upper, pose.armL[1], LEN.fore);
    const armR = limb(nx + shDX, ny + 4, pose.armR[0], LEN.upper, pose.armR[1], LEN.fore);
    const legL = limb(hx - hipDX, hy, pose.legL[0], LEN.thigh, pose.legL[1], LEN.shin);
    const legR = limb(hx + hipDX, hy, pose.legR[0], LEN.thigh, pose.legR[1], LEN.shin);

    const line = (x1, y1, x2, y2, color, w, op = 1) =>
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" opacity="${op}"/>`;
    const limbSvg = (sx, sy, l, upperColor, lowerColor, w, op) =>
      line(sx, sy, l.mx, l.my, upperColor, w, op) + line(l.mx, l.my, l.ex, l.ey, lowerColor, w - 2, op);
    const shoe = (l, op = 1) => `<ellipse cx="${l.ex + 3}" cy="${l.ey + 2}" rx="8" ry="4.5" fill="${COLORS.shoe}" opacity="${op}"/>`;

    // 臉：側面看向右邊（脊椎方向 + 90°）；正面就畫兩顆眼睛
    let face;
    if (front) {
      face = `<circle cx="${cx - 5}" cy="${cy - 1}" r="1.8" fill="#333"/><circle cx="${cx + 5}" cy="${cy - 1}" r="1.8" fill="#333"/>
              <path d="M ${cx - 5} ${cy + 5} Q ${cx} ${cy + 10} ${cx + 5} ${cy + 5}" stroke="#333" stroke-width="1.6" fill="none" stroke-linecap="round"/>`;
    } else {
      const fd = pose.torso + 90;
      const [ex, ey] = step(cx, cy, fd - 25, 9);
      const [mx, my] = step(cx, cy, fd + 25, 9);
      face = `<circle cx="${ex}" cy="${ey}" r="1.8" fill="#333"/><circle cx="${mx}" cy="${my}" r="1.4" fill="#c66"/>`;
    }
    // 頭髮：在臉的反方向畫一個弧
    const hairA = front ? -90 : pose.torso - 90;
    const [hx1, hy1] = step(cx, cy, hairA - 70, LEN.headR);
    const [hx2, hy2] = step(cx, cy, hairA + 70, LEN.headR);
    const hair = `<path d="M ${hx1} ${hy1} A ${LEN.headR} ${LEN.headR} 0 0 ${front ? 1 : (hairA > 0 ? 0 : 1)} ${hx2} ${hy2}" fill="${COLORS.hair}"/>`;

    // 地板與影子
    const shadow = `<ellipse cx="${hx}" cy="${GROUND + 6}" rx="${front ? 60 : 90}" ry="7" fill="#000" opacity=".08"/>`;
    const ground = `<line x1="20" y1="${GROUND + 6}" x2="300" y2="${GROUND + 6}" stroke="#bfe0d0" stroke-width="2"/>`;

    // 畫的順序：遠側手腳（淡）→ 腿 → 身體 → 近側手 → 頭
    svg.innerHTML =
      ground + shadow +
      limbSvg(nx - shDX, ny + 4, armL, COLORS.shirt, COLORS.skin, 10, front ? 1 : COLORS.far) +
      limbSvg(hx - hipDX, hy, legL, COLORS.shorts, COLORS.skin, 12, front ? 1 : COLORS.far) + shoe(legL, front ? 1 : COLORS.far) +
      limbSvg(hx + hipDX, hy, legR, COLORS.shorts, COLORS.skin, 12, 1) + shoe(legR) +
      line(hx, hy, nx, ny, COLORS.shirt, 18) +
      limbSvg(nx + shDX, ny + 4, armR, COLORS.shirt, COLORS.skin, 10, 1) +
      `<circle cx="${cx}" cy="${cy}" r="${LEN.headR}" fill="${COLORS.skin}"/>` + hair + face;
  }

  /* ─────────────────────────────────────────
     動作資料庫
     ───────────────────────────────────────── */
  const stand = { hip: [150, 166], torso: -90, armL: [95, 95], armR: [85, 85], legL: [92, 90], legR: [88, 90] };
  const EXERCISES = [
    {
      id: "crunch", name: "捲腹", icon: "🧘", view: "side", mode: "reps", target: 10, cycleMs: 2400,
      desc: "躺著也能練的核心動作，新手最友善。",
      muscles: "腹直肌（腹部正面）、腹斜肌",
      poses: {
        down: { hip: [170, 236], torso: 180, armL: [-118, 128], armR: [-122, 122], legL: [-52, 72], legR: [-58, 68] },
        up:   { hip: [170, 236], torso: 143, armL: [-83, 163], armR: [-87, 157], legL: [-52, 72], legR: [-58, 68] },
      },
      keyframes: [{ t: 0, pose: "down" }, { t: 0.45, pose: "up" }, { t: 0.6, pose: "up" }, { t: 1, pose: "down" }],
      cues: [{ t: 0, text: "吐氣，慢慢捲起上半身" }, { t: 0.45, text: "停一下，感受腹部用力" }, { t: 0.6, text: "吸氣，慢慢躺回去" }],
      tips: ["下背貼地，膝蓋彎曲、腳掌踩穩", "用腹部把肩膀捲離地面，不用整個坐起來", "雙手輕放耳邊，不要拉扯脖子", "起來吐氣、躺下吸氣"],
    },
    {
      id: "squat", name: "深蹲", icon: "🦵", view: "side", mode: "reps", target: 12, cycleMs: 2600,
      desc: "動作之王，練腿也練臀。",
      muscles: "股四頭肌（大腿前側）、臀大肌、核心",
      poses: {
        up:   stand,
        down: { hip: [126, 202], torso: -62, armL: [2, 2], armR: [-2, -2], legL: [22, 112], legR: [18, 112] },
      },
      keyframes: [{ t: 0, pose: "up" }, { t: 0.45, pose: "down" }, { t: 0.55, pose: "down" }, { t: 1, pose: "up" }],
      cues: [{ t: 0, text: "屁股向後坐，像坐椅子" }, { t: 0.45, text: "大腿與地面平行，停住" }, { t: 0.55, text: "腳跟發力，站起來" }],
      tips: ["雙腳與肩同寬，腳尖微微朝外", "膝蓋方向跟腳尖一致，不要內夾", "背部打直，眼睛看前方", "下蹲吸氣、站起吐氣"],
    },
    {
      id: "pushup", name: "伏地挺身", icon: "💪", view: "side", mode: "reps", target: 8, cycleMs: 2600,
      desc: "上半身經典動作，做不到可先跪姿。",
      muscles: "胸大肌、三頭肌（手臂後側）、核心",
      poses: {
        up:   { hip: [150, 212], torso: -22, armL: [92, 92], armR: [88, 88], legL: [158, 158], legR: [158, 158] },
        down: { hip: [155, 229], torso: -9, armL: [152, 40], armR: [148, 44], legL: [171, 171], legR: [171, 171] },
      },
      keyframes: [{ t: 0, pose: "up" }, { t: 0.45, pose: "down" }, { t: 0.55, pose: "down" }, { t: 1, pose: "up" }],
      cues: [{ t: 0, text: "吸氣，身體一直線往下" }, { t: 0.45, text: "胸口快碰地，停住" }, { t: 0.55, text: "吐氣，推回起始位置" }],
      tips: ["雙手比肩略寬，放在胸口兩側", "從頭到腳保持一直線，不塌腰不翹臀", "手肘約 45 度向後，不要完全外開", "太難就改成膝蓋著地版本"],
    },
    {
      id: "jumping_jack", name: "開合跳", icon: "⭐", view: "front", mode: "reps", target: 20, cycleMs: 1100,
      desc: "快速暖身、燃脂的有氧動作。",
      muscles: "全身有氧、心肺、小腿與肩膀",
      poses: {
        close: { hip: [160, 160], torso: -90, armL: [100, 100], armR: [80, 80], legL: [95, 92], legR: [85, 88] },
        open:  { hip: [160, 150], torso: -90, armL: [-135, -125], armR: [-45, -55], legL: [115, 105], legR: [65, 75] },
      },
      keyframes: [{ t: 0, pose: "close" }, { t: 0.5, pose: "open" }, { t: 1, pose: "close" }],
      cues: [{ t: 0, text: "跳開，雙手舉高" }, { t: 0.5, text: "跳回，雙手放下" }],
      tips: ["膝蓋微彎，用前腳掌輕輕落地", "手臂打直，舉過頭頂", "保持呼吸節奏，不要憋氣", "初學者可以不跳，改成踏步開合"],
    },
    {
      id: "plank", name: "平板支撐", icon: "🪵", view: "side", mode: "time", target: 30, cycleMs: 3000,
      desc: "不用動，卻很累的核心耐力訓練。",
      muscles: "核心（腹橫肌）、肩膀、背部",
      poses: {
        hold:   { hip: [154, 227], torso: -11, armL: [92, 2], armR: [88, -2], legL: [169, 169], legR: [169, 169] },
        breath: { hip: [154, 225], torso: -12, armL: [92, 2], armR: [88, -2], legL: [169, 169], legR: [169, 169] },
      },
      keyframes: [{ t: 0, pose: "hold" }, { t: 0.5, pose: "breath" }, { t: 1, pose: "hold" }],
      cues: [{ t: 0, text: "身體一直線，肚子收緊，慢慢呼吸" }],
      tips: ["手肘在肩膀正下方", "屁股不要翹高、腰不要往下塌", "眼睛看地板，脖子放鬆", "撐不住時先休息，寧可短但姿勢正確"],
    },
    {
      id: "lunge", name: "弓箭步", icon: "🚶", view: "side", mode: "reps", target: 10, cycleMs: 2600,
      desc: "單腳訓練，改善平衡與腿臀線條。",
      muscles: "股四頭肌、臀大肌、腿後肌群",
      poses: {
        up:   { hip: [150, 166], torso: -90, armL: [122, 58], armR: [118, 62], legL: [92, 90], legR: [88, 90] },
        down: { hip: [140, 206], torso: -90, armL: [122, 58], armR: [118, 62], legL: [125, 178], legR: [0, 90] },
      },
      keyframes: [{ t: 0, pose: "up" }, { t: 0.45, pose: "down" }, { t: 0.55, pose: "down" }, { t: 1, pose: "up" }],
      cues: [{ t: 0, text: "一腳向前跨，身體往下沉" }, { t: 0.45, text: "前腳膝蓋 90 度，停住" }, { t: 0.55, text: "前腳推回，站直" }],
      tips: ["上半身保持直立，雙手放腰上", "前腳膝蓋不要超過腳尖", "後腳膝蓋輕輕靠近地面就好", "兩腳輪流做，各算一下"],
    },
  ];

  /* ─────────────────────────────────────────
     語音（用瀏覽器內建的朗讀功能）
     ───────────────────────────────────────── */
  let voiceOn = true;
  function speak(text) {
    if (!voiceOn || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-TW"; u.rate = 1.05;
    speechSynthesis.speak(u);
  }

  /* ─────────────────────────────────────────
     播放控制
     ───────────────────────────────────────── */
  const state = { ex: null, running: false, startAt: 0, paused: 0, reps: 0, seconds: 0, speed: 1, target: 10, raf: null, done: false };
  const el = {};

  function init(elements) {
    Object.assign(el, elements);
    voiceOn = el.voice.checked;
    el.voice.addEventListener("change", () => (voiceOn = el.voice.checked));
    el.speed.addEventListener("change", () => { state.speed = parseFloat(el.speed.value); });
    el.target.addEventListener("change", () => { state.target = parseInt(el.target.value) || 1; updateCounter(); });
    el.start.addEventListener("click", toggle);
    el.reset.addEventListener("click", () => select(state.ex.id));
    select(EXERCISES[0].id);
  }

  function select(id) {
    stop();
    state.ex = EXERCISES.find(e => e.id === id) || EXERCISES[0];
    state.reps = 0; state.seconds = 0; state.done = false; state.paused = 0;
    state.target = state.ex.target;
    el.target.value = state.ex.target;
    el.targetUnit.textContent = state.ex.mode === "time" ? "秒" : "下";
    el.name.textContent = `${state.ex.icon} ${state.ex.name}`;
    el.desc.textContent = state.ex.desc;
    el.muscles.textContent = state.ex.muscles;
    el.tips.innerHTML = state.ex.tips.map(t => `<li>${t}</li>`).join("");
    el.cue.textContent = "按「開始」，教練帶你做！";
    el.start.textContent = "▶ 開始";
    render(el.svg, state.ex.poses[state.ex.keyframes[0].pose], state.ex.view);
    updateCounter();
    document.querySelectorAll(".exercise-item").forEach(b => b.classList.toggle("active", b.dataset.id === id));
  }

  function updateCounter() {
    if (state.ex.mode === "time") {
      el.count.textContent = Math.max(0, state.target - state.seconds);
      el.countLabel.textContent = `秒（目標 ${state.target} 秒）`;
    } else {
      el.count.textContent = state.reps;
      el.countLabel.textContent = `/ ${state.target} 下`;
    }
  }

  function toggle() {
    if (state.done) { select(state.ex.id); }
    if (state.running) { pause(); } else { countdownThenStart(); }
  }

  function countdownThenStart() {
    if (state.paused > 0) { start(); return; }   // 暫停後繼續，不用倒數
    let n = 3;
    el.countdown.hidden = false; el.countdown.textContent = n;
    el.start.disabled = true;
    speak("準備，3，2，1，開始");
    const timer = setInterval(() => {
      n -= 1;
      if (n === 0) { clearInterval(timer); el.countdown.hidden = true; el.start.disabled = false; start(); }
      else el.countdown.textContent = n;
    }, 900);
  }

  function start() {
    state.running = true;
    state.startAt = performance.now() - state.paused;
    el.start.textContent = "⏸ 暫停";
    state.raf = requestAnimationFrame(frame);
  }

  function pause() {
    state.running = false;
    state.paused = performance.now() - state.startAt;
    cancelAnimationFrame(state.raf);
    el.start.textContent = "▶ 繼續";
    el.cue.textContent = "暫停中，休息一下";
  }

  function stop() {
    state.running = false;
    cancelAnimationFrame(state.raf);
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  }

  function frame(now) {
    if (!state.running) return;
    const ex = state.ex;
    const elapsed = now - state.startAt;
    const cycle = ex.cycleMs * state.speed;
    const progress = (elapsed % cycle) / cycle;

    render(el.svg, poseAt(ex, progress), ex.view);

    // 教練口令：看現在做到哪個階段
    const cue = [...ex.cues].reverse().find(c => progress >= c.t);
    if (cue) el.cue.textContent = cue.text;

    if (ex.mode === "time") {
      const sec = Math.floor(elapsed / 1000);
      if (sec !== state.seconds) {
        state.seconds = sec; updateCounter();
        const left = state.target - sec;
        if (left > 0 && left % 10 === 0) speak(`還有 ${left} 秒`);
        if (left === 3) speak("3，2，1");
      }
      if (sec >= state.target) return finish();
    } else {
      const reps = Math.floor(elapsed / cycle);
      if (reps !== state.reps) {
        state.reps = reps; updateCounter();
        speak(String(reps));
        el.count.parentElement.classList.remove("done-flash"); void el.count.offsetWidth;
        el.count.parentElement.classList.add("done-flash");
      }
      if (reps >= state.target) return finish();
    }
    state.raf = requestAnimationFrame(frame);
  }

  function finish() {
    stop();
    state.done = true;
    el.cue.textContent = "🎉 太棒了，完成！記得補充水分";
    el.start.textContent = "↺ 再做一組";
    setTimeout(() => speak("太棒了，完成！記得補充水分"), 200);
  }

  return { EXERCISES, init, select, current: () => state.ex };
})();
