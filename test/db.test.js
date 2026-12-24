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
