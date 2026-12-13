// The first deploy's look, print side (#471's Ctrl+P fixes), on live's content, both builds.
// Two surfaces, as in the 2026-12-13 A4 census (../a4/census.mjs), now over all four live books:
//  reader: every reader page under print media, the viewport at an A4 page area (642 CSS px)
//  print:  the /print/<book>/kafli/<NN>/ and /print/<book>/vidauki/ routes under screen media,
//          at A4 less print.css's side margins (627 CSS px), as generate-pdfs.js prints them
// It counts, per page: tables and how far each is cut; formulas (MathJax SVG) in the text, how
// many are drawn at all, and how many pass the page's right edge; images drawn.
// usage: node print.mjs <out.json> [pageFilter]   env: BEFORE, AFTER, WORKERS
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [out, pageFilter] = process.argv.slice(2);
const BASES = { before: process.env.BEFORE || 'http://127.0.0.1:4421', after: process.env.AFTER || 'http://127.0.0.1:4422' };
const WORKERS = Number(process.env.WORKERS) || 2;
const CONTENT = LOOK + '/live-content';
const BOOKS = fs.readdirSync(CONTENT).filter((b) => fs.existsSync(`${CONTENT}/${b}/toc.json`)).sort();

const pages = [];
for (const book of BOOKS) {
	const toc = JSON.parse(fs.readFileSync(`${CONTENT}/${book}/toc.json`, 'utf-8'));
	for (const f of toc.frontMatter ?? []) if (f.file) pages.push({ book, surface: 'reader', url: `/${book}/kafli/00/${f.file.slice(0, -5)}/` });
	for (const ch of toc.chapters ?? []) {
		const nn = String(ch.number).padStart(2, '0');
		for (const s of ch.sections ?? []) if (s.file) pages.push({ book, surface: 'reader', url: `/${book}/kafli/${nn}/${s.file.slice(0, -5)}/` });
		pages.push({ book, surface: 'print', url: `/print/${book}/kafli/${nn}/` });
	}
	for (const a of toc.answerKey ?? []) if (a.file) pages.push({ book, surface: 'reader', url: `/${book}/svarlykill/${a.chapter}/` });
	for (const a of toc.appendices ?? []) if (a.file) pages.push({ book, surface: 'reader', url: `/${book}/vidauki/${a.letter}/` });
	if ((toc.appendices ?? []).length) pages.push({ book, surface: 'print', url: `/print/${book}/vidauki/` });
}
const PAGES = pages.filter((p) => !pageFilter || new RegExp(pageFilter).test(p.url));
const DONE = new Set(process.env.DONE ? JSON.parse(fs.readFileSync(process.env.DONE, 'utf-8')).filter((r) => !r.error).map((r) => `${r.url}|${r.build}`) : []);
const work = PAGES.flatMap((p) => ['before', 'after'].map((build) => ({ ...p, build }))).filter((w) => !DONE.has(`${w.url}|${w.build}`));
console.log(`${PAGES.length} pages (${PAGES.filter((p) => p.surface === 'reader').length} reader, ${PAGES.filter((p) => p.surface === 'print').length} print), ${work.length} loads`);

const MEASURE = `(() => {
	const reader = !!document.querySelector('div.reading-content');
	const scope = reader ? document.querySelector('div.reading-content') : document.body;
	const edge = document.documentElement.getBoundingClientRect().right;
	const clipRight = (el) => {
		for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
			const cs = getComputedStyle(a);
			if (cs.overflowX !== 'visible') { const r = a.getBoundingClientRect(); return r.right - parseFloat(cs.borderRightWidth); }
		}
		return edge;
	};
	const tables = [...scope.querySelectorAll('table')].map((t, i) => {
		const r = t.getBoundingClientRect();
		const cs = getComputedStyle(t);
		const limit = Math.min(edge, clipRight(t));
		const own = cs.overflowX !== 'visible' ? t.scrollWidth - t.clientWidth : 0;
		return { id: t.id || 'table' + i, w: Math.round(r.width), cut: Math.round(Math.max(0, r.right - limit, own)), font: cs.fontSize, shown: t.checkVisibility() };
	});
	const mjx = [...scope.querySelectorAll('mjx-container')];
	let drawn = 0, outside = 0, hidden = 0;
	for (const m of mjx) {
		const svg = m.querySelector('svg');
		const visible = m.checkVisibility({ visibilityProperty: true, opacityProperty: true });
		const r = (svg || m).getBoundingClientRect();
		if (!visible || r.width === 0) { hidden++; continue; }
		drawn++;
		if (r.right > Math.min(edge, clipRight(m)) + 0.5 || r.left < -0.5) outside++;
	}
	const imgs = [...scope.querySelectorAll('img')];
	return {
		reader,
		tables,
		formulas: { total: mjx.length, drawn, hidden, outside },
		images: { total: imgs.length, drawn: imgs.filter((i) => i.checkVisibility() && i.getBoundingClientRect().width > 0).length },
		docWidth: document.documentElement.scrollWidth
	};
})()`;

const b = await chromium.launch();
const results = [];
async function one(pg) {
	const AREA = pg.surface === 'reader' ? 642 : 627;
	const cx = await b.newContext({ viewport: { width: AREA, height: 1000 }, serviceWorkers: 'block', baseURL: BASES[pg.build] });
	const p = await cx.newPage();
	await p.route(/goatcounter|gc\.zgo/, (r) => r.abort());
	const rec = { ...pg };
	try {
		await p.goto(pg.url, { waitUntil: 'load', timeout: 90000 });
		const sel = pg.surface === 'reader' ? 'div.reading-content' : 'main, article';
		await p.locator(sel).first().waitFor({ state: 'attached', timeout: 30000 });
		await p.waitForFunction((s) => (document.querySelector(s)?.textContent || '').trim().length > 50, sel, { timeout: 30000 }).catch(() => {});
		if (pg.surface === 'print') await p.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
		await p.evaluate(() => { for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager'; });
		await p.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; })))).catch(() => {});
		await p.emulateMedia({ media: pg.surface === 'reader' ? 'print' : 'screen' });
		await p.evaluate(() => document.fonts.ready);
		await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		Object.assign(rec, await p.evaluate(MEASURE));
	} catch (e) {
		rec.error = String(e).slice(0, 300);
	}
	results.push(rec);
	await cx.close();
}
const queue = [...work];
await Promise.all(Array.from({ length: WORKERS }, async () => { for (let it; (it = queue.shift()); ) await one(it); }));
await b.close();
results.sort((x, y) => (x.url + x.build).localeCompare(y.url + y.build));
fs.writeFileSync(out, JSON.stringify(results));
console.log(`done ${results.length}, errors ${results.filter((r) => r.error).length}`);
