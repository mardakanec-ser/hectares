/* Новая версия: при открытии страница обновляется сама, во время работы предлагает кнопку. */
const test = require('node:test'), A = require('node:assert'), fs = require('fs'), path = require('path');
test('обновление страницы', async () => {
  const { chromium } = require('playwright'), b = await chromium.launch({ executablePath: process.env.CHROME || undefined }), p = await b.newPage(); p.setDefaultTimeout(8000);
  const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8'), { v } = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/version.json'), 'utf8'));
  let page = 'v1', site = 'v2', stale = true, loads = 0;
  const as = x => html.replace(`content="${v}"`, `content="${x}"`);
  await p.route('**/*', r => { const u = new URL(r.request().url()); if (u.host !== 'app.test') return r.abort();
    if (u.pathname === '/version.json') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ v: site }) });
    if (r.request().isNavigationRequest()) loads++; else { if (!stale) page = site; }
    return r.fulfill({ contentType: 'text/html', body: as(page) }); });
  const ver = () => p.getAttribute('meta[name=version]', 'content');
  try {
    await p.goto('https://app.test/?demo=1'); await p.waitForSelector('.item'); A.equal(loads, 1, 'сайт ещё отдаёт старую страницу: без перезагрузок по кругу');
    stale = false; await p.goto('https://app.test/?demo=1'); await p.waitForFunction(() => document.querySelector('meta[name=version]').content === 'v2'); await p.waitForSelector('.item'); A.equal(loads, 3); A.match(p.url(), /demo=1/);
    site = 'v3'; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForSelector('#upd'); A.equal(await ver(), 'v2');
    A.ok(await p.isVisible('.item'), 'во время работы страница не перезагружается сама');
    await p.click('[data-l=az]'); A.match(await p.innerText('#upd'), /yeni versiyası/); await p.click('#upd .go'); await p.waitForFunction(() => document.querySelector('meta[name=version]').content === 'v3');
    /* параметры входа из Wialon доходят до новой страницы и убираются из адреса */
    site = 'v4'; const seen = []; p.on('request', r => { if (r.isNavigationRequest()) seen.push(r.url()); });
    await p.goto('https://app.test/?sid=abc&baseUrl=https%3A%2F%2Flocal.test'); await p.waitForFunction(() => document.querySelector('meta[name=version]').content === 'v4' && !location.search);
    A.equal(seen.length, 2); A.match(seen[1], /sid=abc/);
  } finally { await b.close(); }
});
