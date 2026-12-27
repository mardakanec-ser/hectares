/* Приложение целиком с имитацией wialon.js: вход по sid, геозоны, прицеп, датчик, повтор при занятом сервере.
   Запуск: node build.js && NODE_PATH=$(npm root -g) node --test test/ui.test.js */
const test = require('node:test'), A = require('node:assert'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
function fakeSdk() {
  const log = window.__log = []; let busy = 2;
  const M = 111320, la = 40, lo = 48, kx = M * Math.cos(la * Math.PI / 180), y = m => la + m / M, x = m => lo + m / kx;
  const d = new Date(); const t0 = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 8).getTime() / 1000;
  const msgs = []; let t = t0;
  for (let k = 0; k < 30; k++) for (let i = 0; i <= 50; i++) { msgs.push({ t, tp: 'ud', pos: { x: x(5 + 10 * k), y: y((k % 2 ? 50 - i : i) * 20), s: 9, c: 0, z: 0, sc: 9 }, p: {} }); t += 8; }
  let loaded = [];
  const svc = {
    'core/search_items': p => ({ items: p.spec.itemsType === 'avl_unit' ? [{ id: 5, nm: 'Test <b>unit</b>', flds: {}, sens: { 1: { id: 1, n: 'Work' } } }]
      : [{ id: 9, nm: 'Res', zl: { 1: { id: 1, n: 'A', t: 2 }, 2: { id: 2, n: 'line', t: 1 } }, trlrs: { 3: { id: 3, n: 'Plug', jp: { Width: '10', Deviation: '0', Operation: 'Посев' } } } }] }),
    'resource/get_zone_data': p => p.col.map(id => ({ id, n: 'Zone A', t: 2, p: [[0, 0], [300, 0], [300, 1000], [0, 1000]].map(q => ({ x: x(q[0]), y: y(q[1]), r: 0 })) })),
    'resource/get_trailer_bindings': () => ({ 3: [{ t: t0 - 86400 * 30, u: 5 }] }),
    'messages/load_interval': p => { loaded = msgs.filter(m => m.t >= p.timeFrom && m.t <= p.timeTo); return { count: loaded.length, messages: loaded }; },
    'unit/calc_sensors': () => loaded.map((_, i) => ({ 1: i < loaded.length / 2 ? 1 : 0 })), 'messages/unload': () => ({})
  };
  const S = { initSession: u => log.push('init ' + u), duplicate: (sid, u, c, cb) => { log.push('sid ' + sid); cb(0); }, loginAuthHash: (a, b, cb) => cb(8), loginToken: (a, b, cb) => cb(0), getCurrUser: () => ({ getName: () => 'u', getId: () => 1 }), getBaseGisUrl: () => 'https://local.test' };
  window.wialon = { core: { Session: { getInstance: () => S }, Remote: { getInstance: () => ({ remoteCall: (n, p, cb) => { log.push(n); setTimeout(() => n === 'messages/load_interval' && busy-- > 0 ? cb(1003) : cb(0, svc[n](p))); } }) } } };
}
test('подписи полей на карте не налезают друг на друга', async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined }), p = await b.newPage({ viewport: { width: 1536, height: 760 } }); p.setDefaultTimeout(8000);
  try {
    await p.route('http*://**/*', r => r.abort()); await p.goto('file://' + path.join(__dirname, '../docs/index.html') + '?demo=1'); await p.waitForSelector('.lbl span');
    const look = async () => { const r = await p.evaluate(() => [...document.querySelectorAll('.lbl span')].map(e => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom]; }));
      r.forEach((x, i) => r.slice(i + 1).forEach(y => A.ok(x[2] <= y[0] || y[2] <= x[0] || x[3] <= y[1] || y[3] <= x[1], 'подписи пересеклись'))); return r.length; };
    const zoom = async (s, n) => { for (let i = 0; i < n; i++) { await p.click('.leaflet-control-zoom-' + s); await p.waitForTimeout(400); await look(); } };
    A.ok(await look() >= 5); await zoom('out', 3); A.equal(await look(), 0, 'на мелкой карте подписей нет'); await zoom('in', 4);
    await p.click('[data-l=az]'); A.ok(await look() >= 1);
  } finally { await b.close(); }
});
test('вход из Wialon Local и расчёт', async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined }), p = await b.newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message));
  const route = r => { const u = new URL(r.request().url());
    if (u.pathname === '/login.html') return r.fulfill({ contentType: 'text/html', body: 'login' });
    if (u.host === 'app.test' || u.host === 'localhost:8765') return r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '../docs/index.html')) });
    if (u.pathname === '/wsdk/script/wialon.js') return r.fulfill({ contentType: 'text/javascript', body: '(' + fakeSdk + ')()' });
    return r.abort(); };
  await p.route('**/*', route);
  try {
    await p.addInitScript(() => localStorage.setItem('ha.noBanner', 'true'));
    await p.goto('https://app.test/?sid=abc123&baseUrl=https%3A%2F%2Flocal.test&lang=ru');
    await p.click('#go'); await p.waitForSelector('.item', { timeout: 30000 });
    A.ok(!p.url().includes('abc123'), 'sid убран из адресной строки');
    A.match(await p.innerText('#kpi .big'), /^(29[,.]9|30[,.]0)/);
    await p.click('.item'); A.equal(await p.locator('.item.sub b').innerText(), 'Test <b>unit</b>');
    /* настройки сохраняются, шапка видна даже там, где её раньше скрыли */
    await p.click('#cfg'); await p.locator('dialog input[type=number]').nth(1).fill('30'); await p.click('dialog button.go');
    A.equal(await p.isVisible('dialog'), false); A.equal(await p.isVisible('#banner'), true); A.equal(await p.evaluate(() => JSON.parse(localStorage['ha.opt']).maxSpeed), 30);
    /* вид работы берётся из прицепа, культура выбирается и переживает пересчёт */
    A.match(await p.innerText('.item >> nth=0'), /Посев/); await p.selectOption('#card select >> nth=1', 'cotton'); await p.waitForFunction(() => /Хлопок/.test(document.querySelector('.item').innerText));
    await p.click('#go'); await p.waitForFunction(() => !document.querySelector('#xls').disabled && document.querySelector('#prog').hidden); A.match(await p.innerText('.item >> nth=0'), /Посев · Хлопок/);
    /* карточка сворачивается, выбор и трек остаются, у другой работы она тоже свёрнута */
    await p.click('#card .turn'); A.equal(await p.isVisible('#card select >> nth=0'), false); A.match(await p.innerText('#card h2'), /Zone A[^]*га/); A.ok(await p.locator('.item.on').count());
    await p.click('.item.sub'); A.equal(await p.isVisible('#card dl'), false); await p.click('#card h2'); A.equal(await p.isVisible('#card dl'), true);
    /* нарисованное поле: контур, название, площадь, удаление */
    await p.click('#card .x'); const mb = await p.locator('#map').boundingBox(), fields = () => p.locator('.item b').allInnerTexts();
    const n0 = (await fields()).length; await p.click('#draw'); await p.fill('#pen input', 'Моё');
    for (const [x, y] of [[.2, .25], [.8, .25], [.8, .9], [.2, .9], [.2, .25]]) { await p.mouse.click(mb.x + mb.width * x, mb.y + mb.height * y); }
    await p.locator('.vx.mid').first().waitFor(); A.match(await p.innerText('#pen b'), /[1-9]/); await p.click('#pen .go'); await p.waitForSelector('#card h2:has-text("Моё")'); A.match(await p.innerText('#msg'), /пересекается/);
    await p.click('#go'); await p.waitForFunction(() => /Моё/.test(document.querySelector('#list').innerText)); await p.click('.item:has-text("Моё")'); await p.click('text=Удалить поле'); await p.click('dialog .go'); await p.waitForFunction(() => !/Моё/.test(document.querySelector('#list').innerText)); A.equal((await fields()).length >= 1 && n0 >= 1, true);
    /* при смене языка кнопки и карта остаются на местах */
    const at = () => p.evaluate(() => [...document.querySelectorAll('header button, header input, #tabs button, #map')].map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(); })), ru = await at();
    for (const [l, word] of [['az', 'Hesabla'], ['en', 'Calculate'], ['ru', 'Рассчитать']]) { await p.click(`[data-l=${l}]`); A.equal(await p.innerText('#go'), word); A.deepEqual(await at(), ru, 'раскладка ' + l); }
    /* круг: скачать, открыть в чистом браузере, загрузить дважды, пересчитать */
    const total = q => q.innerText('#kpi .big'), was = await total(p);
    await p.click('.item.sub'); await p.fill('#card input >> nth=0', '8'); await p.press('#card input >> nth=0', 'Enter'); await p.waitForFunction(w => document.querySelector('#kpi .big').innerText !== w, was);
    const edited = await total(p); A.match(edited, /^2[34][,.]/);
    await p.click('#bB'); const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.base button >> nth=0')]);
    const file = path.join(require('os').tmpdir(), 'ha-test.hectares'); await dl.saveAs(file); A.match(dl.suggestedFilename(), /^baza_local\.test_.*\.hectares$/);
    await p.waitForTimeout(700); await p.goto('https://app.test/?sid=abc123&baseUrl=https%3A%2F%2Flocal.test'); await p.waitForSelector('.item'); A.equal(await total(p), edited, 'сохранилось в браузере');
    const c2 = await b.newContext(), z = await c2.newPage(); z.on('pageerror', e => errs.push(e.message)); await z.route('**/*', route);
    const pick = async (q, click) => { const [fc] = await Promise.all([q.waitForEvent('filechooser'), click()]); await fc.setFiles(file); };
    await z.goto('https://app.test/'); await pick(z, () => z.click('text=Открыть базу')); await z.waitForSelector('.item'); A.equal(await total(z), edited, 'без Wialon');
    const c3 = await b.newContext(), y = await c3.newPage(); y.on('pageerror', e => errs.push(e.message)); await y.route('**/*', route);
    await y.goto('https://app.test/?sid=abc123&baseUrl=https%3A%2F%2Flocal.test'); await y.waitForSelector('#go');
    for (const re of [/новых 1, обновлено 0, без изменений 0/, /новых 0, обновлено 0, без изменений 1/]) { await y.click('#bB'); await pick(y, () => y.click('.base button >> nth=1')); await y.waitForFunction(r => new RegExp(r).test(document.querySelector('#msg').textContent), re.source); A.equal(await total(y), edited); }
    await y.click('#go'); await y.waitForFunction(() => document.querySelector('#go').textContent === 'Рассчитать' && document.querySelector('#prog').hidden); await y.waitForTimeout(300);
    A.equal(await total(y), edited, 'пересчёт не задваивает и сохраняет захват'); A.match(await y.innerText('#bB'), /: 1 /);
    await p.evaluate(() => localStorage.setItem('ha.opt', JSON.stringify({ sensor: 'work', at: 9e15 })));
    await p.goto('https://app.test/?sid=abc123&baseUrl=https%3A%2F%2Flocal.test'); await p.click('#go'); await p.waitForSelector('.item', { timeout: 30000 });
    await p.waitForFunction(() => /^12[,.]/.test(document.querySelector('#kpi .big').innerText)) /* 15 га при захвате 8 м из 10 */;
    await p.goto('https://app.test/?authHash=x&baseUrl=https%3A%2F%2Flocal.test'); await p.waitForSelector('#login .err');
    /* вход через login.html с локального адреса и возврат с токеном */
    await p.goto('http://localhost:8765/'); await p.fill('#login label:nth-of-type(1) input', 'https://local.test'); await p.click('#login .go');
    await p.waitForURL('https://local.test/login.html*');
    const back = new URL(p.url()).searchParams.get('redirect_uri'); A.equal(back, 'http://localhost:8765/');
    await p.goto(back + '?access_token=tok123&user_name=u&svc_error=0'); await p.waitForSelector('#go');
    A.equal(p.url(), 'http://localhost:8765/'); A.ok((await p.evaluate(() => window.__log)).includes('init https://local.test'));
    await p.goto(back + '?svc_error=7'); await p.waitForSelector('#login .err');
    A.deepEqual(errs, []);
  } finally { await b.close(); }
});
