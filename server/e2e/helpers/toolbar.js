// @ts-check
/**
 * The segment editor's toolbar (§C307 B1): the searches, the filters, the preview and the head editors' panels stand
 * in menus that open from it. A spec opens one as an editor does, by pressing its button; nothing here forces a
 * hidden control.
 */
const { expect } = require('@playwright/test');

/** @typedef {'search' | 'filter' | 'preview' | 'manage'} Menu */

/** @param {import('@playwright/test').Page} page @param {Menu} name */
const menuButton = (page, name) => page.locator(`#btn-tool-${name}`);
/** @param {import('@playwright/test').Page} page @param {Menu} name */
const menuPanel = (page, name) => page.locator(`#tool-${name}`);

/** Open a menu, unless it is open. Returns its panel. @param {import('@playwright/test').Page} page @param {Menu} name */
async function openMenu(page, name) {
  const button = menuButton(page, name);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(menuPanel(page, name)).toBeVisible();
  return menuPanel(page, name);
}

/** Close a menu, unless it is closed. @param {import('@playwright/test').Page} page @param {Menu} name */
async function closeMenu(page, name) {
  const button = menuButton(page, name);
  if ((await button.getAttribute('aria-expanded')) === 'true') await button.click();
  await expect(menuPanel(page, name)).toBeHidden();
}

/**
 * Choose a filter's value and close the menu, so it does not stand over the rows.
 * @param {import('@playwright/test').Page} page
 * @param {'type' | 'status' | 'category'} filter
 * @param {string} value
 */
async function setFilter(page, filter, value) {
  await openMenu(page, 'filter');
  await page.locator(`#filter-${filter}`).selectOption(value);
  await closeMenu(page, 'filter');
}

module.exports = { menuButton, menuPanel, openMenu, closeMenu, setFilter };
