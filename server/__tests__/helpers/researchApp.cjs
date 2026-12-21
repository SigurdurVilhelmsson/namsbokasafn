// server/__tests__/helpers/researchApp.cjs
/**
 * The research router in a real in-process app, over a real socket (B1 PR 2, Task 6; Task 7 reuses it).
 *
 * The middleware between the request and the router is built as server/index.js builds it, in its order: the
 * request timer, cookie parsing, the compressed-body refusal, the two body parsers with index.js's limits, then the
 * router at /api/research, the API 404 and the real error handler, last. A body that fails to parse therefore
 * reaches the same error handler, through the same chain, as in production (§7.14). index.js itself cannot be
 * required: it starts the server and the schedulers when it loads.
 *
 * Left out, because no research test needs them and each would carry state across tests: helmet, the static
 * files, the rate limiters and CORS (the last logs only an origin).
 *
 * Everything logs through the lib/logger singleton, as in production (the request timer included), so a test
 * that reads the lines spies on that.
 *
 * Require this file only AFTER the test file has set SESSIONS_DB_PATH (in a mkdtemp directory) and JWT_SECRET:
 * the router's services fix their database path, and auth.js its secret, when they load.
 *
 * Plain CJS so ESM vitest files can load it via createRequire.
 */
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { createRequestTimer, DEFAULT_SLOW_REQUEST_MS } = require('../../middleware/requestTiming');
const { refuseCompressedBodies } = require('../../middleware/refuseCompressedBodies');
const { errorHandler } = require('../../middleware/errorHandler');
const { apiNotFound } = require('../../middleware/apiNotFound');
const researchRouter = require('../../routes/research');

/**
 * A signed-in caller's cookie, minted as server/e2e/helpers/auth.js's getTestToken mints its token (the same
 * claims and issuer), but signed with this process's JWT_SECRET, which the app under test verifies with.
 * `sub` must be the users row's provider id: the research routes look the caller up by it, and a token whose
 * `sub` matches no row is a visitor, which every research answer refuses silently.
 * @param {{ providerId: string, role?: string, username?: string, name?: string }} user
 * @returns {string} a Cookie header value
 */
function cookieFor({ providerId, role = 'editor', username, name }) {
  if (typeof providerId !== 'string' || providerId === '') {
    throw new Error('researchApp.cookieFor: providerId must be a non-empty string');
  }
  const secret = process.env.JWT_SECRET;
  if (!secret)
    throw new Error('researchApp.cookieFor: set JWT_SECRET before requiring this helper');
  const token = jwt.sign(
    {
      sub: providerId,
      username: username ?? `test-${role}`,
      name: name ?? `Test ${role.charAt(0).toUpperCase() + role.slice(1)}`,
      avatar: '',
      role,
      books: role === 'head-editor' ? ['efnafraedi-2e', '__e2e-fixture__'] : [],
    },
    secret,
    { issuer: 'namsbokasafn-pipeline', expiresIn: '1h' }
  );
  return `auth_token=${token}`;
}

/**
 * @returns {Promise<{ url: string, cookieFor: typeof cookieFor, close: () => Promise<void> }>}
 */
async function startResearchApp() {
  const app = express();
  app.use(
    createRequestTimer({
      logger: require('../../lib/logger'),
      thresholdMs: Number(process.env.SLOW_REQUEST_MS) || DEFAULT_SLOW_REQUEST_MS,
    })
  );
  app.use(cookieParser());
  app.use(refuseCompressedBodies);
  app.use(express.json({ limit: '1mb', inflate: false }));
  app.use(express.urlencoded({ extended: true, limit: '1mb', inflate: false }));
  app.use('/api/research', researchRouter);
  app.use('/api/*path', apiNotFound);
  app.use(errorHandler);

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    cookieFor,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections(); // fetch keeps connections alive; close() alone would wait on them
        server.close(() => resolve());
      }),
  };
}

module.exports = { startResearchApp, cookieFor };
