/**
 * §C307 A1: the unit's answer says whether the reader may write in this chapter (`mayWrite`), and it says exactly
 * what the unit's write routes would answer. Each case runs the real GET and, beside it, the guards each of the eight
 * write routes carries (the closed-book guard and requireBookAccess, found by their marks on the route), in the order
 * the route runs them. The flag must equal "every guard passes", and also the value written beside the case: agreement
 * alone would pass if the one rule both read were wrong.
 *
 * A case the guards answer 503 (the assignments cannot be read) is still served, read-only.
 */
import { mkdtempSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: resolveDbPath() and the JWT config load at import.
const work = mkdtempSync(path.join(tmpdir(), 'unit-may-write-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';
afterAll(() => rmSync(work, { recursive: true, force: true }));

const Database = require('better-sqlite3');
const { writeModule, handlerFor, invoke } = require('./helpers/servedFixture');
const { plantAssignment } = require('./helpers/plantAssignment.cjs');

const STUDY = 'efnafraedi-2e'; // a study book, open to editors: always assignment-enforced
const CLOSED = 'liffraedi-2e'; // not open to editors; its enforcement is off, so requireBookAccess passes everyone
const UNITS = {
  [`${STUDY}:1`]: { chapterDir: 'ch01', moduleId: 'm95201' },
  [`${STUDY}:0`]: { chapterDir: 'ch00', moduleId: 'm95202' },
  [`${STUDY}:-1`]: { chapterDir: 'appendices', moduleId: 'm95203' },
  [`${CLOSED}:1`]: { chapterDir: 'ch01', moduleId: 'm95204' },
};

// The eight routes requireBookAccess guards (the census in requireRole's tests counts them; this file reads their
// guards from the routes themselves).
const WRITE_ROUTES = [
  '/:book/:chapter/:moduleId/fable-comparison-opened',
  '/:book/:chapter/:moduleId/edit',
  '/:book/:chapter/:moduleId/suggestions/reject',
  '/:book/:chapter/:moduleId/figures/:basename/block',
  '/:book/:chapter/:moduleId/figures/:basename/state',
  '/:book/:chapter/:moduleId/accept',
  '/:book/:chapter/:moduleId/done',
  '/:book/:chapter/:moduleId/propagate',
];

const ADMIN = { id: 'p-admin', username: 'umw-admin', role: 'admin', books: [] };
const HEAD_OWN = {
  id: 'p-head-own',
  username: 'umw-head-own',
  role: 'head-editor',
  books: [STUDY],
};
const HEAD_OTHER = {
  id: 'p-head-other',
  username: 'umw-head-other',
  role: 'head-editor',
  books: [CLOSED],
};
const ASSIGNED_1 = { id: 'p-ed-1', username: 'umw-ed-1', role: 'editor', books: [] };
const ASSIGNED_2 = { id: 'p-ed-2', username: 'umw-ed-2', role: 'editor', books: [] };
const ASSIGNED_APP = { id: 'p-ed-app', username: 'umw-ed-app', role: 'editor', books: [] };
// The E2E head editor's token carries a book that is closed to editors (__e2e-fixture__); this is that case.
const HEAD_CLOSED = {
  id: 'p-head-closed',
  username: 'umw-head-closed',
  role: 'head-editor',
  books: [CLOSED],
};
const NO_ROW = { id: 'p-no-row', username: 'umw-no-row', role: 'editor', books: [] };

// [what, user, book, chapter, may write]
const CASES = [
  ['an admin', ADMIN, STUDY, 1, true],
  ['a head editor of the book, with no users row', HEAD_OWN, STUDY, 1, true],
  ['a head editor of another book, with no users row', HEAD_OTHER, STUDY, 1, false],
  ['an editor assigned this chapter', ASSIGNED_1, STUDY, 1, true],
  ['an editor assigned another chapter', ASSIGNED_2, STUDY, 1, false],
  ['an editor with no users row', NO_ROW, STUDY, 1, false],
  ['an editor assigned the appendices, in them', ASSIGNED_APP, STUDY, -1, true],
  ['an editor assigned chapter 1, in the appendices', ASSIGNED_1, STUDY, -1, false],
  ['an editor assigned chapter 1, in chapter 0', ASSIGNED_1, STUDY, 0, false],
  ['an editor with no users row, in a book closed to editors', NO_ROW, CLOSED, 1, false],
  ['an admin, in a book closed to editors', ADMIN, CLOSED, 1, true],
  ['a head editor of a book closed to editors, in it', HEAD_CLOSED, CLOSED, 1, false],
];

let router;
let get;

beforeAll(() => {
  require('../services/migrationRunner').runAllMigrations();
  const segmentParser = require('../services/segmentParser');
  const segmentEditor = require('../services/segmentEditorService');
  const root = path.join(work, 'books');
  mkdirSync(root, { recursive: true });
  segmentParser._setTestBooksDir(root);
  segmentEditor._setTestBooksDir(root);
  for (const [key, u] of Object.entries(UNITS)) {
    const book = key.split(':')[0];
    writeModule(root, {
      book,
      chapterDir: u.chapterDir,
      moduleId: u.moduleId,
      en: [
        [`${u.moduleId}:para:a`, 'Alpha.'],
        [`${u.moduleId}:para:b`, 'Beta.'],
      ],
      mt: [
        [`${u.moduleId}:para:a`, 'Alfa.'],
        [`${u.moduleId}:para:b`, 'Beta á íslensku.'],
      ],
    });
  }
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const addUser = db.prepare(
    `INSERT INTO users (provider_id, provider_username, display_name, role, created_by)
     VALUES (?, ?, ?, 'editor', 'test')`
  );
  const rowOf = (u) => Number(addUser.run(u.id, u.username, u.username).lastInsertRowid);
  plantAssignment(db, { userId: rowOf(ASSIGNED_1), book: STUDY, chapter: 1 });
  plantAssignment(db, { userId: rowOf(ASSIGNED_2), book: STUDY, chapter: 2 });
  plantAssignment(db, { userId: rowOf(ASSIGNED_APP), book: STUDY, chapter: -1 });
  db.close();
  router = require('../routes/segment-editor');
  get = handlerFor(router, 'get', '/:book/:chapter/:moduleId');
});

afterEach(() => vi.restoreAllMocks());

/** The guards a write route carries, in its order: the ones marked as the closed-book guard or requireBookAccess. */
function guardsOf(routePath) {
  const layer = router.stack.find(
    (l) => l.route && l.route.path === routePath && l.route.methods.post
  );
  return layer.route.stack
    .map((s) => s.handle)
    .filter((h) => h.bookAccessGuard === true || typeof h.editorScopeGuard === 'string');
}

/** 'next' when the guard passes the request on, else its answer's status. */
function runGuard(guard, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json() {
        resolve(this.statusCode);
      },
    };
    try {
      guard(req, res, (err) => (err ? reject(err) : resolve('next')));
    } catch (err) {
      reject(err);
    }
  });
}

