// The table-cell exemption (B11a-td) where the PDF reaches it: /print/<slug>/vidauki/, which generate-pdfs.js prints
// under screen media at A4's content width (627 px). Three arms on one build: as built (the exemption on), the
// exemption off (its selector set back to 60%, injected), and no cap at all (100%, the state before B11a).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/vefur-b11a/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [base, outFile] = process.argv.slice(2);
const ARMS = {
  built: '',
  noexempt: ':is(td, th) span.scaled-down img { max-width: 60%; }',
  nocap: 'html body span.scaled-down img, html body :is(td, th) span.scaled-down img { max-width: 100%; }'
};
const browser = await chromium.launch();
const out = { base, at: null, rows: [] };
try {
  const ctx = await browser.newContext({ viewport: { width: 627, height: 1123 } });
  const page = await ctx.newPage();
  await page.emulateMedia({ media: 'screen' });
  const resp = await page.goto(`${base}/print/efnafraedi-2e/vidauki/`, { waitUntil: 'networkidle' });
  if (!resp.ok()) throw new Error(`vidauki ${resp.status()}`);
  await page.evaluate(async () => { for (const img of document.querySelectorAll('img')) { img.loading = 'eager'; try { await img.decode(); } catch {} } });
  for (const [arm, css] of Object.entries(ARMS)) {
    await page.evaluate((css) => {
      document.getElementById('b11a-arm')?.remove();
      if (css) { const s = document.createElement('style'); s.id = 'b11a-arm'; s.textContent = css; document.head.appendChild(s); }
    }, css);
    const rows = await page.evaluate(() => [...document.querySelectorAll('span.scaled-down img')].map((img, i) => {
      let box = img.parentElement; while (box && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement;
      const cs = getComputedStyle(box);
      const sec = img.closest('section, article, [id]');
      return { i, src: img.getAttribute('src').split('/').pop(), attr: Number(img.getAttribute('width')),
               w: Math.round(img.getBoundingClientRect().width * 10) / 10,
               box: Math.round((box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * 10) / 10,
               inTd: !!img.closest('td, th'), maxWidth: getComputedStyle(img).maxWidth };
    }));
    for (const r of rows) out.rows.push({ arm, ...r });
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
