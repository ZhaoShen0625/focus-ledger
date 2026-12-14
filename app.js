/* Focus Ledger UI. State lives in localStorage; logic is in core.js, maths in finance.js, SQL in sqlmini.js. */
(function () {
  "use strict";
  const KEY = "focus-ledger-v1", TKEY = "focus-ledger-timer";
  const C = self.CONTENT, DB = self.PRACTICE_DB;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: keep going in memory */ } },
  };
  let state = Core.migrate(store.get(KEY));
  let timer = Object.assign({ mode: "focus", running: false, endAt: null, remaining: null, startedAt: null, planned: null,
                              topic: C.topics[0], distractions: 0, hiddenAt: null }, store.get(TKEY) || {});
  const counts = { sql: C.sql.length, lessons: C.lessons.length };
  const main = $("#main");

  function save() { store.set(KEY, state); renderRail(); }
  function saveTimer() { store.set(TKEY, timer); }
  let toastT;
  function toast(msg, ms = 2600) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms); }
  function xpToast(n, what) { if (n > 0) toast(`+${n} XP · ${what}`); }
  const today = () => Core.dayKey(Date.now());
  const minutesToday = () => state.sessions.filter((s) => Core.dayKey(s.start) === today()).reduce((a, s) => a + s.minutes, 0);

  // ------------------------------------------------------------ routing
  let cardKey = null;
  document.addEventListener("keydown", (e) => cardKey && cardKey(e));
  function route() {
    cardKey = null;
    const [view, a, b] = (location.hash.slice(1) || "focus").split("/");
    $$(".nav").forEach((n) => n.setAttribute("aria-current", n.dataset.view === view ? "page" : "false"));
    const views = { focus: viewFocus, learn: viewLearn, practice: viewPractice, cards: viewCards, progress: viewProgress };
    (views[view] || viewFocus)(a, b);
    main.focus({ preventScroll: true });
  }
  $$(".nav").forEach((n) => n.addEventListener("click", () => { location.hash = n.dataset.view; }));
  window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

  function renderRail() {
    const xp = Core.xpTotal(state), lv = Core.level(xp);
    $("#railLevel").innerHTML = `<b>${esc(lv.title)}</b><span class="num">${xp} XP${lv.next ? ` · 距 ${esc(lv.next)} 还差 ${lv.toNext}` : ""}</span><div class="bar"><i style="width:${Math.round(lv.progress * 100)}%"></i></div>`;
  }

  // ------------------------------------------------------------ focus timer
  const MODES = { focus: "专注", short: "短休息", long: "长休息" };
  const modeMinutes = (m) => state.settings[m === "focus" ? "focus" : m === "short" ? "short" : "long"];
  function secondsLeft() {
    if (timer.running) return Core.remaining(timer.endAt, Date.now());
    if (timer.remaining != null) return timer.remaining;
    return modeMinutes(timer.mode) * 60;
  }

  function viewFocus() {
    const todayTasks = state.tasks.filter((t) => t.day === today() || !t.done);
    main.innerHTML = `
      <h1>专注</h1>
      <p class="lede">选一个主题，开始一个番茄钟。专注时切走页面会被记下来；完成后按分钟计 XP。快捷键：空格 开始/暂停。</p>
      <div class="focus-grid">
        <section class="panel dial-wrap" aria-label="计时器">
          <div class="row mode-row" role="group" aria-label="模式">
            ${Object.entries(MODES).map(([k, v]) => `<button class="chip" data-mode="${k}" aria-pressed="${timer.mode === k}">${v} ${modeMinutes(k)}′</button>`).join("")}
          </div>
          <div class="dial ${timer.mode === "focus" ? "" : "break"}" id="dial">
            <svg viewBox="0 0 200 200" aria-hidden="true">${Array.from({ length: 60 }, (_, i) => {
              const a = (i / 60) * 2 * Math.PI - Math.PI / 2, long = i % 5 === 0, r1 = long ? 80 : 84, r2 = 92;
              return `<line class="tick" data-i="${i}" x1="${100 + r1 * Math.cos(a)}" y1="${100 + r1 * Math.sin(a)}" x2="${100 + r2 * Math.cos(a)}" y2="${100 + r2 * Math.sin(a)}"/>`;
            }).join("")}</svg>
            <div class="dial-center"><div class="clock" id="clock" aria-live="off">00:00</div><div class="dial-label" id="dialLabel"></div></div>
          </div>
          <label class="row small">主题
            <select id="topic">${C.topics.map((t) => `<option ${t === timer.topic ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
          </label>
          <div class="row controls">
            <button class="btn amber" id="startBtn"></button>
            <button class="btn ghost" id="resetBtn">重置</button>
            <button class="btn ghost" id="finishBtn" title="提前结束，按实际分钟记录">提前结束</button>
          </div>
        </section>
        <div class="stack">
          <section class="panel goal" aria-label="今日目标">
            <div id="goalRing"></div>
            <div><h2>今日目标</h2><div class="stat-line" id="todayStats"></div></div>
          </section>
          <section class="panel">
            <h2>今天要做</h2>
            <form class="row" id="taskForm"><input type="text" id="taskIn" placeholder="例如：SQL 第 8 题 / 投 Euronext" style="flex:1" aria-label="新任务"><button class="btn">添加</button></form>
            <ul class="tasks" id="tasks">${todayTasks.map(taskLi).join("") || `<li class="muted small">还没有任务。写下今天最重要的 1–3 件事。</li>`}</ul>
          </section>
          <section class="panel">
            <h2>最近记录</h2>
            <ul class="log">${state.sessions.slice(-6).reverse().map((s) => `<li><span>${esc(s.topic)}${s.completed ? "" : " <span class='muted'>(提前结束)</span>"}</span><span class="num muted">${new Date(s.start).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} ${new Date(s.start).toTimeString().slice(0, 5)} · ${s.minutes} 分钟${s.distractions ? ` · 离开 ${s.distractions} 次` : ""}</span></li>`).join("") || `<li class="muted">完成第一个番茄后，这里会出现记录。</li>`}</ul>
          </section>
        </div>
      </div>`;
    $$("[data-mode]").forEach((b) => b.addEventListener("click", () => {
      if (timer.running && !confirm("计时进行中，确定切换模式吗？当前这次不会被记录。")) return;
      Object.assign(timer, { mode: b.dataset.mode, running: false, remaining: null, endAt: null, distractions: 0 }); saveTimer(); viewFocus();
    }));
    $("#topic").addEventListener("change", (e) => { timer.topic = e.target.value; saveTimer(); });
    $("#startBtn").addEventListener("click", toggleTimer);
    $("#resetBtn").addEventListener("click", () => { Object.assign(timer, { running: false, remaining: null, endAt: null, distractions: 0 }); saveTimer(); tick(); });
    $("#finishBtn").addEventListener("click", finishEarly);
    $("#taskForm").addEventListener("submit", (e) => {
      e.preventDefault(); const v = $("#taskIn").value.trim(); if (!v) return;
      state.tasks.push({ id: Date.now(), text: v, done: false, day: today() }); save(); viewFocus(); $("#taskIn").focus();
    });
    $("#tasks").addEventListener("click", (e) => {
      const li = e.target.closest("li[data-id]"); if (!li) return; const t = state.tasks.find((x) => x.id === +li.dataset.id);
      if (e.target.matches("button")) { state.tasks = state.tasks.filter((x) => x !== t); save(); viewFocus(); return; }
      if (e.target.matches("input")) { t.done = e.target.checked; if (t.done) { t.day = today(); xpToast(Core.XP.task, "完成任务"); } save(); viewFocus(); }
    });
    renderToday(); tick();
  }
  function taskLi(t) {
    const old = t.day !== today() && !t.done;
    return `<li data-id="${t.id}" class="${t.done ? "done" : ""}"><input type="checkbox" ${t.done ? "checked" : ""} aria-label="完成"><span>${esc(t.text)}${old ? ` <span class="muted small">（从 ${t.day.slice(5)} 顺延）</span>` : ""}</span><button aria-label="删除">✕</button></li>`;
  }
  function renderToday() {
    const el = $("#goalRing"); if (!el) return;
    const m = minutesToday(), g = state.settings.dailyGoal, f = Math.min(m / g, 1), r = 40, c = 2 * Math.PI * r;
    el.innerHTML = `<svg viewBox="0 0 96 96" aria-label="今日完成 ${Math.round(f * 100)}%"><circle cx="48" cy="48" r="${r}" fill="none" stroke="#dde4ea" stroke-width="9"/><circle cx="48" cy="48" r="${r}" fill="none" stroke="${f >= 1 ? "#3fb68b" : "#f0b429"}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c * f} ${c}" transform="rotate(-90 48 48)"/><text x="48" y="53" text-anchor="middle" font-size="17" font-weight="700" fill="#142033">${Math.round(f * 100)}%</text></svg>`;
    const done = state.sessions.filter((s) => Core.dayKey(s.start) === today() && s.completed).length;
    $("#todayStats").innerHTML = `<div><b>${m}/${g}</b><span>分钟</span></div><div><b>${done}</b><span>个番茄</span></div><div><b>${Core.streak(state.sessions, Date.now())}</b><span>天连续</span></div>`;
  }

  function toggleTimer() {
    if (timer.running) {
      timer.remaining = Core.remaining(timer.endAt, Date.now()); timer.running = false;
    } else {
      const secs = timer.remaining != null ? timer.remaining : modeMinutes(timer.mode) * 60;
      if (timer.remaining == null) { timer.startedAt = Date.now(); timer.planned = modeMinutes(timer.mode); timer.distractions = 0; }
      timer.endAt = Date.now() + secs * 1000; timer.running = true; timer.remaining = null;
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      unlockAudio();
    }
    saveTimer(); tick();
  }
  function logSession(minutes, completed) {
    state.sessions.push({ start: timer.startedAt || Date.now() - minutes * 60000, end: Date.now(), minutes, topic: timer.topic, completed, distractions: timer.distractions || 0 });
    save();
  }
  function finishEarly() {
    if (timer.mode !== "focus" || (!timer.running && timer.remaining == null)) { toast("只有进行中的专注可以提前结束"); return; }
    const left = secondsLeft(), mins = Math.floor((timer.planned * 60 - left) / 60);
    if (mins >= 1) { logSession(mins, false); xpToast(mins * Core.XP.focusMinute, `专注 ${mins} 分钟`); } else toast("不足 1 分钟，没有记录");
    Object.assign(timer, { running: false, remaining: null, endAt: null, distractions: 0 }); saveTimer();
    if ($("#dial")) viewFocus();
  }
  function complete() {
    const wasFocus = timer.mode === "focus";
    if (wasFocus) {
      logSession(timer.planned, true);
      const n = state.sessions.filter((s) => Core.dayKey(s.start) === today() && s.completed).length;
      timer.mode = Core.nextMode("focus", n);
      toast(`专注完成 +${timer.planned * Core.XP.focusMinute} XP。休息一下：${MODES[timer.mode]} ${modeMinutes(timer.mode)} 分钟`, 5000);
      notify("专注完成", `${timer.planned} 分钟 ${timer.topic}。起来走走吧。`);
    } else {
      timer.mode = "focus"; toast("休息结束，准备下一个番茄", 4000); notify("休息结束", "回到桌前，开始下一个番茄。");
    }
    chime();
    Object.assign(timer, { running: false, remaining: null, endAt: null, distractions: 0 }); saveTimer();
    if ($("#dial")) viewFocus();
  }
  function tick() {
    const left = secondsLeft();
    if (timer.running && left <= 0) { complete(); return; }
    document.title = timer.running ? `${Core.fmt(left)} · ${MODES[timer.mode]} — Focus Ledger` : "Focus Ledger";
    const clock = $("#clock"); if (!clock) return;
    clock.textContent = Core.fmt(left);
    const total = (timer.running || timer.remaining != null ? (timer.mode === "focus" ? timer.planned : modeMinutes(timer.mode)) : modeMinutes(timer.mode)) * 60;
    const lit = Math.round((1 - left / (total || 1)) * 60);
    $$(".tick").forEach((t) => t.classList.toggle("on", +t.dataset.i < lit));
    $("#dialLabel").textContent = timer.running ? `${MODES[timer.mode]}中 · ${timer.topic}${timer.distractions ? ` · 离开 ${timer.distractions} 次` : ""}` : timer.remaining != null ? "已暂停" : `${MODES[timer.mode]} · 准备好了就开始`;
    $("#startBtn").textContent = timer.running ? "暂停" : timer.remaining != null ? "继续" : "开始";
  }
  setInterval(tick, 250);
  document.addEventListener("visibilitychange", () => {
    if (!timer.running || timer.mode !== "focus") return;
    if (document.hidden) { timer.distractions = (timer.distractions || 0) + 1; timer.hiddenAt = Date.now(); saveTimer(); }
    else if (timer.hiddenAt) { const s = Math.round((Date.now() - timer.hiddenAt) / 1000); timer.hiddenAt = null; saveTimer(); if (s >= 3) toast(`你离开了 ${s} 秒。回来就好，继续。`); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.target.closest("input, textarea, select, button") && $("#dial")) { e.preventDefault(); toggleTimer(); }
  });
  let actx;
  function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) { /* no audio */ } }
  function chime() {
    if (!state.settings.sound || !actx) return;
    [0, 0.22, 0.44].forEach((t, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = [660, 880, 990][i]; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, actx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.2, actx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.35); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.4);
    });
  }
  function notify(title, body) { try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification(title, { body, icon: "icon.svg" }); } catch (e) { /* ignore */ } }

  // ------------------------------------------------------------ learn
  function viewLearn(id) {
    if (id) return viewLesson(id);
    const done = Object.values(state.lessons).filter((l) => l.done).length;
    main.innerHTML = `<h1>学习</h1><p class="lede">每节课 7–12 分钟：先用一句话抓住直觉，再拖动滑块亲手看结果，最后学会面试时怎么用英文说出来。已学完 ${done}/${C.lessons.length}。</p>` +
      C.tracks.map((t) => `<section class="track"><div class="track-head"><h2>${esc(t.name)}</h2><span class="muted small">${esc(t.blurb)}</span></div><div class="lesson-list">${
        C.lessons.filter((l) => l.track === t.id).map((l) => `<button class="lesson-btn ${state.lessons[l.id] && state.lessons[l.id].done ? "done" : ""}" data-id="${l.id}"><b>${esc(l.title)}</b><span class="en">${esc(l.en)}</span><span class="meta"><span>${l.minutes} 分钟 · 交互图</span><span>${state.lessons[l.id] && state.lessons[l.id].done ? "✓ 已学完" : `+${Core.XP.lesson} XP`}</span></span></button>`).join("")
      }</div></section>`).join("");
    $$(".lesson-btn").forEach((b) => b.addEventListener("click", () => { location.hash = `learn/${b.dataset.id}`; }));
  }

  function viewLesson(id) {
    const L = C.lessons.find((l) => l.id === id); if (!L) { location.hash = "learn"; return; }
    const rec = state.lessons[id] || (state.lessons[id] = { done: false, quiz: {} });
    const W = WIDGETS[L.widget];
    main.innerHTML = `
      <button class="back" id="back">← 全部课程</button>
      <h1>${esc(L.title)} <span class="muted" style="font-size:18px;font-weight:400">${esc(L.en)}</span></h1>
      <p class="hook">${esc(L.hook)}</p>
      <div class="lesson-body">
        <div class="prose prose-top">
          ${L.sections.map((s) => `<h3>${esc(s.h)}</h3><p>${s.body}</p>`).join("")}
        </div>
        <section class="panel widget" aria-label="交互图"><h2>${esc(W.title)}</h2><div id="widget"></div></section>
        <div class="prose prose-bottom">
          <div class="say" style="margin-top:4px"><h3>面试时这样说</h3><p lang="en">${esc(L.interview)}</p><button class="btn ghost small" id="copySay" style="color:#fff;border-color:#4a5d78">复制这句</button></div>
          <h3>常见陷阱</h3><ul class="pitfalls">${L.pitfalls.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
          <h3>小测</h3><div id="quiz"></div>
          <div class="row" style="margin-top:20px"><button class="btn" id="doneBtn" ${rec.done ? "disabled" : ""}>${rec.done ? "✓ 已学完" : `学完了 +${Core.XP.lesson} XP`}</button><span class="muted small">学完本课会记录在进度里。</span></div>
        </div>
      </div>`;
    $("#back").addEventListener("click", () => { location.hash = "learn"; });
    $("#copySay").addEventListener("click", () => { navigator.clipboard && navigator.clipboard.writeText(L.interview).then(() => toast("已复制"), () => toast("复制失败，请手动选中")); });
    $("#doneBtn").addEventListener("click", () => { rec.done = true; save(); xpToast(Core.XP.lesson, "学完一课"); viewLesson(id); });
    W.mount($("#widget"));
    renderQuiz($("#quiz"), L, rec);
  }

  function renderQuiz(el, L, rec) {
    el.innerHTML = L.quiz.map((q, qi) => {
      const ans = rec.quiz[qi];
      return `<div data-q="${qi}"><div class="quiz-q">${qi + 1}. ${esc(q.q)}</div><div class="opts">${q.options.map((o, oi) =>
        `<button class="opt ${ans != null && oi === q.answer ? "right" : ""}" data-o="${oi}" ${ans != null ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div>
        ${ans != null ? `<div class="why ${ans ? "" : "bad"}">${ans ? "答对了。" : "这次没答对。"}${esc(q.why)}</div>` : ""}</div>`;
    }).join("");
    el.onclick = (e) => {
      const b = e.target.closest(".opt"); if (!b || b.disabled) return;
      const qi = +b.closest("[data-q]").dataset.q, q = L.quiz[qi], ok = +b.dataset.o === q.answer;
      rec.quiz[qi] = ok; save();
      if (ok) xpToast(Core.XP.quizCorrect, "答对一题");
      renderQuiz(el, L, rec);
      if (!ok) { const btn = el.querySelector(`[data-q="${qi}"] [data-o="${b.dataset.o}"]`); btn && btn.classList.add("wrong"); }
    };
  }

  // slider helper for widgets
  function sliders(el, defs, draw) {
    el.innerHTML = defs.map((d) => `<div class="ctrl"><label for="w_${d.id}">${esc(d.label)}</label><input type="range" id="w_${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.value}"><output id="o_${d.id}"></output></div>`).join("") + `<div id="wout"></div>`;
    const read = () => Object.fromEntries(defs.map((d) => [d.id, +$(`#w_${d.id}`, el).value]));
    const update = () => { const v = read(); defs.forEach((d) => { $(`#o_${d.id}`, el).textContent = d.fmt(v[d.id]); }); $("#wout", el).innerHTML = draw(v); };
    defs.forEach((d) => $(`#w_${d.id}`, el).addEventListener("input", update));
    update();
    return update;
  }
  const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
  const gbp = (v) => `£${Math.round(v).toLocaleString("en-GB")}`;
  const readouts = (items) => `<div class="readouts">${items.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>`;
  const legend = (items) => `<div class="legend">${items.map(([c, t, dash]) => `<span><i style="background:${dash ? `repeating-linear-gradient(90deg,${c} 0 4px,transparent 4px 7px)` : c}"></i>${esc(t)}</span>`).join("")}</div>`;
  const INK = "#142033", AMB = "#f0b429", MINT = "#3fb68b", RED = "#c9483c", BLUE = "#2b6cb0", GREY = "#9aa8b8";

  // simulated daily returns with a volatility shock, shared by the EWMA lesson
  const SHOCK = (() => { const z = Fin.normals(300, 21); return z.map((e, i) => e * (i >= 120 && i < 150 ? 0.028 : 0.009)); })();

  const WIDGETS = {
    ewma: { title: "EWMA 波动率对冲击的反应", mount(el) {
      sliders(el, [{ id: "lam", label: "λ (lambda)", min: 0.8, max: 0.99, step: 0.01, value: 0.94, fmt: (v) => v.toFixed(2) }], (v) => {
        const vol = Fin.ewmaVol(SHOCK, v.lam, 0.009 * 0.009).map((s) => s * Math.sqrt(252));
        const truth = SHOCK.map((_, i) => (i >= 120 && i < 150 ? 0.028 : 0.009) * Math.sqrt(252));
        const half = Math.log(0.5) / Math.log(v.lam);
        return Charts.plot({ x: [0, 300], y: [0, 0.6], yFmt: (t) => pct(t, 0), xLabel: "天", label: "EWMA volatility",
          rects: SHOCK.map((r, i) => ({ x0: i, x1: i + 0.8, y0: 0, y1: Math.abs(r) * Math.sqrt(252) / 4, color: GREY, opacity: 0.5 })),
          lines: [{ pts: truth.map((t, i) => [i, t]), color: INK, width: 1.5, dash: "5 4" }, { pts: vol.map((t, i) => [i, t]), color: AMB, width: 2.5 }] }) +
          legend([[AMB, "EWMA 估计（年化）"], [INK, "真实波动率", true], [GREY, "每日 |收益|（缩小显示）"]]) +
          readouts([["权重减半需要", `${half.toFixed(1)} 天`], ["冲击后第 5 天估计", pct(vol[125], 0)], ["冲击结束 20 天后", pct(vol[170], 0)]]);
      });
    } },

    var: { title: "收益分布与 99% VaR", mount(el) {
      const normal = Fin.normals(2000, 5).map((z) => 0.0004 + 0.01 * z);
      const fat = Fin.studentT(2000, 3, 9).map((z) => 0.0004 + 0.01 * z);
      el.innerHTML = `<div class="row" role="group" aria-label="分布"><button class="chip" data-d="normal" aria-pressed="true">正态</button><button class="chip" data-d="fat" aria-pressed="false">厚尾 (Student-t, 3 自由度)</button></div><div id="vs"></div>`;
      let dist = "normal";
      const draw = (v) => {
        const r = dist === "normal" ? normal : fat, h = Fin.historicalVaR(r, v.conf), n = Fin.normalVaR(r, v.conf);
        const bins = 60, lo = -0.06, hi = 0.06, w = (hi - lo) / bins, cnt = Array(bins).fill(0);
        r.forEach((x) => { const k = Math.floor((Math.min(Math.max(x, lo), hi - 1e-9) - lo) / w); cnt[k]++; });
        const ymax = Math.max(...cnt) * 1.1;
        return Charts.plot({ x: [lo, hi], y: [0, ymax], xFmt: (t) => pct(t, 0), yTickVals: [], pad: { l: 14 }, label: "return histogram",
          rects: cnt.map((c, k) => ({ x0: lo + k * w, x1: lo + (k + 1) * w - w * 0.12, y0: 0, y1: c, color: lo + (k + 1) * w <= -h.var ? RED : "#b8c4d2" })),
          vlines: [{ x: -h.var, color: RED, label: "历史 VaR", anchor: "end" }, { x: -n.var, color: BLUE, dash: "5 4", label: "正态 VaR", dy: 16, anchor: "end" }, { x: -h.es, color: INK, label: "ES", dy: 32, anchor: "end" }] }) +
          legend([[RED, "超过 VaR 的尾部"], [BLUE, "正态假设下的 VaR", true]]) +
          readouts([["历史 VaR（£1m 组合）", gbp(h.var * 1e6)], ["正态 VaR", gbp(n.var * 1e6)], ["历史 ES", gbp(h.es * 1e6)], ["正态低估", pct(1 - n.var / h.var, 0)]]);
      };
      const upd = sliders($("#vs", el), [{ id: "conf", label: "置信水平", min: 0.9, max: 0.995, step: 0.005, value: 0.99, fmt: (v) => pct(v, 1) }], draw);
      $$("[data-d]", el).forEach((b) => b.addEventListener("click", () => { dist = b.dataset.d; $$("[data-d]", el).forEach((x) => x.setAttribute("aria-pressed", x === b)); upd(); }));
    } },

    kupiec: { title: "例外次数与 Kupiec 检验", mount(el) {
      sliders(el, [
        { id: "n", label: "回测天数", min: 250, max: 1000, step: 50, value: 250, fmt: (v) => `${v} 天` },
        { id: "x", label: "例外次数", min: 0, max: 25, step: 1, value: 6, fmt: (v) => `${v} 次` },
      ], (v) => {
        const k = Fin.kupiec(v.n, v.x, 0.99), zone = v.n === 250 ? Fin.baselZone(v.x) : null;
        const pts = []; for (let x = 0; x <= 25; x++) pts.push([x, Fin.kupiec(v.n, x, 0.99).p]);
        const zc = { green: MINT, amber: AMB, red: RED };
        return Charts.plot({ x: [0, 25], y: [0, 1], yFmt: (t) => t.toFixed(1), xLabel: "例外次数", label: "Kupiec p-value",
          lines: [{ pts, color: INK, width: 2 }], hlines: [{ y: 0.05, color: RED, dash: "5 4", label: "p = 0.05" }],
          vlines: [{ x: k.expected, color: GREY, dash: "3 3", label: "期望", dy: 0 }], dots: [{ x: v.x, y: k.p, r: 6, color: k.p < 0.05 ? RED : MINT, stroke: "#fff" }] }) +
          readouts([["期望例外", k.expected.toFixed(1)], ["LR 统计量", k.lr.toFixed(2)], ["p 值", k.p.toFixed(3)], ["结论", k.p < 0.05 ? "拒绝模型" : "不能拒绝"]]) +
          (zone ? `<p class="small" style="margin-top:10px">巴塞尔红绿灯（250 天）：<b style="color:${zc[zone]}">${{ green: "绿灯", amber: "黄灯", red: "红灯" }[zone]}</b></p>` : `<p class="small muted" style="margin-top:10px">巴塞尔红绿灯只针对 250 天定义。</p>`);
      });
    } },

    bs: { title: "期权价值随标的价格变化", mount(el) {
      sliders(el, [
        { id: "S", label: "标的价格 S", min: 60, max: 140, step: 1, value: 100, fmt: (v) => v.toFixed(0) },
        { id: "K", label: "行权价 K", min: 80, max: 120, step: 1, value: 100, fmt: (v) => v.toFixed(0) },
        { id: "vol", label: "波动率 σ", min: 0.05, max: 0.8, step: 0.01, value: 0.2, fmt: (v) => pct(v, 0) },
        { id: "T", label: "到期（年）", min: 0.02, max: 2, step: 0.02, value: 1, fmt: (v) => v < 0.1 ? `${Math.round(v * 365)} 天` : `${v.toFixed(2)} 年` },
        { id: "r", label: "利率 r", min: 0, max: 0.1, step: 0.005, value: 0.04, fmt: (v) => pct(v, 1) },
      ], (v) => {
        const b = Fin.bs(v.S, v.K, v.T, v.r, v.vol), curve = [], pay = [], gam = [];
        for (let s = 50; s <= 150; s += 1) { const x = Fin.bs(s, v.K, v.T, v.r, v.vol); curve.push([s, x.call]); pay.push([s, Math.max(s - v.K, 0)]); gam.push([s, x.gamma]); }
        const gmax = Math.max(...gam.map((g) => g[1])) * 1.15;
        return Charts.plot({ x: [50, 150], y: [0, 55], xLabel: "标的价格", label: "call value", h: 220,
          lines: [{ pts: pay, color: GREY, dash: "5 4", width: 1.5 }, { pts: curve, color: INK, width: 2.5 }], dots: [{ x: v.S, y: b.call, r: 6, color: AMB, stroke: INK }],
          vlines: [{ x: v.K, color: GREY, dash: "2 3", label: "K" }] }) +
          legend([[INK, "看涨期权价值"], [GREY, "到期收益", true]]) +
          Charts.plot({ x: [50, 150], y: [0, gmax], yTickVals: [], h: 110, pad: { l: 14, t: 8 }, label: "gamma", lines: [{ pts: gam, color: AMB, width: 2 }], vlines: [{ x: v.S, color: INK, width: 1 }] }) +
          legend([[AMB, "Gamma（平值附近最高）"]]) +
          readouts([["看涨 Call", b.call.toFixed(2)], ["看跌 Put", b.put.toFixed(2)], ["Delta", b.deltaCall.toFixed(3)], ["Gamma", b.gamma.toFixed(4)], ["Vega / 1 vol pt", b.vega.toFixed(3)], ["Theta / 天", b.thetaCall.toFixed(3)]]);
      });
    } },

    mc: { title: "蒙特卡洛估计向精确解收敛", mount(el) {
      const NS = [100, 300, 1000, 3000, 10000, 30000, 100000];
      const exact = Fin.bs(100, 100, 1, 0.05, 0.2).call;
      const all = NS.map((n) => Object.assign({ n }, Fin.mcCall(100, 100, 1, 0.05, 0.2, n, 17)));
      sliders(el, [{ id: "k", label: "模拟路径数", min: 0, max: NS.length - 1, step: 1, value: 2, fmt: (v) => NS[v].toLocaleString("en-GB") }], (v) => {
        const cur = all[v.k];
        return Charts.plot({ x: [-0.5, NS.length - 0.5], y: [6, 15], xTickVals: NS.map((_, i) => i), xFmt: (i) => (NS[i] >= 1000 ? `${NS[i] / 1000}k` : NS[i]), label: "monte carlo convergence",
          hlines: [{ y: exact, color: INK, dash: "5 4", label: `Black-Scholes ${exact.toFixed(2)}` }],
          errbars: all.map((a, i) => ({ x: i, lo: a.price - 1.96 * a.se, hi: a.price + 1.96 * a.se, color: i === v.k ? AMB : GREY })),
          dots: all.map((a, i) => ({ x: i, y: a.price, r: i === v.k ? 6 : 4, color: i === v.k ? AMB : GREY, stroke: i === v.k ? INK : null })) }) +
          legend([[AMB, "当前估计与 95% 置信区间"], [INK, "精确解", true]]) +
          readouts([["估计价格", cur.price.toFixed(3)], ["标准误", cur.se.toFixed(3)], ["95% 区间", `±${(1.96 * cur.se).toFixed(2)}`], ["与精确解差", (cur.price - exact).toFixed(3)]]);
      });
    } },

    ecl: { title: "同一笔贷款，不同阶段的准备金", mount(el) {
      el.innerHTML = `<div class="row" role="group" aria-label="阶段">${[1, 2, 3].map((s) => `<button class="chip" data-s="${s}" aria-pressed="${s === 1}">Stage ${s}</button>`).join("")}</div><div id="es"></div>`;
      let stage = 1;
      const upd = sliders($("#es", el), [
        { id: "pd", label: "12 个月 PD", min: 0.002, max: 0.2, step: 0.002, value: 0.02, fmt: (v) => pct(v, 1) },
        { id: "lgd", label: "LGD", min: 0.1, max: 0.9, step: 0.05, value: 0.45, fmt: (v) => pct(v, 0) },
        { id: "ead", label: "EAD", min: 10000, max: 1000000, step: 10000, value: 500000, fmt: gbp },
        { id: "yrs", label: "剩余年限", min: 1, max: 10, step: 1, value: 5, fmt: (v) => `${v} 年` },
      ], (v) => {
        const st = [1, 2, 3].map((s) => Fin.ecl(v.pd, v.lgd, v.ead, s, v.yrs)), ymax = Math.max(...st.map((x) => x.ecl)) * 1.25 || 1;
        return Charts.plot({ x: [0, 3], y: [0, ymax], xTickVals: [0.5, 1.5, 2.5], xFmt: (t) => `Stage ${Math.round(t + 0.5)}`, yFmt: (t) => `£${Math.round(t / 1000)}k`, label: "ECL by stage",
          rects: st.map((x, i) => ({ x0: i + 0.18, x1: i + 0.82, y0: 0, y1: x.ecl, color: i + 1 === stage ? AMB : "#b8c4d2", rx: 3, text: gbp(x.ecl) })) }) +
          readouts([["当前阶段 PD", pct(st[stage - 1].pd, 1)], ["当前 ECL", gbp(st[stage - 1].ecl)], ["存续期 PD", pct(st[0].lifetimePD, 1)], ["Stage 1→2 跳升", `${(st[1].ecl / st[0].ecl).toFixed(1)} 倍`]]);
      });
      $$("[data-s]", el).forEach((b) => b.addEventListener("click", () => { stage = +b.dataset.s; $$("[data-s]", el).forEach((x) => x.setAttribute("aria-pressed", x === b)); upd(); }));
    } },

    bond: { title: "价格-收益率曲线与久期切线", mount(el) {
      sliders(el, [
        { id: "c", label: "票息率", min: 0, max: 0.1, step: 0.005, value: 0.05, fmt: (v) => pct(v, 1) },
        { id: "m", label: "期限", min: 1, max: 30, step: 1, value: 10, fmt: (v) => `${v} 年` },
        { id: "y", label: "到期收益率", min: 0.005, max: 0.1, step: 0.0025, value: 0.05, fmt: (v) => pct(v, 2) },
      ], (v) => {
        const b = Fin.bond(100, v.c, v.m, v.y), curve = [], tan = [];
        for (let y = 0.005; y <= 0.12; y += 0.0025) { curve.push([y, Fin.bond(100, v.c, v.m, y).price]); tan.push([y, b.price * (1 - b.modified * (y - v.y))]); }
        const up = Fin.bond(100, v.c, v.m, v.y + 0.01).price, estD = b.price * (1 - b.modified * 0.01), estDC = b.price * (1 - b.modified * 0.01 + 0.5 * b.convexity * 0.0001);
        const ys = curve.map((p) => p[1]);
        return Charts.plot({ x: [0.005, 0.12], y: [Math.max(0, Math.min(...ys) - 5), Math.max(...ys) + 5], xFmt: (t) => pct(t, 0), xLabel: "收益率", label: "price-yield curve",
          lines: [{ pts: curve, color: INK, width: 2.5 }, { pts: tan, color: AMB, width: 2, dash: "6 4" }], dots: [{ x: v.y, y: b.price, r: 6, color: AMB, stroke: INK }] }) +
          legend([[INK, "真实价格"], [AMB, "久期切线（线性近似）", true]]) +
          readouts([["价格", b.price.toFixed(2)], ["Macaulay 久期", b.macaulay.toFixed(2)], ["修正久期", b.modified.toFixed(2)], ["凸性", b.convexity.toFixed(1)]]) +
          `<p class="small" style="margin-top:10px">收益率 +1%：真实价格 <b class="num">${up.toFixed(2)}</b>，只用久期估计 <b class="num">${estD.toFixed(2)}</b>，加凸性修正 <b class="num">${estDC.toFixed(2)}</b>。</p>`;
      });
    } },

    lbo: { title: "回报桥：钱是从哪里赚的", mount(el) {
      sliders(el, [
        { id: "entry", label: "入场倍数", min: 6, max: 14, step: 0.5, value: 10, fmt: (v) => `${v.toFixed(1)}x` },
        { id: "lev", label: "杠杆 (债务/EBITDA)", min: 2, max: 7, step: 0.5, value: 5, fmt: (v) => `${v.toFixed(1)}x` },
        { id: "g", label: "EBITDA 年增长", min: -0.05, max: 0.15, step: 0.01, value: 0.07, fmt: (v) => pct(v, 0) },
        { id: "exit", label: "退出倍数", min: 6, max: 14, step: 0.5, value: 10, fmt: (v) => `${v.toFixed(1)}x` },
        { id: "yrs", label: "持有年限", min: 3, max: 7, step: 1, value: 5, fmt: (v) => `${v} 年` },
      ], (v) => {
        const r = Fin.lbo({ ebitda: 20, entryMultiple: v.entry, leverage: v.lev, fees: 4, years: v.yrs, growth: v.g, rate: 0.08, cashConversion: 0.55, exitMultiple: v.exit });
        const steps = [["投入股权", r.equity0, INK], ["利润增长", r.bridge.growth, MINT], ["倍数变化", r.bridge.multiple, r.bridge.multiple >= 0 ? MINT : RED], ["去杠杆", r.bridge.deleveraging, MINT], ["交易费用", r.bridge.fees, RED], ["退出股权", r.equity1, AMB]];
        let run = 0; const rects = steps.map(([name, val, col], i) => {
          if (i === 0 || i === steps.length - 1) { const rr = { x0: i + 0.15, x1: i + 0.85, y0: 0, y1: val, color: col, rx: 2, text: `£${val.toFixed(0)}m` }; run = val; return rr; }
          const rr = { x0: i + 0.15, x1: i + 0.85, y0: run, y1: run + val, color: col, rx: 2, text: `${val >= 0 ? "+" : ""}${val.toFixed(0)}` }; run += val; return rr;
        });
        const ymax = Math.max(r.equity0, r.equity1, ...rects.map((x) => Math.max(x.y0, x.y1))) * 1.18, ymin = Math.min(0, ...rects.map((x) => Math.min(x.y0, x.y1)));
        return Charts.plot({ x: [0, steps.length], y: [ymin, ymax], xTickVals: steps.map((_, i) => i + 0.5), xFmt: (t) => steps[Math.round(t - 0.5)][0], yFmt: (t) => `£${t}m`, label: "LBO value bridge", rects }) +
          readouts([["IRR", pct(r.irr, 1)], ["MOIC", `${r.moic.toFixed(2)}x`], ["入场 EV", `£${r.entryEV.toFixed(0)}m`], ["退出时债务", `£${r.debtExit.toFixed(0)}m`]]) +
          `<p class="small muted" style="margin-top:8px">假设：EBITDA £20m，利率 8%，55% 的 EBITDA 转化为现金用于还债，交易费用 £4m。</p>`;
      });
    } },

    cohort: { title: "一批客户 12 个月后", mount(el) {
      sliders(el, [
        { id: "ch", label: "月流失率", min: 0, max: 0.1, step: 0.005, value: 0.03, fmt: (v) => pct(v, 1) },
        { id: "ex", label: "留存客户月扩张", min: 0, max: 0.08, step: 0.005, value: 0.04, fmt: (v) => pct(v, 1) },
      ], (v) => {
        const c = Fin.cohort(100, v.ch, v.ex, 12);
        const ymax = Math.max(160, ...c.rows.map((r) => r.revenue)) * 1.05;
        return Charts.plot({ x: [0, 12], y: [0, ymax], xLabel: "月", label: "cohort", lines: [{ pts: c.rows.map((r) => [r.month, r.customers]), color: INK, width: 2.5 }, { pts: c.rows.map((r) => [r.month, r.revenue]), color: AMB, width: 2.5 }], hlines: [{ y: 100, color: GREY, dash: "3 3" }] }) +
          legend([[INK, "客户数（起点 100）"], [AMB, "收入（起点 100）"]]) +
          readouts([["客户留存", pct(c.logoRetention, 0)], ["GRR", pct(c.grr, 0)], ["NRR", pct(c.nrr, 0)], ["结论", c.nrr > 1 && c.logoRetention < 0.8 ? "收入涨，客户在流失" : c.nrr > 1 ? "健康增长" : "收入在缩水"]]);
      });
    } },

    overfit: { title: "多项式次数 vs 训练/测试误差", mount(el) {
      const r = Fin.rng(4), f = (x) => Math.sin(2.5 * x) + 0.4 * x;
      const tx = Array.from({ length: 14 }, (_, i) => -1 + 2 * (i + r()) / 14), ty = tx.map((x) => f(x) + 0.3 * (r() - 0.5) * 2);
      const vx = Array.from({ length: 40 }, () => -1 + 2 * r()), vy = vx.map((x) => f(x) + 0.3 * (r() - 0.5) * 2);
      const errs = []; for (let d = 1; d <= 11; d++) { const c = Fin.polyfit(tx, ty, d); errs.push([d, Fin.mse(c, tx, ty), Math.min(Fin.mse(c, vx, vy), 3)]); }
      sliders(el, [{ id: "d", label: "多项式次数", min: 1, max: 11, step: 1, value: 3, fmt: (v) => `${v} 次` }], (v) => {
        const c = Fin.polyfit(tx, ty, v.d), pts = []; for (let x = -1; x <= 1.0001; x += 0.01) pts.push([x, Fin.polyval(c, x)]);
        return Charts.plot({ x: [-1, 1], y: [-2.5, 2.5], h: 200, label: "fit", lines: [{ pts, color: AMB, width: 2.5 }], dots: tx.map((x, i) => ({ x, y: ty[i], r: 4, color: INK })).concat(vx.map((x, i) => ({ x, y: vy[i], r: 2.5, color: GREY }))) }) +
          legend([[INK, "训练点"], [GREY, "测试点"], [AMB, "拟合曲线"]]) +
          Charts.plot({ x: [1, 11], y: [0, 0.6], h: 170, xLabel: "次数", label: "errors", lines: [{ pts: errs.map((e) => [e[0], e[1]]), color: INK, width: 2 }, { pts: errs.map((e) => [e[0], e[2]]), color: RED, width: 2 }], vlines: [{ x: v.d, color: AMB, width: 2 }] }) +
          legend([[INK, "训练误差"], [RED, "测试误差"]]) +
          readouts([["训练 MSE", errs[v.d - 1][1].toFixed(3)], ["测试 MSE", errs[v.d - 1][2] >= 3 ? "> 3" : errs[v.d - 1][2].toFixed(3)], ["测试误差最低", `${errs.reduce((a, e) => (e[2] < a[2] ? e : a))[0]} 次`]]);
      });
    } },
  };

  // ------------------------------------------------------------ practice
  function viewPractice(tab, id) {
    tab = tab === "py" ? "py" : "sql";
    main.innerHTML = `<h1>练习</h1><p class="lede">SQL 题在浏览器里直接运行（离线也能用），答对自动判分；Python 题是“代码拼图”：把打乱的代码行排成正确顺序，再看逐行讲解。</p>
      <div class="tabs" role="tablist"><button class="chip" role="tab" aria-pressed="${tab === "sql"}" data-t="sql">SQL 实验室 · ${Object.values(state.sql).filter((x) => x.solved).length}/${C.sql.length}</button><button class="chip" role="tab" aria-pressed="${tab === "py"}" data-t="py">Python 代码拼图 · ${Object.values(state.parsons).filter((x) => x.solved).length}/${C.parsons.length}</button></div><div id="pbody"></div>`;
    $$("[data-t]").forEach((b) => b.addEventListener("click", () => { location.hash = `practice/${b.dataset.t}`; }));
    (tab === "sql" ? sqlLab : parsonsLab)($("#pbody"), id);
  }

  function resultTable(r) {
    if (!r.rows.length) return `<div class="msg info">查询成功，但没有返回任何行。</div>`;
    return `<div class="result"><table class="grid-t"><thead><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${r.rows.slice(0, 200).map((row) => `<tr>${row.map((v) =>
      v === null || v === undefined ? `<td class="null">NULL</td>` : typeof v === "number" ? `<td class="n">${Number.isInteger(v) ? v.toLocaleString("en-GB") : (+v.toFixed(6)).toLocaleString("en-GB", { maximumFractionDigits: 6 })}</td>` : `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="small muted">${r.rows.length} 行${r.rows.length > 200 ? "（只显示前 200 行）" : ""}</p>`;
  }

  function sqlLab(el, id) {
    const q = C.sql.find((x) => x.id === id) || C.sql.find((x) => !(state.sql[x.id] && state.sql[x.id].solved)) || C.sql[0];
    const rec = state.sql[q.id] || (state.sql[q.id] = { solved: false, attempts: 0, code: "" });
    const schema = (t) => `<details><summary><b>${t}</b> · ${DB[t].length} 行 · ${Object.keys(DB[t][0]).join(", ")}</summary>${resultTable({ columns: Object.keys(DB[t][0]), rows: DB[t].slice(0, 8).map((r) => Object.values(r)) })}</details>`;
    el.innerHTML = `<div class="sql-grid">
      <nav aria-label="题目"><ul class="qlist">${C.sql.map((x) => `<li><button data-q="${x.id}" aria-current="${x.id === q.id}"><span class="lvl">L${x.level}</span><span>${esc(x.title)}</span>${state.sql[x.id] && state.sql[x.id].solved ? `<span class="solved-dot" aria-label="已解出">●</span>` : ""}</button></li>`).join("")}</ul></nav>
      <div class="stack">
        <section class="panel"><h2>${esc(q.title)}</h2><p style="margin:0">${q.task}</p></section>
        <section class="schema">${Object.keys(DB).map(schema).join("")}<p class="small muted">${esc(C.sqlNotes)}</p></section>
        <textarea class="code" id="sqlIn" spellcheck="false" aria-label="SQL 编辑器">${esc(rec.code || "SELECT *\nFROM " + q.tables[0] + "\nLIMIT 5;")}</textarea>
        <div class="row"><button class="btn" id="runBtn">运行 <span class="small" style="opacity:.7">Ctrl+Enter</span></button><button class="btn amber" id="checkBtn">提交检查</button><button class="btn ghost" id="hintBtn">提示</button><button class="btn ghost" id="solBtn">看答案</button></div>
        <div id="sqlMsg"></div><div id="sqlOut"></div>
      </div></div>`;
    const input = $("#sqlIn", el);
    $$("[data-q]", el).forEach((b) => b.addEventListener("click", () => { location.hash = `practice/sql/${b.dataset.q}`; }));
    const run = () => { rec.code = input.value; save(); try { const r = SQLMini.run(input.value, DB); $("#sqlOut", el).innerHTML = resultTable(r); return r; } catch (e) { $("#sqlOut", el).innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return null; } };
    $("#runBtn", el).addEventListener("click", () => { $("#sqlMsg", el).innerHTML = ""; run(); });
    input.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); $("#runBtn", el).click(); }
      if (e.key === "Tab") { e.preventDefault(); const s = input.selectionStart; input.setRangeText("  ", s, input.selectionEnd, "end"); }
    });
    $("#checkBtn", el).addEventListener("click", () => {
      const r = run(); if (!r) return;
      rec.attempts++; const expected = SQLMini.run(q.solution, DB), res = SQLMini.sameResult(r, expected, q.ordered);
      if (res.ok) {
        const first = !rec.solved; rec.solved = true; save();
        $("#sqlMsg", el).innerHTML = `<div class="msg ok"><b>正确！</b>${first ? ` +${Core.XP.sql} XP。` : ""} ${esc(q.explain)}</div>`;
        if (first) xpToast(Core.XP.sql, "解出 SQL 题");
      } else { save(); $("#sqlMsg", el).innerHTML = `<div class="msg err"><b>还差一点：</b>${esc(res.why)}。${q.ordered ? "这题要求按指定顺序排序。" : ""}</div>`; }
    });
    $("#hintBtn", el).addEventListener("click", () => { $("#sqlMsg", el).innerHTML = `<div class="msg info"><b>提示：</b>${esc(q.hint)}</div>`; });
    $("#solBtn", el).addEventListener("click", () => {
      $("#sqlMsg", el).innerHTML = `<div class="msg info"><b>参考答案</b>（自己敲一遍再提交，记得更牢）</div><pre class="sol">${esc(q.solution)}</pre><p class="small">${esc(q.explain)}</p>`;
    });
  }

  function shuffled(n, seed) {
    const r = Fin.rng(seed), a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    if (a.every((v, i) => v === i)) a.reverse();
    return a;
  }
  function parsonsCheck(order, P) {
    const gid = Array.from({ length: P.lines.length }, (_, i) => { const g = P.groups.findIndex((G) => G.includes(i)); return g < 0 ? `l${i}` : `g${g}`; });
    const want = gid.slice(), got = order.map((i) => gid[i]);
    for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) return i;
    return -1;
  }
  function parsonsLab(el, id) {
    const P = C.parsons.find((x) => x.id === id) || C.parsons.find((x) => !(state.parsons[x.id] && state.parsons[x.id].solved)) || C.parsons[0];
    const rec = state.parsons[P.id] || (state.parsons[P.id] = { solved: false });
    let answer = [], pool = shuffled(P.lines.length, P.id.charCodeAt(1) * 7 + 3), solvedNow = rec.solved;
    if (rec.solved) { answer = P.lines.map((_, i) => i); pool = []; }
    const line = (i, cls = "") => `<button class="pline ${cls}" data-i="${i}">${esc(P.lines[i])}</button>`;
    function draw(bad = -1) {
      el.innerHTML = `<div class="sql-grid">
        <nav aria-label="题目"><ul class="qlist">${C.parsons.map((x) => `<li><button data-p="${x.id}" aria-current="${x.id === P.id}"><span>${esc(x.title)}<br><span class="small muted">${esc(x.topic)}</span></span>${state.parsons[x.id] && state.parsons[x.id].solved ? `<span class="solved-dot">●</span>` : ""}</button></li>`).join("")}</ul></nav>
        <div class="stack">
          <section class="panel"><h2>${esc(P.title)}</h2><p style="margin:0">${esc(P.goal)}</p><p class="small muted" style="margin:6px 0 0">点击左边的代码行，把它按顺序放到右边；点右边的行可以放回去。缩进已经帮你写好了。</p></section>
          <div class="parsons"><div><h3>打乱的代码</h3><div class="pool" id="pool">${pool.map((i) => line(i)).join("") || `<p class="muted small">全部放好了。</p>`}</div></div>
          <div><h3>你的答案</h3><div class="answer" id="ans">${answer.map((i, k) => line(i, solvedNow ? "good" : k === bad ? "bad" : "")).join("") || `<p class="muted small">从左边点选第一行。</p>`}</div></div></div>
          <div class="row"><button class="btn amber" id="pCheck" ${pool.length || solvedNow ? "disabled" : ""}>检查顺序</button><button class="btn ghost" id="pReset">重来</button></div>
          <div id="pMsg"></div>
          ${solvedNow ? `<section class="panel"><h3>逐行讲解</h3><ol class="notes">${P.lines.map((l, i) => `<li><code>${esc(l.trim())}</code><br>${esc(P.notes[i])}</li>`).join("")}</ol></section>` : ""}
        </div></div>`;
      $$("[data-p]", el).forEach((b) => b.addEventListener("click", () => { location.hash = `practice/py/${b.dataset.p}`; }));
      $("#pool", el).addEventListener("click", (e) => { const b = e.target.closest(".pline"); if (!b) return; const i = +b.dataset.i; pool = pool.filter((x) => x !== i); answer.push(i); draw(); });
      $("#ans", el).addEventListener("click", (e) => { const b = e.target.closest(".pline"); if (!b || solvedNow) return; const i = +b.dataset.i; answer = answer.filter((x) => x !== i); pool.push(i); draw(); });
      $("#pReset", el).addEventListener("click", () => { answer = []; pool = shuffled(P.lines.length, Date.now() % 1000); solvedNow = false; draw(); });
      $("#pCheck", el).addEventListener("click", () => {
        const wrong = parsonsCheck(answer, P);
        if (wrong < 0) { const first = !rec.solved; rec.solved = true; solvedNow = true; save(); draw(); $("#pMsg", el).innerHTML = `<div class="msg ok"><b>顺序正确！</b>${first ? ` +${Core.XP.parsons} XP。` : ""} 下面是逐行讲解。</div>`; if (first) xpToast(Core.XP.parsons, "Python 拼图"); }
        else { draw(wrong); $("#pMsg", el).innerHTML = `<div class="msg err">第 ${wrong + 1} 行放得不对。想一想：这一行需要用到哪些前面才定义的变量？</div>`; }
      });
    }
    draw();
  }

  // ------------------------------------------------------------ interview cards
  function viewCards(mode) {
    const ids = C.cards.map((c) => c.id), due = mode === "all" ? ids : Core.dueCards(ids, state.cards, Date.now());
    let i = 0, flipped = false;
    function draw() {
      if (i >= due.length) {
        main.innerHTML = `<h1>面试卡</h1><p class="lede">按记忆程度安排复习：记住的卡隔几天再出现，没记住的明天再来。</p><div class="panel card-stage"><h2>今天的卡复习完了 ✓</h2><p class="muted">一共 ${C.cards.length} 张卡，明天会有新的到期。也可以把全部卡再过一遍。</p><button class="btn" id="allBtn">全部再练一轮</button></div>`;
        $("#allBtn").addEventListener("click", () => viewCards("all")); return;
      }
      const c = C.cards.find((x) => x.id === due[i]), box = state.cards[c.id] ? state.cards[c.id].box : 0;
      main.innerHTML = `<h1>面试卡</h1><p class="lede">先用英文大声回答，再翻面对照。今天还剩 <b>${due.length - i}</b> 张。</p>
        <div class="card-stage stack">
          <button class="flash" id="flash" aria-label="翻面"><span class="cat">${esc(c.cat)} · 熟练度 ${"●".repeat(box)}${"○".repeat(5 - box)}</span><span class="q" lang="en">${esc(c.q)}</span>
          ${flipped ? `<span class="a"><b>要点：</b>${esc(c.a)}</span><span class="en-a" lang="en">“${esc(c.en)}”</span>` : `<span class="muted small">点击卡片或按 空格 翻面</span>`}</button>
          ${flipped ? `<div class="row"><button class="btn ghost" id="miss">没记住（明天再来）</button><button class="btn" id="hit">记住了</button></div>` : ""}
        </div>`;
      $("#flash").addEventListener("click", () => { flipped = !flipped; draw(); });
      if (flipped) { $("#hit").addEventListener("click", () => grade(c, true)); $("#miss").addEventListener("click", () => grade(c, false)); }
    }
    function grade(c, ok) { state.cards[c.id] = Core.review(state.cards[c.id], ok, Date.now()); state.cardReviews = (state.cardReviews || 0) + 1; save(); i++; flipped = false; draw(); }
    cardKey = (e) => { if (!$("#flash") || e.target.closest("input, textarea")) return; if (e.code === "Space") { e.preventDefault(); flipped = !flipped; draw(); } if (flipped && e.key === "1") $("#miss").click(); if (flipped && e.key === "2") $("#hit").click(); };
    draw();
  }

  // ------------------------------------------------------------ progress
  function viewProgress() {
    const xp = Core.xpTotal(state), lv = Core.level(xp), cells = Core.heatmap(state.sessions, Date.now(), 16), topics = Core.topicTotals(state.sessions);
    const total = state.sessions.reduce((a, s) => a + s.minutes, 0), maxT = topics.length ? topics[0][1] : 1;
    const levelOf = (m) => (m === 0 ? "" : m < 30 ? "l1" : m < 90 ? "l2" : m < 180 ? "l3" : "l4");
    const bs = Core.badges(state, counts);
    main.innerHTML = `<h1>进度</h1><p class="lede">把求职当成一份工作：从 Intern 升到 Managing Director。专注、学课、做题、复习面试卡都会加 XP。</p>
      <section class="panel"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(lv.title)}</h2><span class="num muted">${xp} XP${lv.next ? ` · 距 ${esc(lv.next)} 还差 ${lv.toNext}` : " · 已到顶"}</span></div>
        <div class="ladder">${Core.LADDER.map((_, i) => `<span class="${i <= lv.index ? "on" : ""}"></span>`).join("")}</div><div class="ladder-names">${Core.LADDER.map((l) => `<span>${esc(l.title)}</span>`).join("")}</div></section>
      <div class="two" style="margin-top:20px">
        <section class="panel"><h2>专注热力图</h2><div class="stat-line"><div><b>${(total / 60).toFixed(1)}</b><span>小时累计</span></div><div><b>${Core.streak(state.sessions, Date.now())}</b><span>天连续</span></div><div><b>${Core.bestStreak(state.sessions)}</b><span>最长连续</span></div></div>
          <div class="heat" aria-label="最近 16 周每天的专注分钟">${cells.map((c) => `<i class="${c.future ? "fut" : levelOf(c.minutes)}" title="${c.day}：${c.minutes} 分钟"></i>`).join("")}</div>
          <p class="small muted">颜色越深，那天专注越久（30 / 90 / 180 分钟分档）。</p></section>
        <section class="panel"><h2>时间花在哪</h2><div class="topic-bars">${topics.map(([t, m]) => `<div><span>${esc(t)}</span><i style="width:${(m / maxT) * 100}%"></i><span class="num muted">${m} 分</span></div>`).join("") || `<p class="muted">还没有专注记录。</p>`}</div>
          <h3 style="margin-top:18px">学习完成度</h3><div class="stat-line"><div><b>${Object.values(state.lessons).filter((l) => l.done).length}/${C.lessons.length}</b><span>交互课</span></div><div><b>${Object.values(state.sql).filter((x) => x.solved).length}/${C.sql.length}</b><span>SQL 题</span></div><div><b>${Object.values(state.parsons).filter((x) => x.solved).length}/${C.parsons.length}</b><span>Python 拼图</span></div><div><b>${state.cardReviews || 0}</b><span>次复习卡</span></div></div></section>
      </div>
      <section class="panel" style="margin-top:20px"><h2>徽章 ${bs.filter((b) => b.earned).length}/${bs.length}</h2><div class="badges">${bs.map((b) => `<div class="badge ${b.earned ? "earned" : ""}"><b>${b.earned ? "★ " : ""}${esc(b.name)}</b><span>${esc(b.desc)}</span></div>`).join("")}</div></section>
      <div class="two" style="margin-top:20px">
        <section class="panel"><h2>设置</h2><form id="setForm" class="stack small">
          <div class="row"><label>专注 <input type="number" name="focus" min="5" max="90" value="${state.settings.focus}" style="width:70px"> 分钟</label><label>短休息 <input type="number" name="short" min="1" max="30" value="${state.settings.short}" style="width:64px"></label><label>长休息 <input type="number" name="long" min="5" max="60" value="${state.settings.long}" style="width:64px"></label></div>
          <div class="row"><label>每日目标 <input type="number" name="dailyGoal" min="25" max="600" step="5" value="${state.settings.dailyGoal}" style="width:80px"> 分钟</label><label><input type="checkbox" name="sound" ${state.settings.sound ? "checked" : ""}> 完成时提示音</label></div>
          <button class="btn">保存设置</button></form></section>
        <section class="panel"><h2>备份</h2><p class="small muted">所有数据只存在这个浏览器里。换设备前先下载备份。</p><div class="row"><button class="btn ghost" id="expBtn">下载备份</button><label class="btn ghost">恢复备份<input type="file" id="impIn" accept="application/json" hidden></label><button class="btn ghost" id="wipeBtn" style="color:#c9483c">清空数据</button></div></section>
      </div>`;
    $("#setForm").addEventListener("submit", (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      for (const k of ["focus", "short", "long", "dailyGoal"]) { const v = Math.round(+f.get(k)); if (v > 0) state.settings[k] = v; }
      state.settings.sound = f.get("sound") === "on"; save(); toast("设置已保存");
    });
    $("#expBtn").addEventListener("click", () => {
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: "application/json" }));
      a.download = `focus-ledger-backup-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $("#impIn").addEventListener("change", (e) => {
      const file = e.target.files[0]; if (!file) return;
      file.text().then((t) => { const s = JSON.parse(t); if (!s || !Array.isArray(s.sessions)) throw new Error(); state = Core.migrate(s); save(); toast("备份已恢复"); viewProgress(); }).catch(() => toast("这不是有效的备份文件"));
    });
    $("#wipeBtn").addEventListener("click", () => { if (confirm("确定清空所有记录吗？这一步不能撤销。建议先下载备份。")) { state = Core.emptyState(); save(); viewProgress(); toast("已清空"); } });
  }

  // ------------------------------------------------------------ start
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
  renderRail(); route();
})();
