// @ts-check
/**
 * Stubs of the two research routes, for the specs that need the consent line shown or refused (moved from
 * activity-ticks.spec.js, unchanged, so rows-stand-still.spec.js can share them).
 *
 * Nothing is captured until a consent text is listed, so the E2E server cannot capture. `CAPTURE` carries every limit
 * the client requires (activity-ticks.js treats a capture answer missing one as a refusal); `REFUSAL` is a refused
 * session.
 */
const SESSION_ID = '5e551011d0000000000000000000a13b';
const TICK_MS = 500;
const CAPTURE = {
  capture: true,
  sessionId: SESSION_ID,
  tickMs: TICK_MS,
  idleCapMs: 600000,
  retryMs: 300000,
  queueMax: 720,
  beaconMaxBytes: 60000,
  prevSessionsMax: 20,
  ack: [],
};
const REFUSAL = { capture: false, retryMs: 300000 };

/**
 * Stub the two research routes for this page's context. The session answers `answer`; every ticks POST the page
 * sends while it is open is recorded and answered 204 (a beacon sent as the page is left is not: see
 * activity-ticks.spec.js's header). Resolves to the arrays the requests' bodies land in.
 */
async function stubResearch(page, answer) {
  const sessions = [];
  const ticks = [];
  await page.context().route('**/api/research/session', async (route) => {
    sessions.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(answer),
    });
  });
  await page.context().route('**/api/research/ticks', async (route) => {
    ticks.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  return { sessions, ticks };
}

module.exports = { SESSION_ID, TICK_MS, CAPTURE, REFUSAL, stubResearch };
