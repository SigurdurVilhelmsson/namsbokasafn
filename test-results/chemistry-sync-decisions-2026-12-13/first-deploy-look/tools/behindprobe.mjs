// Checks behindscroll.py's items in one build by the drawing: for each item, the <svg> of the
// keyed maths, its nearest ancestor that scrolls or clips sideways, that box's visible right edge
// at scroll 0 (padding box), how far the drawing runs past it, and whether the box really scrolls
// (scrollWidth > clientWidth). usage: node behindprobe.mjs <base> <items.json>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [base, file] = process.argv.slice(2);
const items = JSON.parse(fs.readFileSync(file, 'utf-8'));
const SV = Number(fs.readFileSync(LOOK + '/after/src/lib/utils/settingsMigration.ts', 'utf-8').match(/SETTINGS_VERSION = (\d+);/)[1]);
const SET = {
	'390': { vp: { width: 390, height: 844 }, s: {} },
	'1280': { vp: { width: 1280, height: 900 }, s: {} },
	'390-xl-dys': { vp: { width: 390, height: 844 }, s: { fontSize: 'xlarge', fontFamily: 'opendyslexic' } },
	'1280-narrow-xl-dys': { vp: { width: 1280, height: 900 }, s: { fontSize: 'xlarge', fontFamily: 'opendyslexic', lineWidth: 'narrow' } },
	'390-dark': { vp: { width: 390, height: 844 }, s: { theme: 'dark' } },
};
const b = await chromium.launch();
for (const it of items) {
	const st = SET[it.setting];
	const cx = await b.newContext({ viewport: st.vp, baseURL: base, serviceWorkers: 'block' });
	await cx.addInitScript(([v, s]) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('namsbokasafn:settings', JSON.stringify({ _version: v, _born: v, readingMode: 'scrolled', theme: 'light', ...s })); } }, [SV, st.s]);
	const p = await cx.newPage();
	await p.route(/goatcounter|gc\.zgo/, (r) => r.abort());
	await p.goto(it.url, { waitUntil: 'load' });
	await p.locator('div.reading-content').first().waitFor({ state: 'attached' });
	await p.evaluate(() => document.fonts.ready);
	await p.evaluate(() => { for (const bt of document.querySelectorAll('div.reading-content button[aria-controls][aria-expanded="false"]')) { const t = document.getElementById(bt.getAttribute('aria-controls') ?? ''); if (t?.matches('aside.check-knowledge-answer')) bt.click(); } });
	await p.waitForTimeout(400);
	const r = await p.evaluate((key) => {
		const [sc, rest] = key.split('>'); const [tag, i] = rest.split(':');
		const host = document.getElementById(sc.slice(1)); if (!host) return { err: 'no host' };
		const m = host.querySelectorAll(tag)[+i]; if (!m) return { err: 'no maths' };
		const svg = m.querySelector('svg'); const sr = (svg || m).getBoundingClientRect();
		let a = m.parentElement;
		while (a && getComputedStyle(a).overflowX === 'visible') a = a.parentElement;
		const ar = a.getBoundingClientRect(); const cs = getComputedStyle(a);
		const visRight = ar.left + a.clientLeft + a.clientWidth;
		return { ancestor: a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') + '.' + String(a.className).split(' ')[0], ox: cs.overflowX, svgRight: Math.round(sr.right * 10) / 10, visRight: Math.round(visRight * 10) / 10, past: Math.round((sr.right - visRight) * 10) / 10, scrolls: a.scrollWidth > a.clientWidth + 1, tex: (m.querySelector('mjx-assistive-mml, math') || m).textContent.slice(0, 40) };
	}, it.key);
	console.log(JSON.stringify({ url: it.url.split('/').slice(-2, -1)[0], setting: it.setting, key: it.key, sweep_hidden: it.hidden_px, ...r }));
	await cx.close();
}
await b.close();
