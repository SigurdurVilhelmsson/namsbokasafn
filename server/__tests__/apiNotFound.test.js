// server/__tests__/apiNotFound.test.js
//
// §C310 (2026-12-21): an /api path no route answers gets index.js's JSON 404, not the views
// router's HTML page. The views router ends in a catch-all that answers every unmatched path, and
// index.js mounted it above the API 404 handler, so that handler never ran: a client calling an API
// path that does not exist got an HTML page where it expected JSON.
//
// The behaviour runs the real handler and the real views router in a small real app over a socket,
// in index.js's order, beside a control app in the old order. Both answer 404, so the checks read
// the content type and the parsed body, never the status alone. The wiring is checked on index.js's
// source, because index.js starts the server when it is required (startup.test.js). The booted
// server is e2e/api-404-json.spec.js's.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SERVER = path.join(import.meta.dirname, '..');

// Env BEFORE any server require: the DB path and JWT config are read at module load.
const work = mkdtempSync(path.join(tmpdir(), 'api-not-found-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const express = require('express');
const cookieParser = require('cookie-parser');

/** The tail of index.js's chain: the /api info route, then the 404 and the views router in `order`. */
function buildApp(order) {
  const { apiNotFound } = require('../middleware/apiNotFound');
  const viewRoutes = require('../routes/views');
  const app = express();
  app.use(cookieParser());
  app.get('/api', (req, res) => res.json({ name: 'api' }));
  if (order === 'api-404-first') app.use('/api/*path', apiNotFound);
  app.use('/', viewRoutes);
  if (order === 'views-first') app.use('/api/*path', apiNotFound);
  return app;
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function ask(base, method, p) {
  const res = await fetch(base + p, { method, redirect: 'manual' });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // an HTML page: body stays null
  }
  return { status: res.status, type: res.headers.get('content-type') || '', body };
}

let fixed;
let old;
beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  fixed = await listen(buildApp('api-404-first'));
  old = await listen(buildApp('views-first'));
});
afterAll(async () => {
  await fixed?.close();
  await old?.close();
  rmSync(work, { recursive: true, force: true });
});

describe('an unknown /api path gets the JSON 404 (§C310)', () => {
  it('a GET', async () => {
    const r = await ask(fixed.base, 'GET', '/api/no-such-endpoint');
    expect(r.status).toBe(404);
    expect(r.type).toMatch(/^application\/json/);
    expect(r.body).toEqual({
      error: 'Not Found',
      message: 'Endpoint GET /api/no-such-endpoint not found',
      availableEndpoints: '/api',
    });
  });

  it('a POST, named as one', async () => {
    const r = await ask(fixed.base, 'POST', '/api/no-such-endpoint');
    expect(r.type).toMatch(/^application\/json/);
    expect(r.body?.message).toBe('Endpoint POST /api/no-such-endpoint not found');
  });

  it('a nested path with a query names the whole path and leaves the query out', async () => {
    const r = await ask(fixed.base, 'GET', '/api/no/such/thing?x=1');
    expect(r.type).toMatch(/^application\/json/);
    expect(r.body?.message).toBe('Endpoint GET /api/no/such/thing not found');
  });

  it('control: a page path still gets the HTML 404 page', async () => {
    const r = await ask(fixed.base, 'GET', '/no-such-page');
    expect(r.status).toBe(404);
    expect(r.type).toMatch(/^text\/html/);
  });

  it('control: /api itself still reaches its route', async () => {
    const r = await ask(fixed.base, 'GET', '/api');
    expect([r.status, r.body]).toEqual([200, { name: 'api' }]);
  });

  it('control: in the old order the views router answers it, with HTML', async () => {
    const r = await ask(old.base, 'GET', '/api/no-such-endpoint');
    expect(r.status).toBe(404);
    expect(r.type).toMatch(/^text\/html/);
    expect(r.body).toBeNull();
  });
});

describe('index.js mounts the API 404 above the views router (§C310)', () => {
  const src = readFileSync(path.join(SERVER, 'index.js'), 'utf-8');
  // Line-anchored, so a comment that quotes a mount cannot stand in for it.
  const at = (re) => src.search(re);
  const notFound = at(/^app\.use\('\/api\/\*path', apiNotFound\);$/m);

  it('imports the handler', () => {
    expect(src).toContain("const { apiNotFound } = require('./middleware/apiNotFound');");
  });

  it('mounts it exactly once', () => {
    expect(notFound).toBeGreaterThan(-1);
    expect(src.match(/app\.use\('\/api\/\*path'/g)).toHaveLength(1);
  });

  it('below every API route, so it answers only what they do not', () => {
    const routes = [
      at(/^for \(const \{ prefix, router \} of API_MOUNTS\) app\.use\(prefix, router\);$/m),
      at(/^app\.get\('\/api\/health',/m),
      at(/^app\.get\('\/api',/m),
    ];
    expect(
      routes.every((i) => i > -1),
      'control: each route is found'
    ).toBe(true);
    for (const r of routes) expect(notFound).toBeGreaterThan(r);
  });

  it('above the views router, whose catch-all answers whatever reaches it', () => {
    const views = at(/^app\.use\('\/', viewRoutes\);$/m);
    expect(views).toBeGreaterThan(-1);
    expect(notFound).toBeLessThan(views);
  });
});
