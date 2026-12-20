/**
 * IR-28, the numbers (interface design three, build note 5). Framvinda counts what the unit's own badge and progress
 * bar count:
 * - reviewed: a row with an approved edit or an active confirmation, each row once ("Samþ.", the bars, the
 *   percentages). A unit's `segmentsApproved` used to count approved edit RECORDS, so a confirmed-only unit read 0 and
 *   two approved edits on one row read 2;
 * - handled: a row with any edit or an active confirmation (`segmentsHandled`, "Yfirfarnir"), as `handledCounts()` in
 *   segment-editor.js counts the unit's bar; "í vinnslu" is handled less reviewed;
 * - a percentage reaches 100 only when every row is done: the server's decimal stops at 99.9.
 *
 * Today's value is in brackets beside each expectation that changes.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'framvinda-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const BOOK = 'synthetic-framvinda-book';

/** The units: chapter directory → unit → rows. */
const UNITS = {
  ch01: { mA: 3, mB: 2, mC: 70 },
  ch02: { mP: 2000 },
  ch03: { mD: 1 },
  appendices: { mX: 2 },
};

const sid = (moduleId, i) => `${moduleId}:para:fs-id${String(i).padStart(4, '0')}`;

let service;
let progressHandler;
let segmentParser;
let realBooksDir;
let body;

function invoke(h, req) {
  let resolveResult;
  const done = new Promise((resolve) => {
    resolveResult = resolve;
  });
  const res = {
    statusCode: 200,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      resolveResult({ status: this.statusCode, body: b });
    },
  };
  return Promise.resolve(h(req, res)).then(() => done);
}

beforeAll(async () => {
  const { runAllMigrations } = require('../services/migrationRunner');
  runAllMigrations();

  segmentParser = require('../services/segmentParser');
  realBooksDir = segmentParser.BOOKS_DIR;
  const booksDir = path.join(work, 'books');
  for (const [dir, units] of Object.entries(UNITS)) {
    const chDir = path.join(booksDir, BOOK, '02-for-mt', dir);
    mkdirSync(chDir, { recursive: true });
    for (const [moduleId, rows] of Object.entries(units)) {
      let text = '';
      for (let i = 1; i <= rows; i++) text += `<!-- SEG:${sid(moduleId, i)} -->\nRow ${i}.\n\n`;
      writeFileSync(path.join(chDir, `${moduleId}-segments.en.md`), text);
    }
  }
  segmentParser._setTestBooksDir(booksDir);

  const { VALID_BOOKS } = require('../config');
  VALID_BOOKS.push(BOOK);

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const edit = db.prepare(
    `INSERT INTO segment_edits
       (book, chapter, module_id, segment_id, original_content, edited_content, status, editor_id, editor_username)
     VALUES (?, ?, ?, ?, 'Row.', 'Röð.', ?, ?, ?)`
  );
  const accept = db.prepare(
    `INSERT INTO segment_acceptances
       (book, chapter, module_id, segment_id, accepted_content, accepted_by, accepted_by_username, status)
     VALUES (?, ?, ?, ?, 'Röð.', 'u1', 'editor1', ?)`
  );
  db.transaction(() => {
    // mA (3 rows): two approved edits on row 1, a rejected edit on row 2, a superseded edit on row 3.
    edit.run(BOOK, 1, 'mA', sid('mA', 1), 'approved', 'e1', 'editor1');
    edit.run(BOOK, 1, 'mA', sid('mA', 1), 'approved', 'e2', 'editor2');
    edit.run(BOOK, 1, 'mA', sid('mA', 2), 'rejected', 'e1', 'editor1');
    edit.run(BOOK, 1, 'mA', sid('mA', 3), 'superseded', 'e1', 'editor1');
    // mB (2 rows): both confirmed, no edit.
    accept.run(BOOK, 1, 'mB', sid('mB', 1), 'active');
    accept.run(BOOK, 1, 'mB', sid('mB', 2), 'active');
    // mC (70 rows): ten rows edited and waiting, fifty other rows confirmed, one confirmation superseded.
    for (let i = 1; i <= 10; i++) edit.run(BOOK, 1, 'mC', sid('mC', i), 'pending', 'e1', 'editor1');
    for (let i = 11; i <= 60; i++) accept.run(BOOK, 1, 'mC', sid('mC', i), 'active');
    accept.run(BOOK, 1, 'mC', sid('mC', 61), 'superseded');
    // mP (2000 rows): every row but one confirmed.
    for (let i = 1; i <= 1999; i++) accept.run(BOOK, 2, 'mP', sid('mP', i), 'active');
    // mD (1 row): confirmed, so its chapter is done.
    accept.run(BOOK, 3, 'mD', sid('mD', 1), 'active');
    // mX (appendices, 2 rows): one edit waiting, one approved.
    edit.run(BOOK, -1, 'mX', sid('mX', 1), 'pending', 'e1', 'editor1');
    edit.run(BOOK, -1, 'mX', sid('mX', 2), 'approved', 'e1', 'editor1');
  })();
  db.close();

  service = require('../services/segmentEditorService');
  const router = require('../routes/status');
  const layer = router.stack.find(
    (l) => l.route && l.route.path === '/:book/editorial-progress' && l.route.methods.get
  );
  progressHandler = layer.route.stack[layer.route.stack.length - 1].handle;
  const r = await invoke(progressHandler, { params: { book: BOOK }, query: {} });
  expect(r.status).toBe(200);
  body = r.body;
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  const { VALID_BOOKS } = require('../config');
  const idx = VALID_BOOKS.indexOf(BOOK);
  if (idx !== -1) VALID_BOOKS.splice(idx, 1);
  rmSync(work, { recursive: true, force: true });
});

