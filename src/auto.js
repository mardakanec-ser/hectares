/* Поиск работы по одному треку, без геозоны: соседние параллельные проходы собираются в участок. */
(function (root) {
  'use strict';
  const STEP = 10, SIDE = 40, CELL = 40, MAX_FIELD = 1e7;   // м; геозоны крупнее 1000 га полями не считаются
  const has = (f, la, lo) => la >= f.llbox[0] && la <= f.llbox[2] && lo >= f.llbox[1] && lo <= f.llbox[3] && root.HA.inside(f.poly, f.proj.x(lo), f.proj.y(la));
  const median = a => { if (!a.length) return 0; a.sort((x, y) => x - y); return a[a.length >> 1]; };

  function hash(X, Y) {
    const m = new Map(), key = (a, b) => a * 1e6 + b;
    for (let i = 0; i < X.length; i++) { const k = key(Math.floor(X[i] / CELL), Math.floor(Y[i] / CELL)); const c = m.get(k); c ? c.push(i) : m.set(k, [i]); }
    return (i, r, fn) => {
      const a = Math.floor(X[i] / CELL), b = Math.floor(Y[i] / CELL);
      for (let p = a - r; p <= a + r; p++) for (let q = b - r; q <= b + r; q++) { const c = m.get(key(p, q)); if (c) for (const j of c) fn(j); }
    };
  }

  /* Участки одной машины: [{ll: точки проходов, gap: расстояние между проходами, pts: кусок трека}] */
  function patches(p, zones, o) {
    const n = p.t.length; if (n < 10) return [];
    const small = zones.filter(f => f.area <= MAX_FIELD), P = root.HA.projection(p.lat[0], p.lon[0]), vmax = o.maxSpeed || 30;
    const X = [], Y = [], HX = [], HY = [], S = [], I = [], D = [];
    let s = 0;
    /* Внутри геозон ищет обычный расчёт; разворот за краем геозоны — тоже часть той же работы */
    const known = new Uint8Array(n);
    for (let i = 0, z = -1; i < n; i++) if (small.some(f => has(f, p.lat[i], p.lon[i]))) { if (z >= 0 && p.t[i] - p.t[z] <= Math.max(o.turnSec, 60)) known.fill(1, z, i); known[i] = 1; z = i; }
    for (let i = 0; i + 1 < n; i++) {
      const dt = p.t[i + 1] - p.t[i], x1 = P.x(p.lon[i]), y1 = P.y(p.lat[i]), x2 = P.x(p.lon[i + 1]), y2 = P.y(p.lat[i + 1]), L = Math.hypot(x2 - x1, y2 - y1);
      s += L;
      if (dt <= 0 || dt > o.maxGapSec || L < 0.5 || L / dt * 3.6 > vmax || (p.on && !p.on[i]) || (!o.lowSpeed && !(p.s[i] > 0 && p.s[i + 1] > 0))) continue;
      if (known[i] || known[i + 1]) continue;
      const last = S.length ? S[S.length - 1] : -Infinity, day = root.HA.dayStart(p.t[i], o.startMin || 0);
      for (let q = Math.max(s - L, last + STEP); q <= s; q += STEP) { const k = 1 - (s - q) / L; X.push(x1 + (x2 - x1) * k); Y.push(y1 + (y2 - y1) * k); HX.push((x2 - x1) / L); HY.push((y2 - y1) / L); S.push(q); I.push(i); D.push(day); }
    }
    const N = X.length; if (N < 50) return [];
    const near = hash(X, Y), up = Int32Array.from({ length: N }, (_, i) => i);
    const find = i => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    const side = [new Float32Array(N).fill(NaN), new Float32Array(N).fill(NaN)], par = new Uint8Array(N);
    const parallel = (i, j, fn) => {
      if (Math.abs(S[i] - S[j]) < 80 || Math.abs(HX[i] * HX[j] + HY[i] * HY[j]) < 0.966) return;
      const dx = X[j] - X[i], dy = Y[j] - Y[i];
      if (Math.abs(dx * HX[i] + dy * HY[i]) <= STEP * 0.6) fn(dx * HY[i] - dy * HX[i]);
    };
    for (let i = 0; i < N; i++) {
      const b = [SIDE, SIDE], at = [-1, -1], bd = [SIDE, SIDE];
      near(i, 1, j => parallel(i, j, v => { const a = Math.abs(v), k = v > 0 ? 1 : 0; if (a < 1.5) return; if (a < b[k]) { b[k] = a; at[k] = j; } if (a < bd[k] && D[i] === D[j]) { bd[k] = a; side[k][i] = a; } }));
      for (const j of at) if (j >= 0) { par[i] = 1; up[find(i)] = find(j); }
    }
    for (let i = 1; i < N; i++) if (par[i] && par[i - 1] && S[i] - S[i - 1] < STEP * 1.5) up[find(i)] = find(i - 1);
    const run = new Float32Array(N);                       // длина прямого хода, в который входит точка
    for (let i = 0, a = 0; i < N; i++) if (i === N - 1 || S[i + 1] - S[i] > STEP * 1.5 || HX[i] * HX[i + 1] + HY[i] * HY[i + 1] < 0.9) { run.fill(S[i] - S[a] + STEP, a, i + 1); a = i + 1; }
    const groups = new Map();
    for (let i = 0; i < N; i++) if (par[i]) { const r = find(i); groups.has(r) ? groups.get(r).push(i) : groups.set(r, [i]); }

    const out = [];
    for (const g of groups.values()) {
      if (g.length * STEP < 500 || median(g.map(i => run[i])) < 60) continue;
      const gap = median(g.flatMap(i => [side[0][i], side[1][i]]).filter(v => v === v));
      if (!gap || g.length * STEP * gap < 3000) continue;
      /* Поле, а не дорога: вокруг точки занята широкая полоса, и проходы заполняют её без больших пустот */
      const reach = Math.max(60, 2.3 * gap), rad = Math.ceil(reach / CELL), mine = new Set(g), wide = [], fill = [], every = Math.max(1, Math.floor(g.length / 400));
      for (let q = 0; q < g.length; q += every) {
        const i = g[q], slots = new Set([0]); let lo = 0, hi = 0;
        near(i, rad, j => mine.has(j) && parallel(i, j, v => { if (Math.abs(v) > reach) return; lo = Math.min(lo, v); hi = Math.max(hi, v); slots.add(Math.round(v / gap)); }));
        wide.push(hi - lo); fill.push(slots.size / (Math.round(hi / gap) - Math.round(lo / gap) + 1) * (slots.size >= 3 ? 1 : 0));
      }
      if (median(wide) < Math.max(20, 1.8 * gap) || median(fill) < 0.6) continue;
      const ll = g.map(i => [P.lat(Y[i]), P.lon(X[i])]), f = contour(ll, gap); if (!f || f.area < 3000) continue;
      const m = 200 / 111000, keep = { t: [], lat: [], lon: [], s: [], on: p.on ? [] : null }, i0 = Math.max(0, I[g[0]] - 20), i1 = Math.min(n - 1, I[g[g.length - 1]] + 20);
      for (let i = i0; i <= i1; i++) if (p.lat[i] > f.llbox[0] - m && p.lat[i] < f.llbox[2] + m && p.lon[i] > f.llbox[1] - 1.5 * m && p.lon[i] < f.llbox[3] + 1.5 * m) { for (const k of ['t', 'lat', 'lon', 's']) keep[k].push(p[k][i]); if (p.on) keep.on.push(p.on[i]); }
      out.push({ ll, gap, field: f, pts: keep });
    }
    return out;
  }

  function simplify(p, tol) {
    if (p.length < 3) return p;
    const a = p[0], b = p[p.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; let m = 0, k = 0;
    for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((p[i][0] - a[0]) * (b[1] - a[1]) - (p[i][1] - a[1]) * (b[0] - a[0])) / L; if (d > m) { m = d; k = i; } }
    return m <= tol ? [a, b] : [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)];
  }

  /* Предполагаемый контур: поперёк проходов идём полосами и берём их крайние точки */
  function contour(ll, gap) {
    let la = 0, lo = 0; for (const q of ll) { la += q[0]; lo += q[1]; }
    const P = root.HA.projection(la / ll.length, lo / ll.length), xy = ll.map(q => [P.x(q[1]), P.y(q[0])]);
    let c = 0, s = 0;
    for (let i = 1; i < xy.length; i++) { const dx = xy[i][0] - xy[i - 1][0], dy = xy[i][1] - xy[i - 1][1], L = dx * dx + dy * dy; if (L > 1 && L < 400) { c += (dx * dx - dy * dy) / L; s += 2 * dx * dy / L; } }
    const a = Math.atan2(s, c) / 2, ux = Math.cos(a), uy = Math.sin(a), bin = Math.max(gap, 8);
    const U = xy.map(q => q[0] * ux + q[1] * uy), V = xy.map(q => q[0] * uy - q[1] * ux);
    let v0 = Infinity, v1 = -Infinity; for (const v of V) { if (v < v0) v0 = v; if (v > v1) v1 = v; }
    const n = Math.max(1, Math.round((v1 - v0) / bin)), w = (v1 - v0) / n || bin, lo_ = new Array(n + 1).fill(Infinity), hi_ = new Array(n + 1).fill(-Infinity);
    V.forEach((v, i) => { const k = Math.round((v - v0) / w); lo_[k] = Math.min(lo_[k], U[i]); hi_[k] = Math.max(hi_[k], U[i]); });
    const rows = []; for (let k = 0; k <= n; k++) if (lo_[k] < hi_[k]) rows.push([v0 + k * w, lo_[k], hi_[k]]);
    if (rows.length < 2) return null;
    const mid = (k, c_) => { const z = [rows[Math.max(0, k - 1)][c_], rows[k][c_], rows[Math.min(rows.length - 1, k + 1)][c_]].sort((x, y) => x - y); return z[1]; };
    const A = [], B = [], e = STEP / 2;
    rows.forEach((r, k) => { A.push([r[0], mid(k, 1) - e]); B.push([r[0], mid(k, 2) + e]); });
    for (const z of [A, B]) { z.unshift([z[0][0] - gap / 2, z[0][1]]); z.push([z[z.length - 1][0] + gap / 2, z[z.length - 1][1]]); }
    const poly = [...simplify(A, 3), ...simplify(B, 3).reverse()].map(([v, u]) => [u * ux + v * uy, u * uy - v * ux]);
    return root.HA.makeField({ id: 0, rid: 0, name: '', type: 2, points: poly.map(q => ({ lat: P.lat(q[1]), lon: P.lon(q[0]) })) });
  }

  /* Доля площади a, лежащая в b */
  function share(a, b) {
    if (a.llbox[2] < b.llbox[0] || b.llbox[2] < a.llbox[0] || a.llbox[3] < b.llbox[1] || b.llbox[3] < a.llbox[1]) return 0;
    let n = 0, k = 0; const Q = 24, [x0, y0, x1, y1] = a.box;
    for (let i = 0; i < Q; i++) for (let j = 0; j < Q; j++) { const x = x0 + (i + .5) / Q * (x1 - x0), y = y0 + (j + .5) / Q * (y1 - y0); if (root.HA.inside(a.poly, x, y)) { n++; if (has(b, a.proj.lat(y), a.proj.lon(x))) k++; } }
    return n ? k / n : 0;
  }
  const overlap = (a, b) => Math.max(share(a, b), share(b, a));
  /* Соседние куски одного поля: полоса рядом с a продолжается в b */
  function touches(a, b) {
    const f = b.field, L = Math.min(Math.sqrt(a.field.area), Math.sqrt(f.area)), P = a.field.proj, d = 1.6 * Math.max(a.gap, b.gap || 0); let k = 0;
    for (let i = 1; i < a.ll.length; i++) {
      const x = P.x(a.ll[i][1]), y = P.y(a.ll[i][0]), dx = x - P.x(a.ll[i - 1][1]), dy = y - P.y(a.ll[i - 1][0]), q = Math.hypot(dx, dy); if (q < 1 || q > 20) continue;
      for (const z of [d, -d]) if (has(f, P.lat(y - dx / q * z), P.lon(x + dy / q * z)) && !has(a.field, P.lat(y - dx / q * z), P.lon(x + dy / q * z))) { k++; break; }
    }
    return k * STEP > 0.4 * L;
  }
  /* Точки проходов из уже посчитанной работы */
  function lines(w, f) {
    const ll = []; let rest = 0;
    for (let k = 0; k < w.seg.length; k += 4) {
      const [x1, y1, x2, y2] = w.seg.subarray(k, k + 4), L = Math.hypot(x2 - x1, y2 - y1); if (!w.join[k / 4]) rest = 0;
      for (; rest <= L; rest += STEP) { const x = x1 + (x2 - x1) * rest / L, y = y1 + (y2 - y1) * rest / L; if (root.HA.inside(f.poly, x, y)) ll.push([f.proj.lat(y), f.proj.lon(x)]); }
      rest -= L;
    }
    return ll;
  }
  const same = (a, b) => overlap(a.field, b.field) > 0.3 || touches(a, b);
  function join(a, b) { const ll = a.ll.concat(b.ll), gap = a.ll.length >= b.ll.length ? a.gap : b.gap; return { ll, gap, field: contour(ll, gap) || a.field, parts: [...(a.parts || [a]), ...(b.parts || [b])] }; }
  function group(list) {
    const out = [];
    for (let p of list) { p = Object.assign({ parts: [p] }, p); for (let k = 0; k < out.length; k++) if (same(p, out[k]) || same(out[k], p)) { p = join(out[k], p); out.splice(k, 1); k = -1; } out.push(p); }
    return out;
  }

  root.HA = Object.assign(root.HA || {}, { auto: { lines, patches, contour, group, join, same, share, overlap } });
})(typeof globalThis !== 'undefined' ? globalThis : window);
