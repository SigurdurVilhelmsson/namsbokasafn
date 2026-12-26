#!/usr/bin/env node
/**
 * Put the 68 official element names in chemistry's book glossary ([USER]'s rulings of 2026-11-21 and 2026-12-26;
 * register §C245).
 *
 * WHY. The official list is Vísindavefur answer 89909 (docs/decisions/2026-11-20-official-element-names-visindavefur.md).
 * For 9 elements chemistry gets another word from the physics rows; for 59 it has no row, and the text varies. With the
 * entries in place an editor sees the official name as a hint and corrects the text. The fixes drafted in November are
 * not pasted: they were made on the pure MT, and the editors start from another text.
 *
 * WHAT IT WRITES, through the book glossary layer's write API only (server/lib/bookGlossaryLayer.js):
 *   - the 9: an entry, and an exclusion of the physics row it replaces. The row is found by asking the resolver;
 *   - the 59: an entry beside nothing, from the drafts [USER] accepted (DRAFTS);
 *   - the inflections BÍN has for them, as the glossary page fetches them after each add.
 * Every entry is provisional. No shared row changes, so no other book does either. The committed record shows the
 * entries as made by aðalritstjóri, which is what it writes for any label it does not know.
 *
 * It refuses, writing nothing, when chemistry has another word for a name than the ruling was made on, when the layer
 * refuses an entry, when the BÍN file is missing, or when a unit of the book has been opened: a glossary change during
 * the study is an intervention, to be made and dated by hand. A name that already reads as the list has it is left as
 * it is, so the script can be run again.
 *
 * AFTERWARDS chemistry's next glossary export is held until it is tested and released (export-terminology.js, rule 6).
 *
 * Usage (a dry run on an in-memory copy unless --write):
 *   node server/scripts/add-element-names.js [--write]
 *
 * Exit codes: 0 done (or a clean dry run), 1 refused or failed, 2 usage.
 */
const fs = require('fs');
const path = require('path');
const { buildScope, resolve } = require('../lib/conceptResolver');
const { addEntry } = require('../lib/bookGlossaryLayer');

const BOOK = 'efnafraedi-2e';
const BY = 'element-names ([USER] rulings 2026-11-21 and 2026-12-26)';
const BIN_DATA = path.join(__dirname, '../../tools/data/SHsnid.csv');

/** The 59 entries as drafted on 2026-11-21, each with its reason and source. */
const DRAFTS = path.join(
  __dirname,
  '../../experiments/element-names/evidence/2026-11-20-census/reports/c73-entries.json'
);
const { entries: drafts, source: SOURCE } = JSON.parse(fs.readFileSync(DRAFTS, 'utf8'));

/** The 9 names chemistry takes from a physics row: English, that row's word, the official name. */
const REPLACED = [
  ['germanium', 'german', 'germaníum'],
  ['zirconium', 'sirkon', 'sirkoníum'],
  ['ruthenium', 'rúten', 'rúþeníum'],
  ['lanthanum', 'lantan', 'lanþan'],
  ['praseodymium', 'praseódým', 'praseódýmíum'],
  ['neodymium', 'neódým', 'neódýmíum'],
  ['polonium', 'pólon', 'póloníum'],
  ['astatine', 'astat', 'astatín'],
  ['plutonium', 'plúton', 'plútóníum'],
];

const reasonFor = (old, official) =>
  `[USER]: opinbera heitið er ${official} (Vísindavefurinn 89909; ákvörðun ` +
  'docs/decisions/2026-11-20-official-element-names-visindavefur.md; §C245 í ' +
  'docs/plans/2026-07-21-post-item17-followup-campaign.md). Kemur í stað „' +
  `${old}“ úr eðlisfræðiorðum Íðorðabankans. Úrskurðað 2026-11-20.`;

/** @type {{english: string[], old: string|null, icelandic: string, reason: string, source: string}[]} */
const NAMES = [
  ...REPLACED.map(([english, old, icelandic]) => ({
    english: [english],
    old,
    icelandic,
    reason: reasonFor(old, icelandic),
    source: SOURCE,
  })),
  ...drafts.map((d) => ({
    english: d.forms,
    old: null,
    icelandic: d.icelandic,
    reason: d.reason,
    source: d.source,
  })),
];

/** What chemistry says for an English name now, or null. A new scope each time: an entry changes it. */
const winnerOf = (db, english) => resolve(buildScope(db, BOOK, 0), english).winner || null;

