/**
 * §C313, question 1 ([USER] 2026-12-24: yes): "Flytja út CSV" holds the words of the list on the page, all of them.
 *
 * Until then the export read a chosen book as its own subject alone, while the list reads every subject the book's
 * hints use; it left out a word without a translation, which the list shows as "Vantar þýðingu"; and it stopped at
 * 10,000 words without saying so (TE-08 of the 2026-11-13 interface audit).
 *
 * "The same words" is checked by asking the list for all its pages and comparing, never against words typed here, so
 * a later change to what the list covers cannot leave the export behind unseen.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: the DB path and JWT config are read at module load.
const work = mkdtempSync(path.join(tmpdir(), 'term-export-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const express = require('express');
const cookieParser = require('cookie-parser');
const { parse } = require('csv-parse/sync');
const freshMigratedDb = require('./helpers/freshMigratedDb');
const { seedBooks } = require('../scripts/lib/scratchCorpus');
const { BOOK_DOMAIN_PRIORITY } = require('../lib/domains');

const BOOK = 'efnafraedi-2e';
const [OWN, ...FALLBACKS] = BOOK_DOMAIN_PRIORITY[BOOK];
const OUTSIDE = 'mathematics'; // left out of chemistry's subjects on purpose (lib/domains.js)

let db;
let terminologyService;
let server;
let base;
let cookie;

/** A headword with one translation per [subject, status]. */
function insertTerm(english, translations, pos = null) {
  const headword = db
    .prepare('INSERT INTO terminology_headwords (english, pos) VALUES (?, ?)')
    .run(english, pos).lastInsertRowid;
  for (const [subject, status] of translations) {
    const translation = db
      .prepare(
        "INSERT INTO terminology_translations (headword_id, icelandic, source, status) VALUES (?, ?, 'manual', ?)"
      )
      .run(headword, `þýðing ${subject}`, status).lastInsertRowid;
    db.prepare(
      'INSERT INTO terminology_translation_subjects (translation_id, subject) VALUES (?, ?)'
    ).run(translation, subject);
  }
}

async function read(pathAndQuery) {
  const res = await fetch(`${base}/api/terminology${pathAndQuery}`, { headers: { cookie } });
  expect(res.status).toBe(200);
  return res;
}

const name = ({ english, pos }) => (pos ? `${english} (${pos})` : english);

/** The list's words in order, from all of its pages, as the page's own buttons would show them. */
async function listed(query, limit = 3) {
  const words = [];
  let total;
  do {
    const params = new URLSearchParams({ ...query, limit, offset: words.length });
    const page = await (await read(`?${params}`)).json();
    total = page.pagination.total;
    words.push(...page.terms.map(name));
    if (!page.terms.length) break;
  } while (words.length < total);
  expect(words).toHaveLength(total);
  return words;
}

/** The words of the CSV in order. A word has one row for each of its translations. */
async function inCsv(query) {
  const res = await read(`/export?${new URLSearchParams({ ...query, format: 'csv' })}`);
  return [...new Set(parse(await res.text(), { columns: true }).map(name))];
}

const inJson = async (query) =>
  (await read(`/export?${new URLSearchParams({ ...query, format: 'json' })}`)).json();

beforeAll(async () => {
  ({ db } = freshMigratedDb());
  const realLog = console.log;
  console.log = () => {}; // seedBooks narrates to stdout
  try {
    seedBooks(db);
  } finally {
    console.log = realLog;
  }
  db.prepare(
    `INSERT OR REPLACE INTO book_subject_mapping (book_id, primary_subject)
     SELECT id, ? FROM registered_books WHERE slug = ?`
  ).run(OWN, BOOK);
  terminologyService = require('../services/terminologyService');
  terminologyService._setTestDb(db);

  const { createToken } = require('../services/auth');
  cookie = `auth_token=${createToken({
    id: 'utflutningur',
    username: 'utflutningur@skoli.example',
    name: 'editor',
    role: 'editor',
    books: [],
  })}`;
  const app = express();
  app.use(cookieParser());
  app.use('/api/terminology', require('../routes/terminology'));
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  terminologyService._setTestDb(null);
  db.close();
  rmSync(work, { recursive: true, force: true });
});

