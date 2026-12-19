/**
 * POST /:book/:chapter/:moduleId/propagate places each target, mints its served version from the
 * text the server loaded for it, and refuses organic (G1.1; spec §5.6 Propagation targets, §5.7;
 * T16's target rows, T5's skip and T18's propagation half; plan Task 16, decision 13).
 *
 * Drives the real GET and POST handlers on a real migrated database (SESSIONS_DB_PATH in a temp
 * dir, so the foreign key from segment_edits.served_version_id is live) over synthetic modules
 * under a temp books root. findOccurrences scans the whole book, so the temp root holds only the
 * modules each case names, and nothing under books/ is read or written.
 *
 * The refusal compares the edit table and the served-version id list before and after, by value,
 * and carries a control that propagates, so a route refusing everything fails.
 *
 * PR1 review C3: the SOURCE is placed too, by both the write and its preview, so a duplicated source
 * id is refused (spec §5.7; index Review Focus 4) instead of propagating the copy the client shows
 * onto the occurrences of the other copy's English.
 */
import { mkdtempSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: resolveDbPath()/JWT config load at import.
const work = mkdtempSync(path.join(tmpdir(), 'served-propagation-'));
const dbPath = path.join(work, 'sessions.db');
process.env.SESSIONS_DB_PATH = dbPath;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const Database = require('better-sqlite3');
const { writeModule, handlerFor, invoke, invokeChain, EDITOR } = require('./helpers/servedFixture');
const { plantAssignment } = require('./helpers/plantAssignment.cjs');

const CHEM = 'efnafraedi-2e';
const ORGANIC = 'lifraen-efnafraedi';
const EN = 'Recurring.';
const SOURCE = 'm96001:para:s';
const T = 'm96002:para:t';
const U = 'm96003:para:u';
// C3: a duplicated source id whose two English copies differ, and a plain id in the same module.
const DUP = 'm96101:para:d';
const PLAIN = 'm96101:para:c';
const LAYERLESS = 'm96103:para:n';
const NARROW = Object.freeze({ id: 'u-ed2', username: 'editor2', role: 'editor', books: [] });
// Design two, IR-16: head editors of chemistry, propagating. HEAD_ONE holds chapter 1 (the source's), HEAD_NONE holds no
// chapter, HEAD_BOTH holds 1 and 2. ADMIN holds nothing and reaches every chapter.
const head = (id) => Object.freeze({ id, username: id, role: 'head-editor', books: [CHEM] });
const HEAD_ONE = head('u-he1');
const HEAD_NONE = head('u-he0');
const HEAD_BOTH = head('u-he2');
const ADMIN = Object.freeze({ id: 'u-adm', username: 'admin1', role: 'admin', books: [] });

let root;
let realBooksDir;
let segmentParser;
let segmentEditor;
let REFUSAL_MESSAGES;
let get;
let propagate;
let preview;
let db;

/** The same three-module shape in a book: a source, a plain target and a duplicated target. */
function writeBook(book, prefix) {
  writeModule(root, {
    book,
    chapterDir: 'ch01',
    moduleId: `${prefix}1`,
    en: [[`${prefix}1:para:s`, EN]],
    mt: [[`${prefix}1:para:s`, 'Endurtekið.']],
  });
  writeModule(root, {
    book,
    chapterDir: 'ch02',
    moduleId: `${prefix}2`,
    en: [
      [`${prefix}2:para:x`, 'Something else.'],
      [`${prefix}2:para:t`, EN],
    ],
    mt: [
      [`${prefix}2:para:x`, 'Eitthvað annað.'],
      [`${prefix}2:para:t`, 'Endurtekning í markeiningu.'],
    ],
  });
  writeModule(root, {
    book,
    chapterDir: 'ch02',
    moduleId: `${prefix}3`,
    en: [
      [`${prefix}3:para:u`, EN],
      [`${prefix}3:para:u`, EN],
    ],
    mt: [
      [`${prefix}3:para:u`, 'IS u1'],
      [`${prefix}3:para:u`, 'IS u2'],
    ],
  });
}

/**
 * C3's modules: the duplicated source (copy 1 'First sentence.', copy 2 'Second sentence.'), a
 * target module holding each copy's English and the plain id's, and a source module with no
 * Icelandic layer whose English also occurs in the target. None of them is 'Recurring.', so the
 * cases above see none of them.
 */
function writeSourcePlacement() {
  writeModule(root, {
    book: CHEM,
    chapterDir: 'ch01',
    moduleId: 'm96101',
    en: [
      [DUP, 'First sentence.'],
      [DUP, 'Second sentence.'],
      [PLAIN, 'Plain sentence.'],
    ],
    mt: [
      [DUP, 'Fyrsta setning.'],
      [DUP, 'Önnur setning.'],
      [PLAIN, 'Venjuleg setning.'],
    ],
  });
  writeModule(root, {
    book: CHEM,
    chapterDir: 'ch02',
    moduleId: 'm96102',
    en: [
      ['m96102:para:t', 'First sentence.'],
      ['m96102:para:v', 'Second sentence.'],
      ['m96102:para:w', 'Plain sentence.'],
      ['m96102:para:n', 'Layerless sentence.'],
    ],
    mt: [
      ['m96102:para:t', 'MT t'],
      ['m96102:para:v', 'MT v'],
      ['m96102:para:w', 'MT w'],
      ['m96102:para:n', 'MT n'],
    ],
  });
  writeModule(root, {
    book: CHEM,
    chapterDir: 'ch01',
    moduleId: 'm96103',
    en: [[LAYERLESS, 'Layerless sentence.']], // EN only: no Icelandic layer
  });
}

beforeAll(() => {
  const { runAllMigrations } = require('../services/migrationRunner');
  runAllMigrations();
  segmentParser = require('../services/segmentParser');
  segmentEditor = require('../services/segmentEditorService');
  ({ REFUSAL_MESSAGES } = require('../services/servedEdit'));
  realBooksDir = segmentParser.BOOKS_DIR;
  root = path.join(work, 'books');
  mkdirSync(root, { recursive: true });
  segmentParser._setTestBooksDir(root);
  segmentEditor._setTestBooksDir(root);
  writeBook(CHEM, 'm9600');
  writeBook(ORGANIC, 'm9601');
  writeSourcePlacement();
  const router = require('../routes/segment-editor');
  get = handlerFor(router, 'get', '/:book/:chapter/:moduleId');
  propagate = handlerFor(router, 'post', '/:book/:chapter/:moduleId/propagate');
  preview = handlerFor(router, 'get', '/:book/:chapter/:moduleId/propagation-preview');
  db = new Database(dbPath);
  // G1.13 (spec §6.2): chemistry is assignment-enforced. EDITOR holds chapters 1 and 2, the
  // chapters the fixtures' modules sit in; NARROW holds only chapter 1.
  const addEditor = (providerId, role = 'editor') =>
    Number(
      db
        .prepare(
          'INSERT INTO users (display_name, role, provider_id, provider_username) VALUES (?, ?, ?, ?)'
        )
        .run(providerId, role, providerId, providerId).lastInsertRowid
    );
  const wide = addEditor(EDITOR.id);
  const narrow = addEditor(NARROW.id);
  for (const chapter of [1, 2]) plantAssignment(db, { userId: wide, book: CHEM, chapter });
  plantAssignment(db, { userId: narrow, book: CHEM, chapter: 1 });
  // IR-16's head editors (G1.13 amendment 9: in a study book a head editor holds a row for the chapters they own).
  const headOne = addEditor(HEAD_ONE.id, 'head-editor');
  addEditor(HEAD_NONE.id, 'head-editor');
  const headBoth = addEditor(HEAD_BOTH.id, 'head-editor');
  plantAssignment(db, { userId: headOne, book: CHEM, chapter: 1 });
  for (const chapter of [1, 2]) plantAssignment(db, { userId: headBoth, book: CHEM, chapter });
  addEditor(ADMIN.id, 'admin');
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  segmentEditor._setTestBooksDir(realBooksDir);
  db.close();
  rmSync(work, { recursive: true, force: true });
});

// One database for the file; each case starts with no edit rows. Served versions are left alone (a
// live foreign key references them), and the refusal compares version id sets before and after.
beforeEach(() => {
  db.exec('DELETE FROM segment_acceptances; DELETE FROM segment_edits;');
});

function post(body, { book = CHEM, chapterNum = 1, moduleId = 'm96001', user = EDITOR } = {}) {
  return invoke(propagate, {
    params: { book, chapter: String(chapterNum), moduleId },
    chapterNum,
    user,
    body,
  });
}

function previewOf(segmentId, { book = CHEM, chapterNum = 1, moduleId, user = EDITOR } = {}) {
  return invoke(preview, {
    params: { book, chapter: String(chapterNum), moduleId },
    chapterNum,
    user,
    query: { segmentId },
  });
}

function serve(book, chapterNum, moduleId, user = EDITOR) {
  return invoke(get, { params: { book, chapter: String(chapterNum), moduleId }, chapterNum, user });
}

const editRows = () => db.prepare('SELECT * FROM segment_edits ORDER BY id').all();
const versionIds = () =>
  db
    .prepare('SELECT id FROM served_text_versions ORDER BY id')
    .all()
    .map((r) => r.id);
const snapshot = () => ({ edits: editRows(), versions: versionIds() });
const versionById = (id) => db.prepare('SELECT * FROM served_text_versions WHERE id = ?').get(id);

describe('POST /propagate (spec §5.6 Propagation targets, §5.7, §11)', () => {
  it('T18: an organic propagation answers 409 BOOK_NOT_MINTED and writes nothing', async () => {
    const before = snapshot();
    const r = await post(
      { segmentId: 'm96011:para:s', editedContent: 'Nýtt.' },
      { book: ORGANIC, moduleId: 'm96011' }
    );
    expect(r.status).toBe(409);
    expect(r.body).toEqual({
      error: 'BOOK_NOT_MINTED',
      message: REFUSAL_MESSAGES.BOOK_NOT_MINTED,
    });
    expect(snapshot()).toEqual(before);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM served_text_versions WHERE book = ?').get(ORGANIC).n
    ).toBe(0);

    // Control, in the same test: the same request on the chemistry copy of the same modules writes.
    const ok = await post({ segmentId: SOURCE, editedContent: 'Nýtt.' });
    expect(ok.status).toBe(200);
    expect(ok.body.created.length).toBeGreaterThan(0);
    expect(editRows().length).toBeGreaterThan(0);
  });

  it('a duplicated target in the book is listed as skipped, with its occurrence; a plain target is created from its own loaded text', async () => {
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti ritstjórans.' });
    expect(r.status).toBe(200);
    expect(r.body.skipped.filter((s) => s.reason === 'duplicate-id')).toEqual([
      { moduleId: 'm96003', segmentId: U, reason: 'duplicate-id', occurrence: 0 },
      { moduleId: 'm96003', segmentId: U, reason: 'duplicate-id', occurrence: 1 },
    ]);
    expect(r.body.created).toEqual([{ moduleId: 'm96002', segmentId: T }]);
    // G1.2: the service's research keys never reach the response.
    expect(Object.keys(r.body).sort()).toEqual(['created', 'skipped', 'unit']);
    expect(r.body.unit, 'unit was built, not just keyed').toBeDefined();
    for (const c of r.body.created) {
      expect(c).not.toHaveProperty('before');
      expect(c).not.toHaveProperty('editId');
    }

    const rows = editRows();
    expect(rows.filter((row) => row.module_id === 'm96003')).toEqual([]);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM served_text_versions WHERE module_id = ?').get('m96003')
        .n
    ).toBe(0);

    const [row] = rows.filter((x) => x.module_id === 'm96002');
    expect(row).toMatchObject({
      chapter: 2,
      segment_id: T,
      edited_content: 'Texti ritstjórans.',
      origin: 'propagation',
      occurrence: 0,
      displayed_edit_id: null,
      displayed_edit_sha256: null,
    });

    // The base is what the server serves for that target: its own loaded text, not the client's.
    const page = await serve(CHEM, 2, 'm96002');
    expect(page.status).toBe(200);
    const served = page.body.segments.find((s) => s.segmentId === T);
    expect(row.original_content).toBe(served.is);
    const version = versionById(row.served_version_id);
    expect(version).toMatchObject({
      book: CHEM,
      chapter: 2,
      module_id: 'm96002',
      segment_id: T,
      occurrence: 0,
      en_text: EN,
      is_text: served.is,
      is_sha256: served.baseSha256,
      layer: 'fable',
    });
    // The serve found the version propagation minted: one version for that target, not two.
    expect(
      db
        .prepare('SELECT id FROM served_text_versions WHERE module_id = ? AND segment_id = ?')
        .all('m96002', T)
        .map((v) => v.id)
    ).toEqual([row.served_version_id]);
  });
});

