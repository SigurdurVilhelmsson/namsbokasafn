// @ts-check
/**
 * A closed row's Staðfesta and Breyta are hidden until the row is pointed at, has the focus or is the highlighted one
 * (§C307 B3). So a spec presses them as an editor does: the pointer goes to the row first, then to the button.
 * Playwright waits for a hidden button to show instead of moving the pointer, so a bare click() would time out.
 *
 * The page can move between the two (a pane above grows, figures arrive), which takes the row from under the pointer
 * and hides the button again. Then the pointer goes back to the row. Only a button that is still there and hidden is
 * tried again: it was not pressed, so nothing is pressed twice.
 */

const TRY_MS = 5000;
const ALL_TRIES_MS = 20000;

/**
 * @param {import('@playwright/test').Locator} button a button in a row of the segment table
 * @param {Parameters<import('@playwright/test').Locator['click']>[0]} [options]
 */
async function pressInRow(button, options = {}) {
  const row = button.locator('xpath=ancestor::tr[1]');
  const until = Date.now() + (options.timeout ?? ALL_TRIES_MS);
  for (;;) {
    const timeout = Math.max(1, Math.min(TRY_MS, until - Date.now()));
    await row.hover({ timeout });
    try {
      await button.click({ ...options, timeout });
      return;
    } catch (err) {
      const slippedAway = (await button.count()) === 1 && !(await button.isVisible());
      if (!slippedAway || Date.now() >= until) throw err;
    }
  }
}

module.exports = { pressInRow };