/** Add one name. Returns its line of the report, or throws a one-line refusal. */
function addName(db, name) {
  const label = name.english.join(', ');
  const winners = name.english.map((en) => winnerOf(db, en));
  const words = winners.map((w) => (w ? w.text : null));
  if (words.every((w) => w === name.icelandic))
    return `${label}: ${name.icelandic} already (nothing to do)`;

  const strange = words.find((w) => w !== name.old);
  if (strange !== undefined) {
    const expected = name.old ? `"${name.old}"` : 'nothing';
    const now = strange === null ? 'nothing' : `"${strange}"`;
    throw refusal([`${label}: chemistry says ${now} today, not ${expected}`]);
  }
  addEntry(db, {
    book: BOOK,
    english: name.english,
    icelandic: name.icelandic,
    replaces: name.old ? [winners[0].conceptId] : [],
    reason: name.reason,
    source: name.source,
    by: BY,
  });
  return `${label}: ${name.old || '(none)'} → ${winnerOf(db, name.english[0]).text}`;
}

function refusal(lines) {
  return Object.assign(new Error(lines.join('\n')), { code: 'REFUSED', refused: lines });
}

/** Every name in one transaction: all of them, or none and every reason why. */
function addAll(db) {
  return db
    .transaction(() => {
      const lines = [];
      const refused = [];
      const opened = db
        .prepare('SELECT COUNT(*) AS n FROM module_openings WHERE book = ?')
        .get(BOOK).n;
      if (opened > 0) refused.push(`${opened} unit(s) of ${BOOK} have been opened`);
      for (const name of NAMES) {
        try {
          lines.push(addName(db, name));
        } catch (err) {
          if (err.code === 'REFUSED') refused.push(...err.refused);
          else if (err.code === 'LAYER_REFUSED') refused.push(`${name.english[0]}: ${err.message}`);
          else throw err;
        }
      }
      if (refused.length > 0) throw refusal(refused);
      return lines;
    })
    .immediate();
}

/** The names' Icelandic terms that have no inflections yet: [{id, text}]. */
function withoutInflections(db) {
  return db
    .prepare(
      `SELECT t.id, t.text FROM book_glossary_entry e
         JOIN registered_books b ON b.id = e.book_id
         JOIN concept_term t ON t.concept_id = e.concept_id AND t.lang = 'is'
        WHERE b.slug = ? AND t.inflections IS NULL
          AND t.text IN (SELECT value FROM json_each(?))
        ORDER BY t.id`
    )
    .all(BOOK, JSON.stringify(NAMES.map((n) => n.icelandic)));
}

/** A private in-memory copy. Bytes 18 and 19 take it out of WAL mode, which an in-memory database cannot open. */
function copyOf(Database, dbPath) {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const image = db.serialize();
    image[18] = 1;
    image[19] = 1;
    return new Database(image);
  } finally {
    db.close();
  }
}

/** Fetch what BÍN has, with the script the glossary page runs after each add. */
async function fetchInflections(dbPath, binData, ids) {
  const { main: fetchMain } = require('./fetch-bin-inflections');
  await fetchMain([
    '--db',
    dbPath,
    '--bin-data',
    binData,
    '--concept-term-ids',
    ids.join(','),
    '--execute',
  ]);
}

/**
 * @param {string[]} argv
 * @param {{log: Function, error: Function}} io
 * @param {{dbPath: string, binData?: string}} deps
 * @returns {Promise<number>} the exit code
 */
async function main(argv, io, { dbPath, binData = BIN_DATA }) {
  const unknown = argv.filter((a) => a !== '--write');
  if (unknown.length > 0) {
    io.error(`unknown argument: ${unknown.join(' ')}\nusage: add-element-names.js [--write]`);
    return 2;
  }
  const write = argv.includes('--write');
  io.log(`Database: ${dbPath}`);
  if (!fs.existsSync(binData)) {
    io.error(`REFUSED: nothing was written.\n  - BÍN data file not found: ${binData}`);
    return 1;
  }

  const Database = require('better-sqlite3');
  const db = write ? new Database(dbPath, { fileMustExist: true }) : copyOf(Database, dbPath);
  try {
    addAll(db).forEach((line) => io.log(`  ${line}`));
    if (!write) {
      io.log(
        `DRY RUN: nothing was written. Run again with --write to add the ${NAMES.length} names.`
      );
      return 0;
    }
    io.log(
      `WRITTEN: chemistry has the ${NAMES.length} official names. Fetching their inflections:`
    );
    const bare = withoutInflections(db);
    if (bare.length > 0)
      await fetchInflections(
        dbPath,
        binData,
        bare.map((t) => t.id)
      );
    const left = withoutInflections(db).map((t) => t.text);
    io.log(`No inflections for ${left.length} of them: ${left.join(', ') || 'none'}`);
    io.log('Next, build the export, which will be held until it is tested and released:');
    io.log(`  /usr/bin/node server/scripts/export-terminology.js --book ${BOOK}`);
    return 0;
  } catch (err) {
    if (err.code !== 'REFUSED') throw err;
    io.error(['REFUSED: nothing was written.', ...err.refused.map((r) => `  - ${r}`)].join('\n'));
    return 1;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  process.exitCode = 1; // a run that reaches no verdict must not read as success
  main(process.argv.slice(2), console, { dbPath: require('../lib/dbPath')() }).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => console.error(err)
  );
}

module.exports = { NAMES, main };
