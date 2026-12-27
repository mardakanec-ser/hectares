(function () {
  'use strict';
  const { t } = HA, $ = s => document.querySelector(s), HOUR = 3600, DAY = 86400;
  const h = (tag, a, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(a || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'cls') e.className = v; else if (k === 'value' || k === 'checked') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  };
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('ha.' + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('ha.' + k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } }
  };
  const nf = (v, d = 2) => v.toLocaleString(HA.locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
  const ha = m2 => nf(m2 / 1e4), pct = (a, b) => b ? nf(a / b * 100, 0) + '%' : '0%';
  const dt = (ts, o) => new Date(ts * 1000).toLocaleString(HA.locale(), o || { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const day = ts => dt(ts, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const fname = f => f.name + (f.auto ? ' · ' + t('byTrack') : '') + (f.old ? ' (' + t('oldShape') + ')' : '');
  /* Группа: работы одного вида и одной культуры на одном поле. Площадь считается внутри группы, пахота и посев не складываются. */
  const isWork = x => !!x.seg, fieldOf = x => x.field || x;
  const tags = x => [HA.tag('op', x.op), HA.tag('crop', x.crop)].filter(Boolean).join(' · ');
  const groupKey = w => [w.fk, w.op || '', w.crop || ''].join('|');
  const groupOf = w => S.groups.get(groupKey(w));
  const gone = f => !!((f.auto && f.auto.off) || (f.own && f.own.off));
  const pause = () => new Promise(r => setTimeout(r));
  const OPT = Object.assign({}, HA.DEFAULTS, { sensor: '', gapHa: 1, auto: true }, store.get('opt', {}));

  let api, map, layers, S, B, unsaved = 0, saveTimer = 0, viewNo = 0, noSat = false, edit = null;   // edit — рисуемое сейчас поле   // B — база работ, unsaved — изменения, которых нет в файле
  const fresh = () => ({ fields: [], units: [], pickU: new Set(), pickF: new Set(), works: [], total: new Map(), group: 'field', sel: null, open: new Set(), period: 'week', from: '', to: '', busy: false, ran: false, unions: new Map(), groups: new Map() });

  /* ---------- вход ---------- */
  const q = new URLSearchParams(location.search);
  const cfg = (window.HA_CONFIG && window.HA_CONFIG.wialonUrl) || '';
  HA.setLang(store.get('lang', q.get('lang')));

  function login(err, typed) {
    const host = h('input', { value: cfg || (typed && typed[0]) || q.get('baseUrl') || store.get('host', ''), placeholder: 'https://', disabled: !!cfg, autocomplete: 'url' });
    const token = h('input', { type: 'password', autocomplete: 'off', value: typed ? typed[1] : '' });
    const full = () => /^https?:\/\//i.test(host.value) ? host.value.trim() : 'https://' + host.value.trim();
    const go = e => {
      e.preventDefault();
      if (!host.value.trim()) return host.focus();
      if (location.protocol === 'file:') return login(t('tooFile'));
      store.set('host', full());
      if (token.value.trim()) return start(() => HA.connect({ host: full(), token: token.value.trim() }));
      let u; try { u = new URL('/login.html', full()); } catch { return login(t('eHost') + ' ' + full(), [host.value, token.value]); }
      Object.entries({ client_id: 'Hectares', access_type: 0x100 | 0x200, activation_time: 0, duration: DAY, flags: 1, redirect_uri: location.origin + location.pathname }).forEach(([k, v]) => u.searchParams.set(k, v));
      location.href = u.href;
    };
    const b = h('button', { cls: 'go' }, t(token.value.trim() ? 'enter' : 'viaW'));
    token.addEventListener('input', () => { b.textContent = token.value.trim() ? t('enter') : t('viaW'); });
    const lang = langs(() => login(err && HA.again(err), [host.value, token.value]));
    $('#app').replaceChildren(h('div', { id: 'gate' }, h('form', { id: 'login', onsubmit: go }, h('span', { cls: 'logo', role: 'img', 'aria-label': 'Yollar' }), lang, h('h1', {}, t('title')), h('p', {}, t('login')),
      h('label', {}, t('server'), host), h('label', {}, t('token'), token),
      h('div', { cls: 'act' }, b, h('button', { type: 'button', onclick: () => openFile(async f => { const d = await HA.db.fromBlob(f); start(async () => offline(d.host), d); }) }, t('dbOpen')), h('button', { type: 'button', onclick: () => start(async () => HA.demo()) }, t('demo'))),
      err && h('div', { cls: 'err', role: 'alert' }, err))));
  }
  /* Флаги рисуются SVG: в Windows эмодзи-флаги показываются буквами */
  const FLAGS = {
    az: ['Azərbaycan', '<path fill="#00b5e2" d="M0 0h24v16H0z"/><path fill="#ef3340" d="M0 5.33h24V16H0z"/><path fill="#509e2f" d="M0 10.67h24V16H0z"/><circle cx="11.5" cy="8" r="2.4" fill="#fff"/><circle cx="12.1" cy="8" r="2" fill="#ef3340"/><path fill="#fff" d="m14.2 6.6.35.56.64-.15-.15.64.56.35-.56.35.15.64-.64-.15-.35.56-.35-.56-.64.15.15-.64L12.8 8l.56-.35-.15-.64.64.15z"/>'],
    ru: ['Русский', '<path fill="#fff" d="M0 0h24v16H0z"/><path fill="#0039a6" d="M0 5.33h24V16H0z"/><path fill="#d52b1e" d="M0 10.67h24V16H0z"/>'],
    en: ['English', '<path fill="#012169" d="M0 0h24v16H0z"/><path stroke="#fff" stroke-width="3.2" d="m0 0 24 16M24 0 0 16"/><path stroke="#c8102e" stroke-width="1.2" d="m0 0 24 16M24 0 0 16"/><path stroke="#fff" stroke-width="5.2" d="M12 0v16M0 8h24"/><path stroke="#c8102e" stroke-width="3" d="M12 0v16M0 8h24"/>']
  };
  const ICONS = {
    down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m6 15 6-6 6 6"/>',
    pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4"/>',
    sheet: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 12l6 6M15 12l-6 6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1A2 2 0 1 1 7 4.2l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1A2 2 0 1 1 19.8 7l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
  };
  const icon = n => { const e = h('span', { cls: 'icon' }); e.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`; return e; };
  const langs = redraw => h('div', { cls: 'langs', role: 'group' }, Object.entries(FLAGS).map(([l, [name, svg]]) => {
    const b = h('button', { type: 'button', title: name, 'aria-label': name, 'data-l': l, 'aria-pressed': String(HA.lang() === l), onclick: () => { if (HA.lang() === l) return; HA.setLang(l); store.set('lang', l); redraw(); $(`[data-l=${l}]`).focus(); } });
    b.innerHTML = `<svg viewBox="0 0 24 16" aria-hidden="true">${svg}</svg>`; return b;
  }));
  /* Подпись, ширина которой равна самому длинному переводу: при смене языка кнопки стоят на месте */
  const wide = (text, all) => h('span', { cls: 'fix', 'data-w': all.join('\n') }, text);
  const fix = n => wide(t([n].flat()[0]), [n].flat().flatMap(HA.words));
  const count = (n, v) => { const of = (a, b) => a + ': ' + (v || b.toLowerCase()) + ' ▾'; return wide(of(t(n), t('all')), HA.words(n).map((x, i) => of(x, HA.words('all')[i]))); };

  /* Просмотр базы без подключения к Wialon */
  const offline = host => ({ offline: true, demo: host === 'demo', user: '', host, units: async () => [], zones: async () => [] });

  async function start(make, file) {
    $('#app').replaceChildren(h('div', { id: 'gate' }, h('div', { id: 'login' }, h('span', { cls: 'logo', role: 'img', 'aria-label': 'Yollar' }), t('loading'))));
    try {
      api = await make();
      S = fresh(); edit = null;
      const [units, zones] = [await api.units(), await api.zones()];
      B = HA.db.empty(api.host); unsaved = 0;
      S.units = units.map(u => Object.assign(u, { live: true }));
      S.fields = zones.map(HA.makeField).filter(Boolean);
      for (const f of S.fields) { f.live = true; f.key = HA.db.fieldKey(f); B.fields.set(f.key, f); }
      if (file) HA.db.merge(B, file);
      let lost = false;
      if (!api.demo) try {
        const rec = await HA.db.load(api.host);
        if (rec) { HA.db.merge(B, await HA.db.fromBlob(rec.blob)); unsaved = rec.unsaved; }
      } catch (e) { console.warn(e); lost = true; }
      adopt(); if (file && !api.demo) keep();
      setPeriod('week');
      if (api.offline) wholeBase();
      shell();
      if (lost) note(() => t('dbNoStore'), true); else if (!api.offline && !S.fields.length) note(() => t('noZones'));
      await view(true);
      if (api.demo && !api.offline) run();
    } catch (e) { login(e.message); }
  }

  /* Связывает базу с текущими списками техники и полей */
  function adopt() {
    if (B.opt && (B.opt.at || 0) > (OPT.at || 0)) { Object.assign(OPT, B.opt); store.set('opt', OPT); }
    const has = new Map(S.units.map(u => [u.id, u]));
    for (const u of S.units) { const e = B.units.get(u.id); if (e) { e.name = u.name; u.manual = e.manual; } else B.units.set(u.id, { name: u.name, manual: null, at: 0 }); }
    for (const [id, e] of B.units) if (!has.has(id)) S.units.push({ id, name: e.name, manual: e.manual, width: null, offset: 0, sensors: [] });
    S.fields = S.fields.filter(f => !(f.auto || f.own) || B.fields.get(f.key) === f);
    /* «Участок 1» придумано приложением, поэтому переводится; прежние версии дописывали пометку прямо в название */
    for (const f of B.fields.values()) {
      if (f.auto && HA.words('plot').some(w => f.name === w + ' ' + f.auto.n)) f.name = t('plot') + ' ' + f.auto.n;
      if (!f.live) for (const w of HA.words('oldShape')) f.name = f.name.replaceAll(' (' + w + ')', '');
    }
    const ids = new Set(S.fields.filter(f => f.live).map(f => f.id));
    for (const f of B.fields.values()) if (!S.fields.includes(f)) { if (ids.has(f.id) && !f.old) f.old = true; S.fields.push(f); }
  }
  /* Изменение базы: сразу в браузер, а кнопка напоминает скачать файл */
  function touched() {
    unsaved = 1; head(); if (api.demo) return;
    clearTimeout(saveTimer); saveTimer = setTimeout(keep, 400);
  }
  async function keep() {
    try { await HA.db.save(api.host, { blob: await HA.db.toBlob(B), unsaved }); }
    catch (e) { console.warn(e); note(() => t('dbNoStore'), true); }
  }
  function openFile(use) {
    const i = h('input', { type: 'file', accept: '.hectares,.json,.gz', hidden: true, onchange: async () => {
      const f = i.files[0]; i.remove(); if (!f) return;
      try { await use(f); } catch (e) { console.warn(e); const m = () => t(e.message === 'version' ? 'dbNewer' : 'dbBad'); $('#msg') ? note(m) : login(m()); }
    } });
    document.body.append(i); i.click();
  }
  function ask(text, yes) {
    return new Promise(ok => {
      const d = h('dialog', {}, h('p', { style: 'margin-top:0' }, text), h('div', { cls: 'act' }, h('button', { onclick: () => d.close('') }, t('cancel')), h('button', { cls: 'go', onclick: () => d.close('1') }, yes)));
      d.addEventListener('close', () => { d.remove(); ok(d.returnValue === '1'); }); document.body.append(d); d.showModal();
    });
  }
  const loadBase = () => openFile(async f => {
    const d = await HA.db.fromBlob(f);
    if (d.host !== api.host && !await ask(t('dbOther') + ' ' + d.host, t('dbAdd'))) return;
    const n = HA.db.merge(B, d); adopt();
    if (n.added || n.updated) touched();
    if (d.works.size) spanOf([...d.works.values()]);
    head(); await view(true);
    note(() => `${t('dbLoaded')}: ${t('dbNew')} ${n.added}, ${t('dbUpd')} ${n.updated}, ${t('dbSame')} ${n.same}.`, true);
  });
  async function saveBase() {
    const n = new Date(), p = v => String(v).padStart(2, '0');
    const name = `baza_${api.host.replace(/[^\w.-]/g, '_')}_${iso(n)}_${p(n.getHours())}-${p(n.getMinutes())}`;
    if (!await saveFile(name + (hosted ? '.json' : '.hectares'), hosted ? JSON.stringify(HA.db.pack(B)) : await HA.db.toBlob(B))) return;
    unsaved = 0; head(); if (!api.demo) keep();
  }
  /* На странице claude.ai файлы отдаёт сама платформа, в обычном браузере — ссылка */
  const hosted = !!(window.HA_CONFIG && window.HA_CONFIG.demo);
  async function saveFile(name, data) {
    if (hosted) {
      try { const d = window.claude && await window.claude.use('downloads'); if (!d) throw new Error('unavailable'); await d.save({ filename: name, data }); return true; }
      catch (e) { if (e.code !== 'declined') note(() => t('noSave')); return false; }
    }
    const a = h('a', { href: URL.createObjectURL(data), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return true;
  }
  function spanOf(ws) {
    let a = Infinity, b = -Infinity; for (const w of ws) { a = Math.min(a, w.day); b = Math.max(b, w.day); }
    if (a <= b) { S.from = iso(new Date(a * 1000)); S.to = iso(new Date(b * 1000)); S.period = ''; }
  }
  const wholeBase = () => spanOf([...B.works.values()]);

  /* ---------- каркас ---------- */
  function setPeriod(p) {
    const n = new Date(), d = k => new Date(n.getFullYear(), n.getMonth(), n.getDate() - k);
    S.period = p;
    if (p === 'today') { S.from = S.to = iso(d(0)); } else if (p === 'yesterday') { S.from = S.to = iso(d(1)); }
    else if (p === 'week') { S.from = iso(d(6)); S.to = iso(d(0)); } else if (p === 'month') { S.from = iso(new Date(n.getFullYear(), n.getMonth(), 1)); S.to = iso(d(0)); }
  }

  function shell() {
    const per = ['today', 'yesterday', 'week', 'month'].map(p => h('button', { type: 'button', 'data-p': p, onclick: () => { setPeriod(p); head(); view(true); } }, fix(p)));
    $('#app').replaceChildren(
      h('div', { id: 'banner', role: 'img', 'aria-label': 'Yollar' }, h('span', { cls: 'logo' }), api.demo && h('span', { cls: 'demo' }, t('demoB'))),
      h('header', {}, h('div', { cls: 'grp' }, h('h1', {}, fix('title')),
        h('div', { cls: 'seg' }, per)),
        h('div', { cls: 'grp mid' }, h('div', { cls: 'dates' },
        h('input', { type: 'date', id: 'd0', 'aria-label': t('begin'), onchange: e => { S.from = e.target.value; S.period = ''; head(); view(true); } }),
        h('input', { type: 'date', id: 'd1', 'aria-label': t('end'), onchange: e => { S.to = e.target.value; S.period = ''; head(); view(true); } })),
        drop('U'), drop('F'),
        h('button', { cls: 'go', id: 'go', onclick: () => api.offline ? login() : S.busy ? (S.stop = true) : run() })),
        h('div', { cls: 'grp' }, baseMenu(),
        h('button', { id: 'xls', title: t('excel'), onclick: excel }, icon('sheet'), t('excel')), h('button', { id: 'cfg', cls: 'ico', title: t('settings'), 'aria-label': t('settings'), onclick: settings }, icon('gear')), langs(relang)),
        h('div', { id: 'prog', hidden: true }, h('i'))),
      h('div', { id: 'msg', hidden: true, role: 'status' }),
      h('main', {}, h('section', { id: 'side' }, h('div', { id: 'kpi', hidden: true }), h('div', { id: 'tabs', hidden: true }), h('div', { id: 'list' })),
        h('section', { id: 'mapw' }, h('div', { id: 'map' }), h('button', { id: 'draw', type: 'button', onclick: () => startEdit(null) }, icon('pen'), fix('draw')), h('div', { id: 'pen', hidden: true }), h('div', { id: 'card', hidden: true }))));
    mapInit(); head(); draw();
  }
  /* Смена языка: масштаб карты, прокрутка, выбранное поле и сообщение остаются */
  function relang() {
    const c = map.getCenter(), z = map.getZoom(), y = ['#list', 'main'].map(s => $(s).scrollTop), m = $('#msg'), text = said, info = m.className;
    adopt(); shell(); map.setView(c, z, { animate: false });
    if (edit) mountEdit(); else if (S.sel) select(S.sel, true);
    if (text) note(text, info);
    ['#list', 'main'].forEach((s, i) => { $(s).scrollTop = y[i]; });
  }
  function baseMenu() {
    const pop = h('div', { cls: 'pop base', hidden: true }), hide = f => () => { pop.hidden = true; f(); };
    return h('div', { cls: 'drop' }, h('button', { id: 'bB', type: 'button', onclick: () => {
      const was = pop.hidden, ws = [...B.works.values()]; document.querySelectorAll('.pop').forEach(p => { p.hidden = true; }); pop.hidden = !was;
      pop.replaceChildren(h('b', {}, ws.length ? `${t('works')}: ${ws.length}, ${day(ws.reduce((m, w) => Math.min(m, w.day), Infinity))} – ${day(ws.reduce((m, w) => Math.max(m, w.day), 0))}` : t('dbEmpty')),
        h('p', {}, unsaved ? t('dbUnsaved') : t('dbHint')),
        h('button', { cls: unsaved ? 'go' : '', disabled: !ws.length || S.busy, onclick: hide(saveBase) }, t('dbSave')), h('button', { disabled: S.busy, onclick: hide(loadBase) }, t('dbLoad')),
        h('button', { disabled: !ws.length || S.busy, onclick: hide(() => { wholeBase(); head(); view(true); }) }, t('dbAll')));
      clamp(pop);
    } }), pop);
  }
  function clamp(pop) { pop.style.left = ''; const o = pop.getBoundingClientRect().right - innerWidth + 12; if (o > 0 && getComputedStyle(pop).position === 'absolute') pop.style.left = -o + 'px'; }

  function head() {
    document.querySelectorAll('[data-p]').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === S.period));
    $('#d0').value = S.from; $('#d1').value = S.to;
    $('#go').replaceChildren(fix(api.offline ? 'viaW' : S.busy ? ['stop', 'calc'] : ['calc', 'stop']));
    if ($('#bB')) $('#bB').replaceChildren(count('base', B.works.size + (unsaved ? ' •' : '')));
    $('#bU').replaceChildren(count('units', S.pickU.size));
    $('#bF').replaceChildren(count('fields', S.pickF.size));
    $('#go').disabled = !!edit; $('#draw').disabled = S.busy || !!edit;
    $('#xls').disabled = !S.works.length || S.busy;
  }
  let said = null;    // показанное сообщение как функция, чтобы повторить его на другом языке
  function note(what, info) { said = what || null; const m = $('#msg'), text = said && said(); m.hidden = !text; m.className = info ? 'info' : ''; m.textContent = text || ''; }
  function progress(v) { $('#prog').hidden = v === null; if (v !== null) $('#prog i').style.width = v * 100 + '%'; }

  /* Выпадающий список; у техники захват и смещение правятся прямо в строке */
  function drop(kind) {
    const box = h('div', { cls: 'drop' }), pop = h('div', { cls: 'pop', hidden: true }), set = () => kind === 'U' ? S.pickU : S.pickF;
    const fill = s => {
      const all = kind === 'U' ? S.units : S.fields.filter(i => !i.old && !gone(i)), f = all.filter(i => i.name.toLowerCase().includes(s.toLowerCase()));
      const list = h('div', { cls: 'list' }, f.slice(0, 400).map(i => {
        const cb = h('input', { type: 'checkbox', checked: set().has(i.id), onchange: () => { cb.checked ? set().add(i.id) : set().delete(i.id); head(); view(); } });
        const inp = (k, name) => h('input', { type: 'number', step: '0.1', min: k === 'width' ? 0 : null, 'aria-label': i.name + ': ' + t(name), value: (i.manual && i.manual[k]) ?? i[k] ?? '', onchange: e => setWidth(i, k, e.target.value) });
        return h('label', { cls: 'row' }, cb, h('span', {}, kind === 'U' ? i.name : fname(i)), kind === 'U' ? h('span', { cls: 'w' }, inp('width', 'width'), inp('offset', 'shift')) : h('span', { cls: 'w' }, ha(i.area) + ' ' + t('ha')));
      }));
      return [kind === 'U' && h('div', { cls: 'cap' }, h('span'), h('span', {}, t('width') + ' · ' + t('shift'))), list];
    };
    const body = h('div');
    const inp = h('input', { type: 'search', placeholder: t('search'), oninput: () => body.replaceChildren(...fill(inp.value).filter(Boolean)) });
    const redo = () => { body.replaceChildren(...fill(inp.value).filter(Boolean)); head(); };
    pop.append(h('div', { cls: 'top' }, inp, h('button', { type: 'button', onclick: () => { set().clear(); redo(); view(); } }, t('all'))), body);
    box.append(h('button', { id: 'b' + kind, type: 'button', onclick: () => {
      const was = pop.hidden; document.querySelectorAll('.pop').forEach(p => { p.hidden = true; });
      pop.hidden = !was; if (was) { redo(); clamp(pop); inp.focus(); }
    } }), pop);
    return box;
  }
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.drop')) document.querySelectorAll('.pop').forEach(p => { p.hidden = true; }); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.pop').forEach(p => { p.hidden = true; }); });

  async function setWidth(u, key, val) {
    const n = parseFloat(val);
    u.manual = Object.assign({ width: null, offset: null }, u.manual, { [key]: isFinite(n) && (key === 'offset' || (n > 0 && n < 100)) ? n : null });
    const e = B.units.get(u.id); e.manual = u.manual; e.at = Date.now();
    const hit = S.works.filter(w => w.unit === u);      // меняется только показанный период, остальная история остаётся
    for (const w of hit) { w[key === 'width' ? 'mw' : 'mo'] = u.manual[key]; w.at = Date.now(); w.res = null; }
    hit.forEach(w => applyWidth(w)); touched();
    if (hit.length && !S.busy) { await view(); if (S.sel) select(S.sel, true); }
  }
  /* Приоритет: введено вручную, прицеп в момент работы, поле объекта в Wialon, прежнее значение из базы */
  function applyWidth(w, bind) {
    const m = w.unit.manual || {}, mid = (w.t0 + w.t1) / 2;
    if (bind) {
      const live = new Map(); let tr = null;
      for (const b of bind) if (b.t <= mid) b.trailer ? live.set(b.id, b.trailer) : live.delete(b.id);
      for (const x of live.values()) tr = x;
      w.tr = tr && tr.name; w.aw = (tr && tr.width) || w.unit.width; w.ao = tr ? tr.offset : w.unit.offset;
      w.aop = (tr && tr.op) || w.unit.op || null; w.op = w.mop ?? w.aop ?? '';
      w.mw = w.mw || m.width || null; w.mo = w.mo ?? m.offset ?? null;
    }
    w.width = w.mw || w.aw || w.ew || (bind ? null : w.unit.width) || null;
    w.offset = w.mo ?? w.ao ?? 0;
    if (w.width) w.offset = Math.max(-w.width / 2, Math.min(w.width / 2, w.offset));
  }

  /* ---------- расчёт ---------- */
  async function run() {
    const [y0, m0, d0] = S.from.split('-').map(Number), [y1, m1, d1] = S.to.split('-').map(Number);
    if (!y0 || !y1 || S.from > S.to) return note(() => t('bad'));
    const from = new Date(y0, m0 - 1, d0, 0, OPT.startMin).getTime() / 1000, to = Math.min(new Date(y1, m1 - 1, d1 + 1, 0, OPT.startMin).getTime() / 1000, Math.ceil(Date.now() / 1000));
    const units = S.units.filter(u => u.live && (!S.pickU.size || S.pickU.has(u.id))), fields = S.fields.filter(f => !gone(f) && (S.pickF.size ? S.pickF.has(f.id) && (f.live || f.auto || f.own) : f.live || f.own)), search = OPT.auto && !S.pickF.size;
    S.busy = true; S.stop = false; viewNo++;
    note(''); head(); progress(0.02);
    const failed = [], noSensor = [], chunks = [], fids = new Set(fields.map(f => f.id)), done = [];
    for (let a = from; a < to;) { let b = a; for (let k = 0; k < 5 && b < to; k++) b = HA.nextDay(b); chunks.push([a, Math.min(b, to)]); a = b; }
    const steps = units.length * chunks.length || 1;
    let k = 0, any = false;
    for (const u of units) {
      if (S.stop) break;
      try {
        let bind = null, full = true;
        const found = [], list = [], hours = new Set();
        if (OPT.sensor && !u.sensors.some(s => s.name.trim().toLowerCase() === OPT.sensor.trim().toLowerCase())) noSensor.push(u.name);
        for (const [a, b] of chunks) {
          if (S.stop) { full = false; break; }
          const p = await api.points(u, a, b, OPT.sensor);
          for (const x of p.t) hours.add(Math.floor(x / HOUR));
          for (const f of fields) for (const w of HA.detect(p, f, f.auto ? Object.assign({}, OPT, { minRun: 20 }) : OPT)) {
            bind = bind || await api.bindings(u.id, from, to);
            found.push(record(w, u, f, (f.auto || f.own || {}).gap));
          }
          if (search) for (const x of HA.auto.patches(p, fields, OPT)) list.push(Object.assign(x, { u }));
          progress(++k / steps * 0.8); await pause();
        }
        if (!full) break;                             // прерванный расчёт машины в базу не попадает
        if (list.length && !bind) bind = await api.bindings(u.id, from, to);
        done.push({ u, found, hours, bind, list });
      } catch (e) { failed.push([u.name, e.message]); }
    }
    if (search) { any = findPlots(done); adopt(); for (const f of B.fields.values()) if (f.auto) fids.add(f.id); }
    for (const { u, found, hours, bind } of done) {
      const n = B.works.size, put = HA.db.replace(B, u.id, fids, from, to, hours, found, Date.now());
      for (const w of put) { w.unit = u; w.field = B.fields.get(w.fk); applyWidth(w, bind); if (!w.crop) w.crop = lastCrop(w); }
      any = any || put.length > 0 || B.works.size !== n;
    }
    S.busy = false;
    await view(true); S.ran = true; draw();
    if (any) touched();
    const msg = () => [failed.length && t('failU') + ': ' + failed.map(([n, m]) => n + ' (' + HA.again(m) + ')').join(', '), noSensor.length && t('noSens') + ': ' + noSensor.join(', ')].filter(Boolean).join('. ');
    note(msg, !failed.length);
    head();
  }

  /* Культура берётся с предыдущей работы на поле, если после неё не было уборки */
  function lastCrop(w) {
    let p = null; for (const x of B.works.values()) if (x.fid === w.fid && x !== w && x.t0 <= w.t0 && x.crop && w.t0 - x.t0 < 300 * DAY && (!p || x.t0 > p.t0)) p = x;
    if (!p || p.op === 'harvest' && p.day !== w.day) return null;
    for (const x of B.works.values()) if (x.fid === w.fid && x.op === 'harvest' && x.t0 > p.t0 && x.day < w.day) return null;
    return p.crop;
  }
  function record(w, u, f, gap) { delete w.fieldId; return Object.assign(w, { u: u.id, fid: f.id, fk: f.key, off: false, mw: null, mo: null, mop: null, aop: null, op: '', crop: null, ew: gap ? Math.round(gap * 10) / 10 : null, res: null, gapHa: null }); }
  /* Участки без геозон: сводит находки всех машин, сверяет с уже известными и считает работы на них */
  function findPlots(done) {
    let any = false;
    for (const g of HA.auto.group(done.flatMap(d => d.list))) {
      const known = [...B.fields.values()].filter(f => f.auto && HA.auto.same(g, { field: f, ll: [], gap: g.gap }));
      if (known.some(f => f.auto.off && HA.auto.overlap(g.field, f) > 0.5)) continue;
      const on = known.filter(f => !f.auto.off), now = Date.now();
      let f = on.find(x => HA.auto.share(g.field, x) > 0.95);
      if (!f) {
        const old = [...B.works.values()].filter(w => on.some(x => x.key === w.fk)).flatMap(w => HA.auto.lines(w, B.fields.get(w.fk)));
        f = (old.length && HA.auto.contour(g.ll.concat(old), g.gap)) || g.field;
        const n = on[0] ? on[0].auto.n : 1 + Math.max(0, ...[...B.fields.values()].map(x => x.auto ? x.auto.n : 0));
        f.id = on[0] ? on[0].id : 'auto_' + f.proj.lat(0).toFixed(5) + '_' + f.proj.lon(0).toFixed(5);
        f.name = on[0] ? on[0].name : t('plot') + ' ' + n; f.auto = { n, gap: g.gap, at: now, off: false }; f.key = HA.db.fieldKey(f);
        on.forEach(x => HA.db.rehome(B, x, f)); B.fields.set(f.key, f); any = true;
      }
      for (const d of done) {
        const mine = g.parts.filter(x => x.u === d.u); if (!mine.length) continue;
        const p = { t: [], lat: [], lon: [], s: [], on: mine[0].pts.on ? [] : null }, seen = new Set();
        const idx = mine.flatMap((x, a) => x.pts.t.map((v, b) => [v, a, b])).sort((a, b) => a[0] - b[0]);
        for (const [v, a, b] of idx) if (!seen.has(v)) { seen.add(v); for (const k of Object.keys(p)) if (p[k]) p[k].push(mine[a].pts[k][b]); }
        for (const w of HA.detect(p, f, Object.assign({}, OPT, { minRun: 0 }))) d.found.push(record(w, d.u, f, mine[0].gap));
      }
    }
    return any;
  }

  const stat = c => ({ covered: c.covered, overlap: c.overlap, gap: c.gap, rest: c.rest });
  const cover = (f, ws) => HA.coverage(f, ws, { gapMax: OPT.gapHa * 1e4 });

  /* Показывает работы базы за выбранный период; недостающее досчитывает */
  async function view(jump) {
    if (S.busy) return;
    if (jump) S.ran = false;
    const no = ++viewNo, [y0, m0, d0] = S.from.split('-').map(Number), [y1, m1, d1] = S.to.split('-').map(Number);
    const a = new Date(y0, m0 - 1, d0).getTime() / 1000, b = new Date(y1, m1 - 1, d1 + 1).getTime() / 1000;
    const units = new Map(S.units.map(u => [u.id, u]));
    const works = [...B.works.values()].filter(w => w.day >= a && w.day < b && (!S.pickU.size || S.pickU.has(w.u)) && (!S.pickF.size || S.pickF.has(w.fid))).sort((p, q) => p.t0 - q.t0);
    const fields = new Map(), total = new Map(), late = () => no !== viewNo;
    for (const w of works) {
      w.unit = units.get(w.u); w.field = B.fields.get(w.fk);
      const key = groupKey(w); let g = S.groups.get(key); if (!g || g.field !== w.field) S.groups.set(key, g = { key, field: w.field, op: w.op || '', crop: w.crop || '' });
      fields.has(g) ? fields.get(g).push(w) : fields.set(g, [w]);
    }
    const steps = works.length + fields.size || 1, slow = Date.now();
    let k = 0, last = slow;
    const tick = async () => { k++; if (Date.now() - last > 60) { last = Date.now(); if (last - slow > 250) progress(k / steps); await pause(); } };
    for (const w of works) {
      if (!w.width) w.res = null; else if (!w.res || w.gapHa !== OPT.gapHa) { w.res = stat(cover(w.field, [w])); w.gapHa = OPT.gapHa; }
      await tick(); if (late()) return;
    }
    for (const [g, all] of fields) {
      const ws = all.filter(w => w.width && !w.off);
      if (ws.length < 2) total.set(g, ws.length ? ws[0].res : null);
      else {
        const key = OPT.gapHa + ';' + ws.map(w => [w.u, w.t0, w.at, w.width, w.offset].join()).join(';');
        let c = S.unions.get(g); if (!c || c.key !== key) S.unions.set(g, c = { key, r: stat(cover(g.field, ws)) });
        total.set(g, c.r);
      }
      await tick(); if (late()) return;
    }
    S.works = works; S.total = total; progress(null);
    if (S.sel && !(isWork(S.sel) ? works.includes(S.sel) : total.has(S.sel) || (S.sel.own && !gone(S.sel) && S.fields.includes(S.sel)))) { S.sel = null; layers.o.clearLayers(); $('#card').hidden = true; }
    draw(); head();
    if (jump && total.size) fit([...total.keys()].map(g => g.field));
  }

  /* ---------- список ---------- */
  const live = () => S.works.filter(w => !w.off);
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const workHa = ws => sum(ws, w => w.res ? w.res.covered : 0);
  const hours = ws => sum(ws, w => w.dur) / HOUR, kms = ws => sum(ws, w => w.dist) / 1000;
  const perf = ws => { const r = ws.filter(w => w.res), x = hours(r); return x ? workHa(r) / 1e4 / x : 0; };

  function draw() {
    const kpi = $('#kpi'), list = $('#list'), tabs = $('#tabs');
    kpi.hidden = tabs.hidden = !S.works.length;
    if (!S.works.length) {
      list.replaceChildren(S.busy ? '' : h('div', { id: 'empty' }, h('b', {}, t(S.ran ? 'nothing' : 'start')), t(S.ran ? 'nothingSub' : 'startSub')));
      $('#card').hidden = true; paintFields(); return;
    }
    const ws = live(), tot = [...S.total.values()].filter(Boolean), T = k => sum(tot, x => x[k]), missing = ws.filter(w => !w.width).length, autoHa = sum([...S.total].filter(([g, r]) => g.field.auto && r), x => x[1].covered);
    const cell = (a, b, c) => h('div', {}, h('dt', {}, c && h('i', { cls: 'dot', style: 'background:' + c }), a), h('dd', {}, b));
    kpi.replaceChildren(api.demo ? h('div', { cls: 'demo' }, t('demoB')) : '', h('div', { cls: 'sub' }, t('done')), h('div', { cls: 'big' }, ha(T('covered')) + ' ', h('small', {}, t('ha'))),
      h('div', { cls: 'sub' }, t('once')), h('div', { cls: 'sub' }, t('bypass') + ': ' + ha(workHa(ws)) + ' ' + t('ha')),
      autoHa > 0 ? h('div', { cls: 'sub' }, t('inclAuto') + ': ' + ha(autoHa) + ' ' + t('ha')) : '',
      h('dl', {}, cell(t('overlap'), ha(T('overlap')), 'var(--over)'), cell(t('gap'), ha(T('gap')), 'var(--gap)'), cell(t('time'), nf(hours(ws), 1) + ' ' + t('h')), cell(t('perf'), nf(perf(ws), 1) + ' ' + t('hah'))),
      missing ? h('div', { cls: 'need', style: 'margin-top:8px' }, t('outW') + ': ' + missing) : '');
    tabs.replaceChildren(...[['field', 'byField'], ['op', 'byOp'], ['unit', 'byUnit'], ['day', 'byDay'], ['work', 'works']].map(([g, n]) =>
      h('button', { 'aria-pressed': String(S.group === g), onclick: () => { S.group = g; draw(); } }, fix(n))));
    const out = [];
    if (S.group === 'work') S.works.forEach(w => out.push(row(w, true)));
    else {
      const m = new Map();
      for (const w of S.works) { const k = S.group === 'field' ? groupOf(w) : S.group === 'op' ? w.op || '' : S.group === 'unit' ? w.unit : w.day; m.has(k) ? m.get(k).push(w) : m.set(k, [w]); }
      const items = [...m].sort((a, b) => S.group === 'day' ? a[0] - b[0] : S.group === 'op' ? !a[0] - !b[0] || HA.tag('op', a[0]).localeCompare(HA.tag('op', b[0])) : S.group === 'field' ? a[0].field.name.localeCompare(b[0].field.name, undefined, { numeric: true }) || a[1][0].t0 - b[1][0].t0 : a[0].name.localeCompare(b[0].name, undefined, { numeric: true }));
      for (const [k, all] of items) {
        const on = all.filter(w => !w.off), isF = S.group === 'field', tt = isF ? S.total.get(k) : null, id = S.group + (k.key ?? k.id ?? k), open = S.open.has(id);
        const v = isF ? (tt ? tt.covered : 0) : S.group === 'op' ? sum([...S.total].filter(([g, r]) => g.op === k && r), x => x[1].covered) : workHa(on), noW = on.some(w => !w.width);
        out.push(h('button', { cls: 'item' + (isF && S.sel === k ? ' on' : ''), 'aria-expanded': String(open), onclick: () => {
          const now = isF ? !(open && S.sel === k) : !open; now ? S.open.add(id) : S.open.delete(id); if (isF) select(k); else draw();
        } }, h('b', {}, (open ? '▾ ' : '▸ ') + (S.group === 'day' ? day(k) : S.group === 'op' ? HA.tag('op', k) || t('noOp') : isF ? fname(k.field) : k.name)), h('span', { cls: 'ha' }, ha(v) + ' ' + t('ha')),
          h('span', { cls: 'm' }, isF ? (tags(k) ? tags(k) + ' · ' : '') + t('of') + ' ' + ha(k.field.area) + ' ' + t('ha') + (tt ? ' · ' + t('overlap').toLowerCase() + ' ' + ha(tt.overlap) : '') : nf(hours(on), 1) + ' ' + t('h') + ' · ' + nf(kms(on), 1) + ' ' + t('km')),
          h('span', { cls: 'm r' }, isF ? pct(v, k.field.area) : nf(perf(on), 1) + ' ' + t('hah')),
          noW && h('span', { cls: 'need' }, t('outW')), isF && tt && bar(tt, k.field)));
        if (open) all.forEach(w => out.push(row(w, false)));
      }
    }
    const y = list.scrollTop; list.replaceChildren(...out); list.scrollTop = y;
    paintFields();
  }
  const bar = (r, f) => h('span', { cls: 'bar' }, [[r.covered - r.overlap, '--ok'], [r.overlap, '--over'], [r.gap, '--gap']].map(([v, c]) => h('i', { style: `width:${v / f.area * 100}%;background:var(${c})` })));

  const guessed = w => w.width && !w.mw && !w.aw && w.width === w.ew;
  function row(w, full) {
    const g = S.group, title = g === 'field' ? w.unit.name : g === 'unit' ? fname(w.field) : fname(w.field) + ' · ' + w.unit.name;
    const e = h('div', { cls: 'item' + (full ? '' : ' sub') + (S.sel === w ? ' on' : '') + (w.off ? ' off' : ''), tabindex: 0, role: 'button', onclick: () => select(w), onkeydown: ev => { if (ev.target === e && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); select(w); } } },
      h('b', {}, title), h('span', { cls: 'ha' }, w.res ? ha(w.res.covered) + ' ' + t('ha') : '—'),
      h('span', { cls: 'm' }, dt(w.t0) + ' – ' + dt(w.t1, { hour: '2-digit', minute: '2-digit' }) + ' · ' + nf(w.dur / HOUR, 1) + ' ' + t('h') + (g !== 'field' && tags(w) ? ' · ' + tags(w) : '')),
      h('span', { cls: 'm r' }, w.off ? t('skipped') : w.res ? pct(w.res.covered, w.field.area) : ''));
    if (guessed(w)) e.append(h('span', { cls: 'm' }, t('guess') + ' ' + nf(w.width, 1) + ' ' + t('m')));
    if (!w.width) e.append(h('label', { cls: 'need', onclick: ev => ev.stopPropagation() }, t('needW') + ', ' + t('m'), h('input', { type: 'number', min: 0, step: '0.1', onchange: ev => setWidth(w.unit, 'width', ev.target.value) })));
    return e;
  }

  /* ---------- карта ---------- */
  function mapInit() {
    if (map) map.remove();
    map = L.map('map', { zoomControl: false, preferCanvas: true, zoomSnap: 0.5 }).setView([40.2, 48.2], 8);
    L.control.zoom({ position: 'topright', zoomInTitle: t('zin'), zoomOutTitle: t('zout') }).addTo(map); const sc = L.control.scale({ imperial: false, position: 'bottomright' }), put = sc._updateScale; sc._updateScale = (e, text, r) => put.call(sc, e, text.replace('km', t('km')).replace(/ m$/, ' ' + t('m')), r); sc.addTo(map);
    const base = {
      [t('sat')]: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 18, attribution: '© Esri, Maxar' }),
      [t('osm')]: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap' })
    };
    if (api.tile) { const W = L.tileLayer('', { maxZoom: 20, maxNativeZoom: 17, attribution: 'Wialon' }); W.getTileUrl = c => api.tile(c.x, c.y, W._getZoomForUrl()); base[t('wmap')] = W; }
    const names = ['sat', 'osm', 'wmap'], last = store.get('base', 'sat'); (base[t(last === 'sat' && noSat ? 'osm' : last)] || base[t('sat')]).addTo(map);
    /* Спутник бывает закрыт в сети: если не пришло ни одной плитки, показываем схему */
    const sat = base[t('sat')]; let bad = 0, good = 0, auto = false;
    sat.on('tileload', () => { good++; });
    sat.on('tileerror', () => { if (++bad >= 4 && !good && map.hasLayer(sat)) { noSat = auto = true; map.removeLayer(sat); base[t('osm')].addTo(map); auto = false; if ($('#msg').hidden) note(() => t('noSat'), true); } });
    map.on('baselayerchange', e => { if (!auto) store.set('base', names.find(n => t(n) === e.name)); });
    const lc = L.control.layers(base, null, { position: 'topright' }).addTo(map); lc._layersLink.title = t('layers');
    layers = { f: L.layerGroup().addTo(map), o: L.layerGroup().addTo(map), l: L.layerGroup().addTo(map) };
    labels = []; map.on('zoomend', placeLabels);
    if (S.fields.length) fit(S.fields);
  }
  function fit(fs) { fs = fs.filter(f => !gone(f)); if (!fs.length || edit) return; map.fitBounds(L.latLngBounds(fs.flatMap(f => [[f.llbox[0], f.llbox[1]], [f.llbox[2], f.llbox[3]]])), { paddingTopLeft: [30, 64], paddingBottomRight: [64, 30 + ($('#card').hidden ? 0 : Math.min($('#card').offsetHeight + 20, $('#map').offsetHeight * .55))], animate: false }); }
  let labels = [];   // подписи полей текущей карты
  function paintFields() {
    layers.f.clearLayers(); labels = [];
    const has = new Map(), best = new Map(); for (const [g, r] of S.total) if (!has.has(g.field) || (r && (!has.get(g.field) || r.covered > has.get(g.field).covered))) { has.set(g.field, r); best.set(g.field, g); }
    for (const f of S.fields) {
      if ((S.pickF.size && !S.pickF.has(f.id)) || gone(f) || (!f.live && !f.own && !has.has(f)) || (edit && edit.f === f)) continue;
      const r = has.get(f), on = S.sel && fieldOf(S.sel) === f;
      const p = L.polygon(f.ll, { dashArray: f.auto ? '7 6' : null, color: on ? '#fff' : f.auto ? '#ffd24a' : r ? '#8dc63f' : '#dfe8e0', weight: on ? 3 : 2, fillColor: '#5e9a2a', fillOpacity: on || !r ? 0.04 : 0.15 + 0.45 * Math.min(1, r.covered / f.area) });
      const full = fname(f) + (r ? ' · ' + pct(r.covered, f.area) : '');
      p.bindTooltip(h('span', {}, full), { sticky: true, direction: 'top' });
      labels.push({ f, p, on, texts: [full, f.name, ...(r ? [pct(r.covered, f.area)] : [])] });
      p.on('click', () => { if (!edit && (has.has(f) || f.own)) { const g = best.get(f); if (g) S.open.add('field' + g.key); select(g || f); } });
      layers.f.addLayer(p);
    }
    placeLabels();
  }
  /* Подпись ставится, если помещается в поле и не задевает другие: полная, только название или только процент.
     Остальные поля подписываются при наведении и при приближении. */
  const pen = document.createElement('canvas').getContext('2d');
  function placeLabels() {
    layers.l.clearLayers(); pen.font = '600 12px ' + getComputedStyle(document.body).fontFamily;
    const put = [];
    for (const { f, p, on, texts } of labels.sort((a, b) => b.on - a.on || b.f.area - a.f.area)) {
      const [a0, o0, a1, o1] = f.llbox, A = map.latLngToContainerPoint([a1, o0]), Z = map.latLngToContainerPoint([a0, o1]), c = p.getCenter(), q = map.latLngToContainerPoint(c);
      if (Z.y - A.y < 18) continue;
      for (const s of texts) {
        const w = pen.measureText(s).width / 2 + 4, box = [q.x - w, q.y - 9, q.x + w, q.y + 9];
        if (2 * w > Z.x - A.x || put.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) continue;
        put.push(box); layers.l.addLayer(L.marker(c, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl', iconSize: [0, 0], html: h('span', {}, s) }) })); break;
      }
    }
  }
  /* ---------- рисование полей ---------- */
  function startEdit(f) {
    if (S.busy || edit) return;
    const name = f ? f.name : t('field') + ' ' + (1 + S.fields.filter(x => x.own && !gone(x)).length);
    edit = { f, name, pts: f ? f.ll.map(p => p.slice()) : [], closed: !!f, hist: [] };
    S.sel = null; layers.o.clearLayers(); note(''); draw(); mountEdit(); if (f) $('#pen input').select();
  }
  function mountEdit() {
    const box = $('#pen'), area = h('b'), hint = h('span', { cls: 'hint' }), ok = h('button', { cls: 'go' }, t('save')), back = h('button', { type: 'button', onclick: () => edit.ed.undo() }, t('undo'));
    const shown = () => {
      const f = edit.pts.length > 2 && HA.makeField({ id: 0, rid: 0, name: '', type: 2, points: edit.pts.map(p => ({ lat: p[0], lon: p[1] })) }), x = edit.pts.length > 3 && HA.crossed(edit.pts);
      area.textContent = (f && !x ? ha(f.area) : '—') + ' ' + t('ha');
      hint.textContent = x && edit.closed ? t('dCross') : t(edit.closed ? 'dEdit' : 'dHint'); hint.classList.toggle('bad', !!x && edit.closed);
      ok.disabled = !f || x; back.disabled = !edit.hist.length;
    };
    edit.ed = HA.editor(map, edit, shown);
    box.replaceChildren(h('form', { onsubmit: e => { e.preventDefault(); saveEdit(); } },
      h('input', { value: edit.name, maxlength: 60, 'aria-label': t('name'), oninput: e => { edit.name = e.target.value; } }), area, back, h('button', { type: 'button', onclick: () => endEdit(edit.f) }, t('cancel')), ok), hint);
    box.hidden = false; $('#draw').hidden = $('#card').hidden = true; shown(); head();
  }
  function endEdit(sel) {
    edit.ed.stop(); edit = null; $('#pen').hidden = true; $('#draw').hidden = false; head(); draw();
    if (sel) select(sel, true);
  }
  /* Новый контур получает свой ключ, а посчитанные работы переходят на него и пересчитываются по сохранённому треку */
  async function saveEdit() {
    const { f: was, pts, name } = edit, now = Date.now();
    const f = HA.makeField({ id: 0, rid: 0, name: name.trim() || t('field'), type: 2, points: pts.map(p => ({ lat: p[0], lon: p[1] })) });
    if (!f || HA.crossed(pts)) return;
    endEdit();
    f.id = was && was.own ? was.id : 'own_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
    f.own = { at: now, off: false, gap: was && was.own ? was.own.gap : null }; f.key = HA.db.fieldKey(f);
    if (was && was.own) HA.db.rehome(B, was, f);
    B.fields.set(f.key, f);
    /* участки, найденные по треку на этом же месте, становятся этим полем */
    for (const a of [...B.fields.values()]) if (a.auto && !a.auto.off && (a === was || HA.auto.overlap(a, f) > 0.5)) {
      HA.db.rehome(B, a, f); f.own.gap = f.own.gap || a.auto.gap; a.auto.off = true; a.auto.at = now; B.fields.set(a.key, a); S.pickF.delete(a.id);
    }
    if (S.pickF.size) S.pickF.add(f.id);
    adopt(); touched(); await view(); select(f);
    const x = S.fields.filter(o => o !== f && !gone(o) && !o.old && (o.live || o.own) && HA.auto.overlap(o, f) > 0.05);
    note(() => x.length ? t('drawnX') + ' ' + x.map(fname).join(', ') : t('drawn'), true);
  }
  async function dropField(f) {
    if (!await ask(t('delQ') + ' ' + f.name, t('delF'))) return;
    HA.db.reject(B, f, Date.now()); S.pickF.delete(f.id); S.sel = null; layers.o.clearLayers(); $('#card').hidden = true; touched(); view();
  }
  function overlay(c, f) {
    const g = c.grid, k = Math.max(1, Math.ceil(Math.max(g.w, g.h) / 2000)), W = Math.ceil(g.w / k), H = Math.ceil(g.h / k);
    const cv = h('canvas', { width: W, height: H }), x = cv.getContext('2d'), im = x.createImageData(W, H);
    for (let r = 0; r < H; r++) for (let q = 0; q < W; q++) {
      const i = Math.min(g.h - 1, r * k) * g.w + Math.min(g.w - 1, q * k), n = c.cnt[i];
      if (!g.mask[i]) continue;
      const col = n > 1 ? [240, 173, 0, 210] : n ? [34, 160, 88, 165] : c.cls[i] === 1 ? [226, 58, 42, 215] : null;
      if (col) im.data.set(col, ((H - 1 - r) * W + q) * 4);
    }
    x.putImageData(im, 0, 0);
    const P = f.proj;
    return L.imageOverlay(cv.toDataURL(), [[P.lat(g.y0), P.lon(g.x0)], [P.lat(g.y0 + H * k * g.c), P.lon(g.x0 + W * k * g.c)]], { interactive: false });
  }
  function select(x, keep) {
    const f = fieldOf(x), isW = isWork(x), changed = S.sel !== x;
    S.sel = x;
    if (changed || !keep) draw();
    layers.o.clearLayers();
    const ws = isW ? [x] : S.works.filter(w => (x === f ? w.field === f : groupOf(w) === x) && !w.off), ok = ws.filter(w => w.width);
    let c = null;
    if (ok.length) { c = cover(f, ok); layers.o.addLayer(overlay(c, f)); }
    for (const w of ws) {
      const lines = []; let cur = null;
      for (let k = 0, j = 0; k < w.seg.length; k += 4, j++) {
        const a = [f.proj.lat(w.seg[k + 1]), f.proj.lon(w.seg[k])], b = [f.proj.lat(w.seg[k + 3]), f.proj.lon(w.seg[k + 2])];
        if (w.join[j] && cur) cur.push(b); else lines.push(cur = [a, b]);
      }
      layers.o.addLayer(L.polyline(lines, { color: '#0b2d5c', weight: 1, opacity: .75, interactive: false }));
    }
    if (c) for (const g of c.gaps.slice(0, 30)) layers.o.addLayer(L.circleMarker([g.lat, g.lon], { radius: 5, color: '#fff', weight: 1.5, fillColor: '#cf3b2c', fillOpacity: 1 }).bindTooltip(t('gap') + ': ' + ha(g.area) + ' ' + t('ha')));
    card(x, c, ws);
    if (changed && !keep) fit([f]);
  }
  function card(x, c, ws) {
    const f = fieldOf(x), isW = isWork(x), box = $('#card'), cell = (a, b, col) => h('div', {}, h('dt', {}, col && h('i', { cls: 'dot', style: 'background:' + col }), a), h('dd', {}, b)), u = t('ha');
    box.hidden = false;
    const D = sum(ws, w => w.dist), T = sum(ws, w => w.dur);
    /* Свёрнутая карточка: полоска с названием и гектарами. Выбор и трек остаются, состояние запоминается. */
    const turn = h('button', { cls: 'turn', type: 'button', onclick: e => { e.stopPropagation(); fold(!box.classList.contains('min')); } }), fold = v => { store.set('cardMin', v); box.classList.toggle('min', v); turn.replaceChildren(icon(v ? 'up' : 'down'), fix([v ? 'unfold' : 'fold', v ? 'fold' : 'unfold'])); turn.setAttribute('aria-expanded', String(!v)); turn.title = t(v ? 'unfold' : 'fold'); turn.setAttribute('aria-label', turn.title); };
    fold(store.get('cardMin', false)); box.onclick = e => { if (box.classList.contains('min') && !e.target.closest('button')) fold(false); };
    const mine = isW ? [x] : ws, pickTag = (kind, cur) => mine.length ? h('label', {}, t(kind) + ' ', tagBox(kind, cur || '', v => setTag(x, mine, kind, v))) : '';
    const both = x === f ? [] : [pickTag('op', x.op), pickTag('crop', x.crop)];
    box.replaceChildren(h('button', { cls: 'x', 'aria-label': t('close'), onclick: () => { S.sel = null; layers.o.clearLayers(); box.hidden = true; draw(); } }, '×'), turn,
      h('h2', {}, isW ? fname(f) + ' · ' + x.unit.name : fname(f), c && h('span', { cls: 'sum' }, ha(c.covered) + ' ' + u)),
      h('div', { cls: 'sub', style: 'color:var(--mut)' }, isW ? dt(x.t0) + ' – ' + dt(x.t1) + (x.tr ? ' · ' + x.tr : '') : [...new Set(ws.map(w => w.unit.name))].join(', ')),
      h('dl', {}, c && cell(t('done'), ha(c.covered) + ' ' + u + ' · ' + pct(c.covered, f.area), 'var(--ok)'), c && cell(t('overlap'), ha(c.overlap) + ' ' + u, 'var(--over)'), c && cell(t('gap'), ha(c.gap) + ' ' + u, 'var(--gap)'), c && cell(t('rest'), ha(c.rest) + ' ' + u, 'var(--rest)'),
        cell(t('dist'), nf(D / 1000, 1) + ' ' + t('km')), cell(t('time'), nf(T / HOUR, 1) + ' ' + t('h')), cell(t('avg'), nf(T ? D / T * 3.6 : 0, 1) + ' ' + t('kmh')), c && cell(t('perf'), nf(perf(ws), 1) + ' ' + t('hah'))),
      both.length ? h('div', { cls: 'act' }, both) : '',
      isW ? h('div', { cls: 'act' }, h('label', {}, t('width') + ' ', h('input', { type: 'number', min: 0, step: '0.1', value: x.width || '', onchange: e => setWidth(x.unit, 'width', e.target.value) })),
        h('label', {}, t('shift') + ' ', h('input', { type: 'number', step: '0.1', value: x.offset || 0, onchange: e => setWidth(x.unit, 'offset', e.target.value) })),
        h('button', { onclick: async () => { x.off = !x.off; x.at = Date.now(); touched(); await view(); if (S.sel) card(x, c, ws); } }, t(x.off ? 'back' : 'skip')), guessed(x) && h('span', { style: 'color:var(--mut)' }, t('guessH')))
        : f.own ? h('div', { cls: 'act' }, h('label', {}, t('name') + ' ', h('input', { value: f.name, maxlength: 60, onchange: e => { f.name = e.target.value.trim() || f.name; f.own.at = Date.now(); touched(); draw(); card(x, c, ws); } })),
          h('button', { onclick: () => startEdit(f) }, t('editF')), h('button', { onclick: () => dropField(f) }, t('delF')), h('span', { style: 'color:var(--mut)' }, ha(f.area) + ' ' + t('ha') + '. ' + t('ownH')))
        : f.auto ? h('div', { cls: 'act' }, h('label', {}, t('name') + ' ', h('input', { value: f.name, maxlength: 60, onchange: e => { f.name = e.target.value.trim() || f.name; f.auto.at = Date.now(); touched(); draw(); card(x, c, ws); } })),
          h('button', { onclick: () => { HA.db.reject(B, f, Date.now()); S.pickF.delete(f.id); touched(); view(); } }, t('notField')), h('button', { onclick: () => startEdit(f) }, t('editF')), h('span', { style: 'color:var(--mut)' }, t('autoH'))) : '');
  }

  /* Список с возможностью вписать своё; уже вписанное раньше предлагается снова */
  function tagBox(kind, cur, set) {
    const used = [...B.works.values()].map(w => w[kind]).filter(Boolean), all = [...new Set([...HA.tags(kind), ...used, cur])].filter(Boolean);
    const box = h('select', { 'aria-label': t(kind), onchange: () => {
      if (box.value !== '\n') return set(box.value);
      const i = h('input', { maxlength: 60, 'aria-label': t(kind), onchange: () => set(HA.tagKey(kind, i.value)) }); box.replaceWith(i); i.focus();
    } }, h('option', { value: '' }, t(kind === 'op' ? 'unset' : 'unsetC')), all.map(v => h('option', { value: v }, HA.tag(kind, v))), h('option', { value: '\n' }, t('otherT')));
    box.value = cur; return box;
  }
  /* Вид: у выбранных работ и у работ той же машины за период, где он не указан. Культура: у всех работ этой группы и у работ поля без культуры. */
  async function setTag(x, mine, kind, v) {
    if (S.busy) return;
    const now = Date.now(), f = fieldOf(x), was = isWork(x) ? groupOf(x) : x, more = !v ? [] : kind === 'op' ? (isWork(x) ? S.works.filter(w => w !== x && w.unit === x.unit && !w.op) : []) : S.works.filter(w => w.field === f && (!w.crop || groupOf(w) === was));
    const all = new Set([...(kind === 'crop' && !v ? S.works.filter(w => groupOf(w) === was) : mine), ...more]);
    for (const w of all) { if (kind === 'op') { w.mop = v; w.op = v; } else w.crop = v || null; w.at = now; }
    touched(); if (!isWork(x)) S.sel = null; await view();
    const to = isWork(x) ? x : groupOf(mine[0]); if (to && !isWork(x)) S.open.add('field' + to.key); if (to) select(to, true); draw();
    if (kind === 'op' && more.length) note(() => t('alsoOp') + ' ' + more.length + '.', true);
  }

  /* ---------- настройки и Excel ---------- */
  function settings() {
    const hm = String(Math.floor(OPT.startMin / 60)).padStart(2, '0') + ':' + String(OPT.startMin % 60).padStart(2, '0');
    const F = {
      start: h('input', { type: 'time', value: hm }), run: h('select', {}, [80, 60, 40, 20].map(v => h('option', { value: v, selected: v === OPT.minRun }, v + '%'))),
      turn: h('input', { type: 'number', min: 0, max: 60, step: 'any', value: OPT.turnSec / 60 }), max: h('input', { type: 'number', min: 0, step: 'any', value: OPT.maxSpeed }), sens: h('input', { value: OPT.sensor }),
      gap: h('input', { type: 'number', min: 0.01, step: 'any', value: OPT.gapHa }), low: h('input', { type: 'checkbox', checked: OPT.lowSpeed }), auto: h('input', { type: 'checkbox', checked: OPT.auto })
    };
    const hid = [...B.fields.values()].filter(f => f.auto && f.auto.off);
    F.run.value = OPT.minRun;
    const line = (n, i, s) => h('label', { cls: 'f' }, h('span', {}, t(n)), i, s && h('small', {}, t(s)));
    const d = h('dialog', {}, h('form', { method: 'dialog', onsubmit: () => {
      const was = JSON.stringify(Object.assign({}, OPT, { at: 0 }));
      const [a, b] = (F.start.value || '00:00').split(':').map(Number), n = (e, z) => { const v = parseFloat(e.value); return isFinite(v) && v >= 0 ? v : z; };
      Object.assign(OPT, { startMin: a * 60 + b, minRun: +F.run.value, turnSec: n(F.turn, 2) * 60, maxSpeed: n(F.max, 0), sensor: F.sens.value.trim(), gapHa: n(F.gap, 1) || 1, lowSpeed: F.low.checked, auto: F.auto.checked, at: Date.now() });
      B.opt = Object.assign({}, OPT); store.set('opt', OPT); if (JSON.stringify(Object.assign({}, OPT, { at: 0 })) !== was && (S.works.length || S.ran)) note(() => t('recalc'), true);
    } }, h('h2', {}, t('settings')), line('sStart', F.start), line('sRun', F.run, 'sRunH'), line('sTurn', F.turn, 'sTurnH'), line('sMax', F.max, 'sMaxH'), line('sSens', F.sens, 'sSensH'), line('sGap', F.gap, 'sGapH'), line('sLow', F.low), line('sAuto', F.auto, 'sAutoH'),
      hid.length ? h('button', { type: 'button', onclick: () => { hid.forEach(f => { f.auto.off = false; f.auto.at = Date.now(); }); touched(); d.close(); note(() => t('recalc'), true); } }, t('unhide') + ': ' + hid.length) : '',
      h('div', { cls: 'act' }, h('button', { type: 'button', onclick: () => d.close() }, t('cancel')), h('button', { cls: 'go' }, t('save')))));
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
  }
  function excel() {
    const H = 1e4, u = ', ' + t('ha'), ws = live(), fs = [...S.total].filter(x => x[1]), by = new Map();
    for (const w of ws) by.has(w.unit) ? by.get(w.unit).push(w) : by.set(w.unit, [w]);
    const sheets = [
      { name: t('byField'), widths: [30, 20, 18], rows: [[t('field'), t('op'), t('crop'), t('area'), t('done') + u, t('pct'), t('overlap') + u, t('gap') + u, t('rest') + u], ...fs.map(([{ field: f, op, crop }, r]) => [fname(f), HA.tag('op', op), HA.tag('crop', crop), f.area / H, r.covered / H, r.covered / f.area * 100, r.overlap / H, r.gap / H, r.rest / H])] },
      { name: t('byUnit'), widths: [30], rows: [[t('unit'), t('done') + u, t('time') + ', ' + t('h'), t('dist') + ', ' + t('km'), t('perf') + ', ' + t('hah')], ...[...by].map(([k, a]) => [k.name, workHa(a) / H, hours(a), kms(a), perf(a)])] },
      { name: t('works'), widths: [30, 24, 20, 18, 18, 18, 24], rows: [[t('field'), t('unit'), t('op'), t('crop'), t('begin'), t('end'), t('width'), t('done') + u, t('pct'), t('overlap') + u, t('gap') + u, t('time') + ', ' + t('h'), t('dist') + ', ' + t('km'), t('avg') + ', ' + t('kmh')],
        ...ws.map(w => [fname(w.field), w.unit.name, HA.tag('op', w.op), HA.tag('crop', w.crop), dt(w.t0, { dateStyle: 'short', timeStyle: 'short' }), dt(w.t1, { dateStyle: 'short', timeStyle: 'short' }), w.width || t('needW'), w.res && w.res.covered / H, w.res && w.res.covered / w.field.area * 100, w.res && w.res.overlap / H, w.res && w.res.gap / H, w.dur / HOUR, w.dist / 1000, w.dist / w.dur * 3.6])] }
    ];
    saveFile(`hectares_${S.from}_${S.to}.xlsx`, HA.xlsx(sheets));
  }

  /* ---------- новая версия ---------- */
  const mine = (document.querySelector('meta[name=version]') || {}).content;
  /* Возвращает номер новой версии, если сайт уже отдаёт её страницу */
  async function fresher() {
    if (!location.protocol.startsWith('http')) return false;
    try {
      const r = await fetch('version.json?' + Date.now(), { cache: 'no-store' }), { v } = r.ok ? await r.json() : {};
      if (!v || v === mine) return false;
      return (await (await fetch(location.pathname, { cache: 'reload' })).text()).includes(`content="${v}"`) && v;
    } catch { return false; }
  }
  async function offerUpdate() {
    if (document.hidden || $('#upd') || !await fresher() || $('#upd')) return;
    const bar = h('div', { id: 'upd', role: 'status' }), draw = () => bar.replaceChildren(h('span', {}, t('newV')), h('button', { cls: 'go', type: 'button', onclick: async () => { if (api && !api.demo && B) { clearTimeout(saveTimer); await keep(); } location.reload(); } }, t('upd')));
    draw(); document.body.append(bar); new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ['lang'] });
  }
  setInterval(offerUpdate, 5 * 60000); document.addEventListener('visibilitychange', offerUpdate);
  /* Сразу после открытия, пока человек ничего не нажал, страница обновляется сама. Для одной версии это делается один раз. */
  const entry = location.href; let busyHands = false;
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { busyHands = true; }, { capture: true, once: true });
  fresher().then(v => {
    if (!v) return;
    let tried = true; try { tried = sessionStorage['ha.upd'] === v; sessionStorage['ha.upd'] = v; } catch { /* хранилище закрыто: только кнопка */ }
    if (busyHands || tried) return offerUpdate();
    history.replaceState(null, '', entry); location.reload();   // параметры входа из Wialon нужны и новой странице
  });

  /* ---------- запуск ---------- */
  const auth = { host: cfg || q.get('baseUrl') || q.get('hostUrl') || (q.get('access_token') && store.get('host', '')), sid: q.get('sid'), authHash: q.get('authHash'), token: q.get('access_token') };
  if (auth.sid || auth.authHash || auth.token) history.replaceState(null, '', location.pathname);
  if (q.has('demo') || (window.HA_CONFIG && window.HA_CONFIG.demo)) start(async () => HA.demo());
  else if (auth.host && (auth.sid || auth.authHash || auth.token)) start(() => HA.connect(auth));
  else login(q.get('svc_error') && q.get('svc_error') !== '0' ? t('denied') : '');
})();
