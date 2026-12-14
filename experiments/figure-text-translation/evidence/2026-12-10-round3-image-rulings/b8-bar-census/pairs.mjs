// Draw original (left) and copy (right) at 600 px each on one canvas, for the named copies, and save a PNG per pair.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [bookDir, outDir, ...names] = process.argv.slice(2);
const inv = Object.fromEntries(JSON.parse(fs.readFileSync(`${bookDir}/media/image-mapping.json`, 'utf8')).map((m) => [m.outputName, m.originalImage]));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await page.route('https://img.local/**', (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (rel === 'index.html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
    if (!rel.startsWith('media/') && !rel.startsWith('01-source/media/')) return route.abort();
    const file = `${bookDir}/${rel}`;
    return route.fulfill({ status: 200, contentType: file.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg', body: fs.readFileSync(file) });
  });
  await page.goto('https://img.local/index.html');
  for (const n of names) {
    const url = await page.evaluate(async ({ copy, orig }) => {
      const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(u)); i.src = u; });
      const [a, b] = await Promise.all([load(orig), load(copy)]);
      const ha = Math.round(600 * a.naturalHeight / a.naturalWidth), hb = Math.round(600 * b.naturalHeight / b.naturalWidth);
      const c = document.createElement('canvas'); c.width = 1220; c.height = Math.max(ha, hb) + 20;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.strokeStyle = '#c00'; g.strokeRect(9.5, 9.5, 601, ha + 1); g.strokeRect(619.5, 9.5, 601, hb + 1);
      g.drawImage(a, 10, 10, 600, ha); g.drawImage(b, 620, 10, 600, hb);
      return c.toDataURL('image/png');
    }, { copy: `https://img.local/media/${n}`, orig: `https://img.local/01-source/media/${inv[n]}.jpg` });
    fs.writeFileSync(`${outDir}/pair-${n.replace(/\.svg$/, '')}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
  process.exitCode = 0;
} finally { await browser.close(); }
