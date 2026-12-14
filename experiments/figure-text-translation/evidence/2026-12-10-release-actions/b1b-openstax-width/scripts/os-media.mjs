// B1b: openstax.org's drawn width for inline drawings, keyed by the CNXML MEDIA id (OpenStax keeps it on
// span[data-type=media]). Controls: the element exists; it holds exactly one <img>; naturalWidth equals the
// original raster's width; a drawing measured on 2026-12-09 (SigDigits5, 390 px) reproduces.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [targetsFile, outFile] = process.argv.slice(2);
const targets = JSON.parse(fs.readFileSync(targetsFile, 'utf8'));
const BLOCK = /google-analytics|googletagmanager|doubleclick|pendo\.io|hotjar|sentry|nr-data|newrelic|facebook|fbcdn|linkedin|twitter|clarity\.ms|segment\.(io|com)|mixpanel|amplitude|fullstory|optimizely|hubspot|intercom|crazyegg|quantserve|scorecardresearch|bat\.bing|tiktok|onetrust|cookielaw|osano|heap(analytics)?\.|plausible|matomo|posthog|ads\./i;
const CTX = { desktop: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const bySlug = {};
for (const t of targets) (bySlug[t.slug] ||= []).push(t);
const browser = await chromium.launch();
const rows = [];
try {
  for (const [vp, ctxOpt] of Object.entries(CTX)) {
    const ctx = await browser.newContext({ ...ctxOpt, serviceWorkers: 'block' });
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); return BLOCK.test(u.hostname + u.pathname) ? r.abort() : r.continue(); });
    const page = await ctx.newPage();
    for (const [slug, ts] of Object.entries(bySlug)) {
      await page.goto(`https://openstax.org/books/chemistry-2e/pages/${slug}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2500);
      await page.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } await Promise.all([...document.images].map((i) => (i.complete && i.naturalWidth ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 10000); })))); window.scrollTo(0, 0); });
      const res = await page.evaluate((ts) => ts.map((t) => {
        const el = document.getElementById(t.mediaId);
        if (!el) return { ...t, os: 'no element' };
        const imgs = [...el.querySelectorAll('img')];
        if (imgs.length !== 1) return { ...t, os: 'imgs=' + imgs.length };
        const img = imgs[0], r = img.getBoundingClientRect(), ics = getComputedStyle(img);
        let box = el.parentElement;
        while (box && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement;
        const bcs = getComputedStyle(box), br = box.getBoundingClientRect();
        const boxContent = br.width - parseFloat(bcs.paddingLeft) - parseFloat(bcs.paddingRight) - parseFloat(bcs.borderLeftWidth) - parseFloat(bcs.borderRightWidth);
        return { ...t, os: { w: +r.width.toFixed(1), h: +r.height.toFixed(1), nw: img.naturalWidth, nh: img.naturalHeight, cls: el.className, parentTag: el.parentElement.tagName.toLowerCase(), elDisplay: getComputedStyle(el).display, imgCssWidth: ics.width, imgMaxWidth: ics.maxWidth, boxTag: box.tagName.toLowerCase() + '.' + String(box.className).split(/\s+/)[0], boxContentW: +boxContent.toFixed(1) } };
      }), ts);
      rows.push(...res.map((r) => ({ vp, ...r })));
      await page.waitForTimeout(1500);
    }
    await ctx.close();
  }
  fs.writeFileSync(outFile, JSON.stringify(rows, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
