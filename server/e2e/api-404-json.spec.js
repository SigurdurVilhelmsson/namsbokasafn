// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * §C310 (2026-12-21): on the booted server, an /api path no route answers gets the JSON 404, not
 * the views router's HTML page. __tests__/apiNotFound.test.js drives the handler alone and checks
 * the mount on index.js's source; this is the only test that sees index.js's real order.
 *
 * Every case is a 404 before and after, so the checks read the content type and the body. The
 * controls prove the handler is not mounted too high: a page path still gets the HTML page, and
 * /api, the health check and a known route signed out still answer as they did.
 */
test.describe('an unknown /api path gets the JSON 404 (§C310)', () => {
  test('a GET', async ({ request }) => {
    const res = await request.get('/api/no-such-endpoint', { maxRedirects: 0 });
    expect(res.status()).toBe(404);
    expect(res.headers()['content-type']).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({
      error: 'Not Found',
      message: 'Endpoint GET /api/no-such-endpoint not found',
      availableEndpoints: '/api',
    });
  });

  test('a POST', async ({ request }) => {
    const res = await request.post('/api/no-such-endpoint', { data: {}, maxRedirects: 0 });
    expect(res.status()).toBe(404);
    expect(res.headers()['content-type']).toMatch(/^application\/json/);
    expect((await res.json()).message).toBe('Endpoint POST /api/no-such-endpoint not found');
  });

  test('a nested path with a query', async ({ request }) => {
    const res = await request.get('/api/no/such/thing?x=1', { maxRedirects: 0 });
    expect(res.headers()['content-type']).toMatch(/^application\/json/);
    expect((await res.json()).message).toBe('Endpoint GET /api/no/such/thing not found');
  });

  test('control: a page path still gets the HTML 404 page', async ({ request }) => {
    const res = await request.get('/no-such-page', { maxRedirects: 0 });
    expect(res.status()).toBe(404);
    expect(res.headers()['content-type']).toMatch(/^text\/html/);
  });

  test('control: /api itself still answers', async ({ request }) => {
    const res = await request.get('/api', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/^application\/json/);
  });

  test('control: the health check still answers', async ({ request }) => {
    const res = await request.get('/api/health', { maxRedirects: 0 });
    expect([200, 503]).toContain(res.status());
    expect(res.headers()['content-type']).toMatch(/^application\/json/);
  });

  test('control: a known route signed out still answers 401', async ({ request }) => {
    const res = await request.get('/api/my-work', { maxRedirects: 0 });
    expect(res.status()).toBe(401);
  });
});
