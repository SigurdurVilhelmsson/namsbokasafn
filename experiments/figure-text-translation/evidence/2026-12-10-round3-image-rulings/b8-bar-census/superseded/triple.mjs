// Draw images side by side at 600 px each, one PNG: argv = out.png, then image paths (original first).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [out, ...files] = process.argv.slice(2);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 2000, height: 900 } });
  await page.route('https://img.local/**', (route) => {
    const i = Number(new URL(route.request().url()).pathname.slice(1));
    if (Number.isNaN(i)) return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
    const f = files[i];
    return route.fulfill({ status: 200, contentType: f.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg', body: fs.readFileSync(f) });
  });
  await page.goto('https://img.local/index');
  const url = await page.evaluate(async (n) => {
    const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(u)); i.src = u; });
    const imgs = await Promise.all(Array.from({ length: n }, (_, k) => load(`https://img.local/${k}`)));
    const hs = imgs.map((a) => Math.round((600 * a.naturalHeight) / a.naturalWidth));
    const c = document.createElement('canvas'); c.width = 610 * n + 10; c.height = Math.max(...hs) + 20;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#c00';
    imgs.forEach((a, k) => { g.strokeRect(9.5 + 610 * k, 9.5, 601, hs[k] + 1); g.drawImage(a, 10 + 610 * k, 10, 600, hs[k]); });
    return c.toDataURL('image/png');
  }, files.length);
  fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  process.exitCode = 0;
} finally { await browser.close(); }
