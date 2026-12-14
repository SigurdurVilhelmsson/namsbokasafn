// Render each SVG standalone exactly as b3b-all8/shots.mjs did: a host page with the <img> at the reader's CSS width,
// device scale 2, white ground; screenshot of the image element. usage: node render.mjs <svgDir> <outDir> <name:cssW:variant>...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readerlayout/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [svgDir, outDir, ...jobs] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 2 });
  for (const j of jobs) {
    const [n, w, v] = j.split(':');
    const file = `${n}${v}.svg`;
    const host = `${outDir}/host-${n}${v}.html`;
    fs.writeFileSync(host, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}img{display:block;width:${w}px}</style><img src="file://${svgDir}/${file}">`);
    const p = await ctx.newPage();
    await p.goto(`file://${host}`);
    await p.waitForFunction(() => document.images[0].complete && document.images[0].naturalWidth > 0, null, { timeout: 30000 });
    await p.waitForTimeout(300);
    await p.locator('img').screenshot({ path: `${outDir}/${n}${v}.png` });
    await p.close();
    console.log('rendered', n + v);
  }
  process.exitCode = 0;
} finally { await browser.close(); }
