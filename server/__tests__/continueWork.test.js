/**
 * §C307 B7, Heim's half: "Halda áfram: Kafli X, N eftir" (GET /api/my-work/today, `continueWork`).
 *
 * It names the chapter of the reader's newest own work that has rows left, among the chapters they hold and may write
 * in, and opens the unit at the row that "Halda áfram við bút N" would offer there (public/js/resume-row.js). Where
 * that unit has no such row, it leads to the chapter's list and opens no unit: opening one is recorded in the study, so
 * the reader chooses it. No own work, nothing left, or anything that cannot be read: no button.
 *
 * Fixtures are planted in a throwaway database against the real chemistry tree, through the real router. Expected rows
 * are computed from the tree, never pinned.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'continue-work-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const CHEM = 'efnafraedi-2e'; // open to editors
const BIO = 'liffraedi-2e'; // closed to editors
const EDITOR = { id: 'p-cont-editor', username: 'cont.editor@skoli.example', role: 'editor' };
const OTHER = 'cont.other@skoli.example';

let db;
let editorRow;
let segmentParser;
let segmentEditorService;
let server;
let base;
let createToken;
let plantAssignment;

const rowIds = (chapter, moduleId) =>
  segmentParser
    .parseSegments(
      readFileSync(segmentParser.getModulePaths(CHEM, chapter, moduleId).enSource, 'utf-8')
    )
    .map((s) => s.segmentId);

function edit(chapter, moduleId, segmentId, at, extra = {}) {
  const e = { book: CHEM, username: EDITOR.username, status: 'pending', origin: null, ...extra };
  db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username, created_at, origin)
     VALUES (?, ?, ?, ?, 'a', 'b', ?, 'e', ?, ?, ?)`
  ).run(e.book, chapter, moduleId, segmentId, e.status, e.username, at, e.origin);
}
function confirm(chapter, moduleId, segmentId, at, username = EDITOR.username) {
  db.prepare(
    `INSERT INTO segment_acceptances (book, chapter, module_id, segment_id, accepted_content, accepted_by,
       accepted_by_username, accepted_at, status) VALUES (?, ?, ?, ?, 'a', 'e', ?, ?, 'active')`
  ).run(CHEM, chapter, moduleId, segmentId, username, at);
}
/** Every row of a unit confirmed by someone else, except these. */
function finish(chapter, moduleId, except = []) {
  for (const id of rowIds(chapter, moduleId)) {
    if (!except.includes(id)) confirm(chapter, moduleId, id, '2026-12-01 07:00:00', OTHER);
  }
}
const unitsOf = (chapter) => segmentParser.listChapterModules(CHEM, chapter).map((m) => m.moduleId);
const leftIn = (chapter) =>
  Object.values(segmentEditorService.getUnitCounts(CHEM, chapter, unitsOf(chapter))).reduce(
    (n, c) => n + c.total - c.handled,
    0
  );
const hold = (chapter, book = CHEM) => plantAssignment(db, { userId: editorRow, book, chapter });

async function today() {
  const token = createToken({ ...EDITOR, name: EDITOR.username, books: [] });
  const res = await fetch(`${base}/api/my-work/today`, {
    headers: { cookie: `auth_token=${token}` },
  });
  expect(res.status).toBe(200);
  return res.json();
}
/** The offer, with its address taken apart. */
async function offer() {
  const { continueWork } = await today();
  if (!continueWork) return continueWork;
  const url = new URL(continueWork.editorUrl, base);
  return {
    chapter: continueWork.chapter,
    left: continueWork.left,
    module: url.searchParams.get('module'),
    segment: url.searchParams.get('segment'),
  };
}

beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  segmentParser = require('../services/segmentParser');
  segmentEditorService = require('../services/segmentEditorService');
  ({ createToken } = require('../services/auth'));
  ({ plantAssignment } = require('./helpers/plantAssignment.cjs'));
  const Database = require('better-sqlite3');
  db = new Database(process.env.SESSIONS_DB_PATH);
  editorRow = Number(
    db
      .prepare(
        `INSERT INTO users (provider_id, provider_username, display_name, role, is_active)
         VALUES (?, ?, 'Cont Editor', 'editor', 1)`
      )
      .run(EDITOR.id, EDITOR.username).lastInsertRowid
  );
  const express = require('express');
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(cookieParser());
  app.use('/api/my-work', require('../routes/my-work'));
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  for (const t of ['segment_edits', 'segment_acceptances', 'user_chapter_assignments']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(work, { recursive: true, force: true });
});

