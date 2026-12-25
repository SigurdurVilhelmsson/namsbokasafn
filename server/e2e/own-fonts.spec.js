// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C304: opening a page of Ritstjóri asks no other site for anything, and the fonts and the icon come from Ritstjóri.
 * What the files are is server/__tests__/ownFonts.test.js's.
 */

/** The addresses the page asks for, by site. @param {import('@playwright/test').Page} page */
function requestsBySite(page) {
  /** @type {{own: string[], other: string[]}} */
  const seen = { own: [], other: [] };
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!url.protocol.startsWith('http')) return;
    (url.host === 'localhost:3456' ? seen.own : seen.other).push(r.url());
  });
  return seen;
}

test('the listener sees a request to another site (control)', async ({ page }) => {
  await page.route('https://control.invalid/**', (route) => route.abort());
  const seen = requestsBySite(page);
  await page.setContent('<img src="https://control.invalid/x.png">');
  await expect.poll(() => seen.other).toEqual(['https://control.invalid/x.png']);
});

for (const [name, path] of /** @type {const} */ ([
  ['the login page, signed out', '/login'],
  ['the "not found" page, signed out', '/engin-slik-sida'],
  ['the feedback page, signed out', '/feedback'],
])) {
  test(`${name} asks only Ritstjóri, and shows its fonts`, async ({ page }) => {
    const seen = requestsBySite(page);
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    expect(await loadedFamilies(page)).toContain('Source Sans 3');
    expect(seen.own.filter((u) => u.endsWith('.woff2')).length).toBeGreaterThan(0);
    expect(seen.other).toEqual([]);
  });
}

/** The families with a face that has loaded. @param {import('@playwright/test').Page} page */
const loadedFamilies = (page) =>
  page.evaluate(() => [
    ...new Set(
      [...document.fonts]
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family.replace(/["']/g, ''))
    ),
  ]);

test('an open unit asks only Ritstjóri, with all three families in use', async ({ page }) => {
  await loginAs(page, 'admin');
  const seen = requestsBySite(page);
  await page.goto('/editor?book=__e2e-fixture__&chapter=1&module=m68664');
  await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible({
    timeout: 15000,
  });
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(async () => (await loadedFamilies(page)).sort())
    .toEqual(['JetBrains Mono', 'Libre Baskerville', 'Source Sans 3']);
  expect(seen.other).toEqual([]);
});

test('Icelandic and Greek letters have faces of their own', async ({ page }) => {
  await page.goto('/login');
  const loaded = await page.evaluate(async () => {
    const of = async (/** @type {string} */ text) =>
      (await document.fonts.load('400 16px "Source Sans 3"', text)).length;
    return [await of('þðæö'), await of('Δμ'), await of('漢')];
  });
  expect(loaded[0]).toBeGreaterThan(0);
  expect(loaded[1]).toBeGreaterThan(0);
  expect(loaded[2]).toBe(0); // control: a letter the font does not have
});

test('the security header lets a page load from Ritstjóri alone', async ({ request }) => {
  const policy = (await request.get('/login')).headers()['content-security-policy'];
  expect(policy).toContain("font-src 'self';");
  expect(policy).not.toMatch(/https?:/);
});

test('a font is kept by the browser: its address changes when the font does', async ({
  request,
}) => {
  const css = await (await request.get('/css/fonts.css')).text();
  const file = /** @type {RegExpExecArray} */ (/\/fonts\/[^)'"]+\.woff2/.exec(css))[0];
  const font = await request.get(file);
  expect(font.status()).toBe(200);
  expect(font.headers()['content-type']).toBe('font/woff2');
  expect(font.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  // Control: a script may change at any deploy, so it is asked for again.
  expect((await request.get('/js/layout.js')).headers()['cache-control']).not.toContain(
    'immutable'
  );
});

test('the icon is served to someone signed out', async ({ page, request }) => {
  await page.goto('/login');
  const href = await page.locator('link[rel="icon"]').getAttribute('href');
  const icon = await request.get(/** @type {string} */ (href));
  expect(icon.status()).toBe(200);
  expect(icon.headers()['content-type']).toContain('image/svg+xml');
});
