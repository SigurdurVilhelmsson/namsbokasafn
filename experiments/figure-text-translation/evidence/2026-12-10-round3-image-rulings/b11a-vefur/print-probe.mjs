import { createRequire } from 'node:module';
const require = createRequire('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/vefur-b11a/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 718, height: 1016 } })).newPage();
  await page.goto('http://localhost:4173/efnafraedi-2e/kafli/20/20-exercises', { waitUntil: 'networkidle' });
  for (const media of ['screen', 'print']) {
    await page.emulateMedia({ media });
    const r = await page.evaluate(() => {
      const img = document.querySelector('span.scaled-down img');
      const cs = getComputedStyle(img);
      const hits = [];
      for (const sheet of document.styleSheets) {
        let rules; try { rules = sheet.cssRules; } catch { continue; }
        const walk = (list, cond) => { for (const rule of list) {
          if (rule.cssRules && rule.media) { if (matchMedia(rule.media.mediaText).matches) walk(rule.cssRules, rule.media.mediaText); continue; }
          if (rule.selectorText && rule.style && rule.style.maxWidth) { try { if (img.matches(rule.selectorText)) hits.push(`${(sheet.href||'inline').split('/').pop()} ${cond||''} ${rule.selectorText} { max-width: ${rule.style.maxWidth}${rule.style.getPropertyPriority('max-width') ? ' !important' : ''} }`); } catch {} }
        } };
        walk(rules, '');
      }
      return { maxWidth: cs.maxWidth, width: img.getBoundingClientRect().width, hits };
    });
    console.log(media, JSON.stringify(r, null, 1));
  }
  process.exitCode = 0;
} finally { await browser.close(); }
