/* Minimal SVG plotting for the lesson widgets: lines, rectangles (bars), vertical/horizontal markers and dots. */
(function (root) {
  "use strict";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || mag * 10;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function plot(o) {
    const W = o.w || 560, H = o.h || 260, P = Object.assign({ l: 52, r: 14, t: 14, b: 30 }, o.pad || {});
    const [x0, x1] = o.x, [y0, y1] = o.y;
    const sx = (v) => P.l + (v - x0) / (x1 - x0 || 1) * (W - P.l - P.r);
    const sy = (v) => H - P.b - (v - y0) / (y1 - y0 || 1) * (H - P.t - P.b);
    const xf = o.xFmt || ((v) => v), yf = o.yFmt || ((v) => v);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || "chart")}">`;
    for (const t of (o.yTickVals || niceTicks(y0, y1, o.yTicks || 4))) {
      s += `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${sy(t)}" y2="${sy(t)}"/>`;
      s += `<text x="${P.l - 6}" y="${sy(t) + 4}" text-anchor="end">${esc(yf(t))}</text>`;
    }
    for (const t of (o.xTickVals || niceTicks(x0, x1, o.xTicks || 5))) {
      s += `<text x="${sx(t)}" y="${H - P.b + 16}" text-anchor="middle">${esc(xf(t))}</text>`;
    }
    s += `<line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${H - P.b}" y2="${H - P.b}"/>`;
    if (y0 < 0 && y1 > 0) s += `<line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${sy(0)}" y2="${sy(0)}"/>`;
    for (const r of o.rects || []) {
      const ya = sy(Math.max(r.y0, r.y1)), yb = sy(Math.min(r.y0, r.y1));
      s += `<rect x="${sx(r.x0)}" y="${ya}" width="${Math.max(sx(r.x1) - sx(r.x0), 0.5)}" height="${Math.max(yb - ya, 0)}" fill="${r.color}" opacity="${r.opacity == null ? 1 : r.opacity}" rx="${r.rx || 0}"/>`;
      if (r.text) s += `<text x="${(sx(r.x0) + sx(r.x1)) / 2}" y="${ya - 5}" text-anchor="middle" style="fill:#142033;font-weight:600">${esc(r.text)}</text>`;
    }
    for (const l of o.lines || []) {
      const pts = l.pts.filter((p) => isFinite(p[1]) && p[1] >= y0 - (y1 - y0) && p[1] <= y1 + (y1 - y0));
      if (!pts.length) continue;
      const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(Math.min(Math.max(p[1], y0), y1)).toFixed(1)}`).join("");
      s += `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="${l.width || 2}" ${l.dash ? `stroke-dasharray="${l.dash}"` : ""} stroke-linejoin="round"/>`;
    }
    for (const v of o.vlines || []) {
      s += `<line x1="${sx(v.x)}" x2="${sx(v.x)}" y1="${P.t}" y2="${H - P.b}" stroke="${v.color}" stroke-width="${v.width || 2}" ${v.dash ? `stroke-dasharray="${v.dash}"` : ""}/>`;
      if (v.label) s += `<text x="${sx(v.x) + (v.anchor === "end" ? -4 : 4)}" y="${P.t + 12 + (v.dy || 0)}" text-anchor="${v.anchor || "start"}" style="fill:${v.color};font-weight:600">${esc(v.label)}</text>`;
    }
    for (const h of o.hlines || []) {
      s += `<line x1="${P.l}" x2="${W - P.r}" y1="${sy(h.y)}" y2="${sy(h.y)}" stroke="${h.color}" stroke-width="${h.width || 1.5}" ${h.dash ? `stroke-dasharray="${h.dash}"` : ""}/>`;
      if (h.label) s += `<text x="${W - P.r - 4}" y="${sy(h.y) - 5}" text-anchor="end" style="fill:${h.color};font-weight:600">${esc(h.label)}</text>`;
    }
    for (const d of o.dots || []) s += `<circle cx="${sx(d.x)}" cy="${sy(d.y)}" r="${d.r || 3.5}" fill="${d.color}" ${d.stroke ? `stroke="${d.stroke}" stroke-width="1.5"` : ""}/>`;
    for (const e of o.errbars || []) s += `<line x1="${sx(e.x)}" x2="${sx(e.x)}" y1="${sy(e.lo)}" y2="${sy(e.hi)}" stroke="${e.color}" stroke-width="2"/>`;
    if (o.xLabel) s += `<text x="${W - P.r}" y="${H - 2}" text-anchor="end">${esc(o.xLabel)}</text>`;
    s += "</svg>";
    return s;
  }
  root.Charts = { plot, niceTicks };
})(typeof self !== "undefined" ? self : this);
