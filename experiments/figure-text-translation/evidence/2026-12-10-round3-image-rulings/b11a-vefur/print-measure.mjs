// The cap where print reaches it. (a) /print chapter pages, laid out under screen media at A4's content width
// (210 mm - 2 x 22 mm margins = 627 px), as generate-pdfs.js prints them; (b) a reader page under print media
// (Ctrl+P), at 1280. Each as built (the cap) and with a no-cap override injected, which restores Tailwind's 100%.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/vefur-b11a/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [base, outFile] = process.argv.slice(2);
const NOCAP = 'html body span.scaled-down img { max-width: 100%; }';
const browser = await chromium.launch();
const out = [];
async function grab(page, label) {
  for (const arm of ['cap', 'nocap']) {
    await page.evaluate((css) => {
      document.getElementById('b11a-nocap')?.remove();
      if (css) { const s = document.createElement('style'); s.id = 'b11a-nocap'; s.textContent = css; document.head.appendChild(s); }
    }, arm === 'nocap' ? NOCAP : '');
    const rows = await page.evaluate(() => [...document.querySelectorAll('span.scaled-down img')].map((img, i) => {
      let box = img.parentElement; while (box && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement;
      const cs = getComputedStyle(box);
      return { i, src: img.getAttribute('src').split('/').pop(), attr: Number(img.getAttribute('width')),
               w: Math.round(img.getBoundingClientRect().width * 10) / 10, box: Math.round((box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * 10) / 10,
               inTd: !!img.closest('td, th') };
    }));
    for (const r of rows) out.push({ where: label, arm, ...r });
  }
}
try {
  const ctx = await browser.newContext({ viewport: { width: 627, height: 1123 } });
  const page = await ctx.newPage();
  await page.emulateMedia({ media: 'screen' });
  for (const ch of ['02', '03', '12', '14', '20']) {
    const resp = await page.goto(`${base}/print/efnafraedi-2e/kafli/${ch}`, { waitUntil: 'networkidle' });
    if (!resp.ok()) { out.push({ where: `print ${ch}`, error: resp.status() }); continue; }
    await grab(page, `print ${ch}`);
  }
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await ctx2.newPage();
  for (const path of ['/efnafraedi-2e/kafli/20/20-exercises', '/efnafraedi-2e/vidauki/H']) {
    await p2.goto(base + path, { waitUntil: 'networkidle' });
    await p2.emulateMedia({ media: 'print' });
    await grab(p2, `ctrl+p ${path}`);
    await p2.emulateMedia({ media: null });
  }
  await ctx2.close();
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
