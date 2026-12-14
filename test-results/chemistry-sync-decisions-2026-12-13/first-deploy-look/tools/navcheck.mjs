// Which app draws a paused book's page on the live website, by how the reader gets there.
// Opens the front page, marks the window, follows the link to the book and then to a chapter's first
// section by clicking, as a reader would; then loads that same section directly. For each it reports
// whether the window survived (a client-side navigation, drawn by the app already loaded) and which
// app build's entry script and main stylesheet the document holds. Read-only: page loads only.
// usage: node navcheck.mjs <base> <book slug>
import { chromium } from '../after/node_modules/@playwright/test/index.mjs';
const [base, book] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const state = async (how) => ({
	how,
	url: new URL(page.url()).pathname,
	sameWindow: await page.evaluate(() => window.__navcheck === 1),
	entry: await page.evaluate(() => [...document.querySelectorAll('link[rel=modulepreload],script[src]')].map((e) => e.href || e.src).find((h) => /entry\/start\./.test(h))?.split('/').pop() || null),
	css: await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].map((e) => e.href.split('/').pop()).filter((h) => /^0\./.test(h)))
});
const out = [];
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.evaluate(() => { window.__navcheck = 1; });
out.push(await state('front page, loaded'));
await page.click(`a[href="/${book}"]`);
await page.waitForURL(new RegExp(`/${book}/?$`));
await page.waitForLoadState('networkidle');
out.push(await state('book page, by its link on the front page'));
const href = await page.evaluate((b) => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')).find((h) => h && new RegExp(`^/${b}/kafli/\\d+/[^/]+`).test(h)), book);
await page.click(`a[href="${href}"]`);
await page.waitForURL((u) => u.pathname.startsWith(href.replace(/\/$/, '')));
await page.waitForLoadState('networkidle');
out.push(await state('a section, by its link on the book page'));
await page.goto(base + href, { waitUntil: 'networkidle' });
out.push(await state('the same section, loaded directly'));
console.log(JSON.stringify(out, null, 1));
await browser.close();