describe('POST /propagate and its preview place the SOURCE (PR1 review C3; spec §5.7)', () => {
  const REFUSED = (code) => ({ error: code, message: REFUSAL_MESSAGES[code] });

  it('a duplicated source id is refused 409 DUPLICATE_ID and writes nothing; a plain id in the same module propagates', async () => {
    // What the client posts when nothing was typed: the row's served Icelandic, which for both rows
    // of a duplicated id is the FIRST copy's (the loader pairs the first Icelandic copy, G1.12),
    // beside the first row's (the first copy's) English. The refusal does not depend on which copy:
    // the id is duplicated, so which one was edited is unknowable (R4).
    const page = await serve(CHEM, 1, 'm96101');
    expect(page.status).toBe(200);
    const servedIs = page.body.segments.find((s) => s.segmentId === DUP).is;
    expect(servedIs).toBe('Fyrsta setning.');

    const before = snapshot();
    const r = await post({ segmentId: DUP, editedContent: servedIs }, { moduleId: 'm96101' });
    expect(r.status).toBe(409);
    expect(r.body).toEqual(REFUSED('DUPLICATE_ID'));
    expect(snapshot()).toEqual(before);
    // Neither copy's English occurrences got the other copy's Icelandic.
    expect(editRows().filter((row) => row.module_id === 'm96102')).toEqual([]);

    // Control, same module: the plain id is placed and propagates onto its one occurrence.
    const ok = await post(
      { segmentId: PLAIN, editedContent: 'Ný setning.' },
      { moduleId: 'm96101' }
    );
    expect(ok.status).toBe(200);
    expect(ok.body.created).toEqual([{ moduleId: 'm96102', segmentId: 'm96102:para:w' }]);
    expect(editRows().map((row) => [row.segment_id, row.edited_content])).toEqual([
      ['m96102:para:w', 'Ný setning.'],
    ]);
  });

  it('the preview refuses the same id, so the client is not offered a propagation the write refuses', async () => {
    const r = await previewOf(DUP, { moduleId: 'm96101' });
    expect(r.status).toBe(409);
    expect(r.body).toEqual(REFUSED('DUPLICATE_ID'));

    // Control: the plain id's preview lists its occurrence as eligible.
    const ok = await previewOf(PLAIN, { moduleId: 'm96101' });
    expect(ok.status).toBe(200);
    expect(ok.body.enNorm).toBe('plain sentence.');
    expect(ok.body.eligible.map((e) => [e.moduleId, e.segmentId])).toEqual([
      ['m96102', 'm96102:para:w'],
    ]);
  });

  it("a layerless source is 409 NO_LAYER on both, an organic preview 409 BOOK_NOT_MINTED, an unknown id today's 404; nothing is written", async () => {
    const before = snapshot();

    const write = await post(
      { segmentId: LAYERLESS, editedContent: 'Texti.' },
      { moduleId: 'm96103' }
    );
    expect(write.status).toBe(409);
    expect(write.body).toEqual(REFUSED('NO_LAYER'));
    const pv = await previewOf(LAYERLESS, { moduleId: 'm96103' });
    expect(pv.status).toBe(409);
    expect(pv.body).toEqual(REFUSED('NO_LAYER'));

    const organic = await previewOf('m96011:para:s', { book: ORGANIC, moduleId: 'm96011' });
    expect(organic.status).toBe(409);
    expect(organic.body).toEqual(REFUSED('BOOK_NOT_MINTED'));

    const unknownWrite = await post(
      { segmentId: 'm96101:para:nope', editedContent: 'Texti.' },
      { moduleId: 'm96101' }
    );
    const unknownPreview = await previewOf('m96101:para:nope', { moduleId: 'm96101' });
    for (const r of [unknownWrite, unknownPreview]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: 'segment not found' });
    }

    expect(snapshot()).toEqual(before);
  });
});

