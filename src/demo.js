/* Вымышленные поля, техника и треки для показа без подключения к серверу. */
(function (root) {
  'use strict';
  function demo() {
    const la0 = 39.93, lo0 = 48.36, P = root.HA.projection(la0, lo0);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const F = [
      { name: 'Поле 1 · канал', x: 0, y: 0, w: 620, h: 1050, a: 0.12 }, { name: 'Поле 2', x: 700, y: 60, w: 540, h: 900, a: 0.12 },
      { name: 'Поле 3 · дальнее', x: 1330, y: 130, w: 480, h: 980, a: 0.12 }, { name: 'Поле 4', x: 120, y: -900, w: 700, h: 760, a: 0.05 },
      { name: 'Поле 5 · сад', x: 920, y: -840, w: 420, h: 700, a: 0.05 },
      { name: '', x: 1500, y: -760, w: 470, h: 640, a: 0.3, free: true }      // без геозоны: находится по треку
    ];
    const zones = F.filter(f => !f.free).map((f, i) => ({ rid: 1, resource: 'Демо', id: i + 1, name: f.name, type: 2,
      points: [[0, 0], [f.w, -20], [f.w + 15, f.h], [30, f.h - 30]].map(([x, y]) => { const q = rot(x, y, f.a); return { lat: P.lat(q[1] + f.y), lon: P.lon(q[0] + f.x), r: 0 }; }) }));
    const units = [{ id: 11, name: 'Трактор 01', op: 'sow', width: 12, offset: 0, sensors: [] }, { id: 12, name: 'Трактор 02', op: 'plow', width: 9, offset: 0, sensors: [] }, { id: 13, name: 'Опрыскиватель 03', op: 'spray', width: null, offset: 0, sensors: [] }];
    const now = new Date(), day0 = d => new Date(now.getFullYear(), now.getMonth(), now.getDate() - d, 7, 30).getTime() / 1000;
    /* день назад, объект, поле, шаг между проходами, доля поля от/до, скорость м/с, пропущенный проход */
    const plan = [[4, 11, 0, 11.6, 0, 0.55, 2.6, 12], [3, 11, 0, 11.6, 0.55, 1, 2.6, -1], [3, 12, 1, 8.4, 0, 1, 2.4, 20], [2, 12, 2, 9.6, 0, 0.7, 2.5, -1], [2, 11, 3, 11.7, 0, 1, 2.7, 31], [1, 13, 3, 24, 0, 1, 3.6, -1], [1, 12, 4, 8.7, 0, 0.8, 2.3, 9], [4, 13, 5, 23.6, 0, 1, 3.4, -1]];
    const tracks = {};
    for (const [d, u, fi, step, a, b, v, skip] of plan) {
      const f = F[fi], p = tracks[u] = tracks[u] || []; let t = Math.round(day0(d)), px = null, py;
      const go = (x, y) => { const q = rot(x + (rnd() - .5) * .5, y, f.a); if (px !== null) t += Math.max(1, Math.round(Math.hypot(x - px, y - py) / v)); px = x; py = y; p.push([t, P.lat(q[1] + f.y), P.lon(q[0] + f.x), Math.round(v * 3.6)]); };
      let k = 0;
      for (let x = f.w * a + step / 2; x < f.w * b + step / 2; x += step, k++) {
        if (k === skip) continue;
        const up = k % 2 === 0, n = Math.ceil(f.h / 30);
        for (let i = 0; i <= n; i++) go(x, -15 + (f.h + 30) * (up ? i / n : 1 - i / n));
      }
    }
    return {
      demo: true, user: 'Демо', host: 'demo', units: async () => units, zones: async () => zones, bindings: async () => [],
      points: async (unit, from, to) => { const r = { t: [], lat: [], lon: [], s: [], on: null }; for (const m of tracks[unit.id] || []) if (m[0] >= from && m[0] < to) { r.t.push(m[0]); r.lat.push(m[1]); r.lon.push(m[2]); r.s.push(m[3]); } return r; }
    };
  }
  root.HA = Object.assign(root.HA || {}, { demo });
})(window);
