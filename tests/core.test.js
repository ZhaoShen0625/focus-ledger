const test = require("node:test");
const assert = require("node:assert");
const C = require("../core.js");
const F = require("../finance.js");
const S = require("../sqlmini.js");

const at = (d, h = 10) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00`).getTime();
const sess = (d, m) => ({ start: at(d), end: at(d) + m * 60000, minutes: m, topic: "SQL", completed: true, distractions: 0 });

test("streak counts consecutive qualifying days and tolerates an unfinished today", () => {
  const s = [sess("2026-12-10", 30), sess("2026-12-11", 25), sess("2026-12-12", 50), sess("2026-12-08", 60)];
  assert.strictEqual(C.streak(s, at("2026-12-13")), 3);          // today not done yet: count up to yesterday
  assert.strictEqual(C.streak(s.concat(sess("2026-12-13", 25)), at("2026-12-13")), 4);
  assert.strictEqual(C.streak([sess("2026-12-12", 20)], at("2026-12-13")), 0);
  assert.strictEqual(C.bestStreak(s), 3);
});

test("levels follow the career ladder", () => {
  assert.strictEqual(C.level(0).title, "Intern");
  assert.strictEqual(C.level(150).title, "Analyst");
  assert.strictEqual(C.level(5000).title, "Managing Director");
  assert.ok(Math.abs(C.level(275).progress - 0.5) < 1e-9);
});

test("heatmap covers whole weeks ending this week and marks future days", () => {
  const cells = C.heatmap([sess("2026-12-14", 40)], at("2026-12-14"), 12);
  assert.strictEqual(cells.length, 84);
  assert.strictEqual(cells.find((c) => c.day === "2026-12-14").minutes, 40);
  assert.strictEqual(cells[0].day, "2026-09-28");                // a Monday, 11 weeks before this one
  assert.ok(cells[cells.length - 1].future);
});

test("Leitner review moves cards up on success and resets on a miss", () => {
  const now = at("2026-12-14");
  const a = C.review(null, true, now); assert.deepStrictEqual(a, { box: 1, due: "2026-12-15" });
  const b = C.review({ box: 3 }, true, now); assert.strictEqual(b.box, 4); assert.strictEqual(b.due, "2026-12-28");
  assert.strictEqual(C.review({ box: 4 }, false, now).box, 1);
  assert.deepStrictEqual(C.dueCards(["x", "y"], { x: { due: "2026-12-20" } }, now), ["y"]);
});

test("timer formatting and break rotation", () => {
  assert.strictEqual(C.fmt(C.remaining(1000 + 25 * 60000, 1000)), "25:00");
  assert.strictEqual(C.nextMode("focus", 4), "long");
  assert.strictEqual(C.nextMode("focus", 2), "short");
});

test("finance maths matches textbook values", () => {
  const b = F.bs(100, 100, 1, 0.05, 0.2);
  assert.ok(Math.abs(b.call - 10.4506) < 1e-3);
  assert.ok(Math.abs(b.call - b.put - (100 - 100 * Math.exp(-0.05))) < 1e-9);   // put-call parity
  assert.ok(Math.abs(F.ninv(0.99) - 2.3263) < 1e-4);
  assert.ok(Math.abs(F.kupiec(250, 6, 0.99).lr - 3.555) < 1e-2);
  const bd = F.bond(100, 0.05, 10, 0.05);
  assert.ok(Math.abs(bd.price - 100) < 1e-9 && Math.abs(bd.macaulay - 8.1078) < 1e-3);
  const l = F.lbo({ ebitda: 10, entryMultiple: 10, leverage: 5, fees: 2, years: 5, growth: 0.08, rate: 0.08, cashConversion: 0.6, exitMultiple: 10 });
  const br = l.bridge; assert.ok(Math.abs(br.growth + br.multiple + br.deleveraging + br.fees - (l.equity1 - l.equity0)) < 1e-9);
  const c = F.polyfit([0, 1, 2, 3], [1, 3, 5, 7], 1); assert.ok(Math.abs(c[0] - 1) < 1e-6 && Math.abs(c[1] - 2) < 1e-6);
});

test("mini SQL: grouping, joins, windows, CTEs and helpful errors", () => {
  const db = { t: [{ d: "A", x: 1, y: 10 }, { d: "A", x: 2, y: 20 }, { d: "B", x: 3, y: 5 }, { d: "B", x: 4, y: null }],
               u: [{ d: "A", n: "Alpha" }, { d: "C", n: "Gamma" }] };
  const r = (q) => S.run(q, db).rows;
  assert.deepStrictEqual(r("SELECT d, SUM(y) total FROM t GROUP BY d ORDER BY total DESC"), [["A", 30], ["B", 5]]);
  assert.deepStrictEqual(r("SELECT u.d FROM u LEFT JOIN t ON t.d = u.d WHERE t.x IS NULL"), [["C"]]);
  assert.deepStrictEqual(r("SELECT x, SUM(x) OVER (PARTITION BY d ORDER BY x) FROM t ORDER BY x"), [[1, 1], [2, 3], [3, 3], [4, 7]]);
  assert.deepStrictEqual(r("SELECT x, LAG(x) OVER (ORDER BY x) FROM t ORDER BY x LIMIT 2"), [[1, null], [2, 1]]);
  assert.deepStrictEqual(r("WITH s AS (SELECT d, COUNT(*) n FROM t GROUP BY d) SELECT d FROM s WHERE n = 2 ORDER BY d"), [["A"], ["B"]]);
  assert.deepStrictEqual(r("SELECT * FROM (SELECT d, x, ROW_NUMBER() OVER (PARTITION BY d ORDER BY x DESC) rn FROM t) z WHERE rn = 1 ORDER BY d"), [["A", 2, 1], ["B", 4, 1]]);
  assert.deepStrictEqual(r("SELECT AVG(y), COUNT(y), COUNT(*) FROM t"), [[35 / 3, 3, 4]]);
  assert.throws(() => S.run("SELECT SUM(x) FROM t WHERE SUM(x) > 1", db), /HAVING/);
  assert.throws(() => S.run("SELECT d FROM t JOIN u ON t.d = u.d", db), /多张表/);
  assert.ok(S.sameResult({ columns: ["a"], rows: [[1], [2]] }, { columns: ["b"], rows: [[2], [1]] }, false).ok);
  assert.ok(!S.sameResult({ columns: ["a"], rows: [[1], [2]] }, { columns: ["b"], rows: [[2], [1]] }, true).ok);
});

test("every SQL challenge solution runs and every Python puzzle is well formed", () => {
  global.self = global;
  require("../data.js"); require("../content.js");
  const C = global.CONTENT, DB = global.PRACTICE_DB;
  for (const q of C.sql) {
    const r = S.run(q.solution, DB);
    assert.ok(r.rows.length > 0, `${q.id} returns rows`);
    assert.ok(q.tables.every((t) => DB[t]), `${q.id} tables exist`);
  }
  for (const p of C.parsons) {
    assert.strictEqual(p.notes.length, p.lines.length, `${p.id} has a note per line`);
    for (const g of p.groups) for (let k = 1; k < g.length; k++) assert.strictEqual(g[k], g[k - 1] + 1, `${p.id} groups are consecutive`);
  }
  for (const l of C.lessons) for (const q of l.quiz) assert.ok(q.answer >= 0 && q.answer < q.options.length, `${l.id} quiz answer index`);
  assert.strictEqual(new Set(C.cards.map((c) => c.id)).size, C.cards.length);
});