describe('where Heim continues', () => {
  it('names the chapter of the newest own work, its rows left, and the row after that work', async () => {
    hold(5);
    hold(9);
    const five = rowIds(5, 'm68724');
    const nine = rowIds(9, 'm68750');
    edit(5, 'm68724', five[4], '2026-12-02 08:00:00');
    edit(9, 'm68750', nine[2], '2026-12-02 09:00:00');
    edit(9, 'm68750', nine[3], '2026-12-02 07:00:00', { username: OTHER }); // handled, by someone else
    expect(await offer()).toEqual({
      chapter: 9,
      left: leftIn(9),
      module: 'm68750',
      segment: nine[4],
    });
  });

  it('counts a confirmation as work, whatever form its stamp has', async () => {
    hold(5);
    hold(9);
    edit(9, 'm68750', rowIds(9, 'm68750')[2], '2026-12-02 09:00:00');
    const five = rowIds(5, 'm68724');
    confirm(5, 'm68724', five[0], '2026-12-02T10:00:00.000Z');
    expect(await offer()).toMatchObject({ chapter: 5, module: 'm68724', segment: five[1] });
  });

  it('reads the two forms of a stamp as times, not as text', async () => {
    hold(5);
    hold(9);
    // As text, "2026-12-02T08" sorts after "2026-12-02 09".
    confirm(5, 'm68724', rowIds(5, 'm68724')[0], '2026-12-02T08:00:00.000Z');
    edit(9, 'm68750', rowIds(9, 'm68750')[2], '2026-12-02 09:00:00');
    expect(await offer()).toMatchObject({ chapter: 9 });
  });

  it('does not count a confirmation taken back', async () => {
    hold(5);
    hold(9);
    edit(5, 'm68724', rowIds(5, 'm68724')[0], '2026-12-02 08:00:00');
    confirm(9, 'm68750', rowIds(9, 'm68750')[0], '2026-12-02 09:00:00');
    db.prepare("UPDATE segment_acceptances SET status = 'superseded'").run();
    expect(await offer()).toMatchObject({ chapter: 5 });
  });

  it('does not count what "Beita víðar" wrote, or another person’s work', async () => {
    hold(5);
    hold(9);
    const five = rowIds(5, 'm68724');
    edit(5, 'm68724', five[0], '2026-12-02 08:00:00');
    edit(9, 'm68750', rowIds(9, 'm68750')[0], '2026-12-02 09:00:00', { origin: 'propagation' });
    edit(9, 'm68750', rowIds(9, 'm68750')[1], '2026-12-02 10:00:00', { username: OTHER });
    expect(await offer()).toMatchObject({ chapter: 5, module: 'm68724', segment: five[1] });
  });

  it('leads to the chapter’s list, and names no unit, when the unit has no row after the work', async () => {
    hold(9);
    const nine = rowIds(9, 'm68750');
    finish(9, 'm68750', [nine[0], nine.at(-1)]); // one row left, before the work
    edit(9, 'm68750', nine.at(-1), '2026-12-02 09:00:00');
    const got = await offer();
    expect(got).toEqual({ chapter: 9, left: leftIn(9), module: null, segment: null });
    expect(got.left).toBeGreaterThan(1);
  });

  it('passes over a chapter with nothing left', async () => {
    hold(5);
    hold(9);
    for (const m of unitsOf(9)) finish(9, m);
    // One of them is the reader's own, and newer than their work in chapter 5.
    const { changes } = db
      .prepare(
        'UPDATE segment_acceptances SET accepted_by_username = ? WHERE id = (SELECT MAX(id) FROM segment_acceptances)'
      )
      .run(EDITOR.username);
    expect(changes).toBe(1);
    const five = rowIds(5, 'm68724');
    edit(5, 'm68724', five[0], '2026-11-02 08:00:00');
    expect(leftIn(9)).toBe(0); // control
    expect(await offer()).toMatchObject({ chapter: 5, segment: five[1] });
  });
});

describe('when Heim offers nothing', () => {
  it('no own work yet', async () => {
    hold(9);
    const data = await today();
    expect(data.assignedChapters).toHaveLength(1);
    expect(data.continueWork).toBeNull();
  });

  it('the chapter is no longer the reader’s', async () => {
    edit(9, 'm68750', rowIds(9, 'm68750')[0], '2026-12-02 09:00:00');
    expect(await offer()).toBeNull();
    hold(9); // control: held again, it is offered
    expect(await offer()).toMatchObject({ chapter: 9 });
  });

  it('the chapter’s book is closed to editors', async () => {
    hold(3, BIO);
    const [unit] = segmentParser
      .listChapterModules(BIO, 3)
      .filter((m) => /^m\d+$/.test(m.moduleId));
    edit(3, unit.moduleId, `${unit.moduleId}:para:x`, '2026-12-02 09:00:00', { book: BIO });
    const data = await today();
    expect(data.assignedChapters).toHaveLength(1);
    expect(data.assignedChapters[0].total).toBeGreaterThan(0); // control: rows are left there
    expect(data.continueWork).toBeNull();
  });

  it('the reader may no longer write', async () => {
    hold(9);
    edit(9, 'm68750', rowIds(9, 'm68750')[0], '2026-12-02 09:00:00');
    expect((await today()).continueWork).not.toBeNull(); // control
    const setRole = db.prepare('UPDATE users SET role = ? WHERE id = ?');
    setRole.run('viewer', editorRow);
    try {
      const data = await today();
      expect(data.assignedChapters).toHaveLength(1);
      expect(data.continueWork).toBeNull();
    } finally {
      setRole.run('editor', editorRow);
    }
  });

  it('a read that fails: the rest of Heim stands', async () => {
    hold(9);
    edit(9, 'm68750', rowIds(9, 'm68750')[0], '2026-12-02 09:00:00');
    const real = segmentParser.getModulePaths;
    segmentParser.getModulePaths = () => {
      throw new Error('continue test: unreadable');
    };
    try {
      const data = await today();
      expect(data.continueWork).toBeNull();
      expect(data.assignedChapters).toHaveLength(1);
    } finally {
      segmentParser.getModulePaths = real;
    }
  });
});
