// Re-font check for the two June copies kept by B9 (VapPress1) and B10 (kevpoly), Chromium only.
// Adapted from ~/.cache/namsbokasafn-audit/c140-refont/diffchars.mjs (#538's per-character probe, WebKit).
// For each figure: (1) every character's start position and advance, June vs re-fonted, via the SVG text
// APIs; (2) device-scale-2 screenshots of June, re-fonted, and June with every <text> removed (the
// text-ink control), written as PNGs for compare.py.
// Usage: node probe.mjs <dir> <basename>...   (reads <dir>/<b>.june.svg and <dir>/<b>.refont.svg)
import fs from 'node:fs';
import path from 'node:path';

const pw = await import('/home/siggi/dev/repos/namsbokasafn-efni/server/node_modules/playwright/index.mjs');
const [dir, ...names] = process.argv.slice(2);
if (!dir || names.length === 0) {
  console.error('usage: node probe.mjs <dir> <basename>...');
  process.exitCode = 2;
} else {
  process.exitCode = 1; // failure default; overwritten only when a verdict is reached
  const browser = await pw.chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1000 } });
  const out = {};
  async function load(svg, { stripText = false } = {}) {
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">${svg}</body></html>`);
    return page.evaluate(async (strip) => {
      for (const f of document.fonts) {
        try { await f.load(); } catch (e) { /* a face that fails to load shows up as moved characters */ }
      }
      await document.fonts.ready;
      const svgEl = document.querySelector('svg');
      if (strip) for (const t of [...document.querySelectorAll('text')]) t.remove();
      const chars = [];
      for (const el of document.querySelectorAll('text, tspan')) {
        if (el.tagName === 'text' && el.querySelector('tspan')) continue;
        const n = el.getNumberOfChars();
        for (let i = 0; i < n; i++) {
          const p = el.getStartPositionOfChar(i);
          const e = el.getExtentOfChar(i);
          chars.push([el.textContent.codePointAt(i).toString(16), +p.x.toFixed(4), +p.y.toFixed(4), +e.width.toFixed(4)]);
        }
      }
      const r = svgEl.getBoundingClientRect();
      return { chars, w: Math.ceil(r.width), h: Math.ceil(r.height), loaded: [...document.fonts].map((f) => f.status) };
    }, stripText);
  }
  for (const b of names) {
    const june = fs.readFileSync(path.join(dir, `${b}.june.svg`), 'utf-8');
    const refont = fs.readFileSync(path.join(dir, `${b}.refont.svg`), 'utf-8');
    const res = {};
    for (const [arm, svg, strip] of [['june', june, false], ['refont', refont, false], ['june-notext', june, true]]) {
      const m = await load(svg, { stripText: strip });
      await page.screenshot({ path: path.join(dir, `${b}.${arm}.png`), clip: { x: 0, y: 0, width: m.w, height: m.h } });
      res[arm] = m;
    }
    const a = res.june.chars;
    const z = res.refont.chars;
    let moved = 0;
    const examples = [];
    for (let i = 0; i < Math.max(a.length, z.length); i++) {
      const c = a[i];
      const d = z[i];
      if (!c || !d || c[0] !== d[0] || Math.abs(c[1] - d[1]) > 1e-3 || Math.abs(c[2] - d[2]) > 1e-3 || Math.abs(c[3] - d[3]) > 1e-3) {
        moved++;
        if (examples.length < 8) examples.push({ i, june: c, refont: d });
      }
    }
    out[b] = { chars: a.length, charsRefont: z.length, moved, examples, size: [res.june.w, res.june.h], fontsJune: res.june.loaded, fontsRefont: res.refont.loaded };
    console.log(b, JSON.stringify(out[b]));
  }
  fs.writeFileSync(path.join(dir, 'probe.json'), JSON.stringify(out, null, 1));
  await browser.close();
  process.exitCode = 0;
}