describe('propagation checks each target chapter (G1.13, spec §6.3; T6)', () => {
  it('an editor holding only the source chapter: the other chapter is not-your-chapter on the preview and the apply, and nothing is written for it', async () => {
    const p = await previewOf(SOURCE, { moduleId: 'm96001', user: NARROW });
    expect(p.status).toBe(200);
    expect(p.body.eligible).toEqual([]);
    const notYours = p.body.skipped.filter((x) => x.reason === 'not-your-chapter');
    expect(notYours.map((x) => [x.moduleId, x.chapter])).toEqual([
      ['m96002', 2],
      ['m96003', 2], // the duplicated target's two copies
      ['m96003', 2],
    ]);

    const before = snapshot();
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti.' }, { user: NARROW });
    expect(r.status).toBe(200);
    expect(r.body.created).toEqual([]);
    expect(
      r.body.skipped.filter((x) => x.reason === 'not-your-chapter').map((x) => x.moduleId)
    ).toEqual(['m96002', 'm96003', 'm96003']);
    expect(snapshot()).toEqual(before);

    // Control: the editor holding both chapters writes the same target.
    const ok = await post({ segmentId: SOURCE, editedContent: 'Texti.' });
    expect(ok.body.created).toEqual([{ moduleId: 'm96002', segmentId: T }]);
    expect(editRows().filter((row) => row.module_id === 'm96002')).toHaveLength(1);
  });
});

