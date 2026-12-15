// @ts-check
/**
 * Where things stand on the page, for specs that measure positions (Pass 1 design 2026-12-13: IR-01, IR-05, IR-07).
 *
 * Headless Chromium hides scrollbars by default, so a box measured there has a width no editor's browser gives it.
 * `SCROLLBARS` turns them back on; every spec that measures a box passes it to `test.use()` and asserts
 * `scrollbarWidth(page) > 0` as its control. Scrolling and layout settle over frames, so a reading is taken with
 * `settled`, never after a fixed timeout.
 */
const { isDeepStrictEqual } = require('util');

/** test.use() options: scrollbars that take up room, in a 1280 × 720 window. */
const SCROLLBARS = Object.freeze({
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
  viewport: { width: 1280, height: 720 },
});

/**
 * The width a scrollbar takes in this browser: 0 when scrollbars are hidden.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number>}
 */
function scrollbarWidth(page) {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll';
    document.body.appendChild(probe);
    const width = probe.offsetWidth - probe.clientWidth;
    probe.remove();
    return width;
  });
}

/** @param {import('@playwright/test').Page} page */
function nextFrame(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
}

/**
 * Call `read()` once per animation frame and return its value as soon as two readings in a row are equal
 * (deep-equal for objects). Throws, with the last two readings, if `frames` frames pass first.
 * @template T
 * @param {import('@playwright/test').Page} page
 * @param {() => Promise<T>} read
 * @param {{ frames?: number }} [options]
 * @returns {Promise<T>}
 */
async function settled(page, read, { frames = 60 } = {}) {
  let previous = await read();
  let current = previous;
  for (let i = 0; i < frames; i += 1) {
    await nextFrame(page);
    const reading = await read();
    if (isDeepStrictEqual(current, reading)) return reading;
    previous = current;
    current = reading;
  }
  throw new Error(
    `settled: no two equal readings in a row within ${frames} frames; ` +
      `last two: ${JSON.stringify(previous)} then ${JSON.stringify(current)}`
  );
}

/**
 * The element's top in page coordinates (its viewport top plus the window's scroll), rounded.
 * @param {import('@playwright/test').Locator} locator
 * @returns {Promise<number>}
 */
function docTop(locator) {
  return locator.evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
}

/**
 * The element's box in viewport coordinates, rounded.
 * @param {import('@playwright/test').Locator} locator
 * @returns {Promise<{top: number, bottom: number, left: number, right: number, width: number, height: number}>}
 */
function viewRect(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  });
}

/**
 * The computed `scroll-padding-top` of `html`, in px (0 when it is `auto`).
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number>}
 */
function scrollPaddingTop(page) {
  return page.evaluate(() => {
    const value = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
    return Number.isFinite(value) ? value : 0;
  });
}

module.exports = { SCROLLBARS, scrollbarWidth, settled, docTop, viewRect, scrollPaddingTop };
