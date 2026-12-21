// @ts-check
/**
 * §C307 A2 (ruling W3 (a), 2026-12-20): the segment editor shows its errors in the page, as lasting notices in IR-18's
 * frame at the top of the window (saveRetry.showToast(text, 'error', true)), never in a native alert. Its decisions
 * (confirm, prompt) stay native. The localization editor and the other pages keep their alerts.
 *
 * So on the segment editor a dialog recorder no longer sees an error, and "no alert" proves nothing there: read the
 * notices instead.
 */

/**
 * The page's error notices. IR-18 draws a text once: a repeat while it is on screen counts on the notice already drawn
 * (data-shown). So each text is listed as many times as it was shown, in the order each was first shown, not in the
 * order of every showing.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
const errorNotices = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#toast-container .toast-error')].flatMap((n) =>
      Array(Number(/** @type {HTMLElement} */ (n).dataset.shown || 1)).fill(n.textContent || '')
    )
  );

/**
 * How many times an error notice holding `text` has been shown (0 when none is on screen).
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
const noticeShown = async (page, text) =>
  (await errorNotices(page)).filter((t) => t.includes(text)).length;

/**
 * Every error notice the page shows from now on, in the order shown, across reloads and navigations: a DOM read after
 * a move to another page sees a fresh page, and a repeat replaces its notice (showError), so only a record kept as they
 * come sees them all. Call it once per page, before what it is to see.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>} filled as notices are shown
 */
async function recordErrorNotices(page) {
  /** @type {string[]} */
  const shown = [];
  await page.exposeBinding('__e2eErrorNoticeShown', (_source, text) => {
    shown.push(text);
  });
  const watch = () => {
    const w = /** @type {any} */ (window);
    if (w.__e2eErrorNoticeWatch) return;
    w.__e2eErrorNoticeWatch = true;
    const SEL = '#toast-container .toast-error';
    /** @param {Element} n */
    const report = (n) => w.__e2eErrorNoticeShown(n.textContent || '');
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'childList') {
          for (const n of r.addedNodes) if (n instanceof Element && n.matches(SEL)) report(n);
        } else if (r.target instanceof Element && r.target.matches(SEL) && r.oldValue !== null) {
          report(r.target); // IR-18 counted a repeat on a notice already drawn (data-shown)
        }
      }
    }).observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-shown'],
      attributeOldValue: true,
    });
  };
  await page.addInitScript(watch);
  await page.evaluate(watch).catch(() => {}); // the page already open, if any
  return shown;
}

module.exports = { errorNotices, noticeShown, recordErrorNotices };
