require('../src/core.js'); require('../src/db.js');
const test = require('node:test'), A = require('node:assert'), { HA } = globalThis, D = HA.db;
const f = HA.makeField({ id: 1, rid: 1, name: 'A', type: 2, points: [[40, 48], [40, 48.01], [40.01, 48.01], [40.01, 48]].map(([lat, lon]) => ({ lat, lon })) }); f.key = D.fieldKey(f);
const T = 1790000000, base = () => { const d = D.empty('h'); d.fields.set(f.key, f); d.units.set(5, { name: 'U', manual: { width: 12, offset: null }, at: 1 }); return d; };
const work = (t0, o) => Object.assign({ u: 5, fid: f.id, fk: f.key, day: t0, t0, t1: t0 + 3600, dur: 3000, dist: 9000, max: 9, width: 12, offset: 0, mw: null, mo: null, off: false, res: { covered: 1e5, overlap: 0, gap: 0, rest: 0 }, gapHa: 1, at: 100, seg: Float64Array.from([0, 0, 10, 0, 10, 0, 20, 5, 50, 0, 60, 0]), join: Uint8Array.from([0, 1, 0]) }, o);
const hours = (a, b) => { const s = new Set(); for (let t = a; t <= b; t += 600) s.add(Math.floor(t / 3600)); return s; };
test('файл: туда и обратно без потерь', async () => {
  const d = base(), w = D.put(d, work(T, { off: true, mw: 9.5 })), e = await D.fromBlob(await D.toBlob(d)), x = [...e.works.values()][0];
  for (const k of ['t0', 't1', 'dur', 'dist', 'width', 'mw', 'off', 'fk', 'res']) A.deepEqual(x[k], w[k], k);
  A.deepEqual([...x.seg], [...w.seg]); A.deepEqual([...x.join], [...w.join]); A.equal(D.fieldKey(e.fields.get(f.key)), f.key); A.equal(e.units.get(5).manual.width, 12);
});
test('повторная загрузка ничего не задваивает', async () => {
  const d = base(); D.put(d, work(T)); const blob = await D.toBlob(d);
  A.deepEqual(D.merge(d, await D.fromBlob(blob)), { added: 0, updated: 0, same: 1 }); A.equal(d.works.size, 1);
});
test('при совпадении остаётся более поздняя запись, в любом порядке', () => {
  for (const flip of [0, 1]) { const a = base(), b = base(); D.put(a, work(T)); D.put(b, work(T + 600, { at: 200 })); const [x, y] = flip ? [b, a] : [a, b]; D.merge(x, y); A.deepEqual([...x.works.values()].map(w => w.at), [200]); }
});
test('пересчёт заменяет запись и сохраняет ручные правки', () => {
  const d = base(); D.put(d, work(T, { off: true, mw: 9 }));
  D.replace(d, 5, new Set([f.id]), T - 9000, T + 9000, hours(T, T + 3600), [work(T + 60)], 300);
  A.equal(d.works.size, 1); const w = [...d.works.values()][0]; A.equal(w.off, true); A.equal(w.mw, 9); A.equal(w.at, 300);
});
test('сообщения на сервере удалены: история остаётся', () => {
  const d = base(); D.put(d, work(T)); D.replace(d, 5, new Set([f.id]), T - 9000, T + 9000, new Set(), [], 300); A.equal(d.works.size, 1);
});
test('исчезнувшая при пересчёте работа не возвращается из старого файла', async () => {
  const d = base(); D.put(d, work(T)); const old = await D.toBlob(d);
  D.replace(d, 5, new Set([f.id]), T - 9000, T + 9000, hours(T, T + 3600), [], 300); A.equal(d.works.size, 0);
  D.merge(d, await D.fromBlob(old)); A.equal(d.works.size, 0);
});
test('чужой и повреждённый файл отклоняются', async () => {
  await A.rejects(D.fromBlob(new Blob(['{"a":1}']))); await A.rejects(D.fromBlob(new Blob(['xx'])));
  const d = base(); D.put(d, work(T)); const j = D.pack(d); j.works[0].dur = '<b>'; await A.rejects(D.fromBlob(new Blob([JSON.stringify(j)])));
});
require('../src/auto.js');
const plot = (x, id, at) => { const p = HA.makeField({ id: 1, rid: 1, name: 'P' + id, type: 2, points: [[41, 48], [41, 48.01], [41.01, 48.01 + x], [41.01, 48 + x]].map(([lat, lon]) => ({ lat, lon })) }); p.id = 'auto_' + id; p.auto = { n: 1, gap: 10, at, off: false }; p.key = D.fieldKey(p); return p; };
const withPlot = (p, w) => { const d = base(); d.fields.set(p.key, p); D.put(d, work(T, Object.assign({ fid: p.id, fk: p.key }, w))); return d; };
test('один участок, найденный на двух компьютерах, не удваивает работу', async () => {
  const a = withPlot(plot(0, 'a', 5), { at: 5 }), b = withPlot(plot(0.001, 'b', 6), { at: 6 });
  D.merge(a, await D.fromBlob(await D.toBlob(b))); A.equal(a.works.size, 1); A.equal([...a.fields.values()].filter(f => f.auto).length, 1);
  const w = [...a.works.values()][0]; A.ok(a.fields.has(w.fk)); A.equal(a.fields.get(w.fk).id, w.fid);
});
test('перенос участка сохраняет место трека на карте', () => {
  const p = plot(0, 'a', 5), q = plot(0.003, 'a', 6), d = withPlot(p), w = [...d.works.values()][0], lon = p.proj.lon(w.seg[2]);
  D.rehome(d, p, q); A.ok(Math.abs(q.proj.lon(w.seg[2]) - lon) < 1e-9);
});
test('отклонённый участок не возвращается из старого файла', async () => {
  const p = plot(0, 'a', 5), d = withPlot(p), old = await D.toBlob(d); D.reject(d, p, 500); A.equal(d.works.size, 0);
  D.merge(d, await D.fromBlob(old)); A.equal(d.works.size, 0); A.equal(d.fields.get(p.key).auto.off, true);
  const e = D.empty('h'); D.merge(e, await D.fromBlob(old)); D.merge(e, await D.fromBlob(await D.toBlob(d))); A.equal(e.works.size, 0);
});
const own = (x, id, at) => { const p = plot(x, id, at); delete p.auto; p.id = 'own_' + id; p.own = { at, off: false }; p.key = D.fieldKey(p); return p; };
test('нарисованное поле без работ сохраняется в файле', async () => {
  const d = base(), p = own(0, 'a', 5); d.fields.set(p.key, p); const e = await D.fromBlob(await D.toBlob(d)); A.deepEqual(e.fields.get(p.key).own, { at: 5, off: false, gap: null }); A.equal(e.fields.get(p.key).id, 'own_a');
});
test('у нарисованного поля остаётся поздний контур, в любом порядке', async () => {
  for (const flip of [0, 1]) {
    const a = withPlot(own(0, 'a', 5), { at: 5 }), b = withPlot(own(0.001, 'a', 6), { at: 6 }), [x, y] = flip ? [b, a] : [a, b], key = own(0.001, 'a', 6).key;
    D.merge(x, await D.fromBlob(await D.toBlob(y))); const f = [...x.fields.values()].filter(q => q.own); A.equal(f.length, 1); A.equal(f[0].key, key); A.equal(x.works.size, 1); A.equal([...x.works.values()][0].fk, key);
  }
});
test('удалённое нарисованное поле не возвращается из старого файла', async () => {
  const p = own(0, 'a', 5), d = withPlot(p), old = await D.toBlob(d); D.reject(d, p, 500); D.merge(d, await D.fromBlob(old)); A.equal(d.works.size, 0); A.equal(d.fields.get(p.key).own.off, true);
});
test('вид работы и культура: файл, пересчёт и старая база без них', async () => {
  const d = base(); D.put(d, work(T, { aop: 'sow', mop: 'plow', crop: 'cotton' })); D.put(d, work(T + 9000, { aop: 'sow' })); D.put(d, work(T + 20000));
  const e = await D.fromBlob(await D.toBlob(d)), w = [...e.works.values()]; A.deepEqual(w.map(x => x.op), ['plow', 'sow', '']); A.equal(w[0].crop, 'cotton'); A.equal(w[2].crop, null);
  D.replace(e, 5, new Set([f.id]), T - 9000, T + 5000, hours(T, T + 3600), [work(T + 60)], 300); const x = [...e.works.values()].find(q => q.at === 300); A.equal(x.mop, 'plow'); A.equal(x.crop, 'cotton');
});
