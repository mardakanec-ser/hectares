/* node build.js -> docs/index.html (один файл, без внешних зависимостей) */
const fs = require('fs'), r = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
const js = ['vendor/leaflet.js', 'src/core.js', 'src/auto.js', 'src/db.js', 'src/xlsx.js', 'src/i18n.js', 'src/api.js', 'src/demo.js', 'src/draw.js', 'src/app.js'].map(r).join('\n;\n').replace(/<\/script/gi, '<\\/script').replace(/\/\/# sourceMappingURL.*/g, '');
const css = r('vendor/leaflet.css').replace(/url\(images\/[^)]*\)/g, 'none') + r('src/style.css').replace(/ASSET\((\w+)\)/g, (_, f) => 'url(data:image/webp;base64,' + fs.readFileSync(__dirname + '/assets/' + f + '.webp').toString('base64') + ')');
fs.mkdirSync(__dirname + '/docs', { recursive: true });
fs.writeFileSync(__dirname + '/docs/index.html', r('src/index.html').replace('/*CSS*/', () => css).replace('/*JS*/', () => js));
