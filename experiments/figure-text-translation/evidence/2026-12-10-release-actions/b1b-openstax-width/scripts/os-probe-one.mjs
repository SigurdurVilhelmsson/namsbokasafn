import { createRequire } from 'node:module';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [slug, id] = process.argv.slice(2);
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto(`https://openstax.org/books/chemistry-2e/pages/${slug}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const r = await page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return 'no element';
    const sib = el.parentElement;
    return { tag: el.tagName, cls: el.className, outer: el.outerHTML.slice(0, 1500), parentTag: sib.tagName, parentCls: sib.className, parentOuter: sib.outerHTML.slice(0, 2500) };
  }, id);
  console.log(JSON.stringify(r, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
