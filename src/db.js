/* База посчитанных работ: в памяти, в браузере (IndexedDB) и в файле. */
(function (root) {
  'use strict';
  const FORMAT = 'hectares-db', VERSION = 1;
  const num = (v, what) => { if (typeof v !== 'number' || !isFinite(v)) throw new Error('bad ' + what); return v; };
  const opt = v => typeof v === 'number' && isFinite(v) ? v : null;
  const text = v => typeof v === 'string' ? v.slice(0, 60) : null;
  const empty = host => ({ host, works: new Map(), dead: new Map(), units: new Map(), fields: new Map(), opt: null });
  const clash = (a, b) => a.u === b.u && a.fid === b.fid && a.t0 < b.t1 && b.t0 < a.t1;

  function fieldKey(f) {
    let a = 0x9e3779b9, b = 0x41c6ce57;
    for (const c of f.ll.map(p => p[0].toFixed(7) + ',' + p[1].toFixed(7)).join(';')) { const k = c.charCodeAt(0); a = Math.imul(a ^ k, 2654435761); b = Math.imul(b ^ k, 1597334677); }
    return f.id + '~' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }

  /* Трек: цепочки точек в сантиметрах, первая абсолютная, дальше приращения */
  function packSeg(w) {
    const out = [], r = v => Math.round(v * 100);
    let c = null, x = 0, y = 0;
    for (let k = 0, j = 0; k < w.seg.length; k += 4, j++) {
      if (!w.join[j] || !c) { x = r(w.seg[k]); y = r(w.seg[k + 1]); out.push(c = [x, y]); }
      const nx = r(w.seg[k + 2]), ny = r(w.seg[k + 3]);
      c.push(nx - x, ny - y); x = nx; y = ny;
    }
    return out;
  }
  function unpackSeg(chains) {
    const seg = [], join = [];
    for (const c of chains) {
      let x = num(c[0], 'track'), y = num(c[1], 'track'), first = true;
      for (let k = 2; k + 1 < c.length; k += 2) {
        const nx = x + num(c[k], 'track'), ny = y + num(c[k + 1], 'track');
        if (nx === x && ny === y) continue;
        seg.push(x / 100, y / 100, nx / 100, ny / 100); join.push(first ? 0 : 1); first = false; x = nx; y = ny;
      }
    }
    return { seg: Float64Array.from(seg), join: Uint8Array.from(join) };
  }

  function pack(db) {
    const used = new Set([...db.works.values()].map(w => w.fk));
    return {
      format: FORMAT, version: VERSION, host: db.host, saved: Date.now(), opt: db.opt,
      units: [...db.units].map(([id, u]) => ({ id, name: u.name, manual: u.manual || null, at: u.at || 0 })),
      fields: [...db.fields].filter(([k, f]) => used.has(k) || f.auto || f.own).map(([key, f]) => ({ key, id: f.id, name: f.name, ll: f.ll, auto: f.auto, own: f.own })),
      works: [...db.works.values()].map(w => ({ u: w.u, fk: w.fk, fid: w.fid, day: w.day, t0: w.t0, t1: w.t1, dur: w.dur, dist: w.dist, max: w.max, width: w.width, offset: w.offset, mw: w.mw, mo: w.mo, aw: w.aw, ao: w.ao, ew: w.ew, mop: w.mop ?? null, aop: w.aop || null, crop: w.crop || null, tr: w.tr || null, off: w.off ? 1 : 0, res: w.res, gapHa: w.gapHa, at: w.at, seg: packSeg(w) })),
      dead: [...db.dead]
    };
  }
  function unpack(j) {
    if (!j || j.format !== FORMAT) throw new Error('format');
    if (j.version > VERSION) throw new Error('version');
    const db = empty(String(j.host));
    db.opt = j.opt && typeof j.opt === 'object' ? j.opt : null;
    for (const u of j.units) db.units.set(num(u.id, 'unit'), { name: String(u.name), manual: u.manual ? { width: opt(u.manual.width), offset: opt(u.manual.offset) } : null, at: num(u.at, 'at') });
    for (const f of j.fields) {
      const m = root.HA.makeField({ id: 0, rid: 0, name: String(f.name), type: 2, points: f.ll.map(p => ({ lat: num(p[0], 'lat'), lon: num(p[1], 'lon') })) });
      if (!m) throw new Error('field');
      m.id = String(f.id); m.key = String(f.key); db.fields.set(m.key, m);
      if (f.auto) m.auto = { n: num(f.auto.n, 'auto'), gap: num(f.auto.gap, 'auto'), at: num(f.auto.at, 'auto'), off: !!f.auto.off };
      if (f.own) m.own = { at: num(f.own.at, 'own'), off: !!f.own.off, gap: opt(f.own.gap) };
    }
    for (const w of j.works) {
      if (!db.fields.has(w.fk) || !db.units.has(w.u)) throw new Error('link');
      const x = { u: w.u, fk: w.fk, fid: String(w.fid), tr: w.tr ? String(w.tr) : null, off: !!w.off, res: null, width: opt(w.width), offset: opt(w.offset) || 0, mw: opt(w.mw), mo: opt(w.mo), aw: opt(w.aw), ao: opt(w.ao), ew: opt(w.ew), gapHa: opt(w.gapHa), mop: text(w.mop), aop: text(w.aop), crop: text(w.crop) };
      x.op = x.mop ?? x.aop ?? '';
      for (const k of ['day', 't0', 't1', 'dur', 'dist', 'max', 'at']) x[k] = num(w[k], k);
      if (w.res && x.width) x.res = { covered: num(w.res.covered, 'res'), overlap: num(w.res.overlap, 'res'), gap: num(w.res.gap, 'res'), rest: num(w.res.rest, 'res') };
      Object.assign(x, unpackSeg(w.seg));
      put(db, x);
    }
    for (const [k, at] of j.dead || []) db.dead.set(String(k), num(at, 'dead'));
    return db;
  }
  const id = w => w.u + '|' + w.fid + '|' + w.t0;
  const put = (db, w) => { db.works.set(id(w), w); return w; };
  function byPair(db) { const m = new Map(); for (const w of db.works.values()) { const k = w.u + '|' + w.fid; m.has(k) ? m.get(k).push(w) : m.set(k, [w]); } return m; }

  /* Переносит работы участка from на участок to с пересчётом координат */
  function rehome(db, from, to) {
    for (const w of [...db.works.values()]) if (w.fk === from.key) {
      db.works.delete(id(w));
      const s = new Float64Array(w.seg.length);
      for (let k = 0; k < s.length; k += 2) { s[k] = to.proj.x(from.proj.lon(w.seg[k])); s[k + 1] = to.proj.y(from.proj.lat(w.seg[k + 1])); }
      Object.assign(w, { seg: s, fk: to.key, fid: to.id, res: null }); put(db, w);
    }
    db.fields.delete(from.key); db.fields.set(to.key, to);
  }
  /* «Не поле» и удаление нарисованного поля: участок помнится, чтобы не вернулся из старого файла, а работы убираются */
  function reject(db, f, at) { Object.assign(f.own || f.auto, { off: true, at }); for (const [k, w] of [...db.works]) if (w.fid === f.id) { db.works.delete(k); db.dead.set(k, at); } }
  /* Один и тот же участок, найденный на разных компьютерах, сводится к одному */
  function matchAuto(db, other) {
    for (const f of [...other.fields.values()]) if (f.auto) {
      const e = [...db.fields.values()].find(x => x.auto && (x.id === f.id || root.HA.auto.overlap(x, f) > 0.5)); if (!e) continue;
      const late = e.auto.at >= f.auto.at ? e : f, auto = Object.assign({}, late.auto), name = late.name;
      if (e.key !== f.key) { if ((e.id === f.id ? f.auto.at > e.auto.at : f.area > e.area)) rehome(db, e, f); else rehome(other, f, e); }
      const win = db.fields.get(e.key) || f; win.auto = auto; win.name = name;
    }
  }

  /* Нарисованное поле: остаётся более поздний контур, работы переходят на него */
  function matchOwn(db, other) {
    for (const f of [...other.fields.values()]) if (f.own) {
      const e = [...db.fields.values()].find(x => x.own && x.id === f.id); if (!e) continue;
      const late = f.own.at > e.own.at ? f : e, own = Object.assign({}, late.own), name = late.name;
      if (e.key !== f.key) { if (late === f) rehome(db, e, f); else rehome(other, f, e); }
      const win = db.fields.get(late.key); win.own = own; win.name = name;
    }
  }

  /* Добавляет other в db. При совпадении машины, поля и времени остаётся более поздняя запись. */
  function merge(db, other) {
    matchAuto(db, other); matchOwn(db, other);
    const n = { added: 0, updated: 0, same: 0 }, idx = byPair(db);
    for (const [k, at] of other.dead) { const w = db.works.get(k); if (w && w.at < at) db.works.delete(k); if (!(db.dead.get(k) >= at)) db.dead.set(k, at); }
    for (const [k, w] of other.works) {
      if (db.dead.get(k) >= w.at) { n.same++; continue; }
      const hit = (idx.get(w.u + '|' + w.fid) || []).filter(e => db.works.has(id(e)) && clash(e, w));
      if (hit.some(e => e.at >= w.at)) { n.same++; continue; }
      hit.forEach(e => db.works.delete(id(e)));
      put(db, w); hit.length ? n.updated++ : n.added++;
    }
    for (const [k, f] of other.fields) if (!db.fields.has(k)) db.fields.set(k, f);
    for (const f of db.fields.values()) if ((f.auto && f.auto.off) || (f.own && f.own.off)) for (const [k, w] of [...db.works]) if (w.fid === f.id) db.works.delete(k);
    for (const [k, u] of other.units) { const e = db.units.get(k); if (!e || (e.at || 0) < u.at) db.units.set(k, Object.assign({}, e, u)); }
    if (other.opt && (!db.opt || (db.opt.at || 0) < (other.opt.at || 0))) db.opt = other.opt;
    return n;
  }

  /* Новый расчёт одной машины за [from, to). Прежние записи заменяются, только если их сообщения ещё есть
     на сервере (hours — часы, за которые сообщения пришли); иначе история остаётся нетронутой. */
  function replace(db, u, fids, from, to, hours, works, now) {
    const old = [...db.works.values()].filter(e => e.u === u && fids.has(e.fid) && e.t0 < to && e.t1 > from), kept = [], gone = [];
    for (const e of old) {
      const again = e.t0 >= from && e.t1 <= to && hours.has(Math.floor(e.t0 / 3600)) && hours.has(Math.floor(e.t1 / 3600));
      if (again) { db.works.delete(id(e)); gone.push(e); } else kept.push(e);
    }
    const out = [];
    for (const w of works) {
      if (kept.some(e => clash(e, w))) continue;
      const e = gone.find(x => clash(x, w));
      if (e) { w.off = e.off; w.mw = e.mw; w.mo = e.mo; w.mop = e.mop ?? null; w.crop = e.crop || null; }
      w.at = now; db.dead.delete(id(w)); out.push(put(db, w));
    }
    for (const e of gone) if (!db.works.has(id(e))) db.dead.set(id(e), now);
    return out;
  }

  const stream = (blob, t) => new Response(blob.stream().pipeThrough(t));
  const toBlob = async db => stream(new Blob([JSON.stringify(pack(db))]), new CompressionStream('gzip')).blob();
  async function fromBlob(blob) {
    const h = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    const text = await (h[0] === 0x1f && h[1] === 0x8b ? stream(blob, new DecompressionStream('gzip')) : blob).text();
    return unpack(JSON.parse(text));
  }

  /* Автосохранение в этом браузере */
  const idb = (mode, fn) => new Promise((ok, no) => {
    const o = indexedDB.open('hectares', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('db');
    o.onerror = () => no(o.error);
    o.onsuccess = () => { const t = o.result.transaction('db', mode), r = fn(t.objectStore('db')); t.oncomplete = () => { o.result.close(); ok(r.result); }; t.onabort = t.onerror = () => { o.result.close(); no(t.error); }; };
  });
  const load = host => idb('readonly', s => s.get(host)), save = (host, rec) => idb('readwrite', s => s.put(rec, host));

  root.HA = Object.assign(root.HA || {}, { db: { empty, fieldKey, pack, unpack, merge, replace, rehome, reject, put, toBlob, fromBlob, load, save } });
})(typeof globalThis !== 'undefined' ? globalThis : window);
