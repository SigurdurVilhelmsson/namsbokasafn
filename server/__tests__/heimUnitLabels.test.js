/**
 * IR-28, the names, on Heim (interface design three, build note 7; section 6's wordings): Heim's lists name a unit by
 * its label, "9.1 Gasþrýstingur", "Kafli 9, Inngangur", "Viðaukar, Lotukerfið", "Kafli 9, Lýsigögn kafla", where they
 * named it by its id. Heim shows no chapter beside a row, so the label carries it.
 *
 * Each row gets a new `label`; `section` stays the unit's id (the links are built from it). A unit with no title has
 * `label: null`, and the page shows what it showed before. Naming never reorders a list and a failure to name never
 * empties one. Expected labels come from the title reader on the real chemistry tree: no ruled title is pinned here.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'heim-labels-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const express = require('express');
const cookieParser = require('cookie-parser');

const BOOK = 'efnafraedi-2e';
const EDITOR = { id: 'p-ir28-editor', username: 'ir28.editor@skoli.example', role: 'editor' };
const ASKER = { id: 'p-ir28-asker', username: 'ir28.asker@skoli.example', role: 'head-editor' };

let server;
let base;
let createToken;
let readListTitle;
let sectionOf;

beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  ({ createToken } = require('../services/auth'));
  ({ readListTitle } = require('../services/segmentParser'));
  ({ sectionOf } = require('../services/bookDataLoader'));

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const addEdit = db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username, reviewer_id, reviewer_username, reviewer_note, reviewed_at, created_at)
     VALUES (?, ?, ?, ?, 'original', 'texti', ?, ?, ?, ?, ?, 'Athugasemd', ?, '2026-11-20 09:00:00')`
  );
  const returned = (chapter, moduleId, status, reviewedAt) =>
    addEdit.run(
      BOOK,
      chapter,
      moduleId,
      moduleId + ':para:r',
      status,
      EDITOR.id,
      EDITOR.username,
      ASKER.id,
      ASKER.username,
      reviewedAt
    );
  // Newest first on Heim: m68759 before m68748, the reverse of document order, so a sort would show.
  returned(9, 'm68759', 'rejected', '2026-12-02 10:00:00');
  returned(9, 'm68748', 'discuss', '2026-12-01 10:00:00');
  returned(9, 'chapter-metadata', 'rejected', '2026-11-30 10:00:00');
  returned(-1, 'm68859', 'rejected', '2026-11-29 10:00:00');
  returned(9, 'm99999', 'rejected', '2026-11-28 10:00:00');
  // A saved edit waiting for review, for the detailed view.
  addEdit.run(
    BOOK,
    9,
    'm68750',
    'm68750:para:p',
    'pending',
    EDITOR.id,
    EDITOR.username,
    null,
    null,
    null
  );
  // A question the editor has answered: it reaches the asker's Heim (IR-19).
  const asked = Number(
    addEdit.run(
      BOOK,
      9,
      'm68751',
      'm68751:para:q',
      'discuss',
      EDITOR.id,
      EDITOR.username,
      ASKER.id,
      ASKER.username,
      '2026-12-01 08:00:00'
    ).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO segment_discussions (segment_edit_id, user_id, username, comment, created_at)
     VALUES (?, ?, ?, 'Svar', '2026-12-01 09:00:00')`
  ).run(asked, EDITOR.id, EDITOR.username);
  db.close();

  const app = express();
  app.use(cookieParser());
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

async function get(person, p) {
  const token = createToken({
    id: person.id,
    username: person.username,
    name: person.username,
    role: person.role,
    books: [],
  });
  const res = await fetch(base + p, { headers: { cookie: 'auth_token=' + token } });
  expect(res.status).toBe(200);
  return res.json();
}

const expected = () => ({
  m68759: sectionOf(BOOK, 'm68759') + ' ' + readListTitle(BOOK, 9, 'm68759'),
  m68748: 'Kafli 9, ' + readListTitle(BOOK, 9, 'm68748'),
  'chapter-metadata': 'Kafli 9, Lýsigögn kafla',
  m68859: 'Viðaukar, ' + readListTitle(BOOK, -1, 'm68859'),
  m99999: null,
});

describe("IR-28: Heim's rows carry the unit's label", () => {
  it('the real tree has titles and numbers to show (control)', () => {
    expect(sectionOf(BOOK, 'm68759')).toMatch(/^9\.\d+$/);
    expect(sectionOf(BOOK, 'm68748')).toBe('intro');
    for (const [ch, m] of [
      [9, 'm68759'],
      [9, 'm68748'],
      [-1, 'm68859'],
      [9, 'm68750'],
      [9, 'm68751'],
    ]) {
      expect(readListTitle(BOOK, ch, m), m).toBeTruthy();
    }
  });

  it('the returned rows: each its label, in the order Heim had them, section still the id [no label sent]', async () => {
    const body = await get(EDITOR, '/api/my-work/today');
    expect(body.allTasks.map((t) => t.section)).toEqual([
      'm68759',
      'm68748',
      'chapter-metadata',
      'm68859',
      'm99999',
    ]);
    const want = expected();
    for (const t of body.allTasks) expect(t.label, t.section).toBe(want[t.section]);
    expect(body.currentTask.label).toBe(want.m68759);
  });

  it("the asker's answers: the answered unit's label [no label sent]", async () => {
    const body = await get(ASKER, '/api/my-work/today');
    expect(body.answers.map((a) => a.section)).toEqual(['m68751']);
    expect(body.answers[0].label).toBe(
      sectionOf(BOOK, 'm68751') + ' ' + readListTitle(BOOK, 9, 'm68751')
    );
  });

  it('the detailed view: the waiting edit and the returned rows [no label sent]', async () => {
    const body = await get(EDITOR, '/api/my-work');
    expect(body.pendingSubmissions.map((s) => [s.section, s.label])).toEqual([
      ['m68750', '9.1 ' + readListTitle(BOOK, 9, 'm68750')],
    ]);
    const want = expected();
    expect(body.changesRequested.map((r) => r.section)).toEqual([
      'm68759',
      'm68748',
      'chapter-metadata',
      'm68859',
      'm99999',
    ]);
    for (const r of body.changesRequested) expect(r.label, r.section).toBe(want[r.section]);
  });

  it('a failure to name leaves every list whole and in its order, with no label', async () => {
    const loader = require('../services/bookDataLoader');
    const spy = vi.spyOn(loader, 'enrichModules').mockImplementation(() => {
      throw new Error('planted');
    });
    try {
      const body = await get(EDITOR, '/api/my-work/today');
      expect(spy).toHaveBeenCalled();
      expect(body.allTasks.map((t) => [t.section, t.label])).toEqual([
        ['m68759', null],
        ['m68748', null],
        ['chapter-metadata', null],
        ['m68859', null],
        ['m99999', null],
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("the label's chapter words are the page's own (chapter-label.js), for -1, 0 and 9", () => {
    const { unitLabel } = require('../lib/unitName');
    const chapterLabel = require('../public/js/chapter-label.js');
    for (const chapter of [-1, 0, 9]) {
      expect(unitLabel({ chapter, moduleId: 'mX', section: null, titleIs: 'T' })).toBe(
        chapterLabel.full(chapter) + ', T'
      );
    }
  });
});
