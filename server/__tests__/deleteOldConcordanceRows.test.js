// server/__tests__/deleteOldConcordanceRows.test.js
//
// G1.18: the script that deletes chemistry's 83 June concordance rows on production ([USER], 2026-12-25). It runs
// there once, so every refusal is pinned, and each refusal must leave the database untouched.
//
// freshMigratedDb(): every real migration, no hand-copied DDL.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const freshMigratedDb = require('./helpers/freshMigratedDb');
const concordance = require('../services/concordanceService');
const {
  deleteOldConcordanceRows,
  EXPECTED,
  BOOK,
} = require('../scripts/delete-old-concordance-rows');

const SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'scripts',
  'delete-old-concordance-rows.js'
);
const HEADING = 'Key Concepts and Summary';

let db;
let dbPath;
let saved;

/** A row in the table and in its full-text index, as concordanceService.indexModule writes the two. */
function plant({ book = BOOK, chapter = '1', moduleId, segment, en, is, appliedAt }) {
  const info = db
    .prepare(
      `INSERT INTO tm_segments (book, chapter, module_id, segment_id, en_text, is_text, en_norm, applied_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(book, chapter, moduleId, segment, en, is, en.toLowerCase(), appliedAt);
  db.prepare('INSERT INTO tm_segments_fts (rowid, en_text, is_text) VALUES (?, ?, ?)').run(
    info.lastInsertRowid,
    en,
    is
  );
  return info.lastInsertRowid;
}

/** Production's rows as the census of 2026-11-19 counted them. */
function plantProduction() {
  for (const { moduleId, rows, appliedOn } of EXPECTED) {
    for (let i = 0; i < rows; i++) {
      plant({
        moduleId,
        segment: `${moduleId}:para:p${i}`,
        en: i === 0 ? `${HEADING} ${moduleId}` : `Sentence ${i} of ${moduleId}`,
        is: `Setning ${i} ${moduleId}`,
        appliedAt: `${appliedOn} 14:0${i % 10}:00`,
      });
    }
  }
}

const plantOtherBook = () =>
  plant({
    book: 'edlisfraedi-2e',
    moduleId: 'm42075',
    segment: 'm42075:para:x',
    en: 'Sentence about physics',
    is: 'Setning um eðlisfræði',
    appliedAt: '2026-06-16 10:00:00',
  });

const countOf = (book) =>
  db.prepare('SELECT COUNT(*) AS n FROM tm_segments WHERE book = ?').get(book).n;

/** Reads the index alone. concordanceService.search joins tm_segments, so it cannot see a stale index entry. */
const indexHits = (word) =>
  db.prepare('SELECT rowid FROM tm_segments_fts WHERE tm_segments_fts MATCH ?').all(word).length;

const run = (over = {}) =>
  deleteOldConcordanceRows(db, {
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
  concordance._setTestDb(null);
  if (db.open) db.close();
});

describe('delete-old-concordance-rows: what it expects', () => {
  it('is the 83 rows the census counted on production', () => {
    expect(EXPECTED.reduce((n, e) => n + e.rows, 0)).toBe(83);
  });
});

describe('delete-old-concordance-rows: the dry run', () => {
  beforeEach(plantProduction);

  it('is the default', () => {
    expect(deleteOldConcordanceRows(db).mode).toBe('dry-run');
  });

  it('deletes nothing', () => {
    deleteOldConcordanceRows(db);
    expect(countOf(BOOK)).toBe(83);
  });

  it('lists every row it would delete', () => {
    expect(deleteOldConcordanceRows(db).rows).toHaveLength(83);
  });

  it('works on a read-only connection', () => {
    const ro = new Database(dbPath, { readonly: true });
    try {
      expect(deleteOldConcordanceRows(ro).ok).toBe(true);
    } finally {
      ro.close();
    }
  });
});

describe('delete-old-concordance-rows: what a write does', () => {
  beforeEach(plantProduction);

  it('deletes the 83 rows', () => {
    run();
    expect(countOf(BOOK)).toBe(0);
  });

  it('reports how many it deleted', () => {
    expect(run().deleted).toBe(83);
  });

  it('leaves no entry in the full-text index', () => {
    expect(indexHits('Sentence')).toBe(81); // control: the index holds them before
    run();
    expect(indexHits('Sentence')).toBe(0);
  });

  it("keeps another book's row", () => {
    plantOtherBook();
    run();
    expect(countOf('edlisfraedi-2e')).toBe(1);
  });

  it("keeps another book's row findable", () => {
    plantOtherBook();
    concordance._setTestDb(db);
    run();
    expect(concordance.search('physics', { book: 'edlisfraedi-2e' })).toHaveLength(1);
  });

  it('hands the whole rows over to be saved before it deletes', () => {
    let left = null;
    run({
      saveRows: (rows) => {
        saved = rows;
        left = countOf(BOOK);
        return 'saved.json';
      },
    });
    expect([saved.length, left, Object.keys(saved[0]).sort()]).toEqual([
      83,
      83,
      [
        'applied_at',
        'book',
        'chapter',
        'en_norm',
        'en_text',
        'id',
        'is_text',
        'module_id',
        'segment_id',
      ],
    ]);
  });

  it('deletes nothing when the rows cannot be saved', () => {
    const saveRows = () => {
      throw new Error('disk full');
    };
    expect(() => run({ saveRows })).toThrow('disk full');
    expect(countOf(BOOK)).toBe(83);
  });

  it('deletes nothing when it is given nowhere to save the rows', () => {
    expect(() => run({ saveRows: undefined })).toThrow(/needs saveRows/);
    expect(countOf(BOOK)).toBe(83);
  });

  it('checks and deletes in one transaction, so nothing can change in between', () => {
    let inTransaction = null;
    run({
      saveRows: () => {
        inTransaction = db.inTransaction;
        return 'saved.json';
      },
    });
    expect(inTransaction).toBe(true);
  });

  it('clears an index entry whose row was already gone', () => {
    db.prepare(
      "INSERT INTO tm_segments_fts (rowid, en_text, is_text) VALUES (9999, 'Orphaned', 'x')"
    ).run();
    run();
    expect(indexHits('Orphaned')).toBe(0);
  });
});

describe('delete-old-concordance-rows: what it refuses, deleting nothing', () => {
  const refusal = () => {
    const before = countOf(BOOK);
    const report = run();
    expect([report.ok, countOf(BOOK), saved]).toEqual([false, before, null]);
    return report.refused.join('\n');
  };

  it('a database with no chemistry rows, naming how many rows it holds', () => {
    plantOtherBook();
    expect(refusal()).toMatch(/no efnafraedi-2e rows.*1 row/);
  });

  it('a missing row', () => {
    plantProduction();
    db.prepare("DELETE FROM tm_segments WHERE segment_id = 'm68664:para:p5'").run();
    expect(refusal()).toMatch(/m68664.*71.*72/);
  });

  it('a row of a third unit', () => {
    plantProduction();
    plant({
      moduleId: 'm68667',
      segment: 'm68667:para:a',
      en: 'New',
      is: 'Nýtt',
      appliedAt: '2026-06-16 14:00:00',
    });
    expect(refusal()).toMatch(/m68667/);
  });

  it('a row written on another day', () => {
    plantProduction();
    db.prepare(
      "UPDATE tm_segments SET applied_at = '2027-02-01 09:00:00' WHERE segment_id = 'm68663:para:p3'"
    ).run();
    expect(refusal()).toMatch(/m68663.*2027-02-01/);
  });

  it('a book with a unit an editor has opened', () => {
    plantProduction();
    db.prepare(
      'INSERT INTO module_openings (book, chapter, module_id, opened_at_ms, inflight_count) VALUES (?, 3, ?, 1, 0)'
    ).run(BOOK, 'm68700');
    expect(refusal()).toMatch(/opened/);
  });
});

describe('delete-old-concordance-rows: the command', () => {
  const cli = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...process.env, SESSIONS_DB_PATH: dbPath },
    });
  const copies = () =>
    fs.readdirSync(path.dirname(dbPath)).filter((f) => f.startsWith('tm-segments-deleted-'));

  beforeEach(() => {
    plantProduction();
  });

  it('without arguments deletes nothing and exits 0', () => {
    const r = cli();
    expect([r.status, countOf(BOOK)]).toEqual([0, 83]);
  });

  it('without arguments says that nothing was deleted', () => {
    expect(cli().stdout).toMatch(/DRY RUN.*nothing was deleted/);
  });

  it('without arguments names the database it read', () => {
    expect(cli().stdout).toContain(dbPath);
  });

  it('with --write deletes the rows and exits 0', () => {
    const r = cli('--write');
    expect([r.status, countOf(BOOK)]).toEqual([0, 0]);
  });

  it('with --write leaves a copy of the 83 rows beside the database', () => {
    cli('--write');
    const [name] = copies();
    const copy = JSON.parse(fs.readFileSync(path.join(path.dirname(dbPath), name), 'utf8'));
    expect(copy.rows).toHaveLength(83);
  });

  it('exits 1 on a refusal', () => {
    db.prepare("DELETE FROM tm_segments WHERE segment_id = 'm68664:para:p5'").run();
    expect(cli('--write').status).toBe(1);
  });

  it('refuses an argument it does not know, exits 2 and deletes nothing', () => {
    const r = cli('--write', '--force');
    expect([r.status, countOf(BOOK)]).toEqual([2, 83]);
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
