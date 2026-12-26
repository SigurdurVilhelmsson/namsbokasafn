#!/usr/bin/env node
/**
 * Delete chemistry's 151 old edits ([USER]'s two rulings of 2026-12-26: chapter 1's 52, then the 99 of chapters 3
 * and 5).
 *
 * WHAT THEY ARE. Edits saved in the editor between February and August 2026, before editors were given today's text.
 * The editor counts a segment with any edit as handled, whatever the edit's status, so today these rows would show 45
 * of m68664's 76 segments and 82 of m68700's 305 as done, and make the "next segment" keys skip them. An edit that was
 * approved and never written to a file is also shown in place of today's text: m68667's four, chapter 5's title and
 * ten in m68700. Marking them superseded would end only the second fault, so they are deleted.
 *
 * THE TEN IN m68700 were approved by [USER] on 2026-10-25 (close-pending-edits.js). The second ruling reverses that
 * approval by name: chapter 3 is a study chapter, and every segment in it is to start from the same text.
 *
 * NOTHING IS LOST. Every row's text is in git, with no name: HARVEST below. Chapter 1's wordings are also in a private
 * list for the head editors.
 *
 * WHAT IT DELETES. Exactly the harvest's rows for the seven units (UNITS), each compared by id, chapter, unit, segment
 * and both texts. Any other edit stays. It refuses, deleting nothing, when:
 *   - none of the rows is there: they are deleted already, or this is not production's database;
 *   - one is missing, its text or place differs, or it is open again (pending or in discussion);
 *   - one of the seven units holds a newer edit: somebody has started work there;
 *   - one has a discussion, which would go with it;
 *   - a unit of the book has been opened (module_openings): this script logs no research event, so it runs only before
 *     the study. The same guard as close-pending-edits.js.
 *
 * HOW. One IMMEDIATE transaction holds the checks, the copy and the deletion, so no other process can write between
 * them. The rows are saved first, as JSON beside the database, without the columns that name a person and with times
 * cut to the day: a file outside the database is out of the retention script's reach, so it is written as that script
 * would leave the rows (server/lib/editorialRetentionScope.js). The complete rows are only in the database backups
 * taken before the run, and scripts/backup-db.sh keeps the newest 30: about a week at one every six hours.
 *
 * Usage (a dry run unless --write):
 *   node server/scripts/delete-old-chemistry-edits.js [--write]
 *
 * Exit codes: 0 deleted (or a clean dry run), 1 refused or failed, 2 usage.
 */
const fs = require('fs');
const path = require('path');
const { SCOPE } = require('../lib/editorialRetentionScope');

const BOOK = 'efnafraedi-2e';

/** The unit id every chapter's title has, so a unit is always chapter and id together. */
const TITLE_UNIT = 'chapter-metadata';

/** The seven units and how many old edits each holds. */
const UNITS = Object.freeze(
  [
    { chapter: 1, moduleId: 'm68663', edits: 2 },
    { chapter: 1, moduleId: 'm68664', edits: 45 },
    { chapter: 1, moduleId: 'm68667', edits: 4 },
    { chapter: 1, moduleId: 'm68674', edits: 1 },
    { chapter: 3, moduleId: 'm68699', edits: 2 },
    { chapter: 3, moduleId: 'm68700', edits: 96 },
    { chapter: 5, moduleId: TITLE_UNIT, edits: 1 },
  ].map(Object.freeze)
);

/** Every chemistry edit as production held it on 2026-08-30, with ids and texts and no name. */
const HARVEST = path.join(
  __dirname,
  '../../books/efnafraedi-2e/reference-translations/pre-remt-editorial-2026-08-23',
  'segment-edits-harvest-2026-08-30.json'
);

const OPEN = new Set(['pending', 'discuss']);
const PERSON = new Set(SCOPE.segment_edits.person.map((p) => p.col));
const TIMES = new Set(SCOPE.segment_edits.times);

const inUnit = (unit) => (row) => row.chapter === unit.chapter && row.module_id === unit.moduleId;

/** A unit as the output names it: "m68700", or "chapter 5's title". */
const nameOf = ({ chapter, moduleId }) =>
  moduleId === TITLE_UNIT ? `chapter ${chapter}'s title` : moduleId;

/** The harvest's rows for the seven units, in id order. */
function expectedRows() {
  return JSON.parse(fs.readFileSync(HARVEST, 'utf8'))
    .edits.filter((e) => UNITS.some((unit) => inUnit(unit)(e)))
    .sort((a, b) => a.id - b.id);
}

/** A row as the copy holds it: no column that names a person, and its times to the day. */
function withoutPersons(row) {
  return Object.fromEntries(
    Object.entries(row)
      .filter(([col]) => !PERSON.has(col))
      .map(([col, v]) => [col, TIMES.has(col) && v !== null ? String(v).slice(0, 10) : v])
  );
}

/** Why this row must not be deleted, or null. It names the row and never prints its text, which may be new work. */
function objection(expected, row) {
  const name = `edit ${expected.id} (${expected.segment_id})`;
  if (!row) return `${name} is not there`;
  const same = ['chapter', 'module_id', 'segment_id', 'original_content', 'edited_content'].every(
    (col) => row[col] === expected[col]
  );
  if (!same) return `${name} has changed since the harvest of 2026-08-30`;
  if (OPEN.has(row.status)) return `${name} is open again (${row.status})`;
  return null;
}