const requestFor = (user, book, chapter) => ({
  user,
  params: {
    book,
    chapter: String(chapter),
    moduleId: UNITS[`${book}:${chapter}`].moduleId,
    basename: 'x',
  },
  chapterNum: chapter,
  body: {},
  query: {},
});

/** Whether every guard of the route passes, and each guard's answer, for the report. */
async function writeRouteAnswer(routePath, req) {
  const answers = [];
  for (const g of guardsOf(routePath)) answers.push(await runGuard(g, req));
  return { passes: answers.every((a) => a === 'next'), answers };
}

describe('§C307 A1: every write route carries both guards', () => {
  it.each(WRITE_ROUTES)('%s', (routePath) => {
    const guards = guardsOf(routePath);
    expect(guards.filter((g) => g.bookAccessGuard === true)).toHaveLength(1);
    expect(guards.filter((g) => g.editorScopeGuard === 'param')).toHaveLength(1);
  });
});

describe("§C307 A1: the unit's mayWrite is what its write routes answer", () => {
  it.each(CASES)('%s', async (_what, user, book, chapter, expected) => {
    const req = requestFor(user, book, chapter);
    const { status, body } = await invoke(get, req);
    expect(status).toBe(200);
    expect(body.mayWrite).toBe(expected);
    for (const routePath of WRITE_ROUTES) {
      const { passes } = await writeRouteAnswer(routePath, requestFor(user, book, chapter));
      expect({ routePath, passes }).toEqual({ routePath, passes: expected });
    }
  });

  it('assignments that cannot be read: the guards answer 503, and the unit is served read-only', async () => {
    const userService = require('../services/userService');
    vi.spyOn(userService, 'hasChapterAccess').mockImplementation(() => {
      const err = new Error(
        'Assignment enforcement is enabled but assignments are unavailable (test)'
      );
      err.code = 'ASSIGNMENT_TABLE_UNAVAILABLE';
      throw err;
    });
    const { status, body } = await invoke(get, requestFor(ASSIGNED_1, STUDY, 1));
    expect(status).toBe(200);
    expect(body.mayWrite).toBe(false);
    const { passes, answers } = await writeRouteAnswer(
      WRITE_ROUTES[1],
      requestFor(ASSIGNED_1, STUDY, 1)
    );
    expect(passes).toBe(false);
    expect(answers).toContain(503);
  });

  it('a verdict that throws: the unit is still served, read-only, and the write route fails too', async () => {
    const userService = require('../services/userService');
    vi.spyOn(userService, 'hasChapterAccess').mockImplementation(() => {
      throw new Error('database is locked');
    });
    const { status, body } = await invoke(get, requestFor(ASSIGNED_1, STUDY, 1));
    expect(status).toBe(200);
    expect(body.mayWrite).toBe(false);
    await expect(
      writeRouteAnswer(WRITE_ROUTES[1], requestFor(ASSIGNED_1, STUDY, 1))
    ).rejects.toThrow('database is locked');
  });
});
