#!/usr/bin/env node
/**
 * Delete chemistry's old concordance rows (G1.18; [USER]'s ruling of 2026-12-25).
 *
 * WHAT THEY ARE. tm_segments holds the applied EN-IS pairs behind the editor's hint "Þegar samþykkt í …" and its
 * search in earlier translations. Production holds 83 chemistry rows, written in June 2026 from two chapter 1 units
 * on an earlier machine translation. The hint would offer them to editors as approved text, and each use would count
 * in the study as assisted work.
 *
 * WHAT IT DELETES. Exactly the rows the census of 2026-11-19 counted (EXPECTED below), and only while they are the
 * book's only rows. It refuses, deleting nothing, when:
 *   - the book holds none of them: they are gone already, or this is not production's database;
 *   - a unit's count differs, another unit has rows, or a row was written on another day: approved text may have been
 *     applied since, and that is not this script's to delete;
 *   - a unit of the book has been opened (module_openings): the hint must not change under editors at work. The same
 *     guard as close-pending-edits.js.
 *
 * HOW. One IMMEDIATE transaction holds the checks, the copy and the deletion, so no other process can write between
 * them. The rows are saved first, as JSON beside the database; that file is the way back, because
 * backfill-concordance.js reads 03-faithful-translation, which holds no chemistry unit now. The full-text index does
 * not follow the table by itself (external content, migration 036), so it is rebuilt from what is left and checked.
 *
 * Usage (a dry run unless --write):
 *   node server/scripts/delete-old-concordance-rows.js [--write]
 *
 * Exit codes: 0 deleted (or a clean dry run), 1 refused or failed, 2 usage.
 */
const fs = require('fs');
const path = require('path');

const BOOK = 'efnafraedi-2e';

/** Production's rows as counted on 2026-11-19 (the register's entry of that day). Dates are UTC. */
const EXPECTED = Object.freeze([
  Object.freeze({ moduleId: 'm68664', rows: 72, appliedOn: '2026-06-16' }),
  Object.freeze({ moduleId: 'm68663', rows: 11, appliedOn: '2026-06-23' }),
]);

const dayOf = (row) => String(row.applied_at).slice(0, 10);

/** What the database holds, and every reason not to delete it. Writes nothing. */
function inspect(db) {
  const rows = db.prepare('SELECT * FROM tm_segments WHERE book = ? ORDER BY id').all(BOOK);
  const total = db.prepare('SELECT COUNT(*) AS n FROM tm_segments').get().n;
  const opened = db.prepare('SELECT COUNT(*) AS n FROM module_openings WHERE book = ?').get(BOOK).n;

  const refused = [];
  if (rows.length === 0) {
    refused.push(
      `there are no ${BOOK} rows (the table holds ${total} row(s) in all): they are deleted already, or this is ` +
        "not production's database"
    );
  } else {
    for (const { moduleId, rows: expected, appliedOn } of EXPECTED) {
      const own = rows.filter((r) => r.module_id === moduleId);
      if (own.length !== expected) {
        refused.push(`${moduleId} has ${own.length} row(s), not the ${expected} that were counted`);
      }
      const otherDays = [...new Set(own.map(dayOf))].filter((day) => day !== appliedOn);
      if (otherDays.length > 0) {
        refused.push(
          `${moduleId} has rows written on ${otherDays.join(', ')}, not only on ${appliedOn}`
        );
      }
    }
    const known = new Set(EXPECTED.map((e) => e.moduleId));
    const others = [...new Set(rows.map((r) => r.module_id))].filter((id) => !known.has(id));
    if (others.length > 0) refused.push(`other units have rows too: ${others.join(', ')}`);
  }
  if (opened > 0) {
    refused.push(
      `${opened} unit(s) of ${BOOK} have been opened, so editors may already see the hint`
    );
  }
  return { ok: refused.length === 0, refused, rows, total, opened };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{write?: boolean, saveRows?: (rows: object[]) => string}} [opts] saveRows keeps a copy of the rows and
 *   returns where it is. A write needs it; if it throws, nothing is deleted.
 * @returns {{ok: boolean, mode: 'dry-run'|'write', refused: string[], rows: object[], total: number,
 *   opened: number, deleted?: number, savedTo?: string}}
 */
