// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * §C309 (ruled 2026-12-21): the booted server sends `X-Robots-Tag: noindex` on every kind of
 * response, signed out, which is how a search engine's crawler arrives. This is the only test that
 * sees index.js's real wiring; __tests__/noindexHeader.test.js drives the middleware alone and
 * checks the mount on index.js's source.
 *
 * Each case asserts its status too, as the control that the request reached the kind of response
 * it names. Redirects are not followed (maxRedirects: 0), or a redirect's case would read /login's
 * response instead. A response nginx makes itself (its port-80 redirect, a 502 while the server
 * restarts, a 413) never reaches the server and is out of this test's reach.
 */
/** @type {Array<{name: string, path: string, method?: string, headers?: Record<string, string>, data?: string, status: number[]}>} */
const CASES = [
  { name: 'the sign-in page', path: '/login', status: [200] },
  { name: 'a page signed out, redirected to sign-in', path: '/', status: [302] },
  { name: 'a legacy redirect', path: '/books', status: [301] },
  { name: 'a static stylesheet', path: '/css/common.css', status: [200] },
  { name: 'the marker-types script', path: '/js/marker-types.js', status: [200] },
  { name: 'the health check', path: '/api/health', status: [200, 503] },
  { name: 'an API call signed out', path: '/api/my-work', status: [401] },
  { name: 'an unknown page', path: '/no-such-page', status: [404] },
  { name: 'an unknown API path', path: '/api/no-such-endpoint', status: [404] },
  {
    name: 'a malformed JSON body, answered by the error handler',
    path: '/api/feedback',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: '{',
    status: [400],
  },
  {
    name: 'a CORS preflight',
    path: '/api/health',
    method: 'OPTIONS',
    headers: { Origin: 'https://namsbokasafn.is', 'Access-Control-Request-Method': 'GET' },
    status: [204],
  },
];

test.describe('X-Robots-Tag: noindex (§C309)', () => {
  for (const c of CASES) {
    test(c.name, async ({ request }) => {
      const res = await request.fetch(c.path, {
        method: c.method || 'GET',
        headers: c.headers,
        data: c.data,
        maxRedirects: 0,
      });
      expect(c.status, `status ${res.status()}`).toContain(res.status());
      expect(res.headers()['x-robots-tag']).toBe('noindex');
    });
  }

  test('a static file, not modified (304)', async ({ request }) => {
    const first = await request.get('/css/common.css');
    const etag = first.headers()['etag'];
    expect(etag, 'control: an ETag to send').toBeTruthy();
    const res = await request.get('/css/common.css', { headers: { 'If-None-Match': etag } });
    expect(res.status()).toBe(304);
    expect(res.headers()['x-robots-tag']).toBe('noindex');
  });
});
