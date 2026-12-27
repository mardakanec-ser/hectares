/* В каждом языке нет слов из другого: словарь и все экраны. Названия полей и техники — имена, они не переводятся.
   Запуск: node build.js && NODE_PATH=$(npm root -g) node --test test/lang.test.js */
const test = require('node:test'), A = require('node:assert'), fs = require('fs'), path = require('path');
const RU = /[а-яё]/i, AZ = /[əğışçöüƏĞİŞÇÖÜ]/;
const wrong = { ru: s => AZ.test(s) || /\b(ha|km|field|unit)\b/i.test(s), az: s => RU.test(s), en: s => RU.test(s) || AZ.test(s) };

test('словарь: у каждой строки есть все три языка и нет чужих букв', () => {
  const g = { document: { documentElement: {} } }; new Function('window', 'document', fs.readFileSync(path.join(__dirname, '../src/i18n.js'), 'utf8'))(g, g.document);
  const used = g.HA.phrases(); A.ok(used.length > 80);
  for (const n of used) { const w = g.HA.words(n); A.equal(w.length, 3, n); ['ru', 'az', 'en'].forEach((l, i) => { A.ok(w[i], n + ' ' + l); A.ok(!wrong[l](w[i]), `${l} ${n}: ${w[i]}`); }); }
  for (const kind of ['op', 'crop']) for (const v of g.HA.tags(kind)) for (const l of ['ru', 'az', 'en']) { g.HA.setLang(l); A.ok(g.HA.tag(kind, v) && !wrong[l](g.HA.tag(kind, v)), v); }
});

test('экраны: вход, список, карточки, рисование, база, настройки, Excel, сообщения', async () => {
  const { chromium } = require('playwright'), b = await chromium.launch({ executablePath: process.env.CHROME || undefined }), errs = [];
  const one = async l => {
    const p = await (await b.newContext({ locale: 'de-DE', viewport: { width: 1536, height: 760 } })).newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.route('**/*', r => new URL(r.request().url()).host === 'app.test' ? r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '../docs/index.html')) }) : r.abort());
    const names = /(Поле \d( · (канал|дальнее|сад))?|(Трактор|Опрыскиватель) \d+)/g;
    const look = async where => { const all = await p.evaluate(() => { const o = [document.title]; for (const e of document.querySelectorAll('body *')) { if (e.closest('script,style')) continue; for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (e.getAttribute(a)) o.push(e.getAttribute(a)); for (const c of e.childNodes) if (c.nodeType === 3 && c.data.trim()) o.push(c.data.trim()); } return o; });
      for (const s of all) { if (['Azərbaycan', 'Русский', 'English'].includes(s)) continue; A.ok(!wrong[l](s.replace(names, '')), `${l}, ${where}: ${s}`); } };
    await p.goto('https://app.test/'); await p.click(`[data-l=${l}]`); await look('вход');
    await p.fill('#login input >> nth=0', 'http://%%%'); await p.click('#login .go'); await p.waitForSelector('#login .err'); await look('ошибка адреса');
    await p.fill('#login input >> nth=0', 'https://none.test'); await p.fill('#login input >> nth=1', 'x'); await p.click('#login .go'); await p.waitForSelector('#login .err:has-text("none.test")'); await look('сервер не отвечает');
    const other = l === 'ru' ? 'az' : 'ru'; await p.click(`[data-l=${other}]`); await p.click(`[data-l=${l}]`); await look('ошибка после смены языка');
    await p.click(`[data-l=${other}]`); await p.goto('https://app.test/?demo=1'); await p.waitForSelector('.item'); await p.waitForFunction(() => !document.querySelector('#msg').hidden, null, { timeout: 1500 }).catch(() => {});
    await p.click(`[data-l=${l}]`); await look('главный экран после смены языка');   // участок по треку назван на другом языке
    for (let k = 0; k < 5; k++) { await p.click(`#tabs button >> nth=${k}`); await p.click('.item >> nth=0'); await look('вкладка ' + k); }
    await p.click('#tabs button >> nth=0'); await p.locator('.item:not(.sub)').last().click(); await look('участок по треку'); await p.click('#card .turn'); await look('свёрнутая карточка');
    await p.locator('.item.sub').last().click(); await p.click('#card .turn'); await look('работа');
    for (const id of ['bU', 'bF', 'bB']) { await p.click('#' + id); await look(id); await p.keyboard.press('Escape'); }
    await p.click('#cfg'); await look('настройки'); await p.locator('dialog input[type=number]').nth(1).fill('30'); await p.click('dialog .go'); await look('настройки изменены');
    await p.click('#draw'); await look('рисование'); const m = await p.locator('#map').boundingBox();
    for (const [x, y] of [[.05, .4], [.2, .4], [.2, .7], [.05, .7], [.05, .4]]) await p.mouse.click(m.x + m.width * x, m.y + m.height * y);
    await p.locator('.vx.mid').first().waitFor(); await look('контур'); await p.click('#pen .go'); await p.waitForSelector('#card:not([hidden])'); await look('поле сохранено');
    await p.click('#card .act button >> nth=1'); await look('удаление'); await p.click('dialog button >> nth=0');
    const rows = await p.evaluate(() => { let got; HA.xlsx = s => { got = s; return new Blob([]); }; document.querySelector('#xls').click(); return got.flatMap(s => [s.name, ...s.rows.flat()]).filter(v => typeof v === 'string'); });
    for (const s of rows) A.ok(!wrong[l](s.replace(names, '')), `${l}, Excel: ${s}`);
    A.match(await p.innerText('#kpi .big'), l === 'en' ? /\d\.\d\d/ : /\d,\d\d/);
  };
  try { await Promise.all(['ru', 'az', 'en'].map(one)); A.deepEqual(errs, []); } finally { await b.close(); }
});
