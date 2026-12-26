// server/__tests__/deleteOldChapter1Edits.test.js
//
// The script that deletes chapter 1's 52 old chemistry edits on production ([USER], 2026-12-26). It runs there once,
// so every refusal is pinned, and each refusal must leave the database untouched.
//
// The rows planted here are production's own: the harvest of 2026-08-30 holds all 151 chemistry edits, with ids and
// texts and no name. freshMigratedDb(): every real migration, no hand-copied DDL.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const freshMigratedDb = require('./helpers/freshMigratedDb');
const segmentEditor = require('../services/segmentEditorService');
const { SCOPE } = require('../lib/editorialRetentionScope');
const {
  deleteOldChapter1Edits,
  expectedRows,
  UNITS,
  BOOK,
} = require('../scripts/delete-old-chapter1-edits');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, '..', 'scripts', 'delete-old-chapter1-edits.js');
const HARVEST = JSON.parse(
  fs.readFileSync(
    path.join(
      HERE,
      '../../books/efnafraedi-2e/reference-translations/pre-remt-editorial-2026-08-23',
      'segment-edits-harvest-2026-08-30.json'
    ),
    'utf8'
  )
).edits;

const EDITOR = 'Ritstjóri Prófsson';
const REVIEWER = 'Yfirlesari Prófsdóttir';
const TITLE_ROW = 2; // m68664's title, rejected
const SR_ROW = 3; // m68667's "Sr", approved and never applied

let db;
let dbPath;
let saved;

function plant(over) {
  const row = {
    book: BOOK,
    chapter: 1,
    module_id: 'm68664',
    segment_id: 'm68664:para:x',
    original_content: 'Áður',
    edited_content: 'Eftir',
    editor_id: 'provider-1',
    editor_username: EDITOR,
    status: 'approved',
    reviewer_id: 'provider-2',
    reviewer_username: REVIEWER,
    created_at: '2026-06-16 14:00:00',
    reviewed_at: '2026-06-16 15:00:00',
    applied_at: null,
    ...over,
  };
  const cols = Object.keys(row);
  return db
    .prepare(
      `INSERT INTO segment_edits (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`
    )
    .run(row).lastInsertRowid;
}

/** The status each harvested row has had on production since 2026-10-25 (the register's 1.6 write and G-1e). */
function statusNow({ id, module_id, status }) {
  if (id === TITLE_ROW) return { status: 'rejected' };
  if (status === 'pending') return { status: 'superseded' };
  const applied = module_id === 'm68663' || module_id === 'm68664' || module_id === 'm68699';
  return { status, applied_at: applied ? '2026-06-23 10:00:00' : null };
}

function plantProduction() {
  for (const e of HARVEST) {
    const { id, chapter, module_id, segment_id, original_content, edited_content, created_at } = e;
    plant({
      ...{ id, chapter, module_id, segment_id, original_content, edited_content, created_at },
      ...statusNow(e),
    });
  }
}

const countOf = (book = BOOK) =>
  db.prepare('SELECT COUNT(*) AS n FROM segment_edits WHERE book = ?').get(book).n;
const countIn = (moduleId) =>
  db
    .prepare('SELECT COUNT(*) AS n FROM segment_edits WHERE book = ? AND module_id = ?')
    .get(BOOK, moduleId).n;

const run = (over = {}) =>
  deleteOldChapter1Edits(db, {
    write: true,
    saveRows: (rows) => {
      saved = rows;
      return 'saved.json';
    },
    ...over,
  });

beforeEach(() => {
  ({ db, path: dbPath } = freshMigratedDb());
  saved = null;
});

afterEach(() => {
  segmentEditor._setTestDb(null);
  if (db.open) db.close();
});

describe('delete-old-chapter1-edits: what it expects', () => {
  it('is the 52 rows the harvest holds for the four units', () => {
    expect(expectedRows()).toHaveLength(52);
  });

  it('is every chapter 1 row of the harvest', () => {
    const chapter1 = HARVEST.filter((e) => e.chapter === 1).map((e) => e.id);
    expect(expectedRows().map((e) => e.id)).toEqual(chapter1);
  });

  it('is counted unit by unit', () => {
    expect(UNITS).toEqual({ m68663: 2, m68664: 45, m68667: 4, m68674: 1 });
  });
});

describe('delete-old-chapter1-edits: the dry run', () => {
  beforeEach(plantProduction);

  it('is the default', () => {
    expect(deleteOldChapter1Edits(db).mode).toBe('dry-run');
  });

  it('refuses nothing on rows as production holds them', () => {
    expect(deleteOldChapter1Edits(db).refused).toEqual([]);
  });

  it('deletes nothing', () => {
    deleteOldChapter1Edits(db);
    expect(countOf()).toBe(151);
  });

  it('lists every row it would delete', () => {
    expect(deleteOldChapter1Edits(db).rows).toHaveLength(52);
  });

  it('works on a read-only connection', () => {
    const ro = new Database(dbPath, { readonly: true });
    try {
      expect(deleteOldChapter1Edits(ro).ok).toBe(true);
    } finally {
      ro.close();
    }
  });
});

