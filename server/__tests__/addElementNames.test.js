// server/__tests__/addElementNames.test.js
/**
 * The script that puts the 68 official element names in chemistry's book glossary ([USER], 2026-11-21 and 2026-12-26;
 * register §C245). One migrated database, with physics-domain rows as Íðorðabankinn gave them.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const freshMigratedDb = require('./helpers/freshMigratedDb');
const { buildScope, resolve } = require('../lib/conceptResolver');
const { addExclusion, addEntry } = require('../lib/bookGlossaryLayer');
const { NAMES, main } = require('../scripts/add-element-names');

const CHEM = 'efnafraedi-2e';
const PHYSICS = 'edlisfraedi-2e';
const EVIDENCE = path.join(
  __dirname,
  '../../experiments/element-names/evidence/2026-11-20-census/data/visindavefur-89909-official-names.json'
);

let master; // a migrated database with the nine physics rows
let dir;
let dbPath;

function concept(db, domain, en, is) {
  const id = Number(
    db.prepare('INSERT INTO concept (domain) VALUES (?)').run(domain).lastInsertRowid
  );
  const ins = db.prepare(
    "INSERT INTO concept_term (concept_id, lang, text, rank, source) VALUES (?, ?, ?, 1, 'test')"
  );
  ins.run(id, 'en', en);
  ins.run(id, 'is', is);
  return id;
}

beforeAll(() => {
  const { db } = freshMigratedDb();
  for (const n of NAMES.filter((x) => x.old)) concept(db, 'physics', n.english[0], n.old);
  master = db.serialize();
  master[18] = 1;
  master[19] = 1;
  db.close();
});

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {}); // the inflection lookup prints its own report
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'element-names-'));
  dbPath = path.join(dir, 'sessions.db');
  fs.writeFileSync(dbPath, master);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Read or change the database file between runs. */
