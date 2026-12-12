/**
 * Figure-review HTTP surface (task 7).
 *
 * Two layers, deliberately:
 *  1. buildFigurePayload — the object shape the editor card is written against.
 *  2. the three route handlers, pulled off the router stack and invoked against a
 *     real temp DB + a mini book fixture (the idiom acceptanceRoutes.test.js uses
 *     on this same router). E2E covers the browser; these bind the decisions E2E
 *     cannot see — a figure with no sidecar, a figure with no DB row, an
 *     unregistered book, and a basename that reaches the filesystem.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Set BEFORE any service is required: resolveDbPath() reads this.
const work = mkdtempSync(path.join(tmpdir(), 'fig-routes-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const { buildFigurePayload } = require('../services/figureReviewService');

// The route wiring is exercised by E2E; this pins the PAYLOAD SHAPE the client
// depends on, which is where a silent contract break would land.
//
// ⚠️ Imported from the SERVICE, not the router. `server/routes/segment-editor.js`
// ends in `module.exports = router`, so exporting a helper from there would hang a
// property off an Express router and force this unit test to load the router's
// auth middleware and database wiring just to check an object shape.
describe('buildFigurePayload', () => {
  const fig = { effectiveState: 'mt-preview', blocks: { k: '373.15 K' }, note: null };
  it('exposes effectiveState, not the stored state', () => {
    const p = buildFigurePayload('CNX_T', { ...fig, state: 'approved' }, '');
    expect(p.effectiveState).toBe('mt-preview');
    expect(p.state).toBeUndefined();
  });
  it('carries advisory warnings alongside the blocks', () => {
    const p = buildFigurePayload('CNX_T', fig, '');
    expect(p.warnings.decimal).toHaveLength(1);
    expect(p.warnings.decimal[0].suggested).toBe('373,15 K');
  });
  it('returns an empty warning set rather than omitting the key', () => {
    const p = buildFigurePayload('CNX_T', { ...fig, blocks: { k: 'Suðumark' } }, '');
    expect(p.warnings).toEqual({ decimal: [], caption: [], mt: [], mtFigure: null });
  });

  // ⚠️ Bound to a VALUE, not merely asserted present. The whole-branch review
  // found `note` returned by every payload and bound by NO assertion, so its
  // removal would have gone unnoticed; this is the same field one over.
  it('carries the imageUrl it was given, verbatim', () => {
    const url = '/api/segment-editor/efnafraedi-2e/1/m1/figures/CNX_T/image';
    expect(buildFigurePayload('CNX_T', fig, '', url).imageUrl).toBe(url);
  });

  it('a figure with no translated image carries imageUrl null, not a dangling URL', () => {
    // null is load-bearing: the client renders NOTHING for null, and a URL that
    // 404s would put a broken-image icon on every untranslated figure.
    expect(buildFigurePayload('CNX_T', fig, '', null).imageUrl).toBeNull();
  });

  it('omitting the argument yields null, never undefined', () => {
    // JSON.stringify DROPS an undefined value, so the client would see no key
    // at all and `fig.imageUrl` would be undefined rather than null — the same
    // falsy behaviour today, and a silently different contract tomorrow.
    const p = buildFigurePayload('CNX_T', fig, '');
    expect(p.imageUrl).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(p, 'imageUrl')).toBe(true);
  });

  it('carries the §C140 ㉔ MT warnings when given the sidecar MT info', () => {
    const f = { effectiveState: 'mt-preview', blocks: { Element: 'Frumefni' }, note: null };
    // §C140 ㉔ final review (C1/R12): `mtAlternativeWarnings` compares against `alt.mt` (the
    // wording actually kept, carried on the alternative itself), never against `mtBlocks` — see
    // that function's docstring. `mtBlocks` is still accepted here to prove it is now IGNORED:
    // it deliberately disagrees with `alt.mt` below, and the warning still fires.
    const p = buildFigurePayload('CNX_T', f, '', null, {
      mtBlocks: { Element: 'something else entirely' },
      mtAlternatives: {
        Element: { kept: 'joined', other: 'Þáttur', reason: 'disagree', mt: 'Frumefni' },
      },
      mtJoined: { status: 'split-failed', labels: 2, lines: 1 },
    });
    expect(p.warnings.mt).toEqual([
      { blockKey: 'Element', current: 'Frumefni', suggested: 'Þáttur', reason: 'disagree' },
    ]);
    expect(p.warnings.mtFigure).toBeTruthy();
  });
  it('an explicit empty list and null without MT info — never a missing key', () => {
    const p = buildFigurePayload('CNX_T', fig, '');
    expect(p.warnings.mt).toEqual([]);
    expect(p.warnings.mtFigure).toBeNull();
  });
});

// =====================================================================
// Route handlers
// =====================================================================

const BOOK = 'efnafraedi-2e'; // real slug: migration 049 pre-seeds registered_books
const MODULE = 'm99001';
const TRANSLATED = 'CNX_Fig_Translated'; // has a sidecar
const PLAIN = 'CNX_Fig_Plain'; // no sidecar -> must be SKIPPED (Ruling I)
const OFF_MODULE = 'CNX_Fig_Elsewhere'; // regex-valid, not in this module
// §C139 tier 1: the two constructs the panel could not reach before. Both are
// in the fixture structure from the start and both are SKIPPED by every test
// above, because neither has a sidecar — Ruling I, the same path PLAIN takes.
const INLINE = 'CNX_Fig_Inline'; // top-level inlineMedia array
const LOOSE = 'CNX_Fig_LooseMedia'; // a type:'media' node loose in content

// Icelandic caption prose. 'Celsíus' here vs 'Selsíus' in the figure block is the
// near-variant captionDivergence exists to catch, so a caption warning appearing
// proves referenceText was really sourced from the module — an empty reference
// yields [] and would look identical to "no divergence".
const CAPTION_IS = 'Mynd 1. Celsíus kvarðinn og suðumark vatns.';

// The INLINE figure's ALT prose, carrying the same 'Celsíus' near-variant. An
// inlineMedia image has NO caption, so its reference text can only have come
// from the alt segment — which makes a caption warning here the POSITIVE
// CONTROL for the empty-reference silence asserted on LOOSE. Without the pair,
// "warnings.caption is []" is indistinguishable from "nothing was wired up".
const ALT_IS = 'Skýringarmynd af Celsíus kvarðanum.';

const EDITOR = { id: 'u-ed1', username: 'editor1', role: 'editor', books: [] };

let svc;
let segmentParser;
let realBooksDir;
let getFiguresH, postBlockH, postStateH, getImageH;
let getFiguresLayer, postBlockLayer, postStateLayer, getImageLayer;
let booksDir;

function invoke(h, req) {
  let resolveResult;
  const done = new Promise((resolve) => {
    resolveResult = resolve;
  });
  const res = {
    statusCode: 200,
    // `sent` is the SPY that makes "refused before any file was served"
    // checkable. Both terminators report it, so a refusal asserts sent===null
    // rather than merely asserting the absence of a key.
    sent: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(body) {
      resolveResult({ status: this.statusCode, body, sent: this.sent });
    },
    sendFile(name, opts) {
      this.sent = { name, root: opts && opts.root };
      resolveResult({ status: this.statusCode, body: null, sent: this.sent });
    },
  };
  return Promise.resolve(h(req, res)).then(() => done);
}

// baseUrl is what Express supplies from app.use('/api/segment-editor', …) and is
// where the image URL's prefix comes from. Hardcoding it in the service would
// have made the route un-remountable; supplying it here mirrors production.
const MOUNT = '/api/segment-editor';

const req = (o = {}) => ({
  chapterNum: 1,
  user: EDITOR,
  body: {},
  baseUrl: MOUNT,
  ...o,
  params: { book: BOOK, chapter: '1', moduleId: MODULE, ...(o.params || {}) },
});

function writeSidecarFixture(blocks) {
  const dir = path.join(booksDir, BOOK, 'figure-text');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${TRANSLATED}.is.json`),
    JSON.stringify({ version: 1, basename: TRANSLATED, blocks }, null, 1)
  );
  // ⚠️ OFF_MODULE gets a sidecar TOO, on purpose. Without one, a request naming
  // it is refused for the wrong reason ("no translated text") and the
  // module-membership check can be deleted with every test still green —
  // measured: that mutation survived until this sidecar existed.
  writeFileSync(
    path.join(dir, `${OFF_MODULE}.is.json`),
    JSON.stringify({ version: 1, basename: OFF_MODULE, blocks: { k: 'Texti' } }, null, 1)
  );
}

beforeAll(() => {
  const { runAllMigrations } = require('../services/migrationRunner');
  runAllMigrations();

  svc = require('../services/figureReviewService');
  segmentParser = require('../services/segmentParser');
  realBooksDir = segmentParser.BOOKS_DIR;
  booksDir = path.join(work, 'books');

  // Structure: two figures, one nested a level down so the walk is exercised.
  mkdirSync(path.join(booksDir, BOOK, '02-structure/ch01'), { recursive: true });
  writeFileSync(
    path.join(booksDir, BOOK, '02-structure/ch01', `${MODULE}-structure.json`),
    JSON.stringify({
      moduleId: MODULE,
      content: [
        {
          type: 'figure',
          id: TRANSLATED,
          caption: { segmentId: `${MODULE}:caption:${TRANSLATED}-caption` },
          media: { id: 'fs-a', src: `../../media/${TRANSLATED}.jpg` },
        },
        {
          type: 'section',
          content: [
            {
              type: 'figure',
              id: PLAIN,
              caption: { segmentId: `${MODULE}:caption:${PLAIN}-caption` },
              media: { id: 'fs-b', src: `../../media/${PLAIN}.png` },
            },
            // §C139 tier 1. Nested a level down, like the figure above, so the
            // walk has to reach it rather than finding it at the root.
            {
              type: 'media',
              id: 'fs-c',
              src: `../../media/${LOOSE}.jpg`,
              alt: { segmentId: `${MODULE}:alt:${LOOSE}-alt` },
            },
          ],
        },
      ],
      // §C139 tier 1. A sibling of `content`, not inside it — which is exactly
      // why the content walk alone could never see these.
      inlineMedia: [
        {
          placeholder: '[[MEDIA:1]]',
          id: 'fs-d',
          src: `../../media/${INLINE}.jpg`,
          alt: { segmentId: `${MODULE}:alt:${INLINE}-alt` },
        },
      ],
    })
  );

  const seg = (id, text) => `<!-- SEG:${MODULE}:caption:${id} -->\n${text}\n`;
  // ⚠️ NO SPACE after the colon. `<!-- SEG: m99001:… -->` parses to an EMPTY
  // list, silently — prose across this repo writes the spaced form for
  // readability and copying it into a fixture is a known way to build a test
  // that proves nothing.
  const altSeg = (id, text) => `<!-- SEG:${MODULE}:alt:${id} -->\n${text}\n`;
  mkdirSync(path.join(booksDir, BOOK, '02-for-mt/ch01'), { recursive: true });
  mkdirSync(path.join(booksDir, BOOK, '02-mt-output/ch01'), { recursive: true });
  writeFileSync(
    path.join(booksDir, BOOK, '02-for-mt/ch01', `${MODULE}-segments.en.md`),
    seg(`${TRANSLATED}-caption`, 'Figure 1. The Celsius scale.') +
      altSeg(`${INLINE}-alt`, 'A diagram of the Celsius scale.')
  );
  writeFileSync(
    path.join(booksDir, BOOK, '02-mt-output/ch01', `${MODULE}-segments.is.md`),
    seg(`${TRANSLATED}-caption`, CAPTION_IS) + altSeg(`${INLINE}-alt`, ALT_IS)
  );

  // Chemistry is served from its Fable layer: plant one with the MT's text and no tag lines.
  mkdirSync(path.join(booksDir, BOOK, '02-mt-fable/ch01'), { recursive: true });
  writeFileSync(
    path.join(booksDir, BOOK, '02-mt-fable/ch01', `${MODULE}-segments.is.md`),
    seg(`${TRANSLATED}-caption`, CAPTION_IS) + altSeg(`${INLINE}-alt`, ALT_IS)
  );
  writeFileSync(path.join(booksDir, BOOK, '02-mt-fable/ch01', `${MODULE}-tags.jsonl`), '');

  segmentParser._setTestBooksDir(booksDir);
  require('../services/segmentEditorService')._setTestBooksDir(booksDir);

  const router = require('../routes/segment-editor');
  const find = (p, method) =>
    router.stack.find((l) => l.route && l.route.path === p && l.route.methods[method]);
  getFiguresLayer = find('/:book/:chapter/:moduleId/figures', 'get');
  postBlockLayer = find('/:book/:chapter/:moduleId/figures/:basename/block', 'post');
  postStateLayer = find('/:book/:chapter/:moduleId/figures/:basename/state', 'post');
  getImageLayer = find('/:book/:chapter/:moduleId/figures/:basename/image', 'get');
  getFiguresH = getFiguresLayer.route.stack.at(-1).handle;
  postBlockH = postBlockLayer.route.stack.at(-1).handle;
  postStateH = postStateLayer.route.stack.at(-1).handle;
  getImageH = getImageLayer.route.stack.at(-1).handle;
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  require('../services/segmentEditorService')._setTestBooksDir(realBooksDir);
  rmSync(work, { recursive: true, force: true });
});

/**
 * The book's translated-image map, plus (optionally) the file it names.
 *
 * Rewritten on EVERY test rather than once in beforeAll, deliberately: a
 * process-lifetime cache of image-mapping.json would serve a stale map after a
 * re-run of generate-image-mapping, and tests that vary the mapping between
 * requests are what prove no such cache exists.
 */
