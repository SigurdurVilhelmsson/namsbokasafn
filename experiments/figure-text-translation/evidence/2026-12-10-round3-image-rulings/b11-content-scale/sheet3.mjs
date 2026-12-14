// B11 evidence: each material framing outlier at a 720 px column, three ways.
// OpenStax: the original raster at f x min(natural, 720). B1b: the copy at min(B1b width, cap).
// Print: the copy at min(print width, cap), as the release preview draws it today. cap = 720 x f.
// READ-ONLY: images are served from the book tree through page.route; nothing is written there.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [matFile, bookDir, outPrefix] = process.argv.slice(2);
const ORIG_DIR = path.join(bookDir, '01-source', 'media');
const COPY_DIR = path.join(bookDir, 'media');
const inv = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(COPY_DIR, 'image-mapping.json'), 'utf8')).map((m) => [m.outputName, m.originalImage])
);
const rows = JSON.parse(fs.readFileSync(matFile, 'utf8'));
const BOX = 720;
const cell = (src, w, label) =>
  `<td style="vertical-align:top;padding:4px 10px;border-left:1px solid #ccc"><div style="color:#555">${label} — ${Math.round(w)} px</div><img src="${src}" style="width:${w}px;height:auto;outline:1px dashed #aaa"></td>`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 2300, height: 900 } });
  await page.route('https://img.local/**', (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (rel === 'index.html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' });
    const [kind, name] = rel.split('/');
    if (!name || name.includes('..')) return route.abort();
    const file = kind === 'orig' ? path.join(ORIG_DIR, name) : kind === 'copy' ? path.join(COPY_DIR, name) : null;
    if (!file) return route.abort();
    return route.fulfill({ status: 200, contentType: name.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg', body: fs.readFileSync(file) });
  });
  await page.goto('https://img.local/index.html');
  const per = 7;
  for (let s = 0; s * per < rows.length; s++) {
    const part = rows.slice(s * per, (s + 1) * per);
    const html = `<table style="font:13px sans-serif;border-collapse:collapse">${part
      .map((r) => {
        const f = r.cls === 'scaled-down' ? 0.6 : 1;
        const cap = BOX * f;
        const os = f * Math.min(r.origNat[0], BOX);
        return `<tr style="border-top:2px solid #333"><td colspan="3" style="padding-top:8px"><b>${r.src.replace('_IS.svg', '')}</b> · ${r.cls || 'no class'} · content ${r.inkRatio.toFixed(2)}× OpenStax's under B1b</td></tr><tr>${cell('https://img.local/orig/' + inv[r.src] + '.jpg', os, 'OpenStax')}${cell('https://img.local/copy/' + r.src, Math.min(r.pred[0], cap), 'B1b')}${cell('https://img.local/copy/' + r.src, Math.min(r.print[0], cap), 'print size (preview today)')}</tr>`;
      })
      .join('')}</table>`;
    await page.setContent(html);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${outPrefix}-${s + 1}.png`, fullPage: true });
  }
  process.exitCode = 0;
} finally {
  await browser.close();
}
