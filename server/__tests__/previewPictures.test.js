// server/__tests__/previewPictures.test.js
//
// Design three, IR-30: "Forskoðun" shows its pictures. The rules (server/lib/previewPictures.js) alone, and the new
// picture address's handler on a temporary books folder. The page itself is server/e2e/preview-pictures.spec.js.
//
// SESSIONS_DB_PATH and JWT_SECRET are set BEFORE any server require, so loading the router opens no real database.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'preview-pictures-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const P = require('../lib/previewPictures');
const segmentParser = require('../services/segmentParser');
const { handlerFor, invokeChain } = require('./helpers/servedFixture');

const BOOK = 'efnafraedi-2e';
const ROUTE = '/:book/:chapter/:moduleId/preview/media/:name';
const PREVIEW = '/:book/:chapter/:moduleId/preview';
const bookDir = path.join(work, 'books', BOOK);
const at = (...parts) => path.join(bookDir, ...parts);
const put = (rel, text) => {
  mkdirSync(path.dirname(at(rel)), { recursive: true });
  writeFileSync(at(rel), text);
};
const PUB1 = '05-publication/mt-preview/chapters/01/images/media';
const PUBA = '05-publication/mt-preview/chapters/appendices/images/media';

let realBooksDir;
let router;

beforeAll(() => {
  put('media/only-media.png', 'media');
  put(PUB1 + '/only-pub.jpg', 'pub');
  put('media/both.svg', 'from media');
  put(PUB1 + '/both.svg', 'from pub');
  put(PUBA + '/appendix.jpg', 'appendix');
  put('05-publication/faithful/chapters/01/images/media/faithful.png', 'faithful');
  put('01-source/media/source-only.jpg', 'source');
  mkdirSync(at('media', 'folder.png'), { recursive: true });
  realBooksDir = segmentParser.BOOKS_DIR;
  segmentParser._setTestBooksDir(path.join(work, 'books'));
  router = require('../routes/segment-editor');
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  rmSync(work, { recursive: true, force: true });
});

describe('the file name a picture address takes', () => {
  it.each([
    'CNX_Chem_11_02_Fe(NO3)3_img.jpg',
    'CNX_Chem_00_AA_PeriodicPU_img_IS.svg',
    'a.jpeg',
    'b.png',
    'C.JPG',
  ])('takes %s', (name) => {
    expect(P.isPictureName(name)).toBe(true);
  });

  it.each([
    '',
    '../x.png',
    'a/b.png',
    'a\\b.png',
    '.x.png',
    '..png',
    'x.gif',
    'x.png.',
    'x y.png',
    'x%2F.png',
    'x.svg?',
  ])('refuses %j', (name) => {
    expect(P.isPictureName(name)).toBe(false);
  });
});

describe('where a picture is found', () => {
  const find = (chapterNum, track, name) => P.pictureFile(bookDir, chapterNum, track, name);

  it("looks in the book's media folder", () => {
    expect(find(1, 'mt-preview', 'only-media.png')).toEqual({
      root: at('media'),
      name: 'only-media.png',
    });
  });

  it("then in the chapter's published picture folder", () => {
    expect(find(1, 'mt-preview', 'only-pub.jpg')).toEqual({ root: at(PUB1), name: 'only-pub.jpg' });
  });

  it('takes the media folder first when both have the name', () => {
    expect(find(1, 'mt-preview', 'both.svg')).toEqual({ root: at('media'), name: 'both.svg' });
  });

  it("finds an appendix picture in the folder named 'appendices'", () => {
    expect(find(-1, 'mt-preview', 'appendix.jpg')).toEqual({
      root: at(PUBA),
      name: 'appendix.jpg',
    });
  });

  it("does not look in another chapter's folder", () => {
    expect(find(1, 'mt-preview', 'appendix.jpg')).toBeNull();
  });

  it("looks in the track's own published folder", () => {
    expect(find(1, 'faithful', 'faithful.png')).toEqual({
      root: at('05-publication/faithful/chapters/01/images/media'),
      name: 'faithful.png',
    });
    expect(find(1, 'mt-preview', 'faithful.png')).toBeNull();
  });

  it('refuses a track it does not know, even with a file where that track would lead', () => {
    // path.join(bookDir, '05-publication', '../..', 'chapters', …) leads out of the book, to books/chapters/….
    mkdirSync(path.join(work, 'books', 'chapters', '01', 'images', 'media'), { recursive: true });
    writeFileSync(
      path.join(work, 'books', 'chapters', '01', 'images', 'media', 'outside.png'),
      'outside'
    );
    expect(find(1, '../..', 'outside.png')).toBeNull();
  });

  it('never looks in 01-source', () => {
    expect(find(1, 'mt-preview', 'source-only.jpg')).toBeNull();
  });

  it('finds only a file, not a folder of that name', () => {
    expect(find(1, 'mt-preview', 'folder.png')).toBeNull();
  });

  it('names chapter folders as the published tree does', () => {
    expect([1, 12, -1].map(P.publishedChapterDir)).toEqual(['01', '12', 'appendices']);
  });
});

