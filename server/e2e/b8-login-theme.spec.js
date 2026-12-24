// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * §C307 B8: the login page has the theme of the other pages, not dark colours of its own.
 *
 * READ-ONLY, and nobody is signed in: the page's style sheet and script must reach a visitor without a session.
 * Colours are compared with the shared theme's tokens, not with hex values, so the palette can still change.
 */
/** @param {import('@playwright/test').Page} page */
const theme = (page) => page.locator('html').getAttribute('data-theme');

/** A token of common.css as the browser computes it; null when the page does not have it.
 * @param {import('@playwright/test').Page} page @param {string} name */
const token = (page, name) =>
  page.evaluate((n) => {
    if (!getComputedStyle(document.documentElement).getPropertyValue(n)) return null;
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = `var(${n})`;
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

/** @param {import('@playwright/test').Locator} loc */
const background = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);

/** Every piece of text on the card below 4.5:1 on what it stands on, with the number of pieces measured.
 * @param {import('@playwright/test').Page} page */
const faintText = (page) =>
  page.evaluate(() => {
    const rgba = (/** @type {string} */ c) => (c.match(/[\d.]+/g) || []).map(Number);
    const luminance = (/** @type {number[]} */ c) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const under = (/** @type {Element | null} */ el) => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c.length === 3 || c[3] === 1) return c;
      }
      return [255, 255, 255];
    };
    const card = /** @type {Element} */ (document.querySelector('.login-card'));
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const faint = [];
    let measured = 0;
    while (walker.nextNode()) {
      const text = (walker.currentNode.textContent || '').trim();
      const el = walker.currentNode.parentElement;
      if (!text || !el) continue;
      measured++;
      const [hi, lo] = [luminance(rgba(getComputedStyle(el).color)), luminance(under(el))].sort(
        (a, b) => b - a
      );
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 4.5) faint.push(`${text}: ${ratio.toFixed(2)}`);
    }
    return { measured, faint };
  });

for (const scheme of /** @type {const} */ (['light', 'dark'])) {
  test.describe(`a system set to ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test('the page and its card have the shared theme', async ({ page }) => {
      await page.goto('/login');
      expect(await theme(page)).toBe(scheme);
      expect(await background(page.locator('body'))).toBe(await token(page, '--bg-base'));
      expect(await background(page.locator('.login-card'))).toBe(await token(page, '--bg-surface'));
    });

    test('all of its text is legible', async ({ page }) => {
      await page.goto('/login');
      const { measured, faint } = await faintText(page);
      expect(measured).toBeGreaterThanOrEqual(4); // the control: it measured the page's text
      expect(faint).toEqual([]);
    });

    // The choice made in Um mig wins over the system's, which common.css alone would follow: this needs theme.js.
    const chosen = scheme === 'light' ? 'dark' : 'light';
    test(`somebody who chose ${chosen} gets ${chosen}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), chosen);
      await page.goto('/login');
      expect(await theme(page)).toBe(chosen);
      expect(await background(page.locator('body'))).toBe(await token(page, '--bg-base'));
    });
  });
}

test('the page declares no colour of its own', async ({ page }) => {
  const html = await (await page.request.get('/login')).text();
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
  expect(style).toContain('.login-card'); // the control: this is the page's own style
  expect(style.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\([^)]*\)/gi) ?? []).toEqual([]);
});

// [USER] ruling 2026-12-24: a visitor can neither choose a role nor act on a list of them.
test('the page does not explain the roles', async ({ page }) => {
  await page.goto('/login');
  const card = page.locator('.login-card');
  await expect(card).toContainText('Skráðu þig inn með skólareikningnum þínum.'); // the control
  await expect(card).not.toContainText(/hlutverk|stjórnand|aðalritstjór|yfirlesar|áhorfand/i);
});

test('the name is drawn as the logo is on the other pages', async ({ page }) => {
  await page.goto('/login');
  const name = page.locator('.login-card h1');
  const colour = await name.evaluate((el) => getComputedStyle(el).color);
  const logo = (await token(page, '--logo-color')) ?? (await token(page, '--accent'));
  expect(colour).toBe(logo);
  expect(await name.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(
    /^"?Libre Baskerville/
  );
});
