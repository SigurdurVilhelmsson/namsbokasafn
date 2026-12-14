// Counterfactual census for cairo's default mask units: render each SVG as it is and with every <mask> given
// maskUnits="userSpaceOnUse" over a huge region (nothing else changed), at one width, in headless Chromium.
// usage: node census.mjs <width> <out-dir> <svg>...   (writes <base>.asis.png and <base>.fixed.png)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-preview-15e2d9865/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [w, outDir, ...files] = process.argv.slice(2);
if (!w || !outDir || !files.length) throw new Error('usage: node census.mjs <width> <out-dir> <svg>...');
const fix = (s) => s.replace(/<mask id="([^"]+)">/g, '<mask id="$1" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(w) + 20, height: 900 }, deviceScaleFactor: 1 });
let n = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const fixed = fix(src);
  const masks = (src.match(/<mask id="[^"]+">/g) || []).length;
  for (const [tag, s] of [['asis', src], ['fixed', fixed]]) {
    const b64 = Buffer.from(s, 'utf8').toString('base64');
    await page.setContent(`<html><body style="margin:10px;background:#fff"><img id="i" style="width:${w}px" src="data:image/svg+xml;base64,${b64}"></body></html>`);
    await page.waitForFunction(() => { const i = document.getElementById('i'); return i.complete && i.naturalWidth > 0; });
    await (await page.$('#i')).screenshot({ path: path.join(outDir, path.basename(f, '.svg') + '.' + tag + '.png') });
  }
  n++;
  console.log(JSON.stringify({ file: path.basename(f), masks, rewritten: (fixed.match(/maskUnits="userSpaceOnUse"/g) || []).length }));
}
await browser.close();
console.log('DONE', n);
process.exitCode = 0;
