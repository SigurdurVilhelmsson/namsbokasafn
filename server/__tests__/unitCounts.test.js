/**
 * IR-24 (interface design three, build note 6): each unit's card and each of Heim's chapters show the count the unit
 * itself shows, "12/202 bútar afgreiddir": the rows with any edit or an active confirmation, out of the unit's rows.
 *
 * - One function beside getHandledSegmentsByModule gives the count: getUnitCounts. Handled is never above the total,
 *   because an edited row can be gone from the English file.
 * - The total is the number of rows the unit shows; a check over every unit of every book holds the two counters equal.
 * - The unit list and Heim each count in a try of their own: a count that cannot be read leaves the list whole, without
 *   the fields, and one chapter's failure leaves Heim's other chapters.
 *
 * Fixtures are planted in a throwaway database against the real chemistry tree. Expected numbers are computed from the
 * tree, never pinned, and nothing assumes an unopened unit reads 0 outside this database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'unit-counts-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const BOOK = 'efnafraedi-2e';
const EDITOR = { id: 'p-ir24-editor', username: 'ir24.editor@skoli.example', role: 'editor' };

let segmentParser;
let segmentEditorService;
let bookDataLoader;
let server;
let base;
let createToken;

/** The ids of a unit's rows, read from its English file the way the unit reads them. */
function rowIds(chapter, moduleId) {
  const p = segmentParser.getModulePaths(BOOK, chapter, moduleId).enSource;
  return segmentParser.parseSegments(readFileSync(p, 'utf-8')).map((s) => s.segmentId);
}

beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  segmentParser = require('../services/segmentParser');
  segmentEditorService = require('../services/segmentEditorService');
  bookDataLoader = require('../services/bookDataLoader');
  ({ createToken } = require('../services/auth'));
  const { plantAssignment } = require('./helpers/plantAssignment.cjs');

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const addEdit = db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username, created_at)
     VALUES (?, ?, ?, ?, 'a', 'b', ?, 'e1', 'editor@skoli.example', '2026-12-01 08:00:00')`
  );
  const addAcceptance = db.prepare(
    `INSERT INTO segment_acceptances (book, chapter, module_id, segment_id, accepted_content, accepted_by,
       accepted_by_username, status)
     VALUES (?, ?, ?, ?, 'a', 'e1', 'editor@skoli.example', ?)`
  );
  const unit = rowIds(9, 'm68750');
  // One row with two edits (a pending one and a rejected one): one handled row.
  addEdit.run(BOOK, 9, 'm68750', unit[1], 'pending');
  addEdit.run(BOOK, 9, 'm68750', unit[1], 'rejected');
  // One row confirmed: handled.
  addAcceptance.run(BOOK, 9, 'm68750', unit[2], 'active');
  // One row whose confirmation was superseded: not handled.
  addAcceptance.run(BOOK, 9, 'm68750', unit[3], 'superseded');
  // Chapter 9's metadata unit: its one row edited.
  addEdit.run(BOOK, 9, 'chapter-metadata', rowIds(9, 'chapter-metadata')[0], 'approved');
  // Chapter 5's metadata unit: edits on more rows than the unit has, gone from its English file.
  const md5 = rowIds(5, 'chapter-metadata').length;
  for (let i = 0; i <= md5 + 1; i++) {
    addEdit.run(BOOK, 5, 'chapter-metadata', `chapter:gone:ir24-${i}`, 'approved');
  }

  const editorRow = Number(
    db
      .prepare(
        `INSERT INTO users (provider_id, provider_username, display_name, role, is_active)
         VALUES (?, ?, 'IR-24 Editor', 'editor', 1)`
      )
      .run(EDITOR.id, EDITOR.username).lastInsertRowid
  );
  plantAssignment(db, { userId: editorRow, book: BOOK, chapter: 9 });
  plantAssignment(db, { userId: editorRow, book: BOOK, chapter: -1 });
  db.close();

  const express = require('express');
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(cookieParser());
  app.use('/api/segment-editor', require('../routes/segment-editor'));
  app.use('/api/my-work', require('../routes/my-work'));
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

async function get(p, person) {
  const token = createToken({
    id: person.id,
    username: person.username,
    name: person.username,
    role: person.role,
    books: [],
  });
  const r = await fetch(base + p, { headers: { cookie: 'auth_token=' + token } });
  expect(r.status, p).toBe(200);
  return r.json();
}

const ADMIN = { id: 'p-ir24-admin', username: 'ir24.admin@skoli.example', role: 'admin' };

describe('getUnitCounts: the count the unit shows', () => {
  it('counts a row with any edit or an active confirmation, each row once', () => {
    const counts = segmentEditorService.getUnitCounts(BOOK, 9, ['m68750']);
    expect(counts.m68750).toEqual({ handled: 2, total: rowIds(9, 'm68750').length });
  });

  it("keys a unit by its chapter: chapter 9's metadata counts its own row only", () => {
    expect(
      segmentEditorService.getUnitCounts(BOOK, 9, ['chapter-metadata'])['chapter-metadata']
    ).toEqual({
      handled: 1,
      total: rowIds(9, 'chapter-metadata').length,
    });
    // Nothing is planted in chapter 4: chapters 5 and 9 must not count there.
    expect(
      segmentEditorService.getUnitCounts(BOOK, 4, ['chapter-metadata'])['chapter-metadata'].handled
    ).toBe(0);
  });

  it('never counts more rows than the unit has, when edited rows are gone from its English', () => {
    const total = rowIds(5, 'chapter-metadata').length;
    // Control: uncapped, the fixture reads above the total.
    expect(
      segmentEditorService.getHandledSegmentsByModule(BOOK)[5]['chapter-metadata']
    ).toBeGreaterThan(total);
    expect(
      segmentEditorService.getUnitCounts(BOOK, 5, ['chapter-metadata'])['chapter-metadata']
    ).toEqual({
      handled: total,
      total,
    });
  });
});

describe("a unit's total is the number of rows the unit shows", () => {
  it('for every unit of every book with an English tree', () => {
    const booksDir = segmentParser.BOOKS_DIR;
    const books = readdirSync(booksDir).filter((b) =>
      existsSync(path.join(booksDir, b, '02-for-mt'))
    );
    const differ = [];
    let units = 0;
    for (const book of books) {
      for (const ch of segmentParser.listChapters(book)) {
        for (const { moduleId } of segmentParser.listChapterModules(book, ch)) {
          const p = segmentParser.getModulePaths(book, ch, moduleId).enSource;
          if (!existsSync(p)) continue;
          units++;
          const shown = segmentParser.parseSegments(readFileSync(p, 'utf-8')).length;
          const counted = segmentParser.countModuleSegments(book, ch, moduleId);
          if (shown !== counted)
            differ.push(`${book} ${ch} ${moduleId}: ${shown} shown, ${counted} counted`);
        }
      }
    }
    expect(units).toBeGreaterThan(100);
    expect(differ).toEqual([]);
  });
});

describe('the unit list sends each card its count', () => {
  it('sends handled and total for every unit, as getUnitCounts gives them', async () => {
    const { modules } = await get(`/api/segment-editor/${BOOK}/9`, ADMIN);
    const counts = segmentEditorService.getUnitCounts(
      BOOK,
      9,
      modules.map((m) => m.moduleId)
    );
    expect(modules.length).toBeGreaterThan(1);
    for (const m of modules) {
      expect([m.moduleId, m.handled, m.total]).toEqual([
        m.moduleId,
        counts[m.moduleId].handled,
        counts[m.moduleId].total,
      ]);
    }
    expect(modules.find((m) => m.moduleId === 'm68750').handled).toBe(2);
  });

  it('a count that cannot be read leaves the list whole, without the two fields', async () => {
    const real = segmentEditorService.getUnitCounts;
    segmentEditorService.getUnitCounts = () => {
      throw new Error('ir24 test: no count');
    };
    try {
      const { modules } = await get(`/api/segment-editor/${BOOK}/9`, ADMIN);
      expect(modules.length).toBe(segmentParser.listChapterModules(BOOK, 9).length);
      for (const m of modules) {
        expect(Object.hasOwn(m, 'handled'), m.moduleId).toBe(false);
        expect(Object.hasOwn(m, 'total'), m.moduleId).toBe(false);
      }
    } finally {
      segmentEditorService.getUnitCounts = real;
    }
  });
});

describe("Heim's chapters: each with its title and its count", () => {
  const chapterCounts = (chapter) => {
    const ids = segmentParser.listChapterModules(BOOK, chapter).map((m) => m.moduleId);
    const counts = segmentEditorService.getUnitCounts(BOOK, chapter, ids);
    return Object.values(counts).reduce(
      (a, c) => ({ handled: a.handled + c.handled, total: a.total + c.total }),
      { handled: 0, total: 0 }
    );
  };
  const titleOf = (chapter) => {
    const [c] = bookDataLoader.enrichChapters(BOOK, [chapter]);
    return c.titleIs || c.title;
  };

  it("sums the chapter's units, and carries the chapter's title as the chapter box shows it", async () => {
    const { assignedChapters } = await get('/api/my-work/today', EDITOR);
    const nine = assignedChapters.find((c) => c.chapter === 9);
    expect(nine).toMatchObject({ title: titleOf(9), ...chapterCounts(9) });
    expect(nine.handled).toBeGreaterThan(0);
    const app = assignedChapters.find((c) => c.chapter === -1);
    expect(app).toMatchObject({ title: titleOf(-1), ...chapterCounts(-1) });
  });

  it("agrees with Framvinda's chapter numbers where no row is gone", async () => {
    const { assignedChapters } = await get('/api/my-work/today', EDITOR);
    const nine = assignedChapters.find((c) => c.chapter === 9);
    const progress = segmentEditorService.getEditorialProgress(BOOK).chapters[9];
    expect([nine.handled, nine.total]).toEqual([progress.handledSegments, progress.totalSegments]);
  });

  it("one chapter's count that cannot be read leaves the other chapters, and that chapter's link", async () => {
    const real = segmentEditorService.getUnitCounts;
    segmentEditorService.getUnitCounts = (book, chapter, ...rest) => {
      if (chapter === -1) throw new Error('ir24 test: no count for the appendices');
      return real(book, chapter, ...rest);
    };
    try {
      const { assignedChapters } = await get('/api/my-work/today', EDITOR);
      expect(assignedChapters.map((c) => c.chapter).sort()).toEqual([-1, 9]);
      expect(assignedChapters.find((c) => c.chapter === 9)).toMatchObject(chapterCounts(9));
      const app = assignedChapters.find((c) => c.chapter === -1);
      expect(app.editorUrl).toBe(`/editor?book=${BOOK}&chapter=-1`);
      expect(app.title).toBe(titleOf(-1));
      expect(Object.hasOwn(app, 'handled')).toBe(false);
      expect(Object.hasOwn(app, 'total')).toBe(false);
    } finally {
      segmentEditorService.getUnitCounts = real;
    }
  });

  it('a title that cannot be read leaves the count and the link', async () => {
    const real = bookDataLoader.enrichChapters;
    bookDataLoader.enrichChapters = () => {
      throw new Error('ir24 test: no title');
    };
    try {
      const { assignedChapters } = await get('/api/my-work/today', EDITOR);
      const nine = assignedChapters.find((c) => c.chapter === 9);
      expect(nine).toMatchObject(chapterCounts(9));
      expect(Object.hasOwn(nine, 'title')).toBe(false);
    } finally {
      bookDataLoader.enrichChapters = real;
    }
  });
});
