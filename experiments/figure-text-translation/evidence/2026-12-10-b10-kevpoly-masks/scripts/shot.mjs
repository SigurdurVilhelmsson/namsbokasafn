// Screenshot SVG files as <img> at a fixed width in headless Chromium. usage: node shot.mjs <width> <out-dir> <svg>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-preview-15e2d9865/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [w, outDir, ...files] = process.argv.slice(2);
if (!w || !outDir || !files.length) throw new Error('usage: node shot.mjs <width> <out-dir> <svg>...');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(w) + 20, height: 900 }, deviceScaleFactor: 1 });
for (const f of files) {
  const b64 = fs.readFileSync(f).toString('base64');
  await page.setContent(`<html><body style="margin:10px;background:#fff"><img id="i" style="width:${w}px" src="data:image/svg+xml;base64,${b64}"></body></html>`);
  await page.waitForFunction(() => { const i = document.getElementById('i'); return i.complete && i.naturalWidth > 0; });
  const el = await page.$('#i');
  const out = path.join(outDir, path.basename(path.dirname(f)).replace(/[^\w-]/g, '_') + '__' + path.basename(f, '.svg') + '.png');
  await el.screenshot({ path: out });
  console.log('wrote', out);
}
await browser.close();
process.exitCode = 0;
