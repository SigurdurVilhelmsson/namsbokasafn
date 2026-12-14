// The first deploy's look (promised on the sync decisions page, decision 4): vefur main (6e3112d,
// "before", whose stylesheets are byte-identical to live's) against #471's head (434d396, "after",
// which holds #470), both built on live's own content (rsync'd read-only from the server). The same
// instrument runs on both builds: the reading area's cut-content detector (#470's
// e2e/helpers/cutContent.ts, transpiled) and a geometry and style fingerprint of the text blocks
// and images.
//
// usage: node sweep.mjs <out.jsonl> [pageFilter regex] [settingFilter regex]
// env:   BEFORE=http://127.0.0.1:4421 AFTER=http://127.0.0.1:4422 WORKERS=4
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const INSTR = LOOK + '/after'; // the instrument (Playwright, the detector) comes from one tree
const require = createRequire(INSTR + '/package.json');
const { chromium } = require('@playwright/test');
const ts = require('typescript');

const [out, pageFilter, settingFilter] = process.argv.slice(2);
if (!out) throw new Error('usage: node sweep.mjs <out.jsonl> [pageFilter] [settingFilter]');
const BASES = { before: process.env.BEFORE || 'http://127.0.0.1:4421', after: process.env.AFTER || 'http://127.0.0.1:4422' };
const WORKERS = Number(process.env.WORKERS) || 4;
const CONTENT = LOOK + '/live-content';

const detectorJs = ts
	.transpileModule(fs.readFileSync(INSTR + '/e2e/helpers/cutContent.ts', 'utf-8'), {
		compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
	})
	.outputText.replace(/^export function findCutContent/m, 'function findCutContent');
const SETTINGS_KEY = 'namsbokasafn:settings';
const SETTINGS_VERSION = Number(
	fs.readFileSync(INSTR + '/src/lib/utils/settingsMigration.ts', 'utf-8').match(/export const SETTINGS_VERSION = (\d+);/)[1]
);

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const SETTINGS = [
	{ id: '390', viewport: PHONE, patch: { theme: 'light' } },
	{ id: '1280', viewport: DESKTOP, patch: { theme: 'light' } },
	{ id: '390-xl-dys', viewport: PHONE, patch: { theme: 'light', fontSize: 'xlarge', fontFamily: 'opendyslexic' } },
	{ id: '1280-narrow-xl-dys', viewport: DESKTOP, patch: { theme: 'light', lineWidth: 'narrow', fontSize: 'xlarge', fontFamily: 'opendyslexic' } },
	{ id: '390-dark', viewport: PHONE, patch: { theme: 'dark' } }
].filter((s) => !settingFilter || new RegExp(settingFilter).test(s.id));

/** Every page live serves for a book: sections (front matter included), answer keys, appendices. */
function pagesOf(book) {
	const toc = JSON.parse(fs.readFileSync(`${CONTENT}/${book}/toc.json`, 'utf-8'));
	const pages = [];
	for (const f of toc.frontMatter ?? []) if (f.file) pages.push({ book, kind: 'front', url: `/${book}/kafli/00/${f.file.slice(0, -5)}/` });
	for (const ch of toc.chapters ?? []) {
		const nn = String(ch.number).padStart(2, '0');
		for (const s of ch.sections ?? []) if (s.file) pages.push({ book, kind: s.type || 'section', url: `/${book}/kafli/${nn}/${s.file.slice(0, -5)}/` });
	}
	for (const a of toc.answerKey ?? []) if (a.file) pages.push({ book, kind: 'answer-key', url: `/${book}/svarlykill/${a.chapter}/` });
	for (const a of toc.appendices ?? []) if (a.file) pages.push({ book, kind: 'appendix', url: `/${book}/vidauki/${a.letter}/` });
	return pages;
}
const BOOKS = fs.readdirSync(CONTENT).filter((b) => fs.existsSync(`${CONTENT}/${b}/toc.json`)).sort();
const PAGES = BOOKS.flatMap(pagesOf).filter((p) => !pageFilter || new RegExp(pageFilter).test(p.url));

const DONE = new Set();
if (process.env.DONE) {
	// resume: skip each load that already has a good record (status 200, no error) in that file
	for (const line of fs.readFileSync(process.env.DONE, 'utf-8').split('\n')) {
		if (!line) continue;
		const r = JSON.parse(line);
		if (!r.error && r.status === 200) DONE.add(`${r.url}|${r.setting}|${r.build}`);
	}
}
const work = [];
for (const p of PAGES) for (const s of SETTINGS) for (const build of ['before', 'after']) if (!DONE.has(`${p.url}|${s.id}|${build}`)) work.push({ ...p, setting: s, build });
fs.writeFileSync(out, '');
console.log(`${PAGES.length} pages (${BOOKS.map((b) => `${b} ${PAGES.filter((p) => p.book === b).length}`).join(', ')}), ${SETTINGS.length} settings, ${work.length} loads`);