// Design two, IR-16 (row 2; approved by [USER] 2026-12-18, question 7): "Beita víðar" writes only in chapters the caller
// holds, head editors included, and a chapter nobody holds is closed too. This reverses G1.13 §6.3's head-editor reach
// (that design's dated amendment 11). The source is in chapter 1, its plain target in chapter 2 (m96002) and its
// duplicated target in chapter 2 too (m96003).
describe('a head editor propagates only into chapters they hold (design two, IR-16)', () => {
  const notYours = (body) =>
    body.skipped.filter((x) => x.reason === 'not-your-chapter').map((x) => [x.moduleId, x.chapter]);

  it('a head editor holding only the source chapter: chapter 2 is not-your-chapter on the preview and the apply, and nothing is written', async () => {
    const p = await previewOf(SOURCE, { moduleId: 'm96001', user: HEAD_ONE });
    expect(p.status).toBe(200);
    expect(p.body.eligible).toEqual([]);
    expect(notYours(p.body)).toEqual([
      ['m96002', 2],
      ['m96003', 2],
      ['m96003', 2],
    ]);

    const before = snapshot();
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti.' }, { user: HEAD_ONE });
    expect(r.status).toBe(200);
    expect(r.body.created).toEqual([]);
    expect(notYours(r.body)).toEqual([
      ['m96002', 2],
      ['m96003', 2],
      ['m96003', 2],
    ]);
    expect(snapshot()).toEqual(before);
  });

  it('a head editor holding no chapter gets nothing from the button, preview or apply', async () => {
    const p = await previewOf(SOURCE, { moduleId: 'm96001', user: HEAD_NONE });
    expect(p.status).toBe(200);
    expect(p.body.eligible).toEqual([]);
    expect(notYours(p.body).map(([m]) => m)).toEqual(['m96002', 'm96003', 'm96003']);

    const before = snapshot();
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti.' }, { user: HEAD_NONE });
    expect(r.status).toBe(200);
    expect(r.body.created).toEqual([]);
    expect(snapshot()).toEqual(before);
  });

  it('control: a head editor holding chapter 2 writes the target there', async () => {
    const p = await previewOf(SOURCE, { moduleId: 'm96001', user: HEAD_BOTH });
    expect(p.body.eligible.map((e) => [e.moduleId, e.chapter])).toEqual([['m96002', 2]]);
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti.' }, { user: HEAD_BOTH });
    expect(r.body.created).toEqual([{ moduleId: 'm96002', segmentId: T }]);
    expect(editRows().filter((row) => row.module_id === 'm96002')).toHaveLength(1);
  });

  it('control: an admin who holds no chapter still reaches chapter 2', async () => {
    const p = await previewOf(SOURCE, { moduleId: 'm96001', user: ADMIN });
    expect(p.body.eligible.map((e) => [e.moduleId, e.chapter])).toEqual([['m96002', 2]]);
    const r = await post({ segmentId: SOURCE, editedContent: 'Texti.' }, { user: ADMIN });
    expect(r.body.created).toEqual([{ moduleId: 'm96002', segmentId: T }]);
  });
});

