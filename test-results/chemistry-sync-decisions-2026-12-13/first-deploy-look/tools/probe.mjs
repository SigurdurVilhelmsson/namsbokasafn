// One element in both builds: its box, its computed style where the builds differ, and its first
// level of children (box and style where they differ), for finding what a measured change comes from.
// usage: node probe.mjs <setting 390|1280> <url> <key>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const LOOK = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const { chromium } = createRequire(LOOK + '/after/package.json')('@playwright/test');
const [setting, url, key] = process.argv.slice(2);
const V = { '390': { width: 390, height: 844 }, '1280': { width: 1280, height: 900 } }[setting];
const SV = Number(fs.readFileSync(LOOK + '/after/src/lib/utils/settingsMigration.ts', 'utf-8').match(/SETTINGS_VERSION = (\d+);/)[1]);
const PROPS = ['display', 'width', 'font-size', 'line-height', 'font-family', 'white-space', 'overflow-wrap', 'word-break', 'hyphens', 'padding-left', 'padding-right', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'overflow-x', 'box-sizing', 'max-width', 'text-align'];
const b = await chromium.launch();
const got = {};
for (const [build, base] of [['before', 'http://127.0.0.1:4421'], ['after', 'http://127.0.0.1:4422']]) {
	const cx = await b.newContext({ viewport: V, baseURL: base, serviceWorkers: 'block' });
	await cx.addInitScript(([v]) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('namsbokasafn:settings', JSON.stringify({ _version: v, _born: v, readingMode: 'scrolled', theme: 'light' })); } }, [SV]);
	const p = await cx.newPage();
	await p.route(/goatcounter|gc\.zgo/, (r) => r.abort());
	await p.goto(url, { waitUntil: 'load' });
	await p.locator('div.reading-content').first().waitFor({ state: 'attached' });
	await p.evaluate(() => document.fonts.ready);
	await p.evaluate(() => { for (const bt of document.querySelectorAll('div.reading-content button[aria-controls][aria-expanded="false"]')) { const t = document.getElementById(bt.getAttribute('aria-controls') ?? ''); if (t?.matches('aside.check-knowledge-answer')) bt.click(); } });
	await p.waitForTimeout(300);
	got[build] = await p.evaluate(([key, PROPS]) => {
		const el = key.includes('>') ? (() => { const [sc, rest] = key.split('>'); const [tag, i] = rest.split(':'); return document.getElementById(sc.slice(1)).querySelectorAll(tag)[+i]; })() : document.getElementById(key.slice(1));
		const desc = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { tag: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0, 2).join('.') : ''), box: [r.left, r.width, r.height].map((v) => Math.round(v * 10) / 10), style: Object.fromEntries(PROPS.map((k) => [k, cs.getPropertyValue(k)])) }; };
		return { el: desc(el), kids: [...el.children].map(desc), text: el.textContent.slice(0, 120) };
	}, [key, PROPS]);
	await cx.close();
}
await b.close();
const diff = (a, c) => Object.fromEntries(Object.keys(a.style).filter((k) => a.style[k] !== c.style[k]).map((k) => [k, a.style[k] + ' -> ' + c.style[k]]));
console.log('text:', got.before.text);
console.log('element', got.before.el.tag, got.before.el.box, '->', got.after.el.box, diff(got.before.el, got.after.el));
got.before.kids.forEach((k, i) => { const a = got.after.kids[i]; const d = diff(k, a); if (JSON.stringify(k.box) !== JSON.stringify(a.box) || Object.keys(d).length) console.log('  child', i, k.tag, k.box, '->', a.box, d); });
