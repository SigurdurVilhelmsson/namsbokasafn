// server/__tests__/unitAnswerHolds.test.js
//
// IR-09 (design 2026-12-13, §2 and §7 item 1): the unit's own answer tells the page which roles the pipeline guard
// refuses for the book (`pipelineRefusedFor`) and why its faithful files may not be written (`applyHeld`), so the
// editor hides the panels the server would refuse. Both are settings of the book: no time, nothing about a person.
//
// Drives the real unit GET handler on a temp migrated database over synthetic modules under a temp books root
// (the T17 suite's way, researchBoundary.test.js). The GET writes nothing to books/.
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: resolveDbPath() and the JWT config load at import.
const work = mkdtempSync(path.join(tmpdir(), 'unit-answer-holds-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const { writeModule, handlerFor, invoke } = require('./helpers/servedFixture');
const { rolesRefused, pipelineHold } = require('../lib/heldBookWrites');
const { faithfulWriteHold } = require('../lib/applyHold');

const CHEM = 'efnafraedi-2e';
const FREE = 'liffraedi-2e';
const MODULE = 'm97831';
const HEAD_EDITOR = Object.freeze({
  id: 'u-he',
  username: 'he1',
  role: 'head-editor',
  books: [CHEM],
});
const FREE_HEAD_EDITOR = Object.freeze({ ...HEAD_EDITOR, books: [FREE] });

let segmentParser;
let segmentEditor;
let realBooksDir;
let get;

beforeAll(() => {
  require('../services/migrationRunner').runAllMigrations();
  segmentParser = require('../services/segmentParser');
  segmentEditor = require('../services/segmentEditorService');
  realBooksDir = segmentParser.BOOKS_DIR;
  const root = path.join(work, 'books');
  mkdirSync(root, { recursive: true });
  segmentParser._setTestBooksDir(root);
  segmentEditor._setTestBooksDir(root);
  for (const book of [CHEM, FREE]) {
    writeModule(root, {
      book,
      chapterDir: 'ch01',
      moduleId: MODULE,
      en: [[`${MODULE}:para:a`, 'Alpha.']],
      mt: [[`${MODULE}:para:a`, 'Alfa.']],
    });
  }
  get = handlerFor(require('../routes/segment-editor'), 'get', '/:book/:chapter/:moduleId');
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  segmentEditor._setTestBooksDir(realBooksDir);
  rmSync(work, { recursive: true, force: true });
});

const serve = (book, user) =>
  invoke(get, { params: { book, chapter: '1', moduleId: MODULE }, chapterNum: 1, user });

describe("IR-09: the unit's answer carries the book's holds", () => {
  it('a head editor on chemistry is told the pipeline and the apply hold', async () => {
    const { status, body } = await serve(CHEM, HEAD_EDITOR);
    expect(status).toBe(200);
    expect(body.pipelineRefusedFor).toEqual(['head-editor', 'editor', 'viewer']);
    expect(body.applyHeld).toMatch(/§C203/);
  });

  it('an unheld book carries empty holds', async () => {
    const { status, body } = await serve(FREE, FREE_HEAD_EDITOR);
    expect(status).toBe(200);
    expect(body.pipelineRefusedFor).toEqual([]);
    expect(body.applyHeld).toBe(null);
  });

  it("the holds are the guards' own values", async () => {
    const { body } = await serve(CHEM, HEAD_EDITOR);
    expect(body.pipelineRefusedFor).toEqual(rolesRefused(pipelineHold, CHEM));
    expect(body.applyHeld).toBe(faithfulWriteHold(CHEM));
  });
});
