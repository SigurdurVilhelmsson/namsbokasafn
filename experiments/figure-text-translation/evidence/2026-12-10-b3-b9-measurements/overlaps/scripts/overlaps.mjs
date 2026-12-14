// Label drawn over label: in each figure SVG, find pairs of <text> elements whose ink bands overlap.
// Run on the release copies and on live's June copies, so a pair can be called new or pre-existing.
//
// Box: each <text>'s bbox in root user space (corners through its CTM, as in recipes.mjs). getBBox
// gives the font's ascent+descent, so two stacked lines would always touch; the check uses the
// middle 60% of the box height (roughly cap height to baseline) as the ink band.
// A pair overlaps when the bands intersect by >= 25% of the narrower box's width (and >= 1.5 units)
// and >= 30% of the shorter band's height. Skipped: rotated labels (not axis-aligned), and an exact
// duplicate (same string, boxes >= 90% IoU: a halo drawn under a fill).
// Blind spots: a label crossing a drawn line or arrow (only text-on-text is seen), overlaps under
// 25% of a width, and text drawn as paths.
//
// usage: node overlaps.mjs <gallery.json> <outJson>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/siggi/dev/repos/namsbokasafn-vefur-preview-15e2d9865/package.json');
const { chromium } = require('@playwright/test');
process.exitCode = 1;
const [galleryJson, outJson] = process.argv.slice(2);
if (!galleryJson || !outJson) throw new Error('usage: node overlaps.mjs <gallery.json> <outJson>');
const PREV = '/home/siggi/dev/repos/namsbokasafn-vefur-preview-15e2d9865/static';
const LANE = '/home/siggi/dev/repos/namsbokasafn-vefur-deploy/static';
const gal = JSON.parse(fs.readFileSync(galleryJson, 'utf8'));
const jobs = [];
for (const g of gal) {
	if (g.file.endsWith('.svg') && g.srcP) jobs.push({ side: 'release', file: g.file, local: g.local || PREV + g.srcP, pair: g.file });
	if ((g.liveFile || '').endsWith('.svg') && g.srcL) jobs.push({ side: 'live', file: g.liveFile, local: LANE + g.srcL, pair: g.file });
}

function CHECK(svg) {
	const host = document.getElementById('host');
	host.innerHTML = svg;
	const root = host.querySelector('svg');
	if (!root) return { err: 'no svg' };
	root.setAttribute('width', '900');
	root.removeAttribute('height');
	const inv = root.getScreenCTM().inverse();
	const boxes = [];
	for (const t of root.querySelectorAll('text')) {
		const txt = t.textContent.replace(/ /g, ' ').trim();
		if (!txt) continue;
		const bb = t.getBBox();
		if (!bb.width || !bb.height) continue;
		const m = inv.multiply(t.getScreenCTM());
		if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) continue; // rotated or skewed
		const xs = [bb.x, bb.x + bb.width].map((x) => m.a * x + m.e);
		const ys = [bb.y, bb.y + bb.height].map((y) => m.d * y + m.f);
		const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
		const h = y1 - y0;
		boxes.push({ txt, x0, x1, y0, y1, b0: y0 + 0.2 * h, b1: y0 + 0.8 * h });
	}
	const pairs = [];
	let dups = 0;
	for (let i = 0; i < boxes.length; i++)
		for (let j = i + 1; j < boxes.length; j++) {
			const a = boxes[i], b = boxes[j];
			const iw = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
			const ih = Math.min(a.b1, b.b1) - Math.max(a.b0, b.b0);
			if (iw <= 0 || ih <= 0) continue;
			const aw = a.x1 - a.x0, bw = b.x1 - b.x0, ah = a.b1 - a.b0, bh = b.b1 - b.b0;
			if (a.txt === b.txt) {
				const fi = Math.max(0, iw) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
				const iou = fi / (aw * (a.y1 - a.y0) + bw * (b.y1 - b.y0) - fi);
				if (iou >= 0.9) { dups++; continue; }
			}
			if (iw < 1.5 || iw < 0.25 * Math.min(aw, bw) || ih < 0.3 * Math.min(ah, bh)) continue;
			pairs.push({ a: a.txt.slice(0, 40), b: b.txt.slice(0, 40), iw: +iw.toFixed(1), ihFrac: +(ih / Math.min(ah, bh)).toFixed(2),
				at: [+Math.max(a.x0, b.x0).toFixed(0), +Math.max(a.b0, b.b0).toFixed(0)] });
		}
	return { texts: boxes.length, pairs, dups };
}

const browser = await chromium.launch();
try {
	const ctx = await browser.newContext();
	await ctx.route(/^https?:/, (r) => r.abort());
	const page = await ctx.newPage();
	const out = [];
	for (const j of jobs) {
		if (!fs.existsSync(j.local)) { out.push({ ...j, err: 'missing' }); continue; }
		await page.setContent('<!doctype html><body style="margin:0"><div id=host style="width:900px"></div></body>');
		await page.evaluate(async (svg) => {
			document.getElementById('host').innerHTML = svg;
			const r = document.querySelector('#host svg');
			if (r) r.getBBox();
			await document.fonts.ready;
		}, fs.readFileSync(j.local, 'utf8'));
		const r = await page.evaluate(CHECK, fs.readFileSync(j.local, 'utf8'));
		out.push({ side: j.side, file: j.file, pair: j.pair, ...r });
	}
	fs.writeFileSync(outJson, JSON.stringify(out, null, 1));
	const by = (s) => out.filter((o) => o.side === s);
	const withP = (s) => by(s).filter((o) => o.pairs && o.pairs.length);
	const rel = new Map(withP('release').map((o) => [o.pair, o.pairs.length]));
	const liv = new Map(withP('live').map((o) => [o.pair, o.pairs.length]));
	const newer = [...rel.keys()].filter((k) => !liv.has(k));
	console.log(`DONE release files=${by('release').length} err=${by('release').filter((o) => o.err).length} withOverlap=${rel.size} pairs=${[...rel.values()].reduce((a, b) => a + b, 0)} | live files=${by('live').length} withOverlap=${liv.size} | release-only figures=${newer.length}`);
	process.exitCode = 0;
} finally {
	await browser.close();
}
