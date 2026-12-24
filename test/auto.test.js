require('../src/core.js'); require('../src/auto.js');
const test = require('node:test'), A = require('node:assert'), { HA } = globalThis;
const P = HA.projection(40, 48), o = Object.assign({}, HA.DEFAULTS);
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
/* путь по точкам [x, y] с заданной скоростью, шагом записи и шумом GPS */
function track(way, { v = 2.5, every = 10, noise = 1.5, t = 1790000000 } = {}) {
  const r = { t: [], lat: [], lon: [], s: [], on: null }; let need = 0, clock = 0;
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1], way[i]], T = Math.hypot(b[0] - a[0], b[1] - a[1]) / v;
    while (need <= clock + T) { const k = T ? (need - clock) / T : 0; r.t.push(Math.round(t + need)); r.lat.push(P.lat(a[1] + (b[1] - a[1]) * k + rnd() * noise)); r.lon.push(P.lon(a[0] + (b[0] - a[0]) * k + rnd() * noise)); r.s.push(Math.round(v * 3.6)); need += every; }
    clock += T;
  }
  return r;
}
const snake = (x0, y0, w, h, g, rot = 0) => { const out = []; for (let k = 0; (k + .5) * g < w; k++) { const x = (k + .5) * g, e = k % 2 ? [h, 0] : [0, h]; for (const y of e) out.push([x0 + x * Math.cos(rot) - y * Math.sin(rot), y0 + x * Math.sin(rot) + y * Math.cos(rot)]); } return out; };
const near = (a, b, p, m) => A.ok(Math.abs(a / b - 1) <= p, `${m}: ${a} вместо ${b}`);
const find = (w, t, z = []) => HA.auto.patches(track(w, t), z, o);

test('поле: контур, площадь и расстояние между проходами', () => {
  for (const [g, rot, every] of [[10, 0, 10], [6, 0.7, 10], [12, 1.2, 30], [24, 0.3, 20], [3, 0.4, 10]]) {
    const r = find(snake(0, 0, 300, 800, g, rot), { every }); A.equal(r.length, 1, `захват ${g}: ${r.length}`);
    near(r[0].field.area / 1e4, Math.round(300 / g - 0.01) * g * 0.08, 0.07, 'площадь при ' + g); near(r[0].gap, g, 0.12, 'шаг');
  }
});
test('проход через ряд: шаг всё равно верный', () => {
  const w = []; [0, 1].forEach(p => { for (let k = p; k < 30; k += 2) { const x = 5 + 10 * k, e = (k >> 1) % 2 ? [800, 0] : [0, 800]; e.forEach(y => w.push([x, y])); } });
  const r = find(w); A.equal(r.length, 1); near(r[0].gap, 10, 0.12, 'шаг'); near(r[0].field.area / 1e4, 24, 0.06, 'площадь');
});
test('обработка по кругу от края к центру', () => {
  const w = []; for (let k = 0; k < 14; k++) { const a = 5 + 10 * k; w.push([a, a], [300 - a, a], [300 - a, 600 - a], [a, 600 - a], [a, a + 10]); }
  const r = find(w); A.equal(r.length, 1); near(r[0].field.area / 1e4, 18, 0.08, 'площадь');
});
test('дорога туда-обратно много раз — не поле', () => {
  const road = q => Array.from({ length: 80 }, (_, i) => [i * 50, 300 * Math.sin(i / 9) + q]), w = [];
  for (let k = 0; k < 12; k++) { const l = road(k % 2 ? 4 : 0); w.push(...(k % 2 ? l.reverse() : l)); }
  A.equal(find(w, { v: 6, noise: 5 }).length, 0);
});
test('прямая узкая дорога с двумя полосами — не поле', () => {
  const w = []; for (let k = 0; k < 20; k++) w.push(...(k % 2 ? [[4, 2000], [4, 0]] : [[0, 0], [0, 2000]]));
  A.equal(find(w, { v: 6, noise: 4 }).length, 0);
});
test('объезд городских кварталов — не поле', () => {
  A.equal(find([...snake(0, 0, 1000, 800, 90), ...snake(0, 0, 800, 1000, 90, -Math.PI / 2).map(([x, y]) => [x, y + 800])], { v: 7 }).length, 0);
});
test('стоянка с дрожанием координат и двор — не поле', () => {
  const w = Array.from({ length: 1500 }, () => [rnd() * 60, rnd() * 60]); A.equal(find(w, { v: 1.5 }).length, 0);
});
test('два поля и дорога между ними', () => {
  const r = find([...snake(0, 0, 200, 600, 10), [900, 700], ...snake(1000, 0, 200, 600, 10)]); A.equal(HA.auto.group(r).length, 2);
});
test('участок внутри геозоны не предлагается повторно', () => {
  const z = HA.makeField({ id: 1, rid: 1, name: 'z', type: 2, points: [[-20, -20], [320, -20], [320, 820], [-20, 820]].map(([x, y]) => ({ lat: P.lat(y), lon: P.lon(x) })) });
  A.equal(find(snake(0, 0, 300, 800, 10), {}, [z]).length, 0);
  A.equal(find(snake(0, -60, 300, 920, 10), {}, [z]).length, 0, 'развороты за краем');
});
test('половины поля разными машинами собираются в один участок', () => {
  const g = HA.auto.group([...find(snake(0, 0, 150, 800, 10)), ...find(snake(150, 0, 150, 800, 10), { t: 1790900000 })]);
  A.equal(g.length, 1); near(g[0].field.area / 1e4, 24, 0.06, 'площадь'); A.equal(g[0].parts.length, 2);
});
test('работа на найденном участке считается обычным расчётом', () => {
  const r = find(snake(0, 0, 300, 800, 10))[0], w = HA.detect(r.pts, r.field, { minRun: 0 });
  A.equal(w.length, 1); w[0].width = 10; near(HA.coverage(r.field, w).covered / 1e4, 24, 0.07, 'гектары');
});
test('50 000 точек обрабатываются быстро', () => { const t = Date.now(); find(snake(0, 0, 1500, 2000, 6), { every: 4 }); A.ok(Date.now() - t < 8000, String(Date.now() - t)); });
