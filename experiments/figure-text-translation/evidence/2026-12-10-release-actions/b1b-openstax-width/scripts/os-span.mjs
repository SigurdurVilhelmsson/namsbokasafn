// B1b: how wide does openstax.org draw a scaled-down drawing that sits INSIDE a paragraph
// (our span.scaled-down)? Keyed by the paragraph's CNXML id + the image's position in it;
// controls: the paragraph holds as many <img> as ours, and the image's naturalWidth equals
// the original raster's width (so it is the same picture).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-readingarea/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [targetsFile, outFile] = process.argv.slice(2);
const targets = JSON.parse(fs.readFileSync(targetsFile, 'utf8'));
const BLOCK = /google-analytics|googletagmanager|doubleclick|pendo\.io|hotjar|sentry|nr-data|newrelic|facebook|fbcdn|linkedin|twitter|clarity\.ms|segment\.(io|com)|mixpanel|amplitude|fullstory|optimizely|hubspot|intercom|crazyegg|quantserve|scorecardresearch|bat\.bing|tiktok|onetrust|cookielaw|osano|heap(analytics)?\.|plausible|matomo|posthog|ads\./i;
const CTX = { desktop: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const byPage = {};
for (const t of targets) (byPage[t.page] ||= []).push(t);
const browser = await chromium.launch();
const out = { slugs: {}, rows: [] };
try {
  for (const [vp, ctxOpt] of Object.entries(CTX)) {
    const ctx = await browser.newContext({ ...ctxOpt, serviceWorkers: 'block' });
    await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); return BLOCK.test(u.hostname + u.pathname) ? r.abort() : r.continue(); });
    const page = await ctx.newPage();
    if (!Object.keys(out.slugs).length) {
      // Slugs from the display census's openstax/compare-pages.json and OpenStax's English section titles;
      // the element-id control below proves each page (a wrong slug finds no paragraph).
      Object.assign(out.slugs, {
        '02/2-exercises.html': '2-exercises', '03/3-exercises.html': '3-exercises', '12/12-exercises.html': '12-exercises',
        '20/20-exercises.html': '20-exercises', '08/8-1-kenning-um-gildistengi.html': '8-1-valence-bond-theory',
        '10/10-6-grindargerdir-i-kristalkenndum-fastefnum.html': '10-6-lattice-structures-in-crystalline-solids',
        '14/14-3-hlutfallslegur-styrkur-syra-og-basa.html': '14-3-relative-strengths-of-acids-and-bases',
      });
    }
    for (const [p, ts] of Object.entries(byPage)) {
      const slug = out.slugs[p];
      if (!slug) { out.rows.push(...ts.map((t) => ({ vp, ...t, os: 'no slug' }))); continue; }
      await page.goto(`https://openstax.org/books/chemistry-2e/pages/${slug}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2500);
      await page.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } await Promise.all([...document.images].map((i) => (i.complete && i.naturalWidth ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 10000); })))); window.scrollTo(0, 0); });
      const res = await page.evaluate((ts) => ts.map((t) => {
        const el = document.getElementById(t.pid);
        if (!el) return { ...t, os: 'no element' };
        const imgs = [...el.querySelectorAll('img')];
        const img = imgs[t.idx];
        if (!img) return { ...t, os: 'no img', osImgs: imgs.length };
        const r = img.getBoundingClientRect();
        const chain = [];
        for (let a = img.parentElement; a && a !== el.parentElement; a = a.parentElement) {
          const cs = getComputedStyle(a);
          chain.push({ tag: a.tagName.toLowerCase(), cls: typeof a.className === 'string' ? a.className : '', dt: a.getAttribute('data-type'), display: cs.display, w: +a.getBoundingClientRect().width.toFixed(1) });
        }
        const ics = getComputedStyle(img);
        const pcs = getComputedStyle(el), pr = el.getBoundingClientRect();
        const pContent = pr.width - parseFloat(pcs.paddingLeft) - parseFloat(pcs.paddingRight);
        return { ...t, os: { w: +r.width.toFixed(1), h: +r.height.toFixed(1), nw: img.naturalWidth, nh: img.naturalHeight, osImgs: imgs.length, imgCssWidth: ics.width, imgMaxWidth: ics.maxWidth, imgDisplay: ics.display, pContentW: +pContent.toFixed(1), chain } };
      }), ts);
      out.rows.push(...res.map((r) => ({ vp, slug, ...r })));
      await page.waitForTimeout(1500);
    }
    await ctx.close();
  }
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  process.exitCode = 0;
} finally { await browser.close(); }