describe('delete-old-chapter1-edits: what a write does', () => {
  beforeEach(plantProduction);

  it('deletes the rows of the four units', () => {
    run();
    expect(Object.keys(UNITS).map(countIn)).toEqual([0, 0, 0, 0]);
  });

  it('reports how many it deleted', () => {
    expect(run().deleted).toBe(52);
  });

  it('keeps the 99 rows of chapters 3 and 5', () => {
    run();
    expect([countIn('m68699'), countIn('m68700'), countIn('chapter-metadata')]).toEqual([2, 96, 1]);
  });

  it("keeps another book's row", () => {
    plant({ book: 'edlisfraedi-2e', module_id: 'm42075', segment_id: 'm42075:para:x' });
    run();
    expect(countOf('edlisfraedi-2e')).toBe(1);
  });

  it('leaves no chapter 1 segment counted as handled, by the count the unit cards show', () => {
    segmentEditor._setTestDb(db);
    const handled = () => segmentEditor.getHandledSegmentsByModule(BOOK)[1];
    expect(handled()).toEqual(UNITS); // control: today every one of them counts
    run();
    expect(handled()).toBeUndefined();
  });

  it('leaves no chapter 1 segment counted as approved', () => {
    segmentEditor._setTestDb(db);
    const reviewed = () => segmentEditor.getReviewedSegmentsByModule(BOOK)[1];
    expect(reviewed()).toEqual({ m68663: 2, m68664: 44, m68667: 4 }); // control
    run();
    expect(reviewed()).toBeUndefined();
  });

  it('hands the rows over to be saved before it deletes', () => {
    let left = null;
    run({
      saveRows: (rows) => {
        saved = rows;
        left = countOf();
        return 'saved.json';
      },
    });
    expect([saved.length, left]).toEqual([52, 151]);
  });

  it('deletes nothing when the rows cannot be saved', () => {
    const saveRows = () => {
      throw new Error('disk full');
    };
    expect(() => run({ saveRows })).toThrow('disk full');
    expect(countOf()).toBe(151);
  });

  it('deletes nothing when it is given nowhere to save the rows', () => {
    expect(() => run({ saveRows: undefined })).toThrow(/needs saveRows/);
    expect(countOf()).toBe(151);
  });

  it('holds the write lock from its first check, so the server cannot save an edit in between', () => {
    db.pragma('journal_mode = WAL'); // as production's database is
    const server = new Database(dbPath, { timeout: 0 });
    let answer = 'saved';
    try {
      run({
        saveRows: () => {
          try {
            server.prepare("UPDATE segment_edits SET editor_note = 'x' WHERE id = 90").run();
          } catch (err) {
            answer = err.code;
          }
          return 'saved.json';
        },
      });
    } finally {
      server.close();
    }
    expect(answer).toBe('SQLITE_BUSY');
  });
});