/** What the database holds, and every reason not to delete it. Writes nothing. */
function inspect(db) {
  const expected = expectedRows();
  const ids = new Set(expected.map((e) => e.id));
  const all = db.prepare('SELECT * FROM segment_edits WHERE book = ? ORDER BY id').all(BOOK);
  const byId = new Map(all.map((r) => [r.id, r]));
  const total = db.prepare('SELECT COUNT(*) AS n FROM segment_edits').get().n;
  const opened = db.prepare('SELECT COUNT(*) AS n FROM module_openings WHERE book = ?').get(BOOK).n;

  const others = all.filter((r) => !ids.has(r.id));
  const staying = {};
  for (const r of others) {
    const name = nameOf({ chapter: r.chapter, moduleId: r.module_id });
    staying[name] = (staying[name] || 0) + 1;
  }

  const refused = [];
  if (!expected.some((e) => byId.has(e.id))) {
    refused.push(
      `none of the ${expected.length} edits is there (the table holds ${total} edit(s) in all): they are deleted ` +
        "already, or this is not production's database"
    );
  } else {
    refused.push(...expected.map((e) => objection(e, byId.get(e.id))).filter(Boolean));
  }
  for (const unit of UNITS) {
    const newer = others.filter(inUnit(unit)).length;
    if (newer > 0) refused.push(`${nameOf(unit)} holds ${newer} newer edit(s)`);
  }
  const discussions = db
    .prepare(
      'SELECT COUNT(*) AS n FROM segment_discussions WHERE segment_edit_id IN (SELECT value FROM json_each(?))'
    )
    .get(JSON.stringify([...ids])).n;
  if (discussions > 0) refused.push(`the edits have ${discussions} discussion comment(s)`);
  if (opened > 0) refused.push(`${opened} unit(s) of ${BOOK} have been opened`);

  const rows = expected.filter((e) => byId.has(e.id)).map((e) => withoutPersons(byId.get(e.id)));
  return { ok: refused.length === 0, refused, rows, staying, inBook: all.length };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{write?: boolean, saveRows?: (rows: object[]) => string}} [opts] saveRows keeps a copy of the rows and
 *   returns where it is. A write needs it; if it throws, nothing is deleted.
 * @returns {{ok: boolean, mode: 'dry-run'|'write', refused: string[], rows: object[],
 *   staying: Object<string, number>, inBook: number, deleted?: number, savedTo?: string}} rows hold no person's name;
 *   staying counts the book's other edits by unit
 */
function deleteOldChemistryEdits(db, { write = false, saveRows } = {}) {
  if (!write) return { mode: 'dry-run', ...inspect(db) };
  if (typeof saveRows !== 'function')
    throw new TypeError('a write needs saveRows, to save the rows first');

  return db
    .transaction(() => {
      const report = { mode: 'write', ...inspect(db) };
      if (!report.ok) return report;

      report.savedTo = saveRows(report.rows);
      const remove = db.prepare('DELETE FROM segment_edits WHERE id = ? AND book = ?');
      report.deleted = report.rows.reduce((n, r) => n + remove.run(r.id, BOOK).changes, 0);
      if (report.deleted !== report.rows.length) {
        throw new Error(`deleted ${report.deleted} of ${report.rows.length} rows; rolled back`);
      }
      return report;
    })
    .immediate();
}

/** The rows as JSON, in a new file beside the database (pipeline-output/ is not in git), for its owner only. */
function saveBeside(dbPath) {
  return (rows) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(path.dirname(dbPath), `segment-edits-deleted-${stamp}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ table: 'segment_edits', book: BOOK, rows }, null, 1) + '\n',
      { flag: 'wx', mode: 0o600 }
    );
    return file;
  };
}

const clip = (text, n = 70) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

function describe(report, dbPath) {
  const staying = Object.entries(report.staying).map(([unit, n]) => `${unit} ${n}`);
  const lines = [
    `Database: ${dbPath}`,
    `segment_edits holds ${report.inBook} ${BOOK} edit(s), ${report.rows.length} of them the old ones.`,
    `Not touched: ${staying.join(', ') || 'none'}`,
    '',
  ];
  if (!report.ok) {
    lines.push('REFUSED: nothing was deleted.', ...report.refused.map((r) => `  - ${r}`));
    return lines.join('\n') + '\n';
  }
  // Only here are the texts printed: every one of them equals the harvest, which is public.
  for (const unit of UNITS) {
    const own = report.rows.filter(inUnit(unit));
    lines.push(`${nameOf(unit)}: ${own.length} edit(s)`);
    for (const r of own) {
      const state = r.applied_at ? `${r.status}, applied` : r.status;
      lines.push(`  ${r.id} ${r.segment_id} (${state}): ${clip(r.edited_content)}`);
    }
    lines.push('');
  }
  if (report.mode === 'dry-run') {
    lines.push(
      `DRY RUN: nothing was deleted. Run again with --write to delete these ${report.rows.length} edits.`
    );
  } else {
    lines.push(`DELETED ${report.deleted} edits. A copy without names is in ${report.savedTo}`);
  }
  return lines.join('\n') + '\n';
}

function main() {
  process.exitCode = 1; // a run that reaches no verdict must not read as success
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--write');
  if (unknown.length > 0) {
    console.error(
      `unknown argument: ${unknown.join(' ')}\nusage: delete-old-chemistry-edits.js [--write]`
    );
    process.exitCode = 2;
    return;
  }
  const Database = require('better-sqlite3');
  const dbPath = require('../lib/dbPath')();
  const write = args.includes('--write');
  const db = new Database(dbPath, { readonly: !write, fileMustExist: true });
  try {
    const report = deleteOldChemistryEdits(db, { write, saveRows: saveBeside(dbPath) });
    process.stdout.write(describe(report, dbPath));
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    db.close();
  }
}

if (require.main === module) main();

module.exports = { BOOK, UNITS, expectedRows, deleteOldChemistryEdits };
