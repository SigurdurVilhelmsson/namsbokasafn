// B7's 13 translated drawings between paragraphs (div.media-inline.scaled-down-30), live vs the release build.
// usage: node measure.mjs <release base url>   (live is https://namsbokasafn.is)
// Writes b7-measure.json and one picture per drawing, site and width into ./shots/.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const { chromium } = createRequire(here + '/../vefur-rel/package.json')('@playwright/test');
process.exitCode = 1;
const REL = process.argv[2];
if (!REL) throw new Error('usage: node measure.mjs <release base url>');
const SITES = { live: 'https://namsbokasafn.is', rel: REL };
// stem = file name without _IS and extension; page = the reader route that shows it
const TARGETS = [
	['CNX_Chem_02_04_Question9a_img', '/efnafraedi-2e/svarlykill/2/'],
	['CNX_Chem_02_04_Question9b_img', '/efnafraedi-2e/svarlykill/2/'],
	['CNX_Chem_06_04_OrbDiaSh2a_img', '/efnafraedi-2e/svarlykill/6/'],
	['CNX_Chem_06_04_OrbDiaSh2b_img', '/efnafraedi-2e/svarlykill/6/'],
	['CNX_Chem_06_04_OrbDiaSh2c_img', '/efnafraedi-2e/svarlykill/6/'],
	['CNX_Chem_06_04_OrbDiaSh2d_img', '/efnafraedi-2e/svarlykill/6/'],
	['CNX_Chem_06_04_OrbDiaSh2e_img', '/efnafraedi-2e/svarlykill/6/'],
	['CNX_Chem_08_03_HybridCarb_img', '/efnafraedi-2e/kafli/08/8-exercises/'],
	['CNX_Chem_08_03_HybridSulf_img', '/efnafraedi-2e/kafli/08/8-exercises/'],
	['CNX_Chem_08_03_HybridAll_img', '/efnafraedi-2e/kafli/08/8-exercises/'],
	['CNX_Chem_10_04_Exercise10b_img', '/efnafraedi-2e/svarlykill/10/'],
	['CNX_Chem_10_04_Exercise10c_img', '/efnafraedi-2e/svarlykill/10/'],
	['CNX_Chem_10_01_Aminacidch_img', '/efnafraedi-2e/kafli/10/10-exercises/']
];
const pages = [...new Set(TARGETS.map((t) => t[1]))];
const shots = path.join(here, 'shots');
fs.mkdirSync(shots, { recursive: true });
const out = { rel: REL, live: SITES.live, rows: [] };
const b = await chromium.launch();
for (const [site, base] of Object.entries(SITES)) {
	for (const w of [1280, 390]) {
		const c = await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: w > 1000 ? 1 : 2, serviceWorkers: 'block' });
		for (const u of pages) {
			const p = await c.newPage();
			await p.route(/goatcounter|gc\.zgo/, (r) => r.abort());
			await p.goto(base + u, { timeout: 60000 });
			await p.locator('div.reading-content img').first().waitFor({ state: 'attached', timeout: 20000 });
			await p.evaluate(async () => {
				for (const d of document.querySelectorAll('div.reading-content details')) d.open = true;
				for (const h of document.querySelectorAll('.practice-answer--hidden')) h.classList.remove('practice-answer--hidden');
				const im = [...document.querySelectorAll('div.reading-content img')];
				for (const i of im) i.loading = 'eager';
				await Promise.race([Promise.all(im.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 15000))]);
				for (const e of document.querySelectorAll('header, [role=status], .fixed, .sticky')) e.style.visibility = 'hidden';
			});
			await p.waitForTimeout(500);
			for (const [stem, pu] of TARGETS) {
				if (pu !== u) continue;
				const h = await p.evaluateHandle((s) => [...document.querySelectorAll('div.reading-content img')].find((i) => (i.getAttribute('src') || '').split('/').pop().startsWith(s)) || null, stem);
				const e = h.asElement();
				if (!e) { out.rows.push({ site, w, stem, found: false }); continue; }
				await e.evaluate((x) => x.scrollIntoView({ block: 'center' }));
				await p.waitForTimeout(250);
				const m = await e.evaluate((i) => {
					const r = i.getBoundingClientRect();
					const col = i.closest('div.reading-content')?.getBoundingClientRect();
					const box = (i.closest('.media-inline') || i.parentElement).getBoundingClientRect();
					return { src: (i.getAttribute('src') || '').split('/').pop(), bw: Math.round(r.width * 10) / 10, bh: Math.round(r.height * 10) / 10, natW: i.naturalWidth, natH: i.naturalHeight, attrW: i.getAttribute('width'), colW: Math.round(col.width), boxW: Math.round(box.width), between: !!i.closest('.media-inline'), opens: i.width > 100 && i.height > 100, x: r.x, y: r.y };
				});
				const file = `${stem.replace(/^CNX_Chem_/, '').replace(/_img$/, '')}~${w}~${site}.png`;
				const pad = 24;
				const clip = { x: Math.max(0, m.x - pad), y: Math.max(0, m.y - pad), width: Math.min(w - Math.max(0, m.x - pad), m.bw + 2 * pad), height: Math.min(900 - Math.max(0, m.y - pad), m.bh + 2 * pad) };
				await p.screenshot({ path: path.join(shots, file), clip });
				out.rows.push({ site, w, stem, page: u, found: true, ...m, shot: file });
			}
			await p.close();
		}
		await c.close();
	}
}
await b.close();
fs.writeFileSync(path.join(here, 'b7-measure.json'), JSON.stringify(out, null, 1));
const missing = out.rows.filter((r) => !r.found);
console.log('rows', out.rows.length, 'missing', missing.length, missing.map((r) => `${r.site}/${r.w}/${r.stem}`).join(' '));
process.exitCode = missing.length ? 2 : 0;
