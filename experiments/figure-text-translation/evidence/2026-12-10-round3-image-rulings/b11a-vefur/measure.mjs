// B11a: what a 60% cap on `span.scaled-down img` does in the reader, measured on the built site (post-B1c pages).
// Variants are injected as a <style> tag after the page renders (not by editing the bundle):
//   V0 as built; V1 + `div.reading-content span.scaled-down img { max-width: 60% }` (the ruled rule);
//   V2 = V1, with table cells exempt (`:is(td, th) span.scaled-down img { max-width: 100% }`).
// For each <img> inside a span.scaled-down: rendered width, width attribute, the content width of the box it sits
// in (nearest non-inline ancestor), whether it is in a table cell, and the computed max-width (light and dark).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/vefur-b11a/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [base, outFile] = process.argv.slice(2);
const PAGES = [
  ['02/2-exercises', '/efnafraedi-2e/kafli/02/2-exercises'],
  ['03/3-exercises', '/efnafraedi-2e/kafli/03/3-exercises'],
  ['08/8-1-kenning-um-gildistengi', '/efnafraedi-2e/kafli/08/8-1-kenning-um-gildistengi'],
  ['10/10-6-grindargerdir-i-kristalkenndum-fastefnum', '/efnafraedi-2e/kafli/10/10-6-grindargerdir-i-kristalkenndum-fastefnum'],
  ['12/12-exercises', '/efnafraedi-2e/kafli/12/12-exercises'],
  ['14/14-3-hlutfallslegur-styrkur-syra-og-basa', '/efnafraedi-2e/kafli/14/14-3-hlutfallslegur-styrkur-syra-og-basa'],
  ['20/20-exercises', '/efnafraedi-2e/kafli/20/20-exercises'],
  ['appendices/appendices-8-jonunarfastar-veikra-syra', '/efnafraedi-2e/vidauki/H'],
  ['appendices/appendices-9-jonunarfastar-veikra-basa', '/efnafraedi-2e/vidauki/I'],
];
const VPS = [[1280, 900], [414, 896], [390, 844], [375, 812], [360, 740], [320, 700]];
const RULE = 'div.reading-content span.scaled-down img { max-width: 60%; }';
const VARIANTS = { V0: '', V1: RULE, V2: RULE + ' div.reading-content :is(td, th) span.scaled-down img { max-width: 100%; }' };
const browser = await chromium.launch();
const out = [];
try {
  for (const [w, h] of VPS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const [key, path] of PAGES) {
      await page.goto(base + path, { waitUntil: 'networkidle' });
      const n = await page.locator('div.reading-content span.scaled-down img').count();
      if (n === 0) { out.push({ vp: w, page: key, error: 'no span.scaled-down img found' }); continue; }
      for (const [variant, css] of Object.entries(VARIANTS)) {
        for (const theme of variant === 'V0' ? ['light'] : ['light', 'dark']) {
          const rows = await page.evaluate(({ css, theme }) => {
            document.getElementById('b11a-variant')?.remove();
            if (css) { const s = document.createElement('style'); s.id = 'b11a-variant'; s.textContent = css; document.head.appendChild(s); }
            document.documentElement.classList.toggle('dark', theme === 'dark');
            const res = [];
            document.querySelectorAll('div.reading-content span.scaled-down img').forEach((img, i) => {
              let box = img.parentElement;
              while (box && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement;
              const cs = getComputedStyle(box);
              const cbW = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
              res.push({ idx: i, src: img.getAttribute('src').split('/').pop(), widthAttr: Number(img.getAttribute('width')),
                rendered: Math.round(img.getBoundingClientRect().width * 10) / 10, cbW: Math.round(cbW * 10) / 10,
                boxTag: box.tagName.toLowerCase(), inTd: !!img.closest('td, th'), maxWidth: getComputedStyle(img).maxWidth });
            });
            return res;
          }, { css, theme });
          for (const r of rows) out.push({ vp: w, page: key, variant, theme, ...r });
        }
      }
    }
    await ctx.close();
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
