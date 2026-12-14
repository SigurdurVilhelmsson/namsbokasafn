// Render pairs <a.svg> <a.dedup.svg> at one width; usage: node pair.mjs <width> <out-dir> <svg>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-preview-15e2d9865/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [w, outDir, ...files] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(w) + 20, height: 900 }, deviceScaleFactor: 1 });
for (const f of files) {
  const b64 = fs.readFileSync(f).toString('base64');
  await page.setContent(`<html><body style="margin:10px;background:#fff"><img id="i" style="width:${w}px" src="data:image/svg+xml;base64,${b64}"></body></html>`);
  await page.waitForFunction(() => { const i = document.getElementById('i'); return i.complete && i.naturalWidth > 0; });
  await (await page.$('#i')).screenshot({ path: path.join(outDir, path.basename(f, '.svg') + '.png') });
}
await browser.close(); console.log('DONE', files.length); process.exitCode = 0;
