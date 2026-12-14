/* A small SQL engine for practising interview-style queries offline, in the browser.
   Supports: WITH (CTEs), SELECT [DISTINCT], FROM with aliases and subqueries, [INNER|LEFT] JOIN ... ON, WHERE,
   GROUP BY, HAVING, ORDER BY (ASC/DESC, aliases, positions), LIMIT/OFFSET, CASE WHEN, IN, BETWEEN, LIKE, IS NULL,
   aggregates (COUNT, SUM, AVG, MIN, MAX, COUNT DISTINCT), window functions (ROW_NUMBER, RANK, DENSE_RANK, LAG, LEAD,
   and SUM/AVG/COUNT/MIN/MAX OVER (PARTITION BY ... ORDER BY ...)), and scalar functions (ROUND, ABS, UPPER, LOWER,
   LENGTH, SUBSTR, COALESCE, IFNULL, NULLIF). Data are plain JS objects: { table: [ {col: value, ...}, ... ] }. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SQLMini = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEYWORDS = new Set(("SELECT DISTINCT FROM WHERE GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET JOIN INNER LEFT OUTER ON AS " +
    "AND OR NOT IN BETWEEN LIKE IS NULL CASE WHEN THEN ELSE END WITH OVER PARTITION TRUE FALSE").split(" "));
  const AGG = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
  const WIN_ONLY = new Set(["ROW_NUMBER", "RANK", "DENSE_RANK", "LAG", "LEAD"]);

  class SQLError extends Error {}

  // ---------------------------------------------------------------- tokenizer
  function tokenize(src) {
    const toks = []; let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === "-" && src[i + 1] === "-") { while (i < src.length && src[i] !== "\n") i++; continue; }
      if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1]))) {
        let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++;
        toks.push({ t: "num", v: parseFloat(src.slice(i, j)) }); i = j; continue;
      }
      if (ch === "'") {
        let j = i + 1, s = "";
        while (j < src.length) { if (src[j] === "'" && src[j + 1] === "'") { s += "'"; j += 2; continue; } if (src[j] === "'") break; s += src[j++]; }
        if (j >= src.length) throw new SQLError("字符串缺少结尾的单引号 ' (unterminated string)");
        toks.push({ t: "str", v: s }); i = j + 1; continue;
      }
      if (ch === '"' || ch === "`") {
        const j = src.indexOf(ch, i + 1); if (j < 0) throw new SQLError("引号没有闭合");
        toks.push({ t: "id", v: src.slice(i + 1, j) }); i = j + 1; continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j), up = w.toUpperCase();
        toks.push(KEYWORDS.has(up) ? { t: "kw", v: up } : { t: "id", v: w }); i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (["<=", ">=", "<>", "!=", "||"].includes(two)) { toks.push({ t: "op", v: two }); i += 2; continue; }
      if ("=<>+-*/%(),.;".includes(ch)) { toks.push({ t: "op", v: ch }); i++; continue; }
      throw new SQLError(`无法识别的字符 '${ch}'`);
    }
    toks.push({ t: "eof" });
    return toks;
  }

  // ---------------------------------------------------------------- parser
  function parse(src) {
    const toks = tokenize(src); let p = 0;
    const peek = (k = 0) => toks[p + k];
    const isKw = (v) => peek().t === "kw" && peek().v === v;
    const isOp = (v) => peek().t === "op" && peek().v === v;
    const eatKw = (v) => { if (isKw(v)) { p++; return true; } return false; };
    const eatOp = (v) => { if (isOp(v)) { p++; return true; } return false; };
    const where = () => { const t = peek(); return t.t === "eof" ? "语句结尾" : `'${t.v}'`; };
    const needKw = (v) => { if (!eatKw(v)) throw new SQLError(`这里应该是 ${v}，但看到的是 ${where()}`); };
    const needOp = (v) => { if (!eatOp(v)) throw new SQLError(`这里应该是 '${v}'，但看到的是 ${where()}`); };
    const ident = () => { const t = peek(); if (t.t !== "id") throw new SQLError(`这里应该是表名或列名，但看到的是 ${where()}`); p++; return t.v; };

    function query() {
      const ctes = [];
      if (eatKw("WITH")) {
        do { const name = ident(); needKw("AS"); needOp("("); const q = query(); needOp(")"); ctes.push({ name, q }); } while (eatOp(","));
      }
      const s = select(); s.ctes = ctes; return s;
    }

    function select() {
      needKw("SELECT");
      const s = { distinct: eatKw("DISTINCT"), items: [], joins: [], groupBy: [], orderBy: [] };
      do {
        if (isOp("*")) { p++; s.items.push({ star: true }); continue; }
        if (peek().t === "id" && peek(1).t === "op" && peek(1).v === "." && peek(2).t === "op" && peek(2).v === "*") {
          s.items.push({ star: true, table: peek().v }); p += 3; continue;
        }
        const start = p, e = expr(); let alias = null;
        if (eatKw("AS")) alias = ident(); else if (peek().t === "id") alias = ident();
        s.items.push({ expr: e, alias, text: toks.slice(start, p - (alias ? 1 : 0) - (toks[p - 2] && toks[p - 2].v === "AS" && alias ? 1 : 0)) });
      } while (eatOp(","));
      if (eatKw("FROM")) {
        s.from = tableRef();
        for (;;) {
          let kind = null;
          if (eatKw("LEFT")) { eatKw("OUTER"); needKw("JOIN"); kind = "left"; }
          else if (eatKw("INNER")) { needKw("JOIN"); kind = "inner"; }
          else if (eatKw("JOIN")) kind = "inner";
          else if (isOp(",")) { p++; kind = "cross"; }
          if (!kind) break;
          const t = tableRef(); let on = null;
          if (kind !== "cross") { needKw("ON"); on = expr(); }
          s.joins.push({ kind, t, on });
        }
      }
      if (eatKw("WHERE")) s.where = expr();
      if (eatKw("GROUP")) { needKw("BY"); do s.groupBy.push(expr()); while (eatOp(",")); }
      if (eatKw("HAVING")) s.having = expr();
      if (eatKw("ORDER")) { needKw("BY"); do { const e = expr(); let desc = false; if (eatKw("DESC")) desc = true; else eatKw("ASC"); s.orderBy.push({ e, desc }); } while (eatOp(",")); }
      if (eatKw("LIMIT")) { s.limit = expr(); if (eatKw("OFFSET")) s.offset = expr(); }
      return s;
    }

    function tableRef() {
      if (eatOp("(")) { const q = query(); needOp(")"); eatKw("AS"); const alias = ident(); return { sub: q, alias }; }
      const name = ident(); let alias = name;
      if (eatKw("AS")) alias = ident(); else if (peek().t === "id") alias = ident();
      return { name, alias };
    }

    // precedence climbing
    function expr() { return or(); }
    function or() { let l = and(); while (eatKw("OR")) l = { k: "bin", op: "OR", l, r: and() }; return l; }
    function and() { let l = not(); while (eatKw("AND")) l = { k: "bin", op: "AND", l, r: not() }; return l; }
    function not() { if (eatKw("NOT")) return { k: "not", e: not() }; return cmp(); }
    function cmp() {
      const l = add();
      if (peek().t === "op" && ["=", "<>", "!=", "<", ">", "<=", ">="].includes(peek().v)) { const op = toks[p++].v; return { k: "bin", op, l, r: add() }; }
      let neg = false;
      if (isKw("NOT") && peek(1).t === "kw" && ["IN", "BETWEEN", "LIKE"].includes(peek(1).v)) { p++; neg = true; }
      if (eatKw("IS")) { const n = eatKw("NOT"); needKw("NULL"); return { k: "isnull", e: l, neg: n }; }
      if (eatKw("IN")) {
        needOp("(");
        if (isKw("SELECT") || isKw("WITH")) { const q = query(); needOp(")"); return { k: "insub", e: l, q, neg }; }
        const list = []; do list.push(expr()); while (eatOp(",")); needOp(")");
        return { k: "in", e: l, list, neg };
      }
      if (eatKw("BETWEEN")) { const lo = add(); needKw("AND"); const hi = add(); return { k: "between", e: l, lo, hi, neg }; }
      if (eatKw("LIKE")) return { k: "like", e: l, pat: add(), neg };
      return l;
    }
    function add() {
      let l = mul();
      while (peek().t === "op" && ["+", "-", "||"].includes(peek().v)) { const op = toks[p++].v; l = { k: "bin", op, l, r: mul() }; }
      return l;
    }
    function mul() {
      let l = unary();
      while (peek().t === "op" && ["*", "/", "%"].includes(peek().v)) { const op = toks[p++].v; l = { k: "bin", op, l, r: unary() }; }
      return l;
    }
    function unary() { if (eatOp("-")) return { k: "neg", e: unary() }; eatOp("+"); return primary(); }
    function primary() {
      const t = peek();
      if (t.t === "num") { p++; return { k: "lit", v: t.v }; }
      if (t.t === "str") { p++; return { k: "lit", v: t.v }; }
      if (eatKw("NULL")) return { k: "lit", v: null };
      if (eatKw("TRUE")) return { k: "lit", v: 1 };
      if (eatKw("FALSE")) return { k: "lit", v: 0 };
      if (eatKw("CASE")) {
        let base = null; if (!isKw("WHEN")) base = expr();
        const whens = [];
        while (eatKw("WHEN")) { const c = expr(); needKw("THEN"); whens.push({ c, v: expr() }); }
        let els = null; if (eatKw("ELSE")) els = expr(); needKw("END");
        return { k: "case", base, whens, els };
      }
      if (eatOp("(")) {
        if (isKw("SELECT") || isKw("WITH")) { const q = query(); needOp(")"); return { k: "scalarsub", q }; }
        const e = expr(); needOp(")"); return e;
      }
      if (t.t === "id") {
        p++;
        if (isOp("(")) {                                   // function call
          p++; const name = t.v.toUpperCase(); const args = []; let star = false, distinct = false;
          if (isOp("*")) { p++; star = true; }
          else if (!isOp(")")) { distinct = eatKw("DISTINCT"); do args.push(expr()); while (eatOp(",")); }
          needOp(")");
          const f = { k: "fn", name, args, star, distinct };
          if (eatKw("OVER")) {
            needOp("("); const w = { partition: [], order: [] };
            if (eatKw("PARTITION")) { needKw("BY"); do w.partition.push(expr()); while (eatOp(",")); }
            if (eatKw("ORDER")) { needKw("BY"); do { const e = expr(); let desc = false; if (eatKw("DESC")) desc = true; else eatKw("ASC"); w.order.push({ e, desc }); } while (eatOp(",")); }
            needOp(")"); f.over = w;
          } else if (WIN_ONLY.has(name)) throw new SQLError(`${name}() 是窗口函数，后面需要 OVER (...)`);
          return f;
        }
        if (eatOp(".")) return { k: "col", table: t.v, name: ident() };
        return { k: "col", name: t.v };
      }
      throw new SQLError(`语法错误：没想到会在这里看到 ${where()}`);
    }

    const q = query(); eatOp(";");
    if (peek().t !== "eof") throw new SQLError(`语句末尾多了内容：${where()}（一次只运行一条 SELECT）`);
    return q;
  }

  // ---------------------------------------------------------------- evaluation
  const isNull = (v) => v === null || v === undefined;
  function cmpVals(a, b) {
    if (isNull(a) && isNull(b)) return 0; if (isNull(a)) return -1; if (isNull(b)) return 1;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  const truthy = (v) => !isNull(v) && v !== 0 && v !== false && v !== "";

  function hasAgg(e) {
    if (!e || typeof e !== "object") return false;
    if (e.k === "fn" && AGG.has(e.name) && !e.over) return true;
    if (e.k === "scalarsub" || e.k === "insub") return false;
    return Object.values(e).some((v) => Array.isArray(v) ? v.some(hasAgg) : (v && typeof v === "object" && hasAgg(v)));
  }
  function collectWindows(e, out) {
    if (!e || typeof e !== "object") return out;
    if (e.k === "fn" && e.over) { out.push(e); }
    if (e.k === "scalarsub" || e.k === "insub") return out;
    for (const v of Object.values(e)) { if (Array.isArray(v)) v.forEach((x) => collectWindows(x, out)); else if (v && typeof v === "object") collectWindows(v, out); }
    return out;
  }

  function run(sql, db) {
    const q = parse(sql);
    return execQuery(q, db, null);
  }

  function execQuery(q, db, outer) {
    let scope = db;
    if (q.ctes && q.ctes.length) {
      scope = Object.assign({}, db);
      for (const c of q.ctes) { const r = execQuery(c.q, scope, outer); scope[c.name] = r.rows.map((row) => Object.fromEntries(r.columns.map((col, i) => [col, row[i]]))); }
    }
    return execSelect(q, scope, outer);
  }

  function loadTable(ref, db, outer) {
    if (ref.sub) { const r = execQuery(ref.sub, db, outer); return r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))); }
    const key = Object.keys(db).find((k) => k.toLowerCase() === ref.name.toLowerCase());
    if (!key) throw new SQLError(`找不到表 '${ref.name}'。可用的表：${Object.keys(db).join(", ")}`);
    return db[key];
  }

  function execSelect(s, db, outer) {
    // 1) FROM and JOINs -> list of environments {alias: row}
    let envs = [{}];
    const aliases = [];
    if (s.from) {
      const rows = loadTable(s.from, db, outer); aliases.push(s.from.alias);
      envs = rows.map((r) => ({ [s.from.alias]: r }));
      for (const j of s.joins) {
        const right = loadTable(j.t, db, outer); aliases.push(j.t.alias);
        const cols = right.length ? Object.keys(right[0]) : [];
        const next = [];
        for (const env of envs) {
          let matched = false;
          for (const r of right) {
            const e2 = Object.assign({}, env, { [j.t.alias]: r });
            if (j.kind === "cross" || truthy(evalE(j.on, { env: e2, db, outer }))) { next.push(e2); matched = true; }
          }
          if (!matched && j.kind === "left") next.push(Object.assign({}, env, { [j.t.alias]: Object.fromEntries(cols.map((c) => [c, null])) }));
        }
        envs = next;
      }
    }
    // 2) WHERE
    if (s.where) {
      if (hasAgg(s.where)) throw new SQLError("WHERE 里不能用聚合函数（SUM/COUNT 等）。按组筛选请用 HAVING。");
      envs = envs.filter((env) => truthy(evalE(s.where, { env, db, outer })));
    }
    // GROUP BY / HAVING may refer to a SELECT alias (as in SQLite and MySQL) when no source column has that name
    const srcCols = new Set(envs.length ? Object.values(envs[0]).flatMap((r) => Object.keys(r).map((k) => k.toLowerCase())) : []);
    const aliasExpr = {};
    s.items.forEach((it) => { if (it.alias && it.expr) aliasExpr[it.alias.toLowerCase()] = it.expr; });
    const subAlias = (e) => {
      if (!e || typeof e !== "object") return e;
      if (e.k === "col" && !e.table && aliasExpr[e.name.toLowerCase()] && !srcCols.has(e.name.toLowerCase())) return aliasExpr[e.name.toLowerCase()];
      if (e.k === "scalarsub" || e.k === "insub") return e;
      const o = Array.isArray(e) ? [] : {};
      for (const [k, v] of Object.entries(e)) o[k] = Array.isArray(v) ? v.map(subAlias) : (v && typeof v === "object" ? subAlias(v) : v);
      return o;
    };
    s = Object.assign({}, s, { groupBy: s.groupBy.map(subAlias), having: s.having ? subAlias(s.having) : s.having });
    // 3) GROUP BY / aggregates -> list of row contexts
    const aggregated = s.groupBy.length > 0 || s.items.some((it) => it.expr && hasAgg(it.expr)) || (s.having && hasAgg(s.having));
    let ctxs;
    if (aggregated) {
      const groups = new Map();
      for (const env of envs) {
        const key = JSON.stringify(s.groupBy.map((g) => evalE(g, { env, db, outer })));
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(env);
      }
      if (groups.size === 0 && s.groupBy.length === 0) groups.set("[]", []);
      ctxs = [...groups.values()].map((g) => ({ env: g[0] || {}, group: g, db, outer }));
      if (s.having) ctxs = ctxs.filter((c) => truthy(evalE(s.having, c)));
    } else {
      if (s.having) throw new SQLError("HAVING 只能和 GROUP BY 或聚合函数一起用。");
      ctxs = envs.map((env) => ({ env, db, outer }));
    }
    // 4) window functions
    const wins = [];
    s.items.forEach((it) => it.expr && collectWindows(it.expr, wins));
    s.orderBy.forEach((o) => collectWindows(o.e, wins));
    ctxs.forEach((c, i) => { c.i = i; c.win = new Map(); });
    for (const w of wins) computeWindow(w, ctxs);
    // 5) projection
    const columns = [], getters = [];
    for (const it of s.items) {
      if (it.star) {
        const als = it.table ? [it.table] : aliases;
        for (const a of als) {
          const sample = envs.find((e) => e[a]) || ctxs[0] && ctxs[0].env;
          const keys = sample && sample[a] ? Object.keys(sample[a]) : [];
          if (it.table && !aliases.includes(a)) throw new SQLError(`找不到表别名 '${a}'`);
          for (const k of keys) { columns.push(k); getters.push((c) => (c.env[a] ? c.env[a][k] : null)); }
        }
      } else {
        columns.push(it.alias || exprText(it.expr));
        getters.push((c) => evalE(it.expr, c));
      }
    }
    let out = ctxs.map((c) => ({ c, vals: getters.map((g) => g(c)) }));
    if (s.distinct) {
      const seen = new Set();
      out = out.filter((r) => { const k = JSON.stringify(r.vals); if (seen.has(k)) return false; seen.add(k); return true; });
    }
    // 6) ORDER BY: output aliases, column positions, or expressions
    if (s.orderBy.length) {
      const keyFns = s.orderBy.map((o) => {
        if (o.e.k === "lit" && typeof o.e.v === "number") { const idx = o.e.v - 1; return (r) => r.vals[idx]; }
        if (o.e.k === "col" && !o.e.table) {
          const idx = columns.findIndex((c) => c.toLowerCase() === o.e.name.toLowerCase());
          const aliasIdx = s.items.findIndex((it) => it.alias && it.alias.toLowerCase() === o.e.name.toLowerCase());
          if (aliasIdx >= 0 || (idx >= 0 && aggregated)) { const k = aliasIdx >= 0 ? columns.indexOf(s.items[aliasIdx].alias) : idx; return (r) => r.vals[k]; }
        }
        return (r) => evalE(o.e, r.c);
      });
      const decorated = out.map((r, i) => ({ r, i, keys: keyFns.map((f) => f(r)) }));
      decorated.sort((a, b) => {
        for (let k = 0; k < keyFns.length; k++) { const d = cmpVals(a.keys[k], b.keys[k]); if (d !== 0) return s.orderBy[k].desc ? -d : d; }
        return a.i - b.i;
      });
      out = decorated.map((d) => d.r);
    }
    // 7) LIMIT / OFFSET
    if (s.limit) {
      const off = s.offset ? evalE(s.offset, {}) : 0, lim = evalE(s.limit, {});
      out = out.slice(off, off + lim);
    }
    return { columns, rows: out.map((r) => r.vals) };
  }

  function computeWindow(w, ctxs) {
    const parts = new Map();
    ctxs.forEach((c) => {
      const key = JSON.stringify(w.over.partition.map((e) => evalE(e, Object.assign({}, c, { win: c.win }))));
      if (!parts.has(key)) parts.set(key, []);
      parts.get(key).push(c);
    });
    const vals = new Array(ctxs.length);
    for (const rows of parts.values()) {
      const keyed = rows.map((c) => ({ c, k: w.over.order.map((o) => evalE(o.e, c)) }));
      keyed.sort((a, b) => {
        for (let i = 0; i < w.over.order.length; i++) { const d = cmpVals(a.k[i], b.k[i]); if (d) return w.over.order[i].desc ? -d : d; }
        return a.c.i - b.c.i;
      });
      const sameKey = (a, b) => JSON.stringify(a.k) === JSON.stringify(b.k);
      let rank = 0, dense = 0;
      keyed.forEach((r, idx) => {
        const n = w.name;
        if (n === "ROW_NUMBER") vals[r.c.i] = idx + 1;
        else if (n === "RANK") { if (idx === 0 || !sameKey(r, keyed[idx - 1])) rank = idx + 1; vals[r.c.i] = rank; }
        else if (n === "DENSE_RANK") { if (idx === 0 || !sameKey(r, keyed[idx - 1])) dense++; vals[r.c.i] = dense; }
        else if (n === "LAG" || n === "LEAD") {
          const off = w.args[1] ? evalE(w.args[1], r.c) : 1, j = n === "LAG" ? idx - off : idx + off;
          vals[r.c.i] = j >= 0 && j < keyed.length ? evalE(w.args[0], keyed[j].c) : (w.args[2] ? evalE(w.args[2], r.c) : null);
        } else if (AGG.has(n)) {
          // with ORDER BY: running total up to and including peers; without: whole partition
          let last = keyed.length - 1;
          if (w.over.order.length) { last = idx; while (last + 1 < keyed.length && sameKey(keyed[last + 1], r)) last++; }
          const frame = keyed.slice(0, last + 1).map((x) => x.c);
          vals[r.c.i] = aggregate(n, w, frame);
        } else throw new SQLError(`${n}() 不能作为窗口函数使用`);
      });
    }
    ctxs.forEach((c, i) => c.win.set(w, vals[i]));
  }

  function aggregate(name, f, rows) {
    if (f.star) { if (name !== "COUNT") throw new SQLError(`${name}(*) 无效，只有 COUNT(*)`); return rows.length; }
    if (f.args.length !== 1) throw new SQLError(`${name}() 需要一个参数`);
    let v = rows.map((c) => evalE(f.args[0], Object.assign({}, c, { group: null }))).filter((x) => !isNull(x));
    if (f.distinct) v = [...new Set(v.map((x) => JSON.stringify(x)))].map((x) => JSON.parse(x));
    if (name === "COUNT") return v.length;
    if (!v.length) return null;
    if (name === "SUM") return v.reduce((s, x) => s + Number(x), 0);
    if (name === "AVG") return v.reduce((s, x) => s + Number(x), 0) / v.length;
    if (name === "MIN") return v.reduce((a, b) => (cmpVals(a, b) <= 0 ? a : b));
    if (name === "MAX") return v.reduce((a, b) => (cmpVals(a, b) >= 0 ? a : b));
  }

  function resolveCol(e, c) {
    const env = c.env || {};
    if (e.table) {
      const a = Object.keys(env).find((k) => k.toLowerCase() === e.table.toLowerCase());
      if (a === undefined) { if (c.outer) return resolveCol(e, c.outer); throw new SQLError(`找不到表或别名 '${e.table}'`); }
      const row = env[a]; const col = Object.keys(row).find((k) => k.toLowerCase() === e.name.toLowerCase());
      if (col === undefined) throw new SQLError(`表 '${e.table}' 里没有列 '${e.name}'。可用列：${Object.keys(row).join(", ")}`);
      return row[col];
    }
    const hits = [];
    for (const a of Object.keys(env)) {
      const row = env[a]; const col = Object.keys(row).find((k) => k.toLowerCase() === e.name.toLowerCase());
      if (col !== undefined) hits.push(row[col]);
    }
    if (hits.length > 1) throw new SQLError(`列 '${e.name}' 在多张表里都有，请写成 表别名.${e.name}`);
    if (hits.length === 1) return hits[0];
    if (c.outer) return resolveCol(e, c.outer);
    const all = [...new Set(Object.values(env).flatMap((r) => Object.keys(r)))];
    throw new SQLError(`找不到列 '${e.name}'${all.length ? "。可用列：" + all.join(", ") : ""}`);
  }

  function evalE(e, c) {
    switch (e.k) {
      case "lit": return e.v;
      case "col": return resolveCol(e, c);
      case "neg": { const v = evalE(e.e, c); return isNull(v) ? null : -v; }
      case "not": { const v = evalE(e.e, c); return isNull(v) ? null : (truthy(v) ? 0 : 1); }
      case "isnull": { const n = isNull(evalE(e.e, c)); return (e.neg ? !n : n) ? 1 : 0; }
      case "in": {
        const v = evalE(e.e, c); if (isNull(v)) return null;
        const hit = e.list.some((x) => cmpVals(v, evalE(x, c)) === 0); return (e.neg ? !hit : hit) ? 1 : 0;
      }
      case "insub": {
        const v = evalE(e.e, c); if (isNull(v)) return null;
        const r = execQuery(e.q, c.db, c); const hit = r.rows.some((row) => cmpVals(v, row[0]) === 0);
        return (e.neg ? !hit : hit) ? 1 : 0;
      }
      case "scalarsub": { const r = execQuery(e.q, c.db, c); return r.rows.length ? r.rows[0][0] : null; }
      case "between": {
        const v = evalE(e.e, c), lo = evalE(e.lo, c), hi = evalE(e.hi, c);
        if ([v, lo, hi].some(isNull)) return null;
        const hit = cmpVals(v, lo) >= 0 && cmpVals(v, hi) <= 0; return (e.neg ? !hit : hit) ? 1 : 0;
      }
      case "like": {
        const v = evalE(e.e, c), pat = evalE(e.pat, c); if (isNull(v) || isNull(pat)) return null;
        const re = new RegExp("^" + String(pat).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", "i");
        const hit = re.test(String(v)); return (e.neg ? !hit : hit) ? 1 : 0;
      }
      case "case": {
        const base = e.base ? evalE(e.base, c) : undefined;
        for (const w of e.whens) {
          const ok = e.base ? cmpVals(base, evalE(w.c, c)) === 0 && !isNull(base) : truthy(evalE(w.c, c));
          if (ok) return evalE(w.v, c);
        }
        return e.els ? evalE(e.els, c) : null;
      }
      case "bin": {
        if (e.op === "AND") { const l = evalE(e.l, c); if (!isNull(l) && !truthy(l)) return 0; const r = evalE(e.r, c); if (!isNull(r) && !truthy(r)) return 0; return isNull(l) || isNull(r) ? null : 1; }
        if (e.op === "OR") { const l = evalE(e.l, c); if (truthy(l)) return 1; const r = evalE(e.r, c); if (truthy(r)) return 1; return isNull(l) || isNull(r) ? null : 0; }
        const l = evalE(e.l, c), r = evalE(e.r, c);
        if (isNull(l) || isNull(r)) return null;
        switch (e.op) {
          case "=": return cmpVals(l, r) === 0 ? 1 : 0;
          case "<>": case "!=": return cmpVals(l, r) !== 0 ? 1 : 0;
          case "<": return cmpVals(l, r) < 0 ? 1 : 0;
          case ">": return cmpVals(l, r) > 0 ? 1 : 0;
          case "<=": return cmpVals(l, r) <= 0 ? 1 : 0;
          case ">=": return cmpVals(l, r) >= 0 ? 1 : 0;
          case "+": return Number(l) + Number(r);
          case "-": return Number(l) - Number(r);
          case "*": return Number(l) * Number(r);
          case "/": return Number(r) === 0 ? null : Number(l) / Number(r);
          case "%": return Number(r) === 0 ? null : Number(l) % Number(r);
          case "||": return String(l) + String(r);
        }
        break;
      }
      case "fn": {
        if (e.over) { if (!c.win || !c.win.has(e)) throw new SQLError("窗口函数只能出现在 SELECT 或 ORDER BY 里"); return c.win.get(e); }
        if (AGG.has(e.name)) {
          if (!c.group) throw new SQLError(`${e.name}() 是聚合函数：需要配合 GROUP BY，或者整张表汇总成一行`);
          return aggregate(e.name, e, c.group.map((env) => Object.assign({}, c, { env, group: null })));
        }
        const a = e.args.map((x) => evalE(x, c));
        switch (e.name) {
          case "ROUND": { if (isNull(a[0])) return null; const k = Math.pow(10, a[1] || 0); return Math.round(Number(a[0]) * k + (a[0] >= 0 ? 1e-9 : -1e-9)) / k; }
          case "ABS": return isNull(a[0]) ? null : Math.abs(a[0]);
          case "UPPER": return isNull(a[0]) ? null : String(a[0]).toUpperCase();
          case "LOWER": return isNull(a[0]) ? null : String(a[0]).toLowerCase();
          case "LENGTH": return isNull(a[0]) ? null : String(a[0]).length;
          case "SUBSTR": case "SUBSTRING": return isNull(a[0]) ? null : String(a[0]).substr((a[1] || 1) - 1, a[2] == null ? undefined : a[2]);
          case "COALESCE": case "IFNULL": { for (const v of a) if (!isNull(v)) return v; return null; }
          case "NULLIF": return cmpVals(a[0], a[1]) === 0 ? null : a[0];
          default: throw new SQLError(`不支持函数 ${e.name}()`);
        }
      }
    }
    throw new SQLError("无法计算的表达式");
  }

  function exprText(e) {
    switch (e.k) {
      case "lit": return e.v === null ? "NULL" : typeof e.v === "string" ? `'${e.v}'` : String(e.v);
      case "col": return e.name;
      case "fn": return `${e.name}(${e.star ? "*" : (e.distinct ? "DISTINCT " : "") + e.args.map(exprText).join(", ")})${e.over ? " OVER (...)" : ""}`;
      case "bin": return `${exprText(e.l)} ${e.op} ${exprText(e.r)}`;
      case "neg": return `-${exprText(e.e)}`;
      case "case": return "CASE ... END";
      default: return "expr";
    }
  }

  // Compare two results for the practice checker (column names ignored, numbers within tolerance)
  function sameResult(a, b, ordered) {
    if (a.rows.length !== b.rows.length) return { ok: false, why: `行数不对：你返回 ${a.rows.length} 行，应该是 ${b.rows.length} 行` };
    if (a.columns.length !== b.columns.length) return { ok: false, why: `列数不对：你返回 ${a.columns.length} 列，应该是 ${b.columns.length} 列` };
    const norm = (v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
    const key = (r) => JSON.stringify(r.map(norm));
    const A = a.rows.map(key), B = b.rows.map(key);
    if (!ordered) { A.sort(); B.sort(); }
    for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return { ok: false, why: ordered ? `第 ${i + 1} 行的值或顺序不对` : "有些行的值不对" };
    return { ok: true };
  }

  return { run, parse, sameResult, SQLError };
});