describe('delete-old-chapter1-edits: the copy', () => {
  beforeEach(() => {
    plantProduction();
    run();
  });

  it('leaves out every column that names a person', () => {
    const named = SCOPE.segment_edits.person.map((p) => p.col);
    expect(saved.flatMap((r) => Object.keys(r)).filter((c) => named.includes(c))).toEqual([]);
  });

  it('holds no name anywhere', () => {
    expect(JSON.stringify(saved)).not.toMatch(/Próf(sson|sdóttir)|provider-/);
  });

  it('holds times to the day, as the retention rule leaves them', () => {
    expect(saved[0].created_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('keeps a time that was never set as null', () => {
    expect(saved.find((r) => r.id === SR_ROW).applied_at).toBeNull();
  });

  it('keeps every other column, texts and status included', () => {
    const left = new Set([
      ...SCOPE.segment_edits.person.map((p) => p.col),
      ...SCOPE.segment_edits.times,
    ]);
    const columns = db.pragma('table_info(segment_edits)').map((c) => c.name);
    expect(Object.keys(saved[0])).toEqual(
      expect.arrayContaining(columns.filter((c) => !left.has(c)))
    );
  });
});

describe('delete-old-chapter1-edits: what it refuses, deleting nothing', () => {
  const refusal = () => {
    const before = countOf();
    const report = run();
    expect([report.ok, countOf(), saved]).toEqual([false, before, null]);
    return report.refused.join('\n');
  };

  it('a database with none of the rows, naming how many edits it holds', () => {
    plant({ book: 'edlisfraedi-2e', module_id: 'm42075', segment_id: 'm42075:para:x' });
    expect(refusal()).toMatch(/none of the 52.*1 edit/);
  });

  it('a missing row, naming it', () => {
    plantProduction();
    db.prepare('DELETE FROM segment_edits WHERE id = 90').run();
    expect(refusal()).toMatch(/edit 90 .*is not there/);
  });

  it('a row whose edited text has changed', () => {
    plantProduction();
    db.prepare("UPDATE segment_edits SET edited_content = 'Nýr texti' WHERE id = 90").run();
    expect(refusal()).toMatch(/edit 90 .*changed/);
  });

  it('a row whose original text has changed', () => {
    plantProduction();
    db.prepare("UPDATE segment_edits SET original_content = 'Annar grunnur' WHERE id = 90").run();
    expect(refusal()).toMatch(/edit 90 .*changed/);
  });

  it('a row that is on another segment', () => {
    plantProduction();
    db.prepare("UPDATE segment_edits SET segment_id = 'm68664:para:y' WHERE id = 90").run();
    expect(refusal()).toMatch(/edit 90 .*changed/);
  });

  it("a changed row, without printing the row's text", () => {
    plantProduction();
    db.prepare("UPDATE segment_edits SET edited_content = 'Nýr texti' WHERE id = 90").run();
    expect(refusal()).not.toMatch(/Nýr texti/);
  });

  it.each(['pending', 'discuss'])('a row that is open again (%s)', (status) => {
    plantProduction();
    db.prepare('UPDATE segment_edits SET status = ? WHERE id = 90').run(status);
    expect(refusal()).toMatch(new RegExp(`edit 90 .*${status}`));
  });

  it('a newer edit in one of the four units', () => {
    plantProduction();
    plant({ module_id: 'm68667', segment_id: 'm68667:para:new', status: 'pending' });
    expect(refusal()).toMatch(/m68667 holds 1 newer edit/);
  });

  it('a row with a discussion', () => {
    plantProduction();
    db.prepare(
      "INSERT INTO segment_discussions (segment_edit_id, user_id, username, comment) VALUES (90, 'u', 'n', 'c')"
    ).run();
    expect(refusal()).toMatch(/discussion/);
  });

  it('a book with a unit an editor has opened', () => {
    plantProduction();
    db.prepare(
      'INSERT INTO module_openings (book, chapter, module_id, opened_at_ms, inflight_count) VALUES (?, 3, ?, 1, 0)'
    ).run(BOOK, 'm68700');
    expect(refusal()).toMatch(/opened/);
  });
});

describe('delete-old-chapter1-edits: the command', () => {
  const cli = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...process.env, SESSIONS_DB_PATH: dbPath },
    });
  const copies = () =>
    fs
      .readdirSync(path.dirname(dbPath))
      .filter((f) => f.startsWith('segment-edits-deleted-'))
      .map((f) => path.join(path.dirname(dbPath), f));

  beforeEach(plantProduction);

  it('without arguments deletes nothing and exits 0', () => {
    const r = cli();
    expect([r.status, countOf()]).toEqual([0, 151]);
  });

  it('without arguments says that nothing was deleted', () => {
    expect(cli().stdout).toMatch(/DRY RUN.*nothing was deleted/);
  });

  it('without arguments names the database it read', () => {
    expect(cli().stdout).toContain(dbPath);
  });

  it('names what stays, unit by unit', () => {
    expect(cli().stdout).toMatch(/chapter-metadata 1, m68699 2, m68700 96/);
  });

  it('prints no name', () => {
    expect(cli().stdout + cli('--write').stdout).not.toMatch(/Próf(sson|sdóttir)|provider-/);
  });

  it('with --write deletes the rows and exits 0', () => {
    const r = cli('--write');
    expect([r.status, countOf()]).toEqual([0, 99]);
  });

  it('with --write leaves a copy of the 52 rows beside the database', () => {
    cli('--write');
    expect(JSON.parse(fs.readFileSync(copies()[0], 'utf8')).rows).toHaveLength(52);
  });

  it('writes the copy so that only its owner can read it', () => {
    cli('--write');
    expect(fs.statSync(copies()[0]).mode & 0o777).toBe(0o600);
  });

  it('refuses a second --write, leaving one copy', () => {
    cli('--write');
    expect([cli('--write').status, copies().length]).toEqual([1, 1]);
  });

  it('never prints a changed text on a refusal: it may be new work, and the output is pasted elsewhere', () => {
    db.prepare("UPDATE segment_edits SET edited_content = 'Nýr texti' WHERE id = 90").run();
    const dry = cli();
    const write = cli('--write');
    expect([dry.status, write.status]).toEqual([1, 1]);
    expect(dry.stdout + dry.stderr + write.stdout + write.stderr).not.toMatch(/Nýr texti/);
  });

  it('exits 1 on a refusal', () => {
    db.prepare('DELETE FROM segment_edits WHERE id = 90').run();
    expect(cli('--write').status).toBe(1);
  });

  it('refuses an argument it does not know, exits 2 and deletes nothing', () => {
    const r = cli('--write', '--force');
    expect([r.status, countOf()]).toEqual([2, 151]);
  });

  it('exits 1 when the database file does not exist, and creates none', () => {
    const missing = path.join(path.dirname(dbPath), 'none.db');
    const r = spawnSync(process.execPath, [SCRIPT, '--write'], {
      encoding: 'utf8',
      env: { ...process.env, SESSIONS_DB_PATH: missing },
    });
    expect([r.status, fs.existsSync(missing)]).toEqual([1, false]);
  });
});
