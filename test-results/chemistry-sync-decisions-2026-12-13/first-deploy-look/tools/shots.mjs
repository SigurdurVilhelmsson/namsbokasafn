// Before/after screenshots of chosen regions, for the look by eye. Each shot opens the page as
// sweep.mjs does (same settings, answers open, every image loaded), clips a band of the page at
// the region's own top in each build, and writes before.png and after.png; pair.py joins them.
// usage: node shots.mjs <shots.json> <outDir>
//   shots.json: [{ "id": "...", "url": "...", "setting": "390", "key": "#id>tag:i" | null, "y": 1200, "h": 700 }]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [listFile, outDir] = process.argv.slice(2);
const BASES = { before: process.env.BEFORE || 'http://127.0.0.1:4421', after: process.env.AFTER || 'http://127.0.0.1:4422' };
const SETTINGS_VERSION = Number(
	fs.readFileSync(LOOK + '/after/src/lib/utils/settingsMigration.ts', 'utf-8').match(/export const SETTINGS_VERSION = (\d+);/)[1]
);
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const SETTINGS = {
	'390': { viewport: PHONE, patch: { theme: 'light' } },
	'1280': { viewport: DESKTOP, patch: { theme: 'light' } },
	'390-xl-dys': { viewport: PHONE, patch: { theme: 'light', fontSize: 'xlarge', fontFamily: 'opendyslexic' } },
	'1280-narrow-xl-dys': { viewport: DESKTOP, patch: { theme: 'light', lineWidth: 'narrow', fontSize: 'xlarge', fontFamily: 'opendyslexic' } },
	'390-dark': { viewport: PHONE, patch: { theme: 'dark' } }
};
// Finds the region's element by the sweep's key (same rule as sweep.mjs's keyOf) and returns its page top
const FIND = `(key) => {
	const root = document.querySelector('div.reading-content');
	if (!key) return null;
	let el = null;
	if (!key.includes('>')) el = document.getElementById(key.slice(1));
	else {
		const [scopeKey, rest] = key.split('>');
		const [tag, i] = rest.split(':');
		const scope = scopeKey === 'root' ? root : document.getElementById(scopeKey.slice(1));
		el = scope ? scope.querySelectorAll(tag)[Number(i)] : null;
	}
	if (!el) return null;
	const r = el.getBoundingClientRect();
	return { top: r.top + window.scrollY, height: r.height };
}`;

const shots = JSON.parse(fs.readFileSync(listFile, 'utf-8'));
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
for (const s of shots) {
	const st = SETTINGS[s.setting];
	for (const build of ['before', 'after']) {
		const context = await browser.newContext({ viewport: st.viewport, baseURL: BASES[build], serviceWorkers: 'block' });
		await context.addInitScript(
			([version, json]) => {
				try {
					if (sessionStorage.getItem('look-seeded')) return;
					sessionStorage.setItem('look-seeded', '1');
					localStorage.setItem('namsbokasafn:settings', JSON.stringify({ _version: version, _born: version, readingMode: 'scrolled', ...JSON.parse(json) }));
				} catch {}
			},
			[SETTINGS_VERSION, JSON.stringify(st.patch)]
		);
		const page = await context.newPage();
		await page.route(/gc\.zgo\.at|goatcounter/, (r) => r.abort());
		await page.goto(s.url, { waitUntil: 'load', timeout: 60000 });
		await page.locator('div.reading-content').first().waitFor({ state: 'attached', timeout: 20000 });
		await page.evaluate(() => document.fonts.ready);
		await page.evaluate(() => {
			for (const b of document.querySelectorAll('div.reading-content button[aria-controls][aria-expanded="false"]')) {
				const t = document.getElementById(b.getAttribute('aria-controls') ?? '');
				if (t?.matches('aside.check-knowledge-answer')) b.click();
			}
			for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager';
		});
		await page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; })))).catch(() => {});
		await page.waitForTimeout(200);
		if (s.tap) {
			// #474: click the drawing and photograph the viewport, with the viewer open or not
			const el = (await page.evaluateHandle(`(() => { const f = ${FIND.replace('return { top: r.top + window.scrollY, height: r.height };', 'return el;')}; return f(${JSON.stringify(s.key)}); })()`)).asElement();
			let state = 'not found';
			if (el) {
				await el.scrollIntoViewIfNeeded();
				await page.waitForTimeout(200);
				await el.click({ timeout: 5000 }).catch(() => {});
				await page.waitForTimeout(600);
				state = await page.evaluate(() => { const lb = document.querySelector('.figure-lightbox'); return lb && lb.checkVisibility() ? 'viewer open' : 'viewer shut'; });
			}
			await page.screenshot({ path: `${outDir}/${s.id}.${build}.png` });
			fs.writeFileSync(`${outDir}/${s.id}.${build}.txt`, state + '\n');
			await context.close();
			continue;
		}
		const found = await page.evaluate(`(${FIND})(${JSON.stringify(s.key ?? null)})`);
		const top = Math.max(0, Math.round((found ? found.top : s.y ?? 0) - 60));
		const h = s.h ?? Math.min(900, Math.max(260, Math.round((found?.height ?? 300) + 140)));
		const height = await page.evaluate(() => document.documentElement.scrollHeight);
		const col = await page.evaluate(() => { const r = document.querySelector('div.reading-content').getBoundingClientRect(); return { x: Math.max(0, Math.floor(r.left - 24)), w: Math.ceil(r.width + 48) }; });
		await page.screenshot({
			path: `${outDir}/${s.id}.${build}.png`,
			fullPage: true,
			clip: { x: col.x, y: Math.min(top, Math.max(0, height - h)), width: Math.min(col.w, st.viewport.width - col.x), height: Math.min(h, height) }
		});
		await context.close();
	}
	console.log('shot', s.id);
}
await browser.close();
