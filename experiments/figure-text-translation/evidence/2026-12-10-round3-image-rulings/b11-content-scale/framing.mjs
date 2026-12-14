// B1b framing check: does each translated copy frame its picture as the original raster does?
// Both are drawn at the same width (600 px) on a canvas served from one origin (page.route), and
// for each we take the bounding box of DARK pixels (ink: lines and text) and of NON-WHITE pixels.
// Control: the original drawn twice (as itself) must give ratio 1.000 exactly.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [predFile, bookDir, outFile] = process.argv.slice(2);
const inv = Object.fromEntries(JSON.parse(fs.readFileSync(`${bookDir}/media/image-mapping.json`, 'utf8')).map((m) => [m.outputName, m.originalImage]));
const rows = JSON.parse(fs.readFileSync(predFile, 'utf8')).filter((r) => r.rule !== 'print');
const browser = await chromium.launch();
const out = [];
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route('https://img.local/**', (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    const file = `${bookDir}/${rel}`;
    if (rel === 'index.html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
    if (!rel.startsWith('media/') && !rel.startsWith('01-source/media/')) return route.abort();
    const type = file.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg';
    return route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file) });
  });
  await page.goto('https://img.local/index.html');
  for (const r of rows) {
    const copy = `https://img.local/media/${r.src}`;
    const orig = `https://img.local/01-source/media/${inv[r.src]}.jpg`;
    const res = await page.evaluate(async ({ copy, orig }) => {
      const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('load ' + u)); i.src = u; });
      const box = (img, W) => {
        const H = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
        const d = g.getImageData(0, 0, W, H).data;
        const bb = (pred) => { let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0;
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 4; const L = 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
            if (pred(L)) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
          return n ? { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, n } : null; };
        return { W, H, dark: bb((L) => L < 140), ink: bb((L) => L < 245) };
      };
      const [a, b] = await Promise.all([load(orig), load(copy)]);
      return { orig: box(a, 600), copy: box(b, 600), origNat: [a.naturalWidth, a.naturalHeight], copyNat: [b.naturalWidth, b.naturalHeight], control: box(a, 600) };
    }, { copy, orig }).catch((e) => ({ error: String(e) }));
    out.push({ src: r.src, cls: r.cls, file: r.file, pred: r.pred, print: r.print, natural: r.natural, ...res });
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