beforeEach(() => {
  db.exec('DELETE FROM terminology_translation_subjects');
  db.exec('DELETE FROM terminology_translations');
  db.exec('DELETE FROM terminology_headwords');
});

describe('the export holds the words of the list', () => {
  beforeEach(() => {
    for (const subject of [OWN, ...FALLBACKS, OUTSIDE]) {
      insertTerm(`carbon ${subject}`, [[subject, 'approved']]);
      insertTerm(`water ${subject}`, [[subject, 'proposed']]);
    }
    insertTerm(
      'carbon everywhere',
      [OWN, ...FALLBACKS].map((s) => [s, 'approved'])
    );
    insertTerm('lead', [[OWN, 'approved']], 'n');
    insertTerm('lead', [[OWN, 'approved']], 'v');
    insertTerm('carbon, untranslated', []);
  });

  const LISTS = [
    ['no filter', {}],
    ['a book', { bookSlug: BOOK }],
    ['a book and a search text', { bookSlug: BOOK, q: 'carbon' }],
    ['a book and a status', { bookSlug: BOOK, status: 'proposed' }],
    ['a book and a chosen subject', { bookSlug: BOOK, subject: FALLBACKS[0] }],
    ['a chosen subject', { subject: OUTSIDE }],
    ['an Icelandic search text', { q: 'þýðing' }],
    ['a book the server does not know', { bookSlug: 'engin-slik-bok' }],
  ];

  it.each(LISTS)('as CSV: %s', async (_label, query) => {
    const words = await listed(query);
    expect(words.length).toBeGreaterThan(0);
    expect(await inCsv(query)).toEqual(words);
  });

  it.each(LISTS)('as JSON: %s', async (_label, query) => {
    const words = await listed(query);
    expect(words.length).toBeGreaterThan(0);
    const file = await inJson(query);
    expect(file.terms.map(name)).toEqual(words);
    expect(file.stats.headwords).toBe(words.length);
  });

  it('a word without a translation has a row of its own, with the Icelandic left empty', async () => {
    const res = await read('/export?format=csv&q=untranslated');
    const rows = parse(await res.text(), { columns: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ english: 'carbon, untranslated', icelandic: '', status: '' });
  });
});

describe('a glossary longer than 10,000 words', () => {
  const COUNT = 10001;
  const last = 'word 10001';

  beforeEach(() => {
    db.transaction(() => {
      for (let i = 1; i <= COUNT; i++) {
        insertTerm(`word ${String(i).padStart(5, '0')}`, [[OWN, 'approved']]);
      }
    })();
  });

  it('is exported whole as CSV', async () => {
    const words = await inCsv({ bookSlug: BOOK });
    expect(words).toHaveLength(COUNT);
    expect(words.at(-1)).toBe(last);
  });

  it('is exported whole as JSON', async () => {
    const { stats, terms } = await inJson({ bookSlug: BOOK });
    expect(stats.headwords).toBe(COUNT);
    expect(terms.at(-1).english).toBe(last);
  });

  it('is still not given whole by the list, whatever limit is asked for', async () => {
    for (const limit of ['0', '-1', 'null', '999999']) {
      const page = await (await read(`?limit=${limit}`)).json();
      expect(page.terms.length).toBeLessThanOrEqual(200);
    }
  });
});

// A prepared statement holds memory of its own. With three to a word, loading 29,000 made-up words took the process to
// 850 MB; with three in all, to 185 (measured 2026-12-24). So an export without a limit needs a number that stays put.
it('the number of statements prepared does not grow with the number of words', async () => {
  const statementsFor = async (words) => {
    db.exec('DELETE FROM terminology_headwords');
    for (let i = 0; i < words; i++) insertTerm(`word ${i}`, [[OWN, 'approved']]);
    let prepared = 0;
    db.prepare = function (...args) {
      prepared += 1;
      return Object.getPrototypeOf(db).prepare.apply(db, args);
    };
    try {
      expect(await inCsv({})).toHaveLength(words);
    } finally {
      delete db.prepare;
    }
    return prepared;
  };
  const forTwo = await statementsFor(2);
  expect(forTwo).toBeGreaterThan(0);
  expect(await statementsFor(40)).toBe(forTwo);
});
