// server/__tests__/noindexHeader.test.js
//
// §C309 (ruled 2026-12-21): Ritstjóri sends `X-Robots-Tag: noindex` on every response, so search
// engines drop the editor's pages from their index and do not add new ones. A robots.txt block was
// ruled out: a crawler that may not fetch a page never sees its header, so a page already indexed
// would stay indexed.
//
// Two parts. The behaviour runs the real middleware in a small real app over a real socket, through
// each kind of response Express sends (a static file and its 304, a page, a redirect, JSON, the real
// error handler, Express's own 404 and OPTIONS answers, HEAD), with a control app that lacks it.
// The wiring is checked on index.js's source, because index.js starts the server when it is
// required (startup.test.js, indexBodyHardening.test.js). The booted server is e2e/noindex-header.spec.js's.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import http from 'http';
import path from 'path';

const require = createRequire(import.meta.url);
const express = require('express');
const { errorHandler } = require('../middleware/errorHandler');

const SERVER = path.join(import.meta.dirname, '..');

/** The app under test: the middleware first when asked for, then one route per kind of response. */
function buildApp({ withNoindex }) {
  const app = express();
  if (withNoindex) app.use(require('../middleware/noindex').noindex);
  app.use(express.static(path.join(SERVER, 'public')));
  app.get('/page', (req, res) => res.send('<p>page</p>'));
  app.get('/moved', (req, res) => res.redirect(301, '/page'));
  app.get('/data', (req, res) => res.json({ ok: true }));
  app.get('/boom', () => {
    throw new Error('boom');
  });
  app.use(errorHandler);
  return app;
}

/** Starts the app on a free port; resolves its base URL and a close function. */
function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

/** Every kind of response, as [name, method, path, expected status, extra headers]. */
const CASES = [
  ['a static stylesheet', 'GET', '/css/common.css', 200],
  ['a page', 'GET', '/page', 200],
  ['a page, HEAD', 'HEAD', '/page', 200],
  ['a redirect', 'GET', '/moved', 301],
  ['JSON', 'GET', '/data', 200],
  ['an error, through the real error handler', 'GET', '/boom', 500],
  ["Express's own 404", 'GET', '/no-such-path', 404],
  ["Express's own OPTIONS answer", 'OPTIONS', '/page', 200],
];

async function fetchAll(base) {
  const out = {};
  for (const [name, method, p, status] of CASES) {
    const res = await fetch(base + p, { method, redirect: 'manual' });
    await res.arrayBuffer();
    out[name] = { status: res.status, robots: res.headers.get('x-robots-tag'), expected: status };
  }
  // A conditional GET on a static file, answered 304 without a body. Sent with node:http, not
  // fetch: the Fetch standard adds Cache-Control: no-cache to a request carrying If-None-Match,
  // and the server then rightly answers 200.
  const first = await fetch(base + '/css/common.css');
  await first.arrayBuffer();
  const etag = first.headers.get('etag');
  const again = await new Promise((resolve, reject) => {
    http
      .get(base + '/css/common.css', { headers: { 'If-None-Match': etag } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res));
      })
      .on('error', reject);
  });
  out['a static file, not modified'] = {
    status: again.statusCode,
    robots: again.headers['x-robots-tag'] ?? null,
    expected: 304,
    etag,
  };
  return out;
}

describe('X-Robots-Tag: noindex on every response (§C309)', () => {
  let withIt;
  let without;
  beforeAll(async () => {
    const a = await listen(buildApp({ withNoindex: true }));
    const b = await listen(buildApp({ withNoindex: false }));
    withIt = { ...(await fetchAll(a.base)), close: a.close };
    without = { ...(await fetchAll(b.base)), close: b.close };
  });
  afterAll(async () => {
    await withIt?.close?.();
    await without?.close?.();
  });

  const names = [...CASES.map(([name]) => name), 'a static file, not modified'];

  for (const name of names) {
    it(`${name}: carries it`, () => {
      const r = withIt[name];
      expect(r.status, 'control: the response is the kind named').toBe(r.expected);
      expect(r.robots).toBe('noindex');
    });

    it(`${name}: control, an app without the middleware sends none`, () => {
      const r = without[name];
      expect(r.status).toBe(r.expected);
      expect(r.robots).toBeNull();
    });
  }

  it('control: the conditional GET had an ETag to send', () => {
    expect(withIt['a static file, not modified'].etag).toBeTruthy();
  });
});

describe('index.js mounts it before anything that answers (§C309)', () => {
  const indexSource = readFileSync(path.join(SERVER, 'index.js'), 'utf-8');

  it('imports it', () => {
    expect(indexSource).toContain("const { noindex } = require('./middleware/noindex');");
  });

  it('mounts it above every other app.use/app.get, helmet aside', () => {
    const mount = indexSource.indexOf('app.use(noindex);');
    expect(mount).toBeGreaterThan(-1);
    const calls = [...indexSource.matchAll(/^app\.(use|get|post|put|patch|delete|all)\(/gm)].map(
      (m) => ({ at: m.index, text: indexSource.slice(m.index, m.index + 50) })
    );
    const others = calls.filter(
      (c) => !c.text.startsWith('app.use(noindex)') && !/^app\.use\(\s*helmet\(/.test(c.text)
    );
    expect(others.length, 'control: the detector sees the app').toBeGreaterThan(10);
    expect(others.some((c) => c.text.includes('express.static'))).toBe(true);
    for (const c of others) expect(c.at, c.text).toBeGreaterThan(mount);
  });
});
