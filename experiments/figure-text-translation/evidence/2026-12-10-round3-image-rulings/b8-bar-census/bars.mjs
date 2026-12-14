// Bar census: does any translated copy carry a dark, (nearly) full-height or full-width block that its original lacks?
// Each copy and its original are drawn at 600 px wide on a white canvas, served from one origin. A "bar line" is a
// column (row) in which at least 85% of the pixels are near-black (luminance < 60). Flag a copy whose bar-line count
// exceeds the original's by 4 or more, in either direction. Controls: AmmonDeriv must be flagged (positive); the
// original drawn twice must give a difference of 0 for every row (null).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [bookDir, outFile] = process.argv.slice(2);
const rows = JSON.parse(fs.readFileSync(`${bookDir}/media/image-mapping.json`, 'utf8'));
const browser = await chromium.launch();
const out = [];
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route('https://img.local/**', (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (rel === 'index.html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
    if (!rel.startsWith('media/') && !rel.startsWith('01-source/media/')) return route.abort();
    const file = `${bookDir}/${rel}`;
    const type = file.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg';
    return route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file) });
  });
  await page.goto('https://img.local/index.html');
  for (const r of rows) {
    const copy = `https://img.local/media/${r.outputName}`;
    const orig = `https://img.local/01-source/media/${r.originalImage}.jpg`;
    const res = await page.evaluate(async ({ copy, orig }) => {
      const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('load ' + u)); i.src = u; });
      const bars = (img, W) => {
        const H = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
        const d = g.getImageData(0, 0, W, H).data;
        const colDark = new Array(W).fill(0), rowDark = new Array(H).fill(0);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 4;
          if (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2] < 60) { colDark[x]++; rowDark[y]++; } }
        const cols = []; for (let x = 0; x < W; x++) if (colDark[x] >= 0.85 * H) cols.push(x);
        const rws = []; for (let y = 0; y < H; y++) if (rowDark[y] >= 0.85 * W) rws.push(y);
        return { W, H, cols: cols.length, rows: rws.length, colSpan: cols.length ? [cols[0], cols[cols.length - 1]] : null, rowSpan: rws.length ? [rws[0], rws[rws.length - 1]] : null };
      };
      const [a, b] = await Promise.all([load(orig), load(copy)]);
      return { orig: bars(a, 600), copy: bars(b, 600), control: bars(a, 600) };
    }, { copy, orig }).catch((e) => ({ error: String(e) }));
    out.push({ src: r.outputName, ...res });
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