// Runs in the page: a fingerprint of the text blocks and images in the reading area.
const FINGERPRINT = `(() => {
	const roots = [...document.querySelectorAll('div.reading-content')];
	const root = roots[0];
	if (!root) return { error: 'no .reading-content' };
	const SEL = 'p, li, dd, dt, figcaption, caption, img, table, h1, h2, h3, h4, h5, h6, mjx-container, pre, blockquote, aside';
	const keyOf = (el) => {
		if (el.id) return '#' + el.id;
		let a = el.parentElement;
		while (a && !a.id && a !== document.body) a = a.parentElement;
		const scope = a && a.id ? a : root;
		const tag = el.tagName.toLowerCase();
		const i = [...scope.querySelectorAll(tag)].indexOf(el);
		return (scope.id ? '#' + scope.id : 'root') + '>' + tag + ':' + i;
	};
	const sy = window.scrollY;
	const r1 = (n) => Math.round(n * 10) / 10;
	const els = {};
	for (const el of root.querySelectorAll(SEL)) {
		const r = el.getBoundingClientRect();
		if (r.width === 0 && r.height === 0) continue;
		const cs = getComputedStyle(el);
		const rec = [r1(r.left), r1(r.top + sy), r1(r.width), r1(r.height)];
		const tag = el.tagName.toLowerCase();
		const extra = { t: tag };
		if (tag === 'img') {
			extra.bg = cs.backgroundColor;
			extra.pad = cs.paddingTop + ' ' + cs.paddingLeft;
			extra.nw = el.naturalWidth;
			extra.src = (el.getAttribute('src') || '').split('/').pop();
			extra.ok = el.complete && el.naturalWidth > 0;
		}
		if (cs.overflowX !== 'visible') extra.ox = cs.overflowX;
		if (cs.paddingLeft !== '0px' || cs.paddingRight !== '0px') extra.pi = cs.paddingLeft + ' ' + cs.paddingRight;
		if (tag === 'aside' || el.matches('.answer-entry')) { extra.bg = cs.backgroundColor; extra.fg = cs.color; }
		els[keyOf(el)] = [...rec, extra];
	}
	const rc = root.getBoundingClientRect();
	return {
		readingAreas: roots.length,
		column: [r1(rc.left), r1(rc.width)],
		height: document.documentElement.scrollHeight,
		answerEntries: [...document.querySelectorAll('.answer-entry')].slice(0, 3).map((e) => { const c = getComputedStyle(e); return c.backgroundColor + ' / ' + c.color; }),
		els
	};
})()`;

const browser = await chromium.launch();
let done = 0;
async function one(item) {
	const context = await browser.newContext({ viewport: item.setting.viewport, baseURL: BASES[item.build], serviceWorkers: 'block' });
	await context.addInitScript(
		([key, version, json]) => {
			try {
				if (sessionStorage.getItem('look-seeded')) return;
				sessionStorage.setItem('look-seeded', '1');
				localStorage.setItem(key, JSON.stringify({ _version: version, _born: version, readingMode: 'scrolled', ...JSON.parse(json) }));
			} catch {}
		},
		[SETTINGS_KEY, SETTINGS_VERSION, JSON.stringify(item.setting.patch)]
	);
	const page = await context.newPage();
	await page.route(/gc\.zgo\.at|goatcounter/, (r) => r.abort());
	const errors = [];
	page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
	page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
	page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
	page.on('requestfailed', (r) => { if (!/gc\.zgo|goatcounter/.test(r.url())) errors.push(`FAILED ${new URL(r.url()).pathname} ${r.failure()?.errorText}`); });
	const rec = { url: item.url, book: item.book, kind: item.kind, setting: item.setting.id, build: item.build };
	const t0 = performance.now();
	try {
		const resp = await page.goto(item.url, { waitUntil: 'load', timeout: 60000 });
		rec.status = resp?.status();
		await page.locator('div.reading-content').first().waitFor({ state: 'attached', timeout: 20000 });
		await page.waitForFunction(() => document.querySelector('div.reading-content')?.textContent.trim().length > 50, null, { timeout: 20000 }).catch(() => {});
		await page.evaluate(() => document.fonts.ready);
		rec.answers = await page.evaluate(() => {
			let clicked = 0;
			for (const b of document.querySelectorAll('div.reading-content button[aria-controls][aria-expanded="false"]')) {
				const t = document.getElementById(b.getAttribute('aria-controls') ?? '');
				if (t?.matches('aside.check-knowledge-answer')) { b.click(); clicked++; }
			}
			return { clicked, stillHidden: document.querySelectorAll('div.reading-content aside.check-knowledge-answer.practice-answer--hidden').length };
		});
		// Every image loads (lazy ones too), so both builds measure the same boxes
		await page.evaluate(() => { for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager'; });
		await page
			.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))))
			.catch(() => {});
		await page.waitForTimeout(150);
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		const cut = await page.evaluate(`(() => { ${detectorJs}\n return findCutContent(); })()`);
		rec.cuts = cut.cuts;
		rec.checked = cut.checked;
		Object.assign(rec, await page.evaluate(FINGERPRINT));
	} catch (e) {
		rec.error = String(e).slice(0, 300);
	}
	rec.errors = errors;
	rec.ms = Math.round(performance.now() - t0);
	await context.close();
	fs.appendFileSync(out, JSON.stringify(rec) + '\n');
	if (++done % 50 === 0) console.log(`${done}/${work.length}`);
}
const queue = [...work];
await Promise.all(Array.from({ length: WORKERS }, async () => { for (let it; (it = queue.shift()); ) await one(it); }));
await browser.close();
console.log(`done ${done}/${work.length}`);