function withDb(fn) {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const word = (slug, english) =>
  withDb((db) => resolve(buildScope(db, slug, 0), english).winner?.text ?? null);
const count = (table) => withDb((db) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

/**
 * A lookup file for two of the names. The ids and the inflected forms are invented: no BÍN data is committed (§C41).
 * lútetíum is there twice, as it is in BÍN, so the lookup refuses it.
 */
function binFile() {
  const file = path.join(dir, 'SHsnid.csv');
  const rows = [
    ['magnesíum', 9001, 'hk', 'alm', 'magnesíum', 'NFET'],
    ['magnesíum', 9001, 'hk', 'alm', 'magnesíumzz', 'EFET'],
    ['lútetíum', 9002, 'hk', 'alm', 'lútetíumzz', 'EFET'],
    ['lútetíum', 9003, 'hk', 'alm', 'lútetíumqq', 'EFET'],
  ];
  fs.writeFileSync(file, rows.map((r) => r.join(';')).join('\n') + '\n');
  return file;
}
async function run(argv = [], deps = {}) {
  const lines = [];
  const io = { log: (s = '') => lines.push(String(s)), error: (s = '') => lines.push(String(s)) };
  const code = await main(argv, io, { dbPath, binData: binFile(), ...deps });
  return { code, out: lines.join('\n') };
}

describe('the list', () => {
  it('has 68 names', () => expect(NAMES).toHaveLength(68));

  it('gives every name as the official list writes it', () => {
    const official = new Map(
      JSON.parse(fs.readFileSync(EVIDENCE, 'utf8')).elements.flatMap((e) =>
        // "caesium (cesium)" is one name in two spellings
        e.english.split(/[ ()]+/).map((en) => [en, e.official])
      )
    );
    const wrong = NAMES.filter(
      (n) => !n.english.some((en) => (official.get(en) || []).includes(n.icelandic))
    );
    expect(wrong).toEqual([]);
  });
});

describe('a dry run', () => {
  it('writes nothing', async () => {
    const before = fs.readFileSync(dbPath);
    const { code } = await run();
    expect([code, fs.readFileSync(dbPath).equals(before)]).toEqual([0, true]);
  });

  it('shows a replaced name and an added one', async () => {
    const { out } = await run();
    expect(out).toMatch(/germanium: german → germaníum[\s\S]*lithium: \(none\) → liþíum/);
  });

  it('says that nothing was written', async () => {
    expect((await run()).out).toMatch(/DRY RUN: nothing was written/);
  });
});

describe('a run with --write', () => {
  it('gives chemistry every official name', async () => {
    await run(['--write']);
    const wrong = NAMES.flatMap((n) =>
      n.english.map((en) => [en, word(CHEM, en), n.icelandic])
    ).filter(([, now, want]) => now !== want);
    expect(wrong).toEqual([]);
  });

  it('no longer accepts the word it replaces', async () => {
    const accepted = () =>
      withDb((db) => {
        const r = resolve(buildScope(db, CHEM, 0), 'germanium');
        return [r.winner, ...r.alsoInScope].map((x) => x.text);
      });
    const before = accepted();
    await run(['--write']);
    expect([before, accepted()]).toEqual([['german'], ['germaníum']]);
  });

  it('leaves the physics book its own name', async () => {
    await run(['--write']);
    expect(word(PHYSICS, 'germanium')).toBe('german');
  });

  it('changes no other book', async () => {
    const others = withDb((db) =>
      db.prepare('SELECT slug FROM registered_books WHERE slug <> ?').all(CHEM)
    );
    const all = () =>
      others.map(({ slug }) => NAMES.map((n) => [slug, n.english[0], word(slug, n.english[0])]));
    const before = all();
    await run(['--write']);
    expect(all()).toEqual(before);
  });

  it('changes no row of the shared glossary', async () => {
    const shared = () =>
      withDb((db) =>
        db.prepare("SELECT * FROM concept_term WHERE source = 'test' ORDER BY id").all()
      );
    const before = shared();
    await run(['--write']);
    expect(shared()).toEqual(before);
  });

  it('leaves every entry provisional', async () => {
    await run(['--write']);
    const statuses = withDb((db) =>
      db.prepare('SELECT DISTINCT review_status AS s FROM book_glossary_entry').all()
    );
    expect(statuses).toEqual([{ s: 'provisional' }]);
  });

  it('gives a name its inflections from BÍN', async () => {
    await run(['--write']);
    const row = withDb((db) =>
      db.prepare("SELECT inflections FROM concept_term WHERE text = 'magnesíum'").get()
    );
    expect(JSON.parse(row.inflections)).toContain('magnesíumzz');
  });

  it('names the ones left without inflections', async () => {
    const { out } = await run(['--write']);
    expect(out).toMatch(/No inflections for 67[\s\S]*lútetíum/);
  });

  it('prints the export that comes next', async () => {
    const { out } = await run(['--write']);
    expect(out).toContain('server/scripts/export-terminology.js --book efnafraedi-2e');
  });

  it('fetches inflections that are still missing when it is run again', async () => {
    await run(['--write']);
    const magnesium = "WHERE text = 'magnesíum' AND lang = 'is'";
    withDb((db) => db.prepare(`UPDATE concept_term SET inflections = NULL ${magnesium}`).run());
    await run(['--write']);
    const row = withDb((db) =>
      db.prepare(`SELECT inflections FROM concept_term ${magnesium}`).get()
    );
    expect(row.inflections).toContain('magnesíumzz');
  });

  it('adds nothing the second time', async () => {
    await run(['--write']);
    const before = count('book_glossary_change');
    const { code } = await run(['--write']);
    expect([code, count('book_glossary_change')]).toEqual([0, before]);
  });
});

describe('it refuses, and writes nothing, when', () => {
  async function refused(change, why) {
    withDb(change);
    const before = count('book_glossary_change');
    const { code, out } = await run(['--write']);
    expect([code, count('book_glossary_change')]).toEqual([1, before]);
    expect(out).toMatch(why);
  }

  it('a name chemistry replaces has another word today', () =>
    refused(
      (db) => db.prepare("UPDATE concept_term SET text = 'germanín' WHERE text = 'german'").run(),
      /germanium: chemistry says "germanín" today, not "german"/
    ));

  it('a name it adds has a word already', () =>
    refused(
      (db) => concept(db, 'physics', 'lithium', 'litíum'),
      /lithium: chemistry says "litíum" today/
    ));

  it('the book excludes a name', () =>
    refused(
      (db) =>
        addExclusion(db, { book: CHEM, english: 'radium', reason: 'r', source: 's', by: 'test' }),
      /radium.*excluded/
    ));

  it('the book has its own entry with another word', () =>
    refused(
      (db) =>
        addEntry(db, {
          book: CHEM,
          english: ['radium'],
          icelandic: 'radín',
          reason: 'r',
          source: 's',
          by: 'test',
        }),
      /radium: chemistry says "radín" today/
    ));

  it('an editor has opened a unit', () =>
    refused(
      (db) =>
        db
          .prepare(
            'INSERT INTO module_openings (book, chapter, module_id, opened_at_ms, inflight_count) VALUES (?, 3, ?, 1, 0)'
          )
          .run(CHEM, 'm68700'),
      /1 unit\(s\) of efnafraedi-2e have been opened/
    ));

  it('the BÍN file is missing', async () => {
    const { code, out } = await run(['--write'], { binData: path.join(dir, 'none.csv') });
    expect([code, count('book_glossary_change')]).toEqual([1, 0]);
    expect(out).toMatch(/BÍN data file not found/);
  });
});

it('refuses an argument it does not know', async () => {
  expect((await run(['--apply'])).code).toBe(2);
});
