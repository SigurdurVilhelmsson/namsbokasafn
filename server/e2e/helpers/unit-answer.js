// @ts-check
/**
 * Rewrite a unit's GET answer before the page reads it (§C307 A1).
 *
 * The route is matched on the path alone, by a predicate. So a spec's own `page.unroute(<glob>)` for the same unit
 * leaves it in place, and a stub a spec registers later for the unit (a 503, say) still answers first: Playwright tries
 * the newest route first. Anything but a GET, and any answer but a 200, goes through untouched.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} apiPath the unit's GET path, `/api/segment-editor/<book>/<chapter>/<module>`
 * @param {(json: any) => void} change
 * @returns {Promise<() => Promise<void>>} removes this rewrite
 */
async function rewriteUnitAnswer(page, apiPath, change) {
  const matches = (/** @type {URL} */ url) => url.pathname === apiPath;
  const handler = async (/** @type {import('@playwright/test').Route} */ route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const json = await response.json();
    change(json);
    return route.fulfill({ response, json });
  };
  await page.route(matches, handler);
  return () => page.unroute(matches, handler);
}

/**
 * For a spec whose login the server does not let write in the unit (an editor with no users row in a study book, or
 * anyone but an admin in a book closed to editors), but which drives a writer's panes and answers every write itself:
 * the unit's answer says the reader may write, as it says for a reader who may.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} apiPath
 */
const answerMayWrite = (page, apiPath) =>
  rewriteUnitAnswer(page, apiPath, (json) => {
    json.mayWrite = true;
  });

module.exports = { rewriteUnitAnswer, answerMayWrite };
