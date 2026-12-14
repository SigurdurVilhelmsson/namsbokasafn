// render.mjs <outDir> <cssWidth> <dsf> <name>=<svgPath> ...
// Renders each SVG the way a reader sees it: inside <img> at the reader's CSS width, white ground, at the given
// device scale, one browser for all jobs, sequentially; screenshots the image element.
// Playwright is resolved from efni's server/node_modules, as experiments/figure-text-translation/render-check.mjs does.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.exitCode = 1; // a failure default: only a finished run clears it
const [outDir, cssW, dsf, ...jobs] = process.argv.slice(2);
const pw = '/home/siggi/dev/repos/namsbokasafn-efni/server/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(pw).href);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: Number(dsf) });
  for (const j of jobs) {
    const [name, svg] = j.split('=');
    const host = path.join(outDir, `host-${name}.html`);
    fs.writeFileSync(host, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}img{display:block;width:${cssW}px}</style><img src="${pathToFileURL(path.resolve(svg)).href}">`);
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(host).href);
    await p.waitForFunction(() => document.images[0].complete && document.images[0].naturalWidth > 0, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const box = await p.locator('img').boundingBox();
    await p.locator('img').screenshot({ path: path.join(outDir, `${name}.png`) });
    await p.close();
    console.log(`rendered ${name} css ${box.width}x${box.height} dsf ${dsf}`);
  }
  process.exitCode = 0;
  console.log('RENDER DONE');
} finally {
  await browser.close();
}