// G1.13 (spec §6.3): when a target chapter cannot be checked, propagation answers 503, as
// requireBookAccess does when assignments cannot be evaluated, and writes nothing.
describe('propagation answers 503 when a target chapter cannot be checked (G1.13, spec §6.3)', () => {
  const UNAVAILABLE = {
    error: 'Assignment enforcement unavailable',
    message:
      'Chapter assignments cannot be verified right now. Access is blocked until this is resolved.',
  };

  // The assignment table renamed, and named back in `finally`. The rename is committed because the
  // handler reads through userService's own connection, which could not see an open transaction on
  // this one. Chemistry is a study book, always enforced (spec §6.2), so hasChapterAccess throws
  // ASSIGNMENT_TABLE_UNAVAILABLE and canWriteChapter passes it on.
  async function withoutAssignmentTable(fn) {
    db.exec('ALTER TABLE user_chapter_assignments RENAME TO user_chapter_assignments_hidden');
    try {
      return await fn();
    } finally {
      db.exec('ALTER TABLE user_chapter_assignments_hidden RENAME TO user_chapter_assignments');
    }
  }

  afterEach(() => vi.restoreAllMocks());

  // These two drive the handlers alone, as the rest of this file does, so requireBookAccess (the
  // source chapter's check on /propagate, whose 503 body is the same) does not run: the per-target
  // check is what answers.
  it('the preview answers 503', async () => {
    const r = await withoutAssignmentTable(() => previewOf(SOURCE, { moduleId: 'm96001' }));
    expect([r.status, r.body]).toEqual([503, UNAVAILABLE]);
  });

  // IR-16: a head editor is now checked against the assignment table too, so they get the same 503. Before IR-16 the
  // head editor of the book never reached the table on this path.
  it('a head editor of the book: the preview answers 503 too', async () => {
    const r = await withoutAssignmentTable(() =>
      previewOf(SOURCE, { moduleId: 'm96001', user: HEAD_BOTH })
    );
    expect([r.status, r.body]).toEqual([503, UNAVAILABLE]);
  });

  it('the apply answers 503 and writes nothing', async () => {
    const before = snapshot();
    const r = await withoutAssignmentTable(() =>
      post({ segmentId: SOURCE, editedContent: 'Texti.' })
    );
    expect([r.status, r.body]).toEqual([503, UNAVAILABLE]);
    expect(snapshot()).toEqual(before);
  });

  // The whole chain: requireBookAccess checks the source chapter (1, which EDITOR holds) for real
  // and passes; only the target chapter's check (2) fails. So the 503 can only be the route's own
  // mapping of the per-target throw.
  it('the apply through its whole chain: the source chapter allowed, the target chapter unverifiable, answers 503 and writes nothing', async () => {
    const userService = require('../services/userService');
    const real = userService.canPropagateInto;
    const asked = [];
    vi.spyOn(userService, 'canPropagateInto').mockImplementation((args) => {
      asked.push(args.chapter);
      if (args.chapter === 2) {
        throw Object.assign(new Error('assignments unavailable'), {
          code: 'ASSIGNMENT_TABLE_UNAVAILABLE',
        });
      }
      return real(args);
    });
    const auth = require('../services/auth');
    const before = snapshot();
    const r = await invokeChain(
      require('../routes/segment-editor'),
      'post',
      '/:book/:chapter/:moduleId/propagate',
      {
        params: { book: CHEM, chapter: '1', moduleId: 'm96001' },
        headers: {
          authorization: `Bearer ${auth.createToken({ ...EDITOR, name: EDITOR.username, avatar: '' })}`,
        },
        cookies: {},
        query: {},
        body: { segmentId: SOURCE, editedContent: 'Texti.' },
      }
    );
    expect([r.status, r.body]).toEqual([503, UNAVAILABLE]);
    expect(asked).toEqual([2]); // the route asked for the target chapter, and only for it
    expect(snapshot()).toEqual(before);
  });
});
