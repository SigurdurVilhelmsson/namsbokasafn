// The white ground on drawings inside a paragraph or a table cell (vefur commit 3), measured counterfactually.
// For every image the rule matches, in each theme at 1280 px: an element screenshot as built, and one with the
// image's own background forced transparent (the control: the state before commit 3). Light-theme table cells
// are also captured with their row hovered, since hover tints the row. Pixels are compared in ground-analyse.py.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/vefur-b11a/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [base, outDir] = process.argv.slice(2);
const SEL = 'div.reading-content span.scaled-down img, div.reading-content p > img, div.reading-content :is(td, th) > img';
const PAGES = ['02/2-exercises', '03/3-exercises', '04/4-exercises', '06/6-exercises', '07/7-exercises',
  '08/8-1-kenning-um-gildistengi', '10/10-6-grindargerdir-i-kristalkenndum-fastefnum', '10/10-exercises',
  '12/12-exercises', '14/14-3-hlutfallslegur-styrkur-syra-og-basa', '14/14-4-vatnsrof-salta',
  '14/14-5-fjolvirkar-syrur', '20/20-exercises'].map((p) => `/efnafraedi-2e/kafli/${p}`)
  .concat(['/efnafraedi-2e/vidauki/H', '/efnafraedi-2e/vidauki/I']);
const browser = await chromium.launch();
const out = [];
async function shot(page, el, file) {
  const bb = await el.boundingBox();
  const clip = { x: Math.ceil(bb.x), y: Math.ceil(bb.y), width: Math.floor(bb.x + bb.width) - Math.ceil(bb.x), height: Math.floor(bb.y + bb.height) - Math.ceil(bb.y) };
  await page.screenshot({ path: `${outDir}/shots/${file}`, clip, animations: 'disabled', caret: 'hide' });
  return clip;
}
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await ctx.addInitScript((t) => {
      const k = 'namsbokasafn:settings'; let s = {};
      try { s = JSON.parse(localStorage.getItem(k) || '{}'); } catch {}
      localStorage.setItem(k, JSON.stringify({ ...s, theme: t }));
    }, theme);
    const page = await ctx.newPage();
    for (const path of PAGES) {
      const resp = await page.goto(base + path, { waitUntil: 'networkidle' });
      if (!resp.ok()) { out.push({ theme, page: path, error: resp.status() }); continue; }
      await page.waitForFunction((t) => document.documentElement.classList.contains('dark') === (t === 'dark'), theme, { timeout: 15000 });
      const rows = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((img, i) => {
        let el = img.parentElement, ground = null, groundOn = null;
        while (el) { const b = getComputedStyle(el).backgroundColor; if (b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent') { ground = b; groundOn = el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].join('.') : ''); break; } el = el.parentElement; }
        const arm = img.parentElement.matches('span.scaled-down') ? (img.closest('td, th') ? 'span-td' : 'span-p') : (img.parentElement.matches('td, th') ? 'bare-td' : 'bare-p');
        const r = img.getBoundingClientRect();
        return { i, src: img.getAttribute('src').split('/').pop(), arm, imgBg: getComputedStyle(img).backgroundColor, ground, groundOn,
                 w: r.width, h: r.height };
      }), SEL);
      const imgs = page.locator(SEL);
      for (const r of rows) {
        const tag = `${theme}-${path.split('/').pop()}-${String(r.i).padStart(2, '0')}`;
        if (r.w < 2 || r.h < 2) { out.push({ theme, page: path, ...r, skipped: 'no box' }); continue; }
        const el = imgs.nth(r.i);
        await el.scrollIntoViewIfNeeded();
        // A lazy image starts loading only near the viewport: wait for it, and for its decode, each with a time limit
        r.natural = await el.evaluate((img) => new Promise((res) => {
          if (img.complete && img.naturalWidth) return res(img.naturalWidth);
          img.addEventListener('load', () => res(img.naturalWidth), { once: true });
          img.addEventListener('error', () => res(0), { once: true });
          setTimeout(() => res(img.naturalWidth), 10000);
        }));
        await el.evaluate((img) => Promise.race([img.decode().catch(() => null), new Promise((res) => setTimeout(res, 5000))]));
        if (!r.natural) { out.push({ theme, page: path, ...r, skipped: 'did not load' }); continue; }
        await page.mouse.move(2, 2);
        r.clip = await shot(page, el, `${tag}-built.png`);
        await el.evaluate((img) => img.style.setProperty('background-color', 'transparent', 'important'));
        await shot(page, el, `${tag}-ctrl.png`);
        await el.evaluate((img) => img.style.removeProperty('background-color'));
        r.built = `${tag}-built.png`; r.ctrl = `${tag}-ctrl.png`;
        if (theme === 'light' && r.arm.endsWith('td')) {
          await el.hover();
          r.hoverRowBg = await el.evaluate((img) => getComputedStyle(img.closest('tr')).backgroundColor);
          await shot(page, el, `${tag}-hover-built.png`);
          await el.evaluate((img) => img.style.setProperty('background-color', 'transparent', 'important'));
          await shot(page, el, `${tag}-hover-ctrl.png`);
          await el.evaluate((img) => img.style.removeProperty('background-color'));
          r.hoverBuilt = `${tag}-hover-built.png`; r.hoverCtrl = `${tag}-hover-ctrl.png`;
          await page.mouse.move(2, 2);
        }
        out.push({ theme, page: path, ...r });
      }
    }
    await ctx.close();
  }
  fs.writeFileSync(`${outDir}/ground-measure.json`, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
