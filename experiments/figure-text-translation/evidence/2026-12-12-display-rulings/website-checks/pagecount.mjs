// Walk a section in paged mode as the website's own test does, and log label changes plus late layout changes.
import { createRequire } from 'node:module'; const require = createRequire('<vefur>/package.json'); const { chromium } = require('@playwright/test');
process.exitCode = 1; const [BASE, PATHS, W0, H0] = process.argv.slice(2);
const b = await chromium.launch();
for (const p of PATHS.split(',')) {
  const c = await b.newContext({ viewport: { width: +(W0 || 1280), height: +(H0 || 720) } }); const page = await c.newPage(); await page.route(/goatcounter|gc\.zgo/, (r) => r.abort());
  await page.goto(BASE + p); const nav = page.getByRole('navigation', { name: 'Síðuflakk' }); await nav.waitFor({ timeout: 20000 }); const label = nav.locator('.paged-nav-label'); const next = nav.getByRole('button', { name: 'Næsta síða' });
  const ch = []; let n = 0;
  for (let i = 0; i < 90; i++) { const a = (await label.textContent()).trim(); await page.waitForTimeout(1200); const z = (await label.textContent()).trim(); n++; if (a !== z) { const im = await page.evaluate(() => [...document.querySelectorAll('div.reading-content img')].map((x) => { const r = x.getBoundingClientRect(); return { f: x.src.split('/').pop(), attr: [x.getAttribute('width'), x.getAttribute('height')], nat: [x.naturalWidth, x.naturalHeight], box: [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10], done: x.complete && x.naturalWidth > 0, on: r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight }; })); ch.push({ a, z, im }); }
    if (await next.isDisabled().catch(() => true)) break; const t = z; await next.click(); let ok = false; for (let k = 0; k < 20; k++) { if ((await label.textContent().catch(() => '')).trim() !== t) { ok = true; break; } await page.waitForTimeout(100); } if (!ok) break; }
  console.log(p, 'pages walked', n, 'changes', JSON.stringify(ch, null, 1)); await c.close();
}
await b.close(); process.exitCode = 0;