const chapter = (n) => body.chapters.find((c) => Number(c.chapter) === n);
const unit = (n, moduleId) => chapter(n).moduleDetails.find((m) => m.moduleId === moduleId);

describe('the handled count, beside getReviewedSegmentsByModule', () => {
  it('counts each row with any edit or an active confirmation once, by chapter and unit [no such function]', () => {
    expect(service.getHandledSegmentsByModule(BOOK)).toEqual({
      1: { mA: 3, mB: 2, mC: 60 },
      2: { mP: 1999 },
      3: { mD: 1 },
      [-1]: { mX: 2 },
    });
  });
});

describe("a unit's numbers", () => {
  it('two approved edits on one row count once [2]', () => {
    expect(unit(1, 'mA').segmentsApproved).toBe(1);
  });

  it("a confirmed-only unit's reviewed rows equal its rows, as its badge says [0]", () => {
    expect(unit(1, 'mB').segmentsApproved).toBe(2);
    expect(unit(1, 'mB').status).toBe('complete');
  });

  it('handled counts rejected and superseded edits, as the bar does, and no superseded confirmation [undefined]', () => {
    expect(unit(1, 'mA').segmentsHandled).toBe(3);
    expect(unit(1, 'mC').segmentsHandled).toBe(60);
  });

  it('ten rows edited and fifty other rows confirmed leave ten in progress [NaN]', () => {
    const mC = unit(1, 'mC');
    expect(mC.segmentsApproved).toBe(50);
    expect(mC.segmentsHandled - mC.segmentsApproved).toBe(10);
  });

  it('the appendices count the same way [undefined]', () => {
    expect(unit(-1, 'mX').segmentsApproved).toBe(1);
    expect(unit(-1, 'mX').segmentsHandled).toBe(2);
  });
});

describe('the numbers add up, units to chapter to book', () => {
  for (const field of ['segmentsApproved', 'segmentsHandled']) {
    it(`${field}: each chapter is the sum of its units, the book the sum of its chapters [chapter or book undefined]`, () => {
      let book = 0;
      for (const ch of body.chapters) {
        const sum = ch.moduleDetails.reduce((n, m) => n + m[field], 0);
        expect(ch[field], `chapter ${ch.chapter}`).toBe(sum);
        book += sum;
      }
      expect(body.summary[field]).toBe(book);
    });
  }

  it('handled is never below reviewed, for a unit, a chapter or the book [handled undefined]', () => {
    for (const ch of body.chapters) {
      for (const m of ch.moduleDetails)
        expect(m.segmentsHandled).toBeGreaterThanOrEqual(m.segmentsApproved);
      expect(ch.segmentsHandled).toBeGreaterThanOrEqual(ch.segmentsApproved);
    }
    expect(body.summary.segmentsHandled).toBeGreaterThanOrEqual(body.summary.segmentsApproved);
  });

  it('the book: 2054 reviewed and 2067 handled of 2078 rows [handled undefined]', () => {
    expect(body.summary.segmentsApproved).toBe(2054);
    expect(body.summary.segmentsHandled).toBe(2067);
    expect(body.summary.totalSegments).toBe(2078);
  });
});

describe('a percentage reaches 100 only when every row is done', () => {
  it('1999 of 2000 rows reviewed gives 99.9 [100]', () => {
    expect(chapter(2).percentComplete).toBe(99.9);
    expect(service.getEditorialProgress(BOOK).chapters[2].percentComplete).toBe(99.9);
  });

  it('control: a chapter with every row reviewed gives 100', () => {
    expect(chapter(3).percentComplete).toBe(100);
  });

  it('control: a percentage far from 100 is rounded as before', () => {
    expect(body.summary.percentComplete).toBe(98.8);
  });
});
