require('../src/core.js');
const test = require('node:test'), A = require('node:assert'), { HA } = globalThis;
const la0 = 39.95, lo0 = 48.35, P = HA.projection(la0, lo0);
const near = (a, b, tol, m) => A.ok(Math.abs(a - b) <= tol, `${m || ''} ${a} != ${b} ±${tol}`);
const fieldOf = (pts, id = 1) => HA.makeField({ id, rid: 1, name: 'f', type: 2, points: pts.map(([x, y]) => ({ lat: P.lat(y), lon: P.lon(x) })) });
const rect = (w, h) => fieldOf([[0, 0], [w, 0], [w, h], [0, h]]);
/* проходы вдоль y; x — список осей проходов */
function passes(xs, y0, y1, { v = 2.5, step = 10, rot = 0, t = 1790000000 } = {}) {
  const r = { t: [], lat: [], lon: [], s: [], on: null }, c = Math.cos(rot), s = Math.sin(rot);
  let px = null, py;
  const add = (x, y) => {
    if (px !== null) t += Math.max(1, Math.round(Math.hypot(x - px, y - py) / v));
    px = x; py = y;
    r.t.push(t); r.lat.push(P.lat(x * s + y * c)); r.lon.push(P.lon(x * c - y * s)); r.s.push(v * 3.6);
  };
  xs.forEach((x, i) => {
    const a = i % 2 ? y1 : y0, b = i % 2 ? y0 : y1, n = Math.ceil(Math.abs(b - a) / step);
    for (let k = 0; k <= n; k++) add(x, a + (b - a) * k / n);
  });
  return r;
}
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const run = (f, p, width, o, offset) => { const w = HA.detect(p, f, o); A.equal(w.length, 1); w[0].width = width; w[0].offset = offset || 0; return { w: w[0], c: HA.coverage(f, w) }; };

test('площадь поля совпадает с геометрией', () => near(rect(500, 1000).area / 1e4, 50, 0.01));
test('полное покрытие встык: 100 %, перекрытий почти нет', () => {
  const { c } = run(rect(300, 1000), passes(seq(30, i => 5 + 10 * i), -20, 1020), 10);
  near(c.covered / 1e4, 30, 0.02); near(c.overlap / 1e4, 0, 0.05); near(c.gap, 0, 50);
});
test('перекрытие 1 м на каждом стыке', () => {
  const { c } = run(rect(271, 1000), passes(seq(30, i => 5 + 9 * i), -20, 1020), 10);
  near(c.covered / 1e4, 27.1, 0.03); near(c.overlap / 1e4, 2.9, 0.06);
});
test('просветы 2 м считаются огрехами', () => {
  const { c } = run(rect(358, 1000), passes(seq(30, i => 5 + 12 * i), -20, 1020), 10);
  near(c.covered / 1e4, 30, 0.03); near(c.gap / 1e4, 5.8, 0.05); near(c.rest, 0, 1);
});
test('половина поля: остальное — остаток, а не огрех', () => {
  const { c } = run(rect(600, 1000), passes(seq(30, i => 5 + 10 * i), -20, 1020), 10);
  near(c.covered / 1e4, 30, 0.03); near(c.rest / 1e4, 30, 0.03); near(c.gap, 0, 50);
});
test('наклонное поле даёт тот же результат', () => {
  const a = 0.6, R = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const f = fieldOf([R(0, 0), R(271, 0), R(271, 1000), R(0, 1000)]);
  const { c } = run(f, passes(seq(30, i => 5 + 9 * i), -20, 1020, { rot: a }), 10);
  near(c.covered / 1e4, 27.1, 0.03); near(c.overlap / 1e4, 2.9, 0.08);
});
test('редкие точки (раз в 40 с) не меняют площадь прямых проходов', () => {
  const { c } = run(rect(300, 1000), passes(seq(30, i => 5 + 10 * i), 0, 1000, { step: 100 }), 10);
  near(c.covered / 1e4, 30, 0.05);
});
test('смещение агрегата сдвигает полосу вправо', () => {
  const f = rect(300, 1000), p = passes([100], 0, 1000);
  const { c } = run(f, p, 10, { minRun: 20 }, 5);
  near(c.covered / 1e4, 1, 0.01);
  const g = c.grid, r = Math.floor(g.h / 2);
  let a = -1, b = -1; for (let k = 0; k < g.w; k++) if (c.cnt[r * g.w + k]) { if (a < 0) a = k; b = k; }
  near((a + b + 1) / 2 * g.c, 105, 0.7);
});
test('две машины по одному месту: площадь один раз, всё в перекрытии', () => {
  const f = rect(300, 1000), xs = seq(30, i => 5 + 10 * i);
  const w1 = HA.detect(passes(xs, 0, 1000), f)[0], w2 = HA.detect(passes(xs, 0, 1000), f)[0];
  w1.width = w2.width = 10;
  const c = HA.coverage(f, [w1, w2]);
  near(c.covered / 1e4, 30, 0.03); near(c.overlap / 1e4, 30, 0.1);
});
test('проезд через поле по дороге не считается обработкой', () => {
  A.equal(HA.detect(passes([100], -200, 1200, { v: 12 }), rect(300, 1000)).length, 0);
});
test('датчик работы: без него полоса не закрашивается', () => {
  const p = passes(seq(30, i => 5 + 10 * i), 0, 1000), f = rect(300, 1000);
  p.on = p.t.map((_, i) => i < p.t.length / 2);
  const { c } = run(f, p, 10); near(c.covered / 1e4, 15, 0.1);
});
test('разрыв связи: прямая через поле не дорисовывается', () => {
  const p = passes(seq(30, i => 5 + 10 * i), 0, 1000), f = rect(300, 1000);
  for (const k of ['t', 'lat', 'lon', 's']) p[k].splice(1010, 1010);   // пропали проходы 11–20
  const { c } = run(f, p, 10); near(c.covered / 1e4, 20, 0.15);
});
test('ограничение скорости убирает перегон', () => {
  const p = passes(seq(30, i => 5 + 10 * i), 0, 1000, { v: 10 }), f = rect(300, 1000);
  A.equal(HA.detect(p, f, { maxSpeed: 25 }).length, 0); A.equal(HA.detect(p, f).length, 1);
});
test('работа делится по рабочим суткам', () => {
  const f = rect(300, 1000), d = HA.dayStart(1790000000, 0) + 86400;
  const p = passes(seq(30, i => 5 + 10 * i), 0, 1000, { t: d - 6000 });
  A.equal(HA.detect(p, f, { minRun: 20 }).length, 2);
  A.equal(HA.detect(p, f, { minRun: 20, startMin: 420 }).length, 1);
});
test('круглая геозона', () => {
  const f = HA.makeField({ id: 1, rid: 1, name: 'c', type: 3, points: [{ lat: la0, lon: lo0, r: 200 }] });
  near(f.area, Math.PI * 4e4, 120);
});
test('поле 1000 га считается быстро', () => {
  const f = rect(2500, 4000), t = Date.now();
  const w = HA.detect(passes(seq(125, i => 10 + 20 * i), 0, 4000, { step: 40 }), f, { minRun: 20 });
  A.equal(w.length, 3); w.forEach(x => { x.width = 20; });
  const c = HA.coverage(f, w);
  near(c.covered / 1e4, 1000, 2); A.ok(Date.now() - t < 4000);
});
