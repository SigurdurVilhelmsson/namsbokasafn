// Where the print census's undrawn formulas, undrawn images and cut tables sit (after build, reader
// surface under print media): for each, its nearest classed or id'd ancestors and the first
// ancestor whose computed display is none or whose visibility is hidden.
// usage: node printwhere.mjs <base> <url>...
import { createRequire } from 'node:module';
import path from 'node:path';
const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [base, ...urls] = process.argv.slice(2);
const b = await chromium.launch();
for (const url of urls) {
	const cx = await b.newContext({ viewport: { width: 642, height: 1000 }, serviceWorkers: 'block', baseURL: base });
	const p = await cx.newPage();
	await p.route(/goatcounter|gc\.zgo/, (r) => r.abort());
	await p.goto(url, { waitUntil: 'load' });
	await p.locator('div.reading-content').first().waitFor({ state: 'attached' });
	await p.evaluate(() => { for (const i of document.querySelectorAll('img[loading="lazy"]')) i.loading = 'eager'; });
	await p.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; })))).catch(() => {});
	await p.emulateMedia({ media: 'print' });
	await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	const res = await p.evaluate(() => {
		const scope = document.querySelector('div.reading-content');
		const label = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : '');
		const why = (el) => {
			for (let a = el; a && a !== document.body; a = a.parentElement) {
				const cs = getComputedStyle(a);
				if (cs.display === 'none' || cs.visibility === 'hidden' || cs.contentVisibility === 'hidden') return label(a) + ` [${cs.display === 'none' ? 'display:none' : cs.visibility === 'hidden' ? 'visibility:hidden' : 'content-visibility'}]`;
				if (a.tagName === 'DETAILS' && !a.open) return label(a) + ' [closed details]';
			}
			return 'no hidden ancestor';
		};
		const chain = (el) => { const c = []; for (let a = el.parentElement; a && a !== scope && c.length < 4; a = a.parentElement) if (a.id || a.classList.length) c.push(label(a)); return c.join(' < '); };
		const out = { formulas: {}, images: [] };
		for (const m of scope.querySelectorAll('mjx-container')) {
			const svg = m.querySelector('svg');
			const vis = m.checkVisibility({ visibilityProperty: true, opacityProperty: true });
			if (vis && (svg || m).getBoundingClientRect().width > 0) continue;
			const k = why(m) + ' || ' + chain(m);
			out.formulas[k] = (out.formulas[k] || 0) + 1;
		}
		for (const i of scope.querySelectorAll('img')) if (!(i.checkVisibility() && i.getBoundingClientRect().width > 0)) out.images.push(why(i) + ' || ' + chain(i) + ' || ' + (i.getAttribute('src') || '').split('/').pop());
		return out;
	});
	console.log(url, JSON.stringify(res, null, 1));
	await cx.close();
}
await b.close();
