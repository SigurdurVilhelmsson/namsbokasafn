// #474 on live's own content: which drawings in the text open in the figure viewer.
// Census: every image inside the viewer's node (ContentRenderer's root, holding the reading area)
// on every live page, at 390 and 1280 px, in a build; it records what the browser reports
// (img.width/height = drawn size, naturalWidth = own size) and the zoom cursor the build's own
// code set on it (img.style.cursor).
// Taps (TAPS=<file.json>, a list of {url, setting, key}): clicks each listed image and records
// whether the lightbox opened and the ground behind the opened picture.
// usage: node viewer.mjs <build> <base> <out.jsonl> [pageFilter]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [build, base, out, pageFilter] = process.argv.slice(2);
const WORKERS = Number(process.env.WORKERS) || 3;
const CONTENT = LOOK + '/live-content';
const SETTINGS_VERSION = Number(
	fs.readFileSync(LOOK + '/after/src/lib/utils/settingsMigration.ts', 'utf-8').match(/export const SETTINGS_VERSION = (\d+);/)[1]
);
const VIEW = { '390': { width: 390, height: 844 }, '1280': { width: 1280, height: 900 } };

const BOOKS = fs.readdirSync(CONTENT).filter((b) => fs.existsSync(`${CONTENT}/${b}/toc.json`)).sort();
const pages = [];
for (const book of BOOKS) {
	const toc = JSON.parse(fs.readFileSync(`${CONTENT}/${book}/toc.json`, 'utf-8'));
	for (const f of toc.frontMatter ?? []) if (f.file) pages.push({ book, url: `/${book}/kafli/00/${f.file.slice(0, -5)}/` });
	for (const ch of toc.chapters ?? []) {
		const nn = String(ch.number).padStart(2, '0');
		for (const s of ch.sections ?? []) if (s.file) pages.push({ book, url: `/${book}/kafli/${nn}/${s.file.slice(0, -5)}/` });
	}
	for (const a of toc.answerKey ?? []) if (a.file) pages.push({ book, url: `/${book}/svarlykill/${a.chapter}/` });
	for (const a of toc.appendices ?? []) if (a.file) pages.push({ book, url: `/${book}/vidauki/${a.letter}/` });
}
const taps = process.env.TAPS ? JSON.parse(fs.readFileSync(process.env.TAPS, 'utf-8')) : null;
let work;
if (taps) {
	const byPage = new Map();
	for (const t of taps) {
		const k = t.url + '|' + t.setting;
		if (!byPage.has(k)) byPage.set(k, { url: t.url, book: t.url.split('/')[1], setting: t.setting, keys: [] });
		byPage.get(k).keys.push(t.key);
	}
	work = [...byPage.values()];
} else {
	work = pages.filter((p) => !pageFilter || new RegExp(pageFilter).test(p.url)).flatMap((p) => ['390', '1280'].map((setting) => ({ ...p, setting })));
}
fs.writeFileSync(out, '');
console.log(`${build}: ${work.length} page loads${taps ? ` (taps: ${taps.length})` : ''}`);

const KEYOF = `(el) => {
	if (el.id) return '#' + el.id;
	const root = document.querySelector('div.reading-content');
	let a = el.parentElement;
	while (a && !a.id && a !== document.body) a = a.parentElement;
	const scope = a && a.id ? a : root;
	const i = [...scope.querySelectorAll('img')].indexOf(el);
	return (scope.id ? '#' + scope.id : 'root') + '>img:' + i;
}`;

const browser = await chromium.launch();
async function one(item) {
	const context = await browser.newContext({ viewport: VIEW[item.setting], baseURL: base, serviceWorkers: 'block' });
	await context.addInitScript(
		([version]) => {
			try {
				if (sessionStorage.getItem('look-seeded')) return;
				sessionStorage.setItem('look-seeded', '1');
				localStorage.setItem('namsbokasafn:settings', JSON.stringify({ _version: version, _born: version, readingMode: 'scrolled', theme: 'light' }));
			} catch {}
		},
		[SETTINGS_VERSION]
	);
	const page = await context.newPage();
	await page.route(/gc\.zgo\.at|goatcounter/, (r) => r.abort());
	const rec = { build, url: item.url, book: item.book, setting: item.setting };
	try {
		await page.goto(item.url, { waitUntil: 'load', timeout: 60000 });
		await page.locator('div.reading-content').first().waitFor({ state: 'attached', timeout: 20000 });
		await page.waitForFunction(() => document.querySelector('div.reading-content')?.textContent.trim().length > 50, null, { timeout: 20000 }).catch(() => {});
		await page.evaluate(() => {
			for (const b of document.querySelectorAll('div.reading-content button[aria-controls][aria-expanded="false"]')) {
				const t = document.getElementById(b.getAttribute('aria-controls') ?? '');
				if (t?.matches('aside.check-knowledge-answer')) b.click();
			}
			for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager';
		});
		await page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; })))).catch(() => {});
		await page.waitForTimeout(150);
		if (!taps) {
			rec.imgs = await page.evaluate(`(() => { const keyOf = ${KEYOF}; return [...document.querySelectorAll('div.reading-content img')].map((i) => ({ key: keyOf(i), src: (i.getAttribute('src') || '').split('/').pop(), w: i.width, h: i.height, nw: i.naturalWidth, nh: i.naturalHeight, cursor: i.style.cursor, inLink: !!i.closest('a'), visible: i.checkVisibility() })); })()`);
		} else {
			rec.taps = [];
			for (const key of item.keys) {
				const handle = await page.evaluateHandle(`(() => { const keyOf = ${KEYOF}; return [...document.querySelectorAll('div.reading-content img')].find((i) => keyOf(i) === ${JSON.stringify(key)}) || null; })()`);
				const el = handle.asElement();
				if (!el) { rec.taps.push({ key, error: 'not found' }); continue; }
				await el.scrollIntoViewIfNeeded();
				const size = await el.evaluate((i) => ({ w: i.width, h: i.height, nw: i.naturalWidth }));
				await el.click({ timeout: 5000 }).catch((e) => rec.taps.push({ key, clickError: String(e).slice(0, 120) }));
				await page.waitForTimeout(400);
				const lb = await page.evaluate(() => {
					const box = document.querySelector('.figure-lightbox');
					if (!box || !box.checkVisibility()) return { open: false };
					const im = box.querySelector('img');
					return { open: true, ground: im ? getComputedStyle(im).backgroundColor : null, backdrop: getComputedStyle(box).backgroundColor };
				});
				rec.taps.push({ key, ...size, ...lb, url: page.url() });
				if (lb.open) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
				else if (!page.url().endsWith(item.url)) { await page.goBack(); await page.waitForTimeout(500); }
			}
		}
	} catch (e) {
		rec.error = String(e).slice(0, 300);
	}
	await context.close();
	fs.appendFileSync(out, JSON.stringify(rec) + '\n');
}
const queue = [...work];
await Promise.all(Array.from({ length: WORKERS }, async () => { for (let it; (it = queue.shift()); ) await one(it); }));
await browser.close();
console.log('done');
