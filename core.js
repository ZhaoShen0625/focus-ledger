/* App logic with no DOM: levels, XP, streaks, heatmap, badges, flashcard scheduling, timer maths. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Career ladder as levels: XP needed to reach each title
  const LADDER = [
    { title: "Intern", xp: 0 }, { title: "Analyst", xp: 150 }, { title: "Senior Analyst", xp: 400 },
    { title: "Associate", xp: 800 }, { title: "Vice President", xp: 1500 }, { title: "Director", xp: 2500 },
    { title: "Managing Director", xp: 4000 },
  ];
  const XP = { focusMinute: 1, lesson: 30, quizCorrect: 10, sql: 40, parsons: 30, card: 2, task: 5 };

  function emptyState() {
    return { v: 1, settings: { focus: 25, short: 5, long: 15, dailyGoal: 120, sound: true }, sessions: [], lessons: {},
             sql: {}, parsons: {}, cards: {}, tasks: [], cardReviews: 0 };
  }
  function migrate(s) { const e = emptyState(); if (!s || typeof s !== "object") return e; s.settings = Object.assign(e.settings, s.settings || {}); for (const k of Object.keys(e)) if (s[k] === undefined) s[k] = e[k]; return s; }

  function pad(n) { return String(n).padStart(2, "0"); }
  function dayKey(d) { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function addDays(key, n) { const [y, m, d] = key.split("-").map(Number); const t = new Date(y, m - 1, d + n); return dayKey(t); }

  function minutesByDay(sessions) {
    const m = {};
    for (const s of sessions) { const k = dayKey(s.start); m[k] = (m[k] || 0) + s.minutes; }
    return m;
  }
  // Consecutive days with at least `min` focus minutes, ending today (or yesterday if today is not done yet)
  function streak(sessions, now, min = 25) {
    const m = minutesByDay(sessions); let k = dayKey(now), n = 0;
    if ((m[k] || 0) < min) k = addDays(k, -1);
    while ((m[k] || 0) >= min) { n++; k = addDays(k, -1); }
    return n;
  }
  function bestStreak(sessions, min = 25) {
    const days = Object.entries(minutesByDay(sessions)).filter(([, v]) => v >= min).map(([k]) => k).sort();
    let best = 0, cur = 0, prev = null;
    for (const k of days) { cur = prev && addDays(prev, 1) === k ? cur + 1 : 1; best = Math.max(best, cur); prev = k; }
    return best;
  }
  // Heatmap cells for the last `weeks` weeks, Monday-first columns
  function heatmap(sessions, now, weeks = 12) {
    const m = minutesByDay(sessions), today = new Date(now);
    const dow = (today.getDay() + 6) % 7;                        // Monday = 0
    const start = addDays(dayKey(now), -(weeks - 1) * 7 - dow);
    const cells = [];
    for (let i = 0; i < weeks * 7; i++) { const k = addDays(start, i); cells.push({ day: k, minutes: m[k] || 0, future: k > dayKey(now) }); }
    return cells;
  }
  function topicTotals(sessions) {
    const t = {}; for (const s of sessions) t[s.topic] = (t[s.topic] || 0) + s.minutes;
    return Object.entries(t).sort((a, b) => b[1] - a[1]);
  }

  function xpTotal(s) {
    const focus = s.sessions.reduce((a, x) => a + x.minutes, 0) * XP.focusMinute;
    const lessons = Object.values(s.lessons).filter((l) => l.done).length * XP.lesson;
    const quiz = Object.values(s.lessons).reduce((a, l) => a + Object.values(l.quiz || {}).filter(Boolean).length, 0) * XP.quizCorrect;
    const sql = Object.values(s.sql).filter((x) => x.solved).length * XP.sql;
    const par = Object.values(s.parsons).filter((x) => x.solved).length * XP.parsons;
    const cards = (s.cardReviews || 0) * XP.card;
    const tasks = s.tasks.filter((t) => t.done).length * XP.task;
    return Math.round(focus + lessons + quiz + sql + par + cards + tasks);
  }
  function level(xp) {
    let i = 0; while (i + 1 < LADDER.length && xp >= LADDER[i + 1].xp) i++;
    const cur = LADDER[i], next = LADDER[i + 1];
    return { index: i, title: cur.title, next: next ? next.title : null, toNext: next ? next.xp - xp : 0,
             progress: next ? (xp - cur.xp) / (next.xp - cur.xp) : 1 };
  }

  const BADGES = [
    { id: "first", name: "第一个番茄", desc: "完成第一次专注", test: (s) => s.sessions.some((x) => x.completed) },
    { id: "deep", name: "深度工作", desc: "一天专注满 3 小时", test: (s) => Object.values(minutesByDay(s.sessions)).some((v) => v >= 180) },
    { id: "streak3", name: "三天不断", desc: "连续 3 天每天至少 25 分钟", test: (s) => bestStreak(s.sessions) >= 3 },
    { id: "streak7", name: "一周不断", desc: "连续 7 天", test: (s) => bestStreak(s.sessions) >= 7 },
    { id: "clean", name: "心无旁骛", desc: "一次 25 分钟以上的专注中途没离开页面", test: (s) => s.sessions.some((x) => x.completed && x.minutes >= 25 && !x.distractions) },
    { id: "sql5", name: "SQL 上手", desc: "解出 5 道 SQL 题", test: (s) => Object.values(s.sql).filter((x) => x.solved).length >= 5 },
    { id: "sqlall", name: "SQL 面试稳了", desc: "解出全部 SQL 题", test: (s, c) => c && Object.values(s.sql).filter((x) => x.solved).length >= c.sql },
    { id: "parsons", name: "Python 拼图", desc: "完成 3 道 Python 代码排序", test: (s) => Object.values(s.parsons).filter((x) => x.solved).length >= 3 },
    { id: "lessons5", name: "半程", desc: "学完 5 节交互课", test: (s) => Object.values(s.lessons).filter((x) => x.done).length >= 5 },
    { id: "lessonsall", name: "全部学完", desc: "学完所有交互课", test: (s, c) => c && Object.values(s.lessons).filter((x) => x.done).length >= c.lessons },
    { id: "cards50", name: "面试卡 50 次", desc: "复习面试卡 50 次", test: (s) => (s.cardReviews || 0) >= 50 },
    { id: "hours10", name: "十小时", desc: "累计专注 10 小时", test: (s) => s.sessions.reduce((a, x) => a + x.minutes, 0) >= 600 },
  ];
  function badges(s, counts) { return BADGES.map((b) => Object.assign({ earned: !!b.test(s, counts) }, b)); }

  // Leitner boxes for interview cards: a correct answer moves the card up a box, a miss sends it back to box 1
  const INTERVALS = [0, 1, 3, 7, 14, 30];
  function review(card, correct, now) {
    const box = correct ? Math.min((card && card.box || 0) + 1, INTERVALS.length - 1) : 1;
    return { box, due: addDays(dayKey(now), INTERVALS[box]) };
  }
  function dueCards(ids, cards, now) {
    const today = dayKey(now);
    return ids.filter((id) => !cards[id] || cards[id].due <= today);
  }

  // Timer: the end time is stored, so the countdown stays right even if the tab sleeps
  function remaining(endAt, now) { return Math.max(0, Math.ceil((endAt - now) / 1000)); }
  function fmt(sec) { return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`; }
  function nextMode(mode, completedFocusToday) {
    if (mode !== "focus") return "focus";
    return completedFocusToday > 0 && completedFocusToday % 4 === 0 ? "long" : "short";
  }

  return { LADDER, XP, emptyState, migrate, dayKey, addDays, minutesByDay, streak, bestStreak, heatmap, topicTotals,
           xpTotal, level, BADGES, badges, INTERVALS, review, dueCards, remaining, fmt, nextMode };
});
