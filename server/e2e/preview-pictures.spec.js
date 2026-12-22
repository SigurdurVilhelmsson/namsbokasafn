// @ts-check
// Design three, IR-30: "Forskoðun" shows its pictures. The preview asked for them at the reader site's address, which
// the editor's server does not have; it now points them at a picture address beside the preview. The rules alone are
// server/__tests__/previewPictures.test.js. Read only: the preview and the picture address write nothing.
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { openMenu } = require('./helpers/toolbar');

const BASE = '/api/segment-editor/efnafraedi-2e';

test.describe('Forskoðun shows its pictures (design three, IR-30)', () => {
  test('the preview window draws every picture of a chapter unit, inside the window', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68664');
    await expect(page.locator('#btn-tool-preview')).toBeVisible({ timeout: 15000 });
    await openMenu(page, 'preview');
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('#btn-preview').click(),
    ]);
    const imgs = popup.locator('img');
    await expect.poll(() => imgs.count(), { timeout: 15000 }).toBeGreaterThan(0);
    const n = await imgs.count();
    for (let i = 0; i < n; i++) {
      const img = imgs.nth(i);
      // They load as they are scrolled to (loading="lazy").
      await img.scrollIntoViewIfNeeded();
      await expect
        .poll(
          () =>
            img.evaluate((el) =>
              /** @type {HTMLImageElement} */ (el).complete
                ? /** @type {HTMLImageElement} */ (el).naturalWidth
                : -1
            ),
          {
            timeout: 10000,
          }
        )
        .toBeGreaterThan(0);
    }
    // The style line is in the window's page: every picture is held to the window's width.
    expect(await imgs.first().evaluate((el) => getComputedStyle(el).maxWidth)).toBe('100%');
    const wider = await popup.evaluate(
      () =>
        [...document.images].filter(
          (i) => i.getBoundingClientRect().width > document.documentElement.clientWidth + 1
        ).length
    );
    expect(wider).toBe(0);
    await popup.close();
  });

  test("every picture address in a preview is the editor's own and answers with the picture, appendices included", async ({
    page,
  }) => {
    await loginAs(page, 'editor');
    // m68664: chapter pictures from the published folder. m68859: the one picture found only in media/.
    // m68860: an appendix picture found only in the published folder named "appendices".
    for (const [chapter, unit] of [
      ['1', 'm68664'],
      ['appendices', 'm68859'],
      ['appendices', 'm68860'],
    ]) {
      const res = await page.request.get(`${BASE}/${chapter}/${unit}/preview`);
      expect(res.status()).toBe(200);
      const html = await res.text();
      expect(html).not.toContain('src="/content/');
      const imgCount = (html.match(/<img\b/g) || []).length;
      const srcs = [...html.matchAll(/\ssrc="([^"]*\/preview\/media\/[^"]*)"/g)].map((m) =>
        m[1].replace(/&amp;/g, '&')
      );
      expect(imgCount).toBeGreaterThan(0);
      expect(srcs.length).toBe(imgCount);
      for (const src of srcs) {
        expect(src.startsWith(`${BASE}/${chapter}/${unit}/preview/media/`)).toBe(true);
        const pic = await page.request.get(src);
        expect(pic.status(), src).toBe(200);
        expect(pic.headers()['content-type'], src).toMatch(/^image\/(jpeg|png|svg\+xml)/);
        expect(pic.headers()['cache-control'], src).toBe('private, max-age=300');
        expect((await pic.body()).length, src).toBeGreaterThan(0);
      }
    }
  });

  test('the picture address takes one plain file name and a known track, and never reaches 01-source', async ({
    page,
    browser,
  }) => {
    await loginAs(page, 'editor');
    const at = (/** @type {string} */ name, q = '') =>
      page.request.get(`${BASE}/1/m68664/preview/media/${name}${q}`);
    expect((await at('..%2F..%2F01-source%2Fmedia%2FCNX_Chem_05_00_Match.jpg')).status()).toBe(400);
    expect((await at('.hidden.png')).status()).toBe(400);
    expect((await at('picture.gif')).status()).toBe(400);
    expect((await at('picture.png', '?track=..%2F..')).status()).toBe(400);
    expect((await at('no-such-picture.png')).status()).toBe(404);
    // In 01-source/media and chapter 5's folder, never in chapter 1's or media/: not found here.
    expect((await at('CNX_Chem_05_00_Match.jpg')).status()).toBe(404);
    expect((await page.request.get(`${BASE}/0/m68664/preview/media/a.png`)).status()).toBe(400);
    expect((await page.request.get(`${BASE}/1/m123/preview/media/a.png`)).status()).toBe(400);
    // A signed-in viewer is refused, as the preview refuses one; the editor's answer for the same picture is the control.
    const html = await (await page.request.get(`${BASE}/1/m68664/preview`)).text();
    const first = (html.match(/\ssrc="([^"]*\/preview\/media\/[^"]*)"/) || [])[1].replace(
      /&amp;/g,
      '&'
    );
    expect((await page.request.get(first)).status()).toBe(200);
    const viewerCtx = await browser.newContext();
    const viewer = await viewerCtx.newPage();
    await loginAs(viewer, 'viewer');
    expect((await viewer.request.get(first)).status()).toBe(403);
    await viewerCtx.close();
    const anon = await browser.newContext();
    expect((await anon.request.get(`${BASE}/1/m68664/preview/media/a.png`)).status()).toBe(401);
    await anon.close();
  });

  test('the button beside the preview says so in Icelandic when the track has nothing prepared', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68664');
    await expect(page.locator('#btn-tool-preview')).toBeVisible({ timeout: 15000 });
    await openMenu(page, 'preview');
    await page.locator('#preview-track').selectOption('faithful');
    await page.locator('#btn-preview').click();
    await expect(page.locator('#preview-badge')).toHaveText(
      'Engin þýðing er tilbúin til forskoðunar í þessari einingu.'
    );
  });

  test('a unit with nothing prepared for the track says so in Icelandic', async ({ page }) => {
    await loginAs(page, 'editor');
    const res = await page.request.get(`${BASE}/1/m68664/preview?track=faithful`);
    expect(res.status()).toBe(404);
    expect((await res.json()).message).toBe(
      'Engin þýðing er tilbúin til forskoðunar í þessari einingu.'
    );
  });
});
