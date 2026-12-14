/* Finance maths used by the interactive lessons. Pure functions, no DOM; runs in the browser and in Node. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Fin = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Seeded random numbers so every chart is reproducible
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return function () {
      s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  function normals(n, seed) {
    const r = rng(seed), out = [];
    while (out.length < n) {
      const u = Math.max(r(), 1e-12), v = r();
      const m = Math.sqrt(-2 * Math.log(u));
      out.push(m * Math.cos(2 * Math.PI * v), m * Math.sin(2 * Math.PI * v));
    }
    return out.slice(0, n);
  }
  // Student-t draws (fat tails), scaled to unit variance
  function studentT(n, df, seed) {
    const z = normals(n * (df + 1), seed), out = [];
    for (let i = 0; i < n; i++) {
      let chi = 0;
      for (let k = 0; k < df; k++) { const g = z[n + i * df + k]; chi += g * g; }
      out.push(z[i] / Math.sqrt(chi / df) * Math.sqrt((df - 2) / df));
    }
    return out;
  }

  // Standard normal CDF and inverse CDF
  function ncdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804014327 * Math.exp(-x * x / 2);
    const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x > 0 ? 1 - p : p;
  }
  function npdf(x) { return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }
  function ninv(p) {
    // Acklam's rational approximation
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const lo = 0.02425, hi = 1 - lo;
    let q, r;
    if (p < lo) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > hi) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
  const std = (x) => { const m = mean(x); return Math.sqrt(x.reduce((s, v) => s + (v - m) * (v - m), 0) / (x.length - 1)); };

  // VaR and Expected Shortfall as positive loss numbers
  function historicalVaR(returns, conf) {
    const s = returns.slice().sort((a, b) => a - b);
    const k = Math.floor((1 - conf) * s.length);
    const tail = s.slice(0, Math.max(k, 1));
    return { var: -s[Math.max(k - 1, 0)], es: -mean(tail) };
  }
  function normalVaR(returns, conf) {
    const m = mean(returns), sd = std(returns), z = ninv(conf);
    return { var: -(m - z * sd), es: -(m - sd * npdf(z) / (1 - conf)) };
  }

  // EWMA volatility known at the start of each day
  function ewmaVol(returns, lambda, seedVar) {
    let v = seedVar != null ? seedVar : returns.slice(0, 20).reduce((s, x) => s + x * x, 0) / 20;
    return returns.map((r) => { const out = Math.sqrt(v); v = lambda * v + (1 - lambda) * r * r; return out; });
  }

  // Kupiec proportion-of-failures test
  function kupiec(n, x, conf) {
    const p = 1 - conf, ph = x / n;
    const ll = (q) => (n - x) * Math.log(1 - q) + (x > 0 ? x * Math.log(q) : 0);
    const lr = x === 0 ? -2 * n * Math.log(1 - p) : -2 * (ll(p) - ll(ph));
    return { lr, p: chi2sf1(lr), expected: n * p };
  }
  function chi2sf1(x) { return 2 * (1 - ncdf(Math.sqrt(Math.max(x, 0)))); }
  // Basel traffic light for 250 days at 99%
  function baselZone(exceptions) { return exceptions <= 4 ? "green" : exceptions <= 9 ? "amber" : "red"; }

  // Black-Scholes call and put with Greeks (r continuous, no dividends)
  function bs(S, K, T, r, vol) {
    const sq = vol * Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + vol * vol / 2) * T) / sq, d2 = d1 - sq;
    const df = Math.exp(-r * T);
    return {
      call: S * ncdf(d1) - K * df * ncdf(d2), put: K * df * ncdf(-d2) - S * ncdf(-d1),
      deltaCall: ncdf(d1), deltaPut: ncdf(d1) - 1, gamma: npdf(d1) / (S * sq),
      vega: S * npdf(d1) * Math.sqrt(T) / 100,                 // per 1 vol point
      thetaCall: (-S * npdf(d1) * vol / (2 * Math.sqrt(T)) - r * K * df * ncdf(d2)) / 365, // per day
      d1, d2,
    };
  }
  function mcCall(S, K, T, r, vol, n, seed) {
    const z = normals(n, seed), df = Math.exp(-r * T);
    const pay = z.map((e) => Math.max(S * Math.exp((r - vol * vol / 2) * T + vol * Math.sqrt(T) * e) - K, 0) * df);
    const m = mean(pay);
    return { price: m, se: std(pay) / Math.sqrt(n) };
  }

  // Bonds: annual coupons, yield as a decimal
  function bond(face, coupon, years, y) {
    let price = 0, dur = 0, conv = 0;
    for (let t = 1; t <= years; t++) {
      const cf = face * coupon + (t === years ? face : 0), pv = cf / Math.pow(1 + y, t);
      price += pv; dur += t * pv; conv += t * (t + 1) * pv;
    }
    const mac = dur / price, mod = mac / (1 + y);
    return { price, macaulay: mac, modified: mod, convexity: conv / (price * Math.pow(1 + y, 2)) };
  }

  // IFRS 9 expected credit loss
  function ecl(pd12, lgd, ead, stage, yearsLeft) {
    const lifetimePD = 1 - Math.pow(1 - pd12, yearsLeft);
    const pd = stage === 1 ? pd12 : stage === 2 ? lifetimePD : 1;
    return { pd, lifetimePD, ecl: pd * lgd * ead };
  }

  // Simple LBO: EBITDA grows, all free cash flow repays debt
  function lbo(o) {
    const entryEV = o.ebitda * o.entryMultiple, debt0 = o.ebitda * o.leverage, equity0 = entryEV - debt0 + o.fees;
    let ebitda = o.ebitda, debt = debt0;
    for (let y = 1; y <= o.years; y++) {
      ebitda *= 1 + o.growth;
      const interest = debt * o.rate, fcf = ebitda * o.cashConversion - interest;
      debt = Math.max(debt - fcf, 0);
    }
    const exitEV = ebitda * o.exitMultiple, equity1 = exitEV - debt;
    const moic = equity1 / equity0, irr = Math.pow(Math.max(moic, 0), 1 / o.years) - 1;
    const growthPart = (ebitda - o.ebitda) * o.entryMultiple;
    const multiplePart = ebitda * (o.exitMultiple - o.entryMultiple);
    const deleverPart = debt0 - debt;
    return { entryEV, debt0, equity0, exitEV, debtExit: debt, equity1, moic, irr, ebitdaExit: ebitda,
             bridge: { growth: growthPart, multiple: multiplePart, deleveraging: deleverPart, fees: -o.fees } };
  }

  // A single customer cohort: customers churn, survivors expand spending
  function cohort(start, churn, expansion, months) {
    const rows = [];
    let n = start, revPer = 1;
    for (let m = 0; m <= months; m++) {
      rows.push({ month: m, customers: n, revenue: n * revPer });
      n *= 1 - churn; revPer *= 1 + expansion;
    }
    const last = rows[rows.length - 1];
    return { rows, nrr: last.revenue / rows[0].revenue, grr: last.customers / rows[0].customers, logoRetention: last.customers / start };
  }

  // Polynomial least squares (normal equations, small degree) for the overfitting lesson
  function polyfit(xs, ys, deg) {
    const n = deg + 1, A = Array.from({ length: n }, () => Array(n + 1).fill(0));
    for (let i = 0; i < xs.length; i++) {
      const p = [];
      for (let k = 0; k < n; k++) p.push(Math.pow(xs[i], k));
      for (let r = 0; r < n; r++) { for (let c = 0; c < n; c++) A[r][c] += p[r] * p[c]; A[r][n] += p[r] * ys[i]; }
    }
    for (let r = 0; r < n; r++) A[r][r] += 1e-9;   // tiny ridge keeps the system solvable
    for (let c = 0; c < n; c++) {                  // Gaussian elimination with pivoting
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((row, i) => row[n] / row[i]);
  }
  const polyval = (coef, x) => coef.reduce((s, c, k) => s + c * Math.pow(x, k), 0);
  const mse = (coef, xs, ys) => mean(xs.map((x, i) => Math.pow(polyval(coef, x) - ys[i], 2)));

  return { rng, normals, studentT, ncdf, npdf, ninv, mean, std, historicalVaR, normalVaR, ewmaVol, kupiec, chi2sf1,
           baselZone, bs, mcCall, bond, ecl, lbo, cohort, polyfit, polyval, mse };
});
