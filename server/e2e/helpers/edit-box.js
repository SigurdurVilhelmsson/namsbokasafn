// @ts-check
const { expect } = require('@playwright/test');

/**
 * §C307 B4: "Beita víðar" and "Endurstilla" stand behind "Meira" in an open edit box. This opens it as an editor does,
 * by pressing the button, and leaves one that is open alone.
 * @param {import('@playwright/test').Locator} row the row whose box is open
 */
async function openMore(row) {
  const button = row.locator('.edit-panel.active .edit-more-button');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

module.exports = { openMore };
