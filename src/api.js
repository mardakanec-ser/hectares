/* Связь с Wialon Local / Hosting через штатный wialon.js того же сервера. Только чтение. */
(function (root) {
  'use strict';
  const INVALID = -348201.3876, WIDTH = ['width', 'ширина', 'ширина захвата', 'захват', 'en', 'eni'], SHIFT = ['deviation', 'смещение'];
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const pick = (list, names) => { for (const [k, v] of list) if (names.includes(String(k).trim().toLowerCase())) { const n = num(v); if (n !== null) return n; } return null; };
  const OP = ['operation', 'операция', 'вид работы', 'вид работ', 'əməliyyat', 'iş növü'], word = list => { const e = list.find(([k, v]) => OP.includes(String(k).trim().toLowerCase()) && String(v || '').trim()); return e ? root.HA.tagKey('op', e[1]) : null; };
  const fail = (code, what) => Object.assign(new Error((what ? what + ': ' : '') + (HA.words('e' + code).length > 1 ? HA.t('e' + code) : HA.t('eAny') + ' ' + code)), { code });

  function script(src) {
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => no(new Error(HA.t('eHost') + ' ' + src.split('/wsdk')[0]));
      document.head.appendChild(s);
    });
  }

  async function connect({ host, sid, authHash, token }) {
    let u; try { u = new URL(/^https?:\/\//i.test(host) ? host : 'https://' + host); } catch { throw new Error(root.HA.t('eHost') + ' ' + host); }
    await script(u.origin + '/wsdk/script/wialon.js');
    const S = root.wialon.core.Session.getInstance();
    S.initSession(u.origin);
    await new Promise((ok, no) => {
      const cb = code => code ? no(fail(code, HA.t('eLogin'))) : ok();
      if (authHash) S.loginAuthHash(authHash, '', cb);
      else if (sid) S.duplicate(sid, '', true, cb);
      else S.loginToken(token, '', cb);
    });
    const R = root.wialon.core.Remote.getInstance();
    const once = (svc, params) => new Promise((ok, no) => R.remoteCall(svc, params, (code, data) => {
      if (code) no(fail(code, svc)); else if (data && data.error) no(fail(data.error, svc)); else ok(data);
    }));
    const call = async (svc, params) => {
      for (let k = 0; ; k++) {
        try { return await once(svc, params); }
        catch (e) { if (e.code !== 1003 || k > 5) throw e; await new Promise(r => setTimeout(r, 700 * (k + 1))); }
      }
    };
    const search = (type, flags) => call('core/search_items', {
      spec: { itemsType: type, propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' }, force: 1, flags, from: 0, to: 0
    }).then(r => r.items || []);
    const user = S.getCurrUser();
    let trailers = [];

    return {
      user: user.getName(), host: u.host,
      tile: (x, y, z) => S.getBaseGisUrl('render') + '/gis_render/' + x + '_' + y + '_' + (17 - z) + '/' + user.getId() + '/tile.png',

      async units() {                                 // 1 общие + 8 произв. поля + 4096 датчики
        return (await search('avl_unit', 1 + 8 + 4096)).map(i => {
          const f = Object.values(i.flds || {}).map(x => [x.n, x.v]);
          return { id: i.id, name: i.nm, op: word(f), width: pick(f, WIDTH), offset: pick(f, SHIFT) || 0, sensors: Object.values(i.sens || {}).map(s => ({ id: s.id, name: s.n })) };
        });
      },

      async zones() {                                 // 1 общие + 4096 геозоны + 65536 прицепы
        const res = await search('avl_resource', 1 + 4096 + 65536), out = [];
        trailers = [];
        for (const r of res) {
          for (const t of Object.values(r.trlrs || {})) {
            const jp = Object.entries(t.jp || {});
            trailers.push({ rid: r.id, id: t.id, name: t.n, op: word(jp), width: pick(jp, WIDTH), offset: pick(jp, SHIFT) || 0 });
          }
          const ids = Object.values(r.zl || {}).filter(z => z.t === 2 || z.t === 3).map(z => z.id);
          for (let k = 0; k < ids.length; k += 200) {
            const part = await call('resource/get_zone_data', { itemId: r.id, col: ids.slice(k, k + 200), flags: 0x18 });
            for (const z of Object.values(part)) if (z.p && z.p.length)
              out.push({ rid: r.id, resource: r.nm, id: z.id, name: z.n, type: z.t, points: z.p.map(p => ({ lat: p.y, lon: p.x, r: z.t === 3 ? (z.w || p.r) : p.r })) });
          }
        }
        return out;
      },

      /* Какой прицеп с шириной захвата был на объекте: [{t, trailer|null}] по времени */
      async bindings(unitId, from, to) {
        const ev = [];
        for (const rid of new Set(trailers.filter(t => t.width || t.op).map(t => t.rid))) {
          let r;
          try { r = await call('resource/get_trailer_bindings', { resourceId: rid, unitId, trailerId: 0, timeFrom: from - 366 * 86400, timeTo: to }); }
          catch (e) { if (e.code === 7 || e.code === 4) continue; throw e; }
          for (const [id, list] of Object.entries(r || {})) {
            const tr = trailers.find(t => t.rid === rid && String(t.id) === id);
            if (tr && Array.isArray(list)) for (const b of list) ev.push({ t: b.t, id, trailer: b.u ? tr : null });
          }
        }
        return ev.sort((a, b) => a.t - b.t);
      },

      async points(unit, from, to, sensorName) {
        const r = await call('messages/load_interval', { itemId: unit.id, timeFrom: from, timeTo: to - 1, flags: 0, flagsMask: 0xFF00, loadCount: 0xffffffff });
        const list = Array.isArray(r) ? r : (r.messages || []), p = { t: [], lat: [], lon: [], s: [], on: null };
        const sn = sensorName && unit.sensors.find(s => s.name.trim().toLowerCase() === sensorName.trim().toLowerCase());
        let vals = null;
        if (sn && list.length) {
          vals = await call('unit/calc_sensors', { source: '', indexFrom: 0, indexTo: list.length - 1, unitId: unit.id, sensorId: sn.id });
          p.on = [];
        }
        let on = false;
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          if (vals) { const v = vals[i] && vals[i][sn.id]; if (typeof v === 'number' && Math.abs(v - INVALID) > 0.01) on = v > 0; }
          if (!m.pos || (m.pos.x === 0 && m.pos.y === 0) || (p.t.length && m.t <= p.t[p.t.length - 1])) continue;
          p.t.push(m.t); p.lat.push(m.pos.y); p.lon.push(m.pos.x); p.s.push(m.pos.s || 0);
          if (vals) p.on.push(on);
        }
        call('messages/unload', {}).catch(() => {});
        return p;
      }
    };
  }
  root.HA = Object.assign(root.HA || {}, { connect });
})(window);
