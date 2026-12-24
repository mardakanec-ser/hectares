/* Расчёт площадей. Без зависимостей от браузера и Wialon, чтобы проверять отдельно. */
(function (root) {
  'use strict';
  const RAD = Math.PI / 180;

  /* Местная плоская проекция WGS84: в пределах поля погрешность ничтожна. */
  function projection(lat0, lon0) {
    const a = 6378137, e2 = 0.00669437999014, s = Math.sin(lat0 * RAD);
    const w = Math.sqrt(1 - e2 * s * s);
    const kx = a / w * Math.cos(lat0 * RAD) * RAD;
    const ky = a * (1 - e2) / (w * w * w) * RAD;
    return {
      x: lon => (lon - lon0) * kx, y: lat => (lat - lat0) * ky,
      lon: x => lon0 + x / kx, lat: y => lat0 + y / ky
    };
  }

  function polyArea(p) {
    let s = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1];
    return Math.abs(s) / 2;
  }
  function polyPerimeter(p) {
    let s = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]);
    return s;
  }
  function inside(p, x, y) {
    let c = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > y) !== (p[j][1] > y) &&
        x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
    }
    return c;
  }

  /* zone: {id, rid, name, type: 2 полигон | 3 круг, points: [{lat, lon, r}]} */
  function makeField(zone) {
    let ll = zone.points.map(p => [p.lat, p.lon]);
    if (zone.type === 3) {
      const c = zone.points[0], pr = projection(c.lat, c.lon);
      ll = [];
      for (let i = 0; i < 96; i++) {
        const a = i / 96 * 2 * Math.PI;
        ll.push([pr.lat(c.r * Math.sin(a)), pr.lon(c.r * Math.cos(a))]);
      }
    }
    const last = ll[ll.length - 1];
    if (ll.length > 3 && last[0] === ll[0][0] && last[1] === ll[0][1]) ll.pop();
    if (ll.length < 3) return null;
    let a0 = 90, a1 = -90, o0 = 180, o1 = -180;
    for (const [la, lo] of ll) { a0 = Math.min(a0, la); a1 = Math.max(a1, la); o0 = Math.min(o0, lo); o1 = Math.max(o1, lo); }
    const proj = projection((a0 + a1) / 2, (o0 + o1) / 2);
    const poly = ll.map(p => [proj.x(p[1]), proj.y(p[0])]);
    const area = polyArea(poly);
    if (!(area > 0)) return null;
    return {
      id: zone.rid + '_' + zone.id, name: zone.name, ll, poly, proj, area, perimeter: polyPerimeter(poly),
      box: [proj.x(o0), proj.y(a0), proj.x(o1), proj.y(a1)], llbox: [a0, o0, a1, o1]
    };
  }

  /* Начало рабочих суток, в которые попадает момент t (секунды). */
  function dayStart(t, startMin) {
    const d = new Date((t - startMin * 60) * 1000);
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, startMin).getTime() / 1000);
  }
  function nextDay(ts) {
    const d = new Date(ts * 1000);
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes()).getTime() / 1000);
  }

  const DEFAULTS = {
    startMin: 0,        // начало рабочих суток, минуты от полуночи
    minRun: 60,         // мин. пробег, % от периметра поля
    turnSec: 120,       // время на разворот за пределами поля
    maxGapSec: 300,     // разрыв связи, через который линия не проводится
    maxSpeed: 0,        // быстрее этого движение считается перегоном, 0 = выкл.
    lowSpeed: false     // учитывать скорость, близкую к нулю
  };

  /* pts: {t, lat, lon, s, on|null} — массивы одинаковой длины по возрастанию времени */
  function detect(pts, field, options) {
    const o = Object.assign({}, DEFAULTS, options), n = pts.t.length, out = [];
    const [a0, o0, a1, o1] = field.llbox, P = field.proj;
    let cur = null, dEnd = -Infinity, dBeg = 0;
    const days = [];
    for (let i = 0; i < n; i++) {
      const la = pts.lat[i], lo = pts.lon[i];
      if (la < a0 || la > a1 || lo < o0 || lo > o1 || !inside(field.poly, P.x(lo), P.y(la))) continue;
      const t = pts.t[i];
      if (t >= dEnd) { dBeg = dayStart(t, o.startMin); dEnd = nextDay(dBeg); cur = { day: dBeg, visits: [[i, i]] }; days.push(cur); continue; }
      const v = cur.visits[cur.visits.length - 1];
      if (i === v[1] + 1 || t - pts.t[v[1]] <= o.turnSec) v[1] = i; else cur.visits.push([i, i]);
    }
    for (const d of days) {
      const seg = [], join = [], end = nextDay(d.day);
      let dur = 0, dist = 0, inDist = 0, max = 0, t0 = 0, t1 = 0;
      for (const [a, b] of d.visits) {
        let prev = -2;
        for (let i = Math.max(0, a - 1); i <= Math.min(n - 2, b); i++) {
          if (pts.t[i] < d.day || pts.t[i + 1] >= end) continue;
          const dt = pts.t[i + 1] - pts.t[i];
          if (dt <= 0 || dt > o.maxGapSec) continue;
          if (pts.on && !pts.on[i]) continue;
          if (!o.lowSpeed && !(pts.s[i] > 0 && pts.s[i + 1] > 0)) continue;
          const x1 = P.x(pts.lon[i]), y1 = P.y(pts.lat[i]), x2 = P.x(pts.lon[i + 1]), y2 = P.y(pts.lat[i + 1]);
          const L = Math.hypot(x2 - x1, y2 - y1), v = L / dt * 3.6;
          if (v > 150 || (o.maxSpeed > 0 && Math.max(v, Math.min(pts.s[i], pts.s[i + 1])) > o.maxSpeed)) continue;
          if (L > 0) { seg.push(x1, y1, x2, y2); join.push(prev === i - 1 ? 1 : 0); prev = i; }
          if (i < a || i >= b) continue;            // въезд и выезд: только для закраски
          dur += dt; dist += L; max = Math.max(max, pts.s[i], pts.s[i + 1]);
          if (inside(field.poly, (x1 + x2) / 2, (y1 + y2) / 2)) inDist += L;
          if (!t0) t0 = pts.t[i];
          t1 = pts.t[i + 1];
        }
      }
      if (!t0 || inDist < field.perimeter * o.minRun / 100 || (!o.lowSpeed && dur < 300)) continue;
      out.push({ fieldId: field.id, day: d.day, t0, t1, dur, dist, max, seg: Float64Array.from(seg), join: Uint8Array.from(join) });
    }
    return out;
  }

  /* Закрашивает выпуклый многоугольник, вызывая cell(index, x, y) для центров ячеек. */
  function fillConvex(g, q, cell) {
    let ymin = Infinity, ymax = -Infinity;
    for (const p of q) { if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; }
    const r0 = Math.max(0, Math.ceil((ymin - g.y0) / g.c - 0.5)), r1 = Math.min(g.h - 1, Math.floor((ymax - g.y0) / g.c - 0.5));
    for (let r = r0; r <= r1; r++) {
      const y = g.y0 + (r + 0.5) * g.c;
      let a = Infinity, b = -Infinity;
      for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
        const p = q[j], s = q[i];
        if ((p[1] <= y && s[1] >= y) || (s[1] <= y && p[1] >= y)) {
          if (p[1] === s[1]) { a = Math.min(a, p[0], s[0]); b = Math.max(b, p[0], s[0]); continue; }
          const x = p[0] + (s[0] - p[0]) * (y - p[1]) / (s[1] - p[1]);
          if (x < a) a = x; if (x > b) b = x;
        }
      }
      const c0 = Math.max(0, Math.ceil((a - g.x0) / g.c - 0.5)), c1 = Math.min(g.w - 1, Math.ceil((b - g.x0) / g.c - 0.5) - 1);
      for (let k = c0; k <= c1; k++) cell(r * g.w + k, g.x0 + (k + 0.5) * g.c, y);
    }
  }

  const gridCache = { key: '', g: null };
  function makeGrid(field, minWidth) {
    const [x0, y0, x1, y1] = field.box, box = (x1 - x0) * (y1 - y0);
    const c = Math.max(Math.min(minWidth / 8, 1), Math.sqrt(box / 9e6), 0.1), key = field.id + '|' + c;
    if (gridCache.key === key && gridCache.f === field) return gridCache.g;
    const g = { x0, y0, c, w: Math.ceil((x1 - x0) / c), h: Math.ceil((y1 - y0) / c) };
    g.mask = new Uint8Array(g.w * g.h);
    let n = 0;
    const p = field.poly, xs = [];
    for (let r = 0; r < g.h; r++) {
      const y = y0 + (r + 0.5) * c;
      xs.length = 0;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++)
        if ((p[i][1] > y) !== (p[j][1] > y)) xs.push((p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]);
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.max(0, Math.ceil((xs[i] - x0) / c - 0.5)), b = Math.min(g.w - 1, Math.ceil((xs[i + 1] - x0) / c - 0.5) - 1);
        for (let k = a; k <= b; k++) { g.mask[r * g.w + k] = 1; n++; }
      }
    }
    g.n = n; g.k = n ? field.area / n : 0;
    gridCache.key = key; gridCache.f = field; gridCache.g = g;
    return g;
  }

  /* works: [{seg, join, width, offset}]. Площади в м². gapMax — порог «огрех / остаток». */
  function coverage(field, works, opt) {
    const gapMax = (opt && opt.gapMax) || 10000;
    const g = makeGrid(field, Math.min(...works.map(w => w.width)));
    const cnt = new Uint8Array(g.mask.length), last = new Float32Array(g.mask.length);
    let S = 1;
    for (const w of works) {
      S += 10000;                                   // другая обработка: всегда повторный проход
      const hw = w.width / 2, off = w.offset || 0, back = Math.max(2 * w.width, 10), sg = w.seg;
      let pu = null;
      const put = (i, s) => {
        if (!g.mask[i]) return;
        if (!cnt[i]) cnt[i] = 1; else if (s - last[i] > back && cnt[i] < 255) cnt[i]++;
        if (s > last[i]) last[i] = s;
      };
      for (let k = 0, j = 0; k < sg.length; k += 4, j++) {
        const x1 = sg[k], y1 = sg[k + 1], x2 = sg[k + 2], y2 = sg[k + 3];
        const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
        const rx = uy, ry = -ux, a = off + hw, b = off - hw;   // правый и левый край
        const joined = w.join[j] && pu, s0 = S;
        if (joined) {                               // клин с внешней стороны поворота
          const cr = pu[0] * uy - pu[1] * ux, dt = pu[0] * ux + pu[1] * uy;
          if (dt > 0 && Math.abs(cr) > 1e-6) {
            const e = cr > 0 ? a : b;
            fillConvex(g, [[x1, y1], [x1 + pu[1] * e, y1 - pu[0] * e], [x1 + rx * e, y1 + ry * e]], i => put(i, s0));
          }
        }
        fillConvex(g, [[x1 + rx * a, y1 + ry * a], [x2 + rx * a, y2 + ry * a], [x2 + rx * b, y2 + ry * b], [x1 + rx * b, y1 + ry * b]],
          (i, x, y) => put(i, s0 + (x - x1) * ux + (y - y1) * uy));
        pu = [ux, uy]; S += L;
      }
    }
    let cov = 0, over = 0;
    for (let i = 0; i < cnt.length; i++) if (g.mask[i] && cnt[i]) { cov++; if (cnt[i] > 1) over++; }

    /* Связные непройденные участки: мелкие — огрехи (код 254 в cls), крупные — остаток. */
    const cls = new Uint8Array(cnt.length), st = new Int32Array(g.n - cov + 1), W = g.w, limit = gapMax / g.k;
    const gaps = [];
    let gap = 0, rest = 0;
    for (let i0 = 0; i0 < cnt.length; i0++) {
      if (!g.mask[i0] || cnt[i0] || cls[i0]) continue;
      let head = 0, tail = 0, sx = 0, sy = 0;
      st[tail++] = i0; cls[i0] = 2;
      while (head < tail) {
        const i = st[head++], c = i % W;
        sx += c; sy += (i - c) / W;
        if (c > 0) { const q = i - 1; if (g.mask[q] && !cnt[q] && !cls[q]) { cls[q] = 2; st[tail++] = q; } }
        if (c < W - 1) { const q = i + 1; if (g.mask[q] && !cnt[q] && !cls[q]) { cls[q] = 2; st[tail++] = q; } }
        if (i >= W) { const q = i - W; if (g.mask[q] && !cnt[q] && !cls[q]) { cls[q] = 2; st[tail++] = q; } }
        if (i + W < cnt.length) { const q = i + W; if (g.mask[q] && !cnt[q] && !cls[q]) { cls[q] = 2; st[tail++] = q; } }
      }
      if (cov && tail < limit) {
        for (let k = 0; k < tail; k++) cls[st[k]] = 1;
        gap += tail;
        if (tail * g.k >= 100) gaps.push({ area: tail * g.k, lat: field.proj.lat(g.y0 + (sy / tail + 0.5) * g.c), lon: field.proj.lon(g.x0 + (sx / tail + 0.5) * g.c) });
      } else rest += tail;
    }
    gaps.sort((a, b) => b.area - a.area);
    return { area: field.area, covered: cov * g.k, overlap: over * g.k, gap: gap * g.k, rest: rest * g.k, gaps, grid: g, cnt, cls };
  }

  root.HA = Object.assign(root.HA || {}, { projection, inside, makeField, detect, coverage, dayStart, nextDay, DEFAULTS });
})(typeof globalThis !== 'undefined' ? globalThis : window);