function deleteOldConcordanceRows(db, { write = false, saveRows } = {}) {
  if (!write) return { mode: 'dry-run', ...inspect(db) };
  if (typeof saveRows !== 'function')
    throw new TypeError('a write needs saveRows, to save the rows first');

  return db
    .transaction(() => {
      const report = { mode: 'write', ...inspect(db) };
      if (!report.ok) return report;

      report.savedTo = saveRows(report.rows);
      const remove = db.prepare('DELETE FROM tm_segments WHERE id = ? AND book = ?');
      report.deleted = report.rows.reduce((n, r) => n + remove.run(r.id, BOOK).changes, 0);
      if (report.deleted !== report.rows.length) {
        throw new Error(`deleted ${report.deleted} of ${report.rows.length} rows; rolled back`);
      }
      db.prepare("INSERT INTO tm_segments_fts (tm_segments_fts) VALUES ('rebuild')").run();
      // Rank 1 compares the index with the table; it throws when they disagree, and the transaction rolls back.
      db.prepare(
        "INSERT INTO tm_segments_fts (tm_segments_fts, rank) VALUES ('integrity-check', 1)"
      ).run();
      return report;
    })
    .immediate();
}

/** The rows as JSON, in a new file beside the database (pipeline-output/ is not in git). */
function saveBeside(dbPath) {
  return (rows) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(path.dirname(dbPath), `tm-segments-deleted-${stamp}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ table: 'tm_segments', book: BOOK, rows }, null, 1) + '\n',
      {
        flag: 'wx',
      }
    );
    return file;
  };
}

const clip = (text, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

function describe(report, dbPath) {
  const lines = [
    `Database: ${dbPath}`,
    `tm_segments holds ${report.total} row(s), ${report.rows.length} of them in ${BOOK}.`,
  ];
  for (const moduleId of new Set(report.rows.map((r) => r.module_id))) {
    const own = report.rows.filter((r) => r.module_id === moduleId);
    const list = (f) => [...new Set(own.map(f))].join(', ');
    lines.push(
      '',
      `${moduleId}: ${own.length} row(s), chapter ${list((r) => r.chapter)}, applied ${list(dayOf)}`
    );
    for (const r of own) lines.push(`  ${r.segment_id}: ${clip(r.en_text)} → ${clip(r.is_text)}`);
  }
  lines.push('');
  if (!report.ok) {
    lines.push('REFUSED: nothing was deleted.', ...report.refused.map((r) => `  - ${r}`));
  } else if (report.mode === 'dry-run') {
    lines.push(
      `DRY RUN: nothing was deleted. Run again with --write to delete these ${report.rows.length} rows.`
    );
  } else {
    lines.push(`DELETED ${report.deleted} rows. A copy of them is in ${report.savedTo}`);
  }
  return lines.join('\n') + '\n';
}

function main() {
  process.exitCode = 1; // a run that reaches no verdict must not read as success
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--write');
  if (unknown.length > 0) {
    console.error(
      `unknown argument: ${unknown.join(' ')}\nusage: delete-old-concordance-rows.js [--write]`
    );
    process.exitCode = 2;
    return;
  }
  const Database = require('better-sqlite3');
  const dbPath = require('../lib/dbPath')();
  const write = args.includes('--write');
  const db = new Database(dbPath, { readonly: !write, fileMustExist: true });
  try {
    const report = deleteOldConcordanceRows(db, { write, saveRows: saveBeside(dbPath) });
    process.stdout.write(describe(report, dbPath));
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    db.close();
  }
}

if (require.main === module) main();

module.exports = { BOOK, EXPECTED, deleteOldConcordanceRows };