describe("the preview's picture addresses", () => {
  const req = {
    baseUrl: '/api/segment-editor',
    book: BOOK,
    chapter: '1',
    moduleId: 'm68664',
    track: 'mt-preview',
  };
  const ours = (name) =>
    `/api/segment-editor/${BOOK}/1/m68664/preview/media/${name}?track=mt-preview`;

  it('points a picture at the new address, built from the request', () => {
    const html = '<img src="/content/efnafraedi-2e/chapters/01/images/media/CNX_a.jpg" alt="a">';
    expect(P.rewritePictures(html, req)).toBe(`<img src="${ours('CNX_a.jpg')}" alt="a">`);
  });

  it("ignores the book and chapter the page names: an appendix's address reads -1", () => {
    const html = '<img src="/content/another-book/chapters/-1/images/media/CNX_b.svg" alt="">';
    const out = P.rewritePictures(html, { ...req, chapter: 'appendices' });
    expect(out).toBe(
      `<img src="/api/segment-editor/${BOOK}/appendices/m68664/preview/media/CNX_b.svg?track=mt-preview" alt="">`
    );
  });

  it('keeps parentheses in a name', () => {
    const html = '<img src="/content/x/chapters/11/images/media/CNX_Chem_11_02_Fe(NO3)3_img.jpg">';
    expect(P.rewritePictures(html, req)).toBe(
      `<img src="${ours('CNX_Chem_11_02_Fe(NO3)3_img.jpg')}">`
    );
  });

  it("reads a name the page percent-encodes, as the renderer's picture copy does", () => {
    const html = '<img src="/content/x/chapters/11/images/media/Fe%28NO3%293.jpg">';
    expect(P.rewritePictures(html, req)).toBe(`<img src="${ours('Fe(NO3)3.jpg')}">`);
  });

  it('leaves alone a name the address would refuse', () => {
    const html =
      '<img src="/content/x/chapters/01/images/media/a%20b.jpg"><img src="/content/x/chapters/01/images/media/x.gif">';
    expect(P.rewritePictures(html, req)).toBe(html);
  });

  it('leaves links alone', () => {
    const html =
      '<a href="/content/x/chapters/01/1-1-chemistry.html">a</a><a href="/content/x/chapters/01/images/media/a.jpg">b</a>';
    expect(P.rewritePictures(html, req)).toBe(html);
  });

  it('encodes what the request supplies', () => {
    const html = '<img src="/content/x/chapters/01/images/media/a.png">';
    expect(P.rewritePictures(html, { ...req, moduleId: 'm 1&"' })).toBe(
      '<img src="/api/segment-editor/efnafraedi-2e/1/m%201%26%22/preview/media/a.png?track=mt-preview">'
    );
  });

  it('adds one style line that keeps a picture inside the window', () => {
    const out = P.addPictureStyle('<html><head><title>t</title></head><body></body></html>');
    expect(out).toBe(
      '<html><head><title>t</title><style>img{max-width:100%;height:auto}</style></head><body></body></html>'
    );
  });

  it('puts the style line first in a page with no head', () => {
    expect(P.addPictureStyle('<p>x</p>')).toBe(
      '<style>img{max-width:100%;height:auto}</style><p>x</p>'
    );
  });
});

describe('the picture address', () => {
  function fakeRes() {
    return {
      statusCode: 200,
      headers: {},
      body: undefined,
      sent: null,
      status(c) {
        this.statusCode = c;
        return this;
      },
      set(k, v) {
        this.headers[k.toLowerCase()] = v;
        return this;
      },
      json(b) {
        this.body = b;
        return this;
      },
      sendFile(name, opts, cb) {
        this.sent = { name, opts };
        if (cb) cb();
        return this;
      },
    };
  }
  const ask = (name, { chapter = '1', chapterNum = 1, track } = {}) => {
    const res = fakeRes();
    handlerFor(
      router,
      'get',
      ROUTE
    )(
      {
        params: { book: BOOK, chapter, moduleId: 'm68664', name },
        query: track ? { track } : {},
        chapterNum,
      },
      res
    );
    return res;
  };

  it('sends a published picture by name from its fixed folder', () => {
    const res = ask('only-pub.jpg');
    expect(res.sent).toEqual({
      name: 'only-pub.jpg',
      opts: expect.objectContaining({ root: at(PUB1) }),
    });
  });

  it('lets the browser keep a picture for five minutes, for this user only', () => {
    expect(ask('only-pub.jpg').headers['cache-control']).toBe('private, max-age=300');
  });

  it('sends an appendix picture', () => {
    expect(ask('appendix.jpg', { chapter: 'appendices', chapterNum: -1 }).sent.opts.root).toBe(
      at(PUBA)
    );
  });

  it.each(['../x.png', '.x.png', 'x.gif', 'a/b.png'])(
    'refuses the name %j with 400 and looks at no file',
    (name) => {
      const res = ask(name);
      expect([res.statusCode, res.sent]).toEqual([400, null]);
    }
  );

  it('refuses a track the preview does not know (400)', () => {
    const res = ask('only-pub.jpg', { track: '../..' });
    expect([res.statusCode, res.sent]).toEqual([400, null]);
  });

  it('answers 404 for a picture in neither folder, also one in 01-source', () => {
    for (const name of ['nothing.png', 'source-only.jpg']) {
      const res = ask(name);
      expect([res.statusCode, res.sent]).toEqual([404, null]);
    }
  });

  it("has the preview's guards, in the same order", () => {
    const chain = (p) =>
      router.stack.find((l) => l.route && l.route.path === p && l.route.methods.get).route.stack;
    const mine = chain(ROUTE).map((s) => s.handle);
    const theirs = chain(PREVIEW).map((s) => s.handle);
    expect(mine.length).toBe(theirs.length);
    for (const i of [0, 2, 3]) expect(mine[i]).toBe(theirs[i]);
    expect(mine[1].name).toBe(theirs[1].name);
  });

  it('answers 401 before anything else when nobody is signed in', async () => {
    const r = await invokeChain(router, 'get', ROUTE, {
      params: { book: BOOK, chapter: '1', moduleId: 'm68664', name: 'only-pub.jpg' },
      query: {},
      cookies: {},
      headers: {},
    });
    expect(r.status).toBe(401);
  });
});