function writeImageMapping(entries, { withFile = true } = {}) {
  const mediaDir = path.join(booksDir, BOOK, 'media');
  rmSync(mediaDir, { recursive: true, force: true });
  mkdirSync(mediaDir, { recursive: true });
  writeFileSync(path.join(mediaDir, 'image-mapping.json'), JSON.stringify(entries, null, 1));
  if (withFile) {
    for (const e of entries) writeFileSync(path.join(mediaDir, e.outputName), '<svg/>');
  }
}

const MAPPED = [{ originalImage: TRANSLATED, outputName: `${TRANSLATED}_IS.svg` }];

beforeEach(() => {
  const db = svc.getDb();
  db.exec('DELETE FROM figure_review; DELETE FROM figure_block_edit;');
  writeSidecarFixture({ Celsius: 'Selsíus', Boiling: 'Suðumark 373.15 K' });
  writeImageMapping(MAPPED);
});

describe('route registration', () => {
  it('all four routes are registered', () => {
    expect(getFiguresLayer).toBeTruthy();
    expect(postBlockLayer).toBeTruthy();
    expect(postStateLayer).toBeTruthy();
    expect(getImageLayer).toBeTruthy();
  });

  it('every route carries validateModule — moduleId reaches path.join too', () => {
    const { validateModule } = require('../middleware/validateParams');
    for (const layer of [getFiguresLayer, postBlockLayer, postStateLayer, getImageLayer]) {
      expect(layer.route.stack.map((l) => l.handle)).toContain(validateModule);
    }
  });

  it("the image route's requireRole gate FIRES: viewer -> 403", async () => {
    // The image route mirrors the READ chain, so its gate is requireRole at the
    // same index — not requireBookAccess, which the two write routes carry.
    expect(getImageLayer.route.stack).toHaveLength(5);
    const out = await invoke(getImageLayer.route.stack[1].handle, {
      params: { book: BOOK, chapter: '1', moduleId: MODULE, basename: TRANSLATED },
      user: { id: 'v1', username: 'v', role: 'viewer' },
    });
    expect(out.status).toBe(403);
  });

  // Invoke the gate at its known index rather than sweeping the chain:
  // validateBookChapter calls next() on a valid book and would never resolve.
  it("the read route's requireRole gate FIRES: viewer -> 403", async () => {
    expect(getFiguresLayer.route.stack).toHaveLength(5);
    const out = await invoke(getFiguresLayer.route.stack[1].handle, {
      params: { book: BOOK, chapter: '1', moduleId: MODULE },
      user: { id: 'v1', username: 'v', role: 'viewer' },
    });
    expect(out.status).toBe(403);
  });

  it("both write routes' requireBookAccess gate FIRES: viewer -> 403", async () => {
    for (const layer of [postBlockLayer, postStateLayer]) {
      // 6 since G1.14: the held-book guard sits right after requireBookAccess. 7 since G1.13: the
      // closed-book guard (spec §6.1) sits right before it, so requireBookAccess is found by its label.
      expect(layer.route.stack).toHaveLength(7);
      const gate = layer.route.stack.find((l) => l.handle.bookAccessGuard).handle;
      const out = await invoke(gate, {
        params: { book: BOOK, chapter: '1', moduleId: MODULE },
        user: { id: 'v1', username: 'v', role: 'viewer' },
      });
      expect(out.status).toBe(403);
    }
  });

  it('the state enums the route validates match the live CHECK constraint', () => {
    // Two enumerations of one truth: the migration's CHECK and the route's 400
    // guard. Anchored on the DB schema rather than on a second list in prose, so
    // adding a state to the migration and not to the route goes red.
    const sql = svc
      .getDb()
      .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='figure_review'`)
      .get().sql;
    const listIn = (col) =>
      sql
        .match(new RegExp(`${col}\\s+IN\\s*\\(([^)]*)\\)`))[1]
        .split(',')
        .map((x) => x.trim().replace(/^'|'$/g, ''));
    expect(svc.FIGURE_STATES).toEqual(listIn('state'));
    expect(svc.FIGURE_FLAG_KINDS).toEqual(listIn('flag_kind'));
  });
});

/**
 * §C139 TIER 1, END TO END THROUGH THE ROUTES — the surface the [USER] ruling
 * is actually about.
 *
 * The predicate's own suite proves listStructureFigures RETURNS these records.
 * That is not the claim the ruling rests on. The claim is that an editor, in
 * one pass, can SEE and APPROVE such a figure — which runs through the list
 * route, the membership guard shared by all three write routes, and
 * buildFigurePayload with a null caption. Widening the predicate widened the
 * WRITE surface too: ~324 more chemistry basenames may now be approved and
 * edited, and nothing above this line exercises one.
 *
 * ⚠️ The register's accepted cost for landing tier 1 first was that it is
 * "UNVERIFIABLE against live data" — the route returns only figures that
 * already have a sidecar, and none exist yet. These tests ARE the proof it was
 * promised would stand in; a quiet panel on prod is not evidence either way.
 */
describe('§C139 tier 1 — inlineMedia and loose media through the routes', () => {
  const figureTextDir = () => path.join(booksDir, BOOK, 'figure-text');
  const sidecarFor = (name) => path.join(figureTextDir(), `${name}.is.json`);

  beforeEach(() => {
    // Written HERE, not in the global fixture, so every test above keeps
    // listing exactly [TRANSLATED]: without a sidecar these two take the same
    // skip path as PLAIN, which is what makes them invisible until now.
    for (const [name, blocks] of [
      [INLINE, { Celsius: 'Selsíus' }],
      [LOOSE, { Note: 'Athugasemd' }],
    ]) {
      writeFileSync(
        sidecarFor(name),
        JSON.stringify({ version: 1, basename: name, blocks }, null, 1)
      );
    }
  });

  afterEach(() => {
    for (const name of [INLINE, LOOSE]) rmSync(sidecarFor(name), { force: true });
  });

  it('lists both new constructs alongside the <figure> one, and still skips PLAIN', async () => {
    const out = await invoke(getFiguresH, req());
    expect(out.status).toBe(200);
    expect(out.body.figures.map((f) => f.basename).sort()).toEqual([INLINE, LOOSE, TRANSLATED]);
    // PLAIN has a node and no sidecar: still skipped, so widening enumeration
    // did not weaken Ruling I.
    expect(out.body.figures.map((f) => f.basename)).not.toContain(PLAIN);
  });

  it('sources an inlineMedia card’s reference text from its ALT segment', async () => {
    // POSITIVE CONTROL for the silence asserted below. An inlineMedia image has
    // no caption, so a warning here can ONLY have come from the alt segment id
    // travelling from 02-structure through listModuleFigures into the route's
    // isBySegment lookup. If this goes quiet, the alt id stopped being carried.
    const out = await invoke(getFiguresH, req());
    const card = out.body.figures.find((f) => f.basename === INLINE);
    expect(card.warnings.caption.map((c) => c.figureText)).toEqual(['Selsíus']);
    expect(card.warnings.caption[0].note).toContain('Celsíus');
  });

  it('is SILENT — not falsely all-clear — when the alt has no Icelandic yet', async () => {
    // LOOSE's alt segment id names a segment that does not exist in the
    // module's files, so referenceText is ''. captionDivergence returns [] for
    // an empty reference BY DESIGN ("designed silence, NOT a false
    // all-clear"), and the card must still be listed and editable.
    const out = await invoke(getFiguresH, req());
    const card = out.body.figures.find((f) => f.basename === LOOSE);
    expect(card.warnings.caption).toEqual([]);
    expect(card.effectiveState).toBe('mt-preview');
    expect(card.blocks.Note).toBe('Athugasemd');
  });

  it('the membership guard ADMITS an inlineMedia figure — approving mints the row', async () => {
    const out = await invoke(
      postStateH,
      req({ params: { basename: INLINE }, body: { state: 'approved' } })
    );
    expect(out.status).toBe(200);
    const row = svc.getDb().prepare('SELECT basename, module_id FROM figure_review').all();
    expect(row.map((r) => r.basename)).toEqual([INLINE]);
    expect(row[0].module_id).toBe(MODULE);
  });

  it('and admits a loose media figure for a BLOCK EDIT too', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: LOOSE }, body: { blockKey: 'Note', isText: 'Leiðrétt' } })
    );
    expect(out.status).toBe(200);
    const after = await invoke(getFiguresH, req());
    expect(after.body.figures.find((f) => f.basename === LOOSE).blocks.Note).toBe('Leiðrétt');
  });

  it('serves the translated image for a loose media figure when it is mapped', async () => {
    writeImageMapping([...MAPPED, { originalImage: LOOSE, outputName: `${LOOSE}_IS.svg` }]);
    const out = await invoke(getImageH, req({ params: { basename: LOOSE } }));
    expect(out.status).toBe(200);
    expect(out.sent.name).toBe(`${LOOSE}_IS.svg`);
  });

  it('CONTROL — a figure from another module is still refused, and serves nothing', async () => {
    // The guard was WIDENED, not removed. Without this, deleting the
    // membership check entirely would leave every test above green.
    writeImageMapping([
      ...MAPPED,
      { originalImage: OFF_MODULE, outputName: `${OFF_MODULE}_IS.svg` },
    ]);
    const out = await invoke(getImageH, req({ params: { basename: OFF_MODULE } }));
    expect(out.status).toBe(404);
    expect(out.body.error).toContain(`No such figure in ${MODULE}`);
    expect(out.sent).toBeNull();
  });
});

describe('GET /figures', () => {
  it('lists the figure that has a sidecar and SKIPS the one that does not', async () => {
    const out = await invoke(getFiguresH, req());
    expect(out.status).toBe(200);
    // Non-empty is the positive control: a harness that listed nothing at all
    // would otherwise pass the "skips PLAIN" half trivially.
    expect(out.body.figures.map((f) => f.basename)).toEqual([TRANSLATED]);
  });

  it('a figure with NO figure_review row reports mt-preview, not null', async () => {
    const db = svc.getDb();
    expect(
      db.prepare('SELECT COUNT(*) c FROM figure_review').get().c // precondition: no row
    ).toBe(0);
    const out = await invoke(getFiguresH, req());
    expect(out.body.figures[0].effectiveState).toBe('mt-preview');
    expect(out.body.figures[0].blocks.Celsius).toBe('Selsíus');
  });

  it("sources captionDivergence's reference from the module's own Icelandic caption", async () => {
    const out = await invoke(getFiguresH, req());
    const w = out.body.figures[0].warnings;
    expect(w.caption.map((c) => c.figureText)).toEqual(['Selsíus']);
    expect(w.caption[0].note).toContain('Celsíus');
    expect(w.decimal.map((d) => d.suggested)).toEqual(['Suðumark 373,15 K']);
  });

  // The page draws the panel read-only for these roles (spec 2026-12-12 pass1-figure-panel-fold §4), so for each role
  // the answer must match what the two save routes' own guard does.
  it('says which roles the figure-review hold on the save routes refuses, role by role', async () => {
    const { ROLES } = require('../constants');
    const { body } = await invoke(getFiguresH, req());
    for (const layer of [postBlockLayer, postStateLayer]) {
      const guard = layer.route.stack
        .map((l) => l.handle)
        .find((h) => h.heldBookGuard === 'figure-review');
      const refused = Object.values(ROLES).filter((role) => {
        let status = null;
        const res = { status: (c) => ((status = c), res), json: () => res };
        guard(req({ user: { ...EDITOR, role } }), res, () => {});
        return status === 423;
      });
      expect(refused.length).toBeGreaterThan(0); // control: figure review is closed on this book
      expect(body.readOnlyFor).toEqual(refused);
    }
  });

  it('names no role on a book whose figure review is open', async () => {
    const other = 'liffraedi-2e'; // registered by migration 049, not in FIGURE_REVIEW_CLOSED
    const out = await invoke(getFiguresH, req({ params: { book: other } }));
    expect(out.status).toBe(200);
    expect(out.body.readOnlyFor).toEqual([]);
  });

  it('an unregistered book is a clean 404, not a 500', async () => {
    // ⚠️ NOT a real slug: migration 049 registers all six, so any of them would
    // pass the lookup and this would assert nothing. book_id is a live foreign
    // key, so an unregistered slug reaching a write would THROW — hence 404.
    const out = await invoke(getFiguresH, req({ params: { book: 'engin-bok' } }));
    expect(out.status).toBe(404);
    expect(out.body.error).toContain('not registered');
  });

  it('a module with no structure file yields an empty list, not an error', async () => {
    const out = await invoke(getFiguresH, req({ params: { moduleId: 'm99999' } }));
    expect(out.status).toBe(200);
    expect(out.body.figures).toEqual([]);
  });

  it('carries the image URL of the route that serves it, built server-side', async () => {
    const out = await invoke(getFiguresH, req());
    expect(out.body.figures[0].imageUrl).toBe(
      `${MOUNT}/${BOOK}/1/${MODULE}/figures/${TRANSLATED}/image`
    );
  });

  it('a figure with no mapping entry carries imageUrl null', async () => {
    writeImageMapping([]);
    const out = await invoke(getFiguresH, req());
    // The figure itself is still listed — only its picture is missing. Losing
    // the CARD would silently drop reviewable text.
    expect(out.body.figures.map((f) => f.basename)).toEqual([TRANSLATED]);
    expect(out.body.figures[0].imageUrl).toBeNull();
  });

  it('a mapping entry whose FILE is absent carries imageUrl null', async () => {
    // Mapped-but-missing is the real corpus state for any book whose figures
    // have not been composed yet. A URL here would render a broken image.
    writeImageMapping(MAPPED, { withFile: false });
    const out = await invoke(getFiguresH, req());
    expect(out.body.figures[0].imageUrl).toBeNull();
  });
});

describe('translatedImageFor', () => {
  const bookDir = () => path.join(booksDir, BOOK);

  it('resolves the English basename FORWARD to the mapping outputName', () => {
    // Forward, not by string-building a suffix: DEFAULT_SUFFIX ('_IS') is an
    // enforceable value owned by tools/generate-image-mapping.js and must not
    // be restated on the server side.
    expect(svc.translatedImageFor(bookDir(), TRANSLATED)).toEqual({
      root: path.join(bookDir(), 'media'),
      name: `${TRANSLATED}_IS.svg`,
    });
  });

  it('returns null for a basename the mapping does not name', () => {
    expect(svc.translatedImageFor(bookDir(), PLAIN)).toBeNull();
  });

  it('returns null when the mapping names a file that is not on disk', () => {
    writeImageMapping(MAPPED, { withFile: false });
    expect(svc.translatedImageFor(bookDir(), TRANSLATED)).toBeNull();
  });

  it('re-reads the mapping — a regenerated map is picked up without a restart', () => {
    expect(svc.translatedImageFor(bookDir(), TRANSLATED)).not.toBeNull();
    writeImageMapping([{ originalImage: TRANSLATED, outputName: `${TRANSLATED}_NEW.svg` }]);
    expect(svc.translatedImageFor(bookDir(), TRANSLATED).name).toBe(`${TRANSLATED}_NEW.svg`);
  });
});

describe('GET /figures/:basename/image', () => {
  it('serves the mapped file from the book media dir, by root-relative name', () => {
    // res.sendFile with a `root` confines the name; passing an absolute path
    // would re-open send()'s dotfiles trap, which this repo has been bitten by
    // twice (views.js, dd6c366b and dc94fc52).
    return invoke(getImageH, req({ params: { basename: TRANSLATED } })).then((out) => {
      expect(out.sent).toEqual({
        name: `${TRANSLATED}_IS.svg`,
        root: path.join(booksDir, BOOK, 'media'),
      });
    });
  });

  it('rejects a traversing basename before any filesystem access', async () => {
    const out = await invoke(getImageH, req({ params: { basename: '../../../etc/passwd' } }));
    expect(out.status).toBe(400);
    expect(out.body.error).toContain('Invalid figure basename');
    expect(out.sent).toBeNull();
  });

  it('refuses a figure from ANOTHER module with the membership 404, and serves nothing', async () => {
    // OFF_MODULE has a sidecar AND could be given a mapping entry, so only the
    // module-membership check can refuse it. Asserting the message pins WHICH
    // guard fired; asserting sent===null pins that it fired BEFORE any file
    // left the server.
    writeImageMapping([
      ...MAPPED,
      { originalImage: OFF_MODULE, outputName: `${OFF_MODULE}_IS.svg` },
    ]);
    const out = await invoke(getImageH, req({ params: { basename: OFF_MODULE } }));
    expect(out.status).toBe(404);
    expect(out.body.error).toContain(`No such figure in ${MODULE}`);
    expect(out.sent).toBeNull();
  });

  it('an unmapped figure is a 404, not a 500 or an empty 200', async () => {
    writeImageMapping([]);
    const out = await invoke(getImageH, req({ params: { basename: TRANSLATED } }));
    expect(out.status).toBe(404);
    expect(out.sent).toBeNull();
  });

  it('a figure with no sidecar is a 404 — it has no Icelandic text to review', async () => {
    const out = await invoke(getImageH, req({ params: { basename: PLAIN } }));
    expect(out.status).toBe(404);
    expect(out.sent).toBeNull();
  });

  it('an unregistered book is a clean 404', async () => {
    const out = await invoke(
      getImageH,
      req({ params: { book: 'engin-bok', basename: TRANSLATED } })
    );
    expect(out.status).toBe(404);
    expect(out.body.error).toContain('not registered');
    expect(out.sent).toBeNull();
  });
});

describe('POST /figures/:basename/block', () => {
  it('rejects a traversing basename before any filesystem access', async () => {
    const out = await invoke(
      postBlockH,
      req({
        params: { basename: '../../../etc/passwd' },
        body: { blockKey: 'Celsius', isText: 'x' },
      })
    );
    expect(out.status).toBe(400);
    // The REASON matters: every later guard also refuses this name, so a bare
    // status check cannot tell the syntactic guard from an incidental miss.
    expect(out.body.error).toContain('Invalid figure basename');
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c).toBe(0);
  });

  it('rejects a translated figure that belongs to no figure in THIS module', async () => {
    // OFF_MODULE has a sidecar, so this can only be refused by the
    // module-membership check.
    const out = await invoke(
      postBlockH,
      req({ params: { basename: OFF_MODULE }, body: { blockKey: 'k', isText: 'x' } })
    );
    expect(out.status).toBe(404);
    expect(out.body.error).toContain(`No such figure in ${MODULE}`);
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c).toBe(0);
  });

  it('saves an edit that then overlays the MT text on the next GET', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: 'Celsíus' } })
    );
    expect(out.body).toEqual({ ok: true });
    const after = await invoke(getFiguresH, req());
    expect(after.body.figures[0].blocks.Celsius).toBe('Celsíus');
  });

  it('requires a blockKey', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { isText: 'x' } })
    );
    expect(out.status).toBe(400);
  });

  it('rejects a blockKey that names no block of this figure', async () => {
    // Realistic trigger: a stale card. Block keys are content-addressed, so
    // re-extraction changes the key set out from under a page an editor still
    // has open. A status-code-only assertion here would not distinguish this
    // guard from some other refusal, so pair it with the row count: the write
    // must never have happened, not just have been reported as refused.
    const out = await invoke(
      postBlockH,
      req({
        params: { basename: TRANSLATED },
        body: { blockKey: 'NoSuchBlock', isText: 'x' },
      })
    );
    expect(out.status).toBe(404);
    expect(out.body.error).toContain('No such block');
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c).toBe(0);
  });

  /**
   * 🔴 An empty value is SILENT LOSS OF PUBLISHED CONTENT, not a no-op.
   * `typeof isText !== 'string'` admits '', resolveBlocks merges it over the MT
   * text, applyApprovedFigureEdits commits it to the sidecar, and compose.py's
   * guard against exactly this — "a silent blank is far worse than an
   * untranslated label" — tests `key not in TR`, so it does NOT fire for a key
   * that is PRESENT with an empty value. The label is then drawn as
   * show_text(''), i.e. it vanishes from the published artwork.
   *
   * ⚠️ This is a different question from the hasOwnProperty guard above, which
   * is about a block's EXISTING value legitimately being '' — accepting '' as
   * an EDIT is what is refused here.
   *
   * Row count paired with the status for the same reason as the guard above: a
   * status alone cannot tell this refusal from an incidental one, and what
   * actually matters is that nothing was written.
   */
  it('rejects an empty isText — a blank would delete the label from the published artwork', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: '' } })
    );
    expect(out.status).toBe(400);
    expect(out.body.error).toContain('isText cannot be empty');
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c).toBe(0);
  });

  it('rejects a whitespace-only isText — it composes to the same blank label', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: '  \n\t ' } })
    );
    expect(out.status).toBe(400);
    expect(out.body.error).toContain('isText cannot be empty');
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c).toBe(0);
  });
});

/**
 * §C140 '6' R-5a (T10b, D7): an LF in a block value is the editor's explicit line break, and the save
 * route refuses every malformed one with a 400 naming the reason, before any write. The rule's one
 * owner is tools/lib/figure-text-sidecar.cjs `blockValueProblems` (its own cases are in
 * tools/__tests__/figure-text-sidecar.test.js); these pin that the ROUTE applies it.
 * The fixture gains a two-line key, 'QZ a|QZ b', for these cases only.
 */
describe('POST /figures/:basename/block — explicit line breaks (R-5a)', () => {
  const TWO_LINE = 'QZ a|QZ b';
  beforeEach(() => {
    writeSidecarFixture({
      Celsius: 'Selsíus',
      Boiling: 'Suðumark 373.15 K',
      [TWO_LINE]: 'QZ a QZ b',
    });
  });
  const rows = () => svc.getDb().prepare('SELECT COUNT(*) c FROM figure_block_edit').get().c;

  it('R1 CONTROL: a two-line value on a two-line key is saved, and read back byte for byte', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: TWO_LINE, isText: 'X\nY' } })
    );
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ ok: true });
    const after = await invoke(getFiguresH, req());
    expect(after.body.figures[0].blocks[TWO_LINE]).toBe('X\nY');
  });

  it('R1b CONTROL (G21 F3 #56): a single-line value with a trailing space is saved — the edge rules are LF-only', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: 'Selsíus ' } })
    );
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ ok: true });
    expect(rows()).toBe(1);
  });

  it('R2: an LF on a single-line key is a 400 naming line-count, and nothing is written', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: 'Cel\nsíus' } })
    );
    expect(out.status).toBe(400);
    expect(out.body.error).toContain('line-count');
    expect(rows()).toBe(0);
  });

  it('R3: a CR (here a CRLF break) is a 400 naming carriage-return, and nothing is written', async () => {
    const out = await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: TWO_LINE, isText: 'X\r\nY' } })
    );
    expect(out.status).toBe(400);
    expect(out.body.error).toContain('carriage-return');
    expect(rows()).toBe(0);
  });
});

describe('POST /figures/:basename/state', () => {
  it('approves a figure that has no figure_review row yet', async () => {
    // Day one: the row does not exist, and setState() is an UPDATE. Without the
    // route minting the row first this writes nothing at all.
    const out = await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'approved' } })
    );
    expect(out.status).toBe(200);
    // ⚠️ 'mt-preview', and that is the [USER]-ruled answer ([C], 2026-09-04),
    // not a regression. Approving does not run the composer — nothing in this
    // server invokes compose.py — so the published SVG still carries the
    // pre-approval text and no reader can see the approval yet. The row count
    // below is what proves the approval WAS recorded; the two together are the
    // whole point of the inversion.
    expect(out.body).toEqual({ ok: true, effectiveState: 'mt-preview' });
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_review').get().c).toBe(1);
    expect(svc.getDb().prepare('SELECT state FROM figure_review').get().state).toBe('approved');
  });

  it('reports approved once the sidecar carries a matching composedHash', () => {
    // The positive control for the test above. Without it, "approving yields
    // mt-preview" is equally consistent with an approval path that is simply
    // broken — and a suite in which nothing ever reaches 'approved' could not
    // tell the two apart.
    return invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'approved' } })
    ).then(async () => {
      const p = path.join(booksDir, BOOK, 'figure-text', `${TRANSLATED}.is.json`);
      const side = JSON.parse(readFileSync(p, 'utf-8'));
      // Stand in for compose.py, which copies renderHash into composedHash.
      writeFileSync(p, JSON.stringify({ ...side, composedHash: side.renderHash }, null, 1));

      const after = await invoke(getFiguresH, req());
      expect(after.body.figures[0].effectiveState).toBe('approved');
    });
  });

  it('writes the committed sidecar so the renderer sees the approval', async () => {
    await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'approved' } })
    );
    const p = path.join(booksDir, BOOK, 'figure-text', `${TRANSLATED}.is.json`);
    expect(existsSync(p)).toBe(true);
    expect(JSON.parse(readFileSync(p, 'utf-8')).state).toBe('approved');
  });

  it('records the module the figure was reviewed under', async () => {
    await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'approved' } })
    );
    const row = svc.getDb().prepare('SELECT chapter, module_id FROM figure_review').get();
    expect(row).toEqual({ chapter: 1, module_id: MODULE });
  });

  it('an edit AFTER approval sends the figure back to mt-preview', async () => {
    await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'approved' } })
    );
    await invoke(
      postBlockH,
      req({ params: { basename: TRANSLATED }, body: { blockKey: 'Celsius', isText: 'Celsíus' } })
    );
    const after = await invoke(getFiguresH, req());
    expect(after.body.figures[0].effectiveState).toBe('mt-preview');
  });

  it('rejects a state the CHECK constraint would reject, as a 400 not a 500', async () => {
    const out = await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'ship-it' } })
    );
    expect(out.status).toBe(400);
  });

  it('rejects an unknown flagKind as a 400', async () => {
    const out = await invoke(
      postStateH,
      req({ params: { basename: TRANSLATED }, body: { state: 'flagged', flagKind: 'vibes' } })
    );
    expect(out.status).toBe(400);
  });

  it('refuses to approve a translated figure from another module', async () => {
    // The harm this prevents: a figure_review row carrying THIS route's
    // chapter/module_id for a figure that lives somewhere else.
    const out = await invoke(
      postStateH,
      req({ params: { basename: OFF_MODULE }, body: { state: 'approved' } })
    );
    expect(out.status).toBe(404);
    expect(out.body.error).toContain(`No such figure in ${MODULE}`);
    expect(svc.getDb().prepare('SELECT COUNT(*) c FROM figure_review').get().c).toBe(0);
  });

  it('a figure with no sidecar cannot be approved', async () => {
    const out = await invoke(
      postStateH,
      req({ params: { basename: PLAIN }, body: { state: 'approved' } })
    );
    expect(out.status).toBe(404);
  });
});
