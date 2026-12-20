// server/__tests__/previewErrorAnswer.test.js
//
// §C307 A6 (c): a preview that fails to render answers with one short Icelandic line and keeps the error itself, which
// can hold a server path, in the log only. The page's side is server/e2e/a6-preview-error-and-box.spec.js.
//
// SESSIONS_DB_PATH and JWT_SECRET are set BEFORE any server require, so loading the router opens no real database.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'preview-error-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const renderService = require('../services/renderService');
const { handlerFor } = require('./helpers/servedFixture');

const PREVIEW = '/:book/:chapter/:moduleId/preview';
const FAILED = 'Ekki tókst að sýna forskoðun.';
let router;

beforeAll(() => {
  router = require('../routes/segment-editor');
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

function fakeRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    type() {
      return this;
    },
    send(b) {
      this.body = b;
      return this;
    },
  };
}

/** The preview's answer when rendering throws `error`. */
async function answerTo(error) {
  vi.spyOn(renderService, 'renderModule').mockRejectedValue(error);
  const res = fakeRes();
  await handlerFor(
    router,
    'get',
    PREVIEW
  )(
    {
      params: { book: 'efnafraedi-2e', chapter: '1', moduleId: 'm68664' },
      query: {},
      chapterNum: 1,
      baseUrl: '/api/segment-editor',
    },
    res
  );
  return res;
}

describe('§C307 A6 (c): a failed preview', () => {
  const DETAIL =
    '/home/someone/books/efnafraedi-2e/03-translated/mt-preview/ch01/m68664.cnxml: Unexpected close tag';

  it('answers 500 with one short Icelandic line', async () => {
    const res = await answerTo(new Error(DETAIL));
    expect(res.statusCode).toBe(500);
    expect(res.body.message).toBe(FAILED);
  });

  it('sends no part of the error, and so no server path', async () => {
    const res = await answerTo(new Error(DETAIL));
    const sent = JSON.stringify(res.body);
    expect(sent).not.toContain('/home/');
    expect(sent).not.toContain('Unexpected close tag');
  });

  it('still answers a missing translation with 404 and its own line', async () => {
    const res = await answerTo(new Error('Translated CNXML not found: /home/someone/x.cnxml'));
    expect(res.statusCode).toBe(404);
    expect(res.body.message).toBe('Engin þýðing er tilbúin til forskoðunar í þessari einingu.');
  });
});
