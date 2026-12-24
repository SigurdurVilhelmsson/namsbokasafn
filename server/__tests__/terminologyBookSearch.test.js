/**
 * §C313: a search in Orðasafn limited to a book covers every subject the book's hints use, not only the book's
 * own. Until 2026-12-24 it covered the primary subject alone, so chemistry's search hid `carbon dioxide`, which
 * the old glossary tags biology.
 *
 * The hints' subjects come from book_domain_priority (conceptResolver.buildScope reads it, lib/domains.js owns it),
 * so these tests compare with that map and never with a list typed here: a change of a book's order or subjects
 * must not turn them red.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'module';
import path from 'path';
import os from 'os';

// Before every server require: routes/terminology.js reaches activityLog, which would open the real sessions.db.
process.env.SESSIONS_DB_PATH = path.join(os.tmpdir(), `term-book-search-${process.pid}.db`);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const require = createRequire(import.meta.url);
const terminologyService = require('../services/terminologyService');
const freshMigratedDb = require('./helpers/freshMigratedDb');
const { seedBooks } = require('../scripts/lib/scratchCorpus');
const { buildScope } = require('../lib/conceptResolver');
const { BOOK_DOMAIN_PRIORITY } = require('../lib/domains');

const BOOK = 'efnafraedi-2e';
const [OWN, ...FALLBACKS] = BOOK_DOMAIN_PRIORITY[BOOK];
const OUTSIDE = 'mathematics'; // left out of chemistry's subjects on purpose (lib/domains.js)

let db;
let search;

/** Register a book that has no row in book_domain_priority. */
function registerBook(slug, primarySubject) {
  const { lastInsertRowid } = db
    .prepare("INSERT INTO registered_books (slug, title_is, registered_by) VALUES (?, ?, 'test')")
    .run(slug, slug);
  if (primarySubject) mapBook(slug, primarySubject);
  return lastInsertRowid;
}

function mapBook(slug, primarySubject) {
  db.prepare(
    `INSERT OR REPLACE INTO book_subject_mapping (book_id, primary_subject)
     SELECT id, ? FROM registered_books WHERE slug = ?`
  ).run(primarySubject, slug);
}

/** A headword with one translation per subject. */
function insertTerm(english, subjects) {
  const headword = db
    .prepare('INSERT INTO terminology_headwords (english) VALUES (?)')
    .run(english).lastInsertRowid;
  for (const subject of subjects) {
    const translation = db
      .prepare(
        "INSERT INTO terminology_translations (headword_id, icelandic, source, status) VALUES (?, ?, 'manual', 'approved')"
      )
      .run(headword, `${english}-${subject}`).lastInsertRowid;
    db.prepare(
      'INSERT INTO terminology_translation_subjects (translation_id, subject) VALUES (?, ?)'
    ).run(translation, subject);
  }
}

/** GET /api/terminology through the route's own handler. */
function get(query) {
  let answer;
  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      answer = { status: this.code || 200, body };
    },
  };
  search({ query, user: { id: 'a1', role: 'admin' } }, res);
  expect(answer.status).toBe(200);
  return { found: answer.body.terms.map((t) => t.english), total: answer.body.pagination.total };
}

beforeAll(() => {
  ({ db } = freshMigratedDb());
  const realLog = console.log;
  console.log = () => {}; // seedBooks narrates to stdout
  try {
    seedBooks(db);
  } finally {
    console.log = realLog;
  }
  mapBook(BOOK, OWN);
  terminologyService._setTestDb(db);
  const router = require('../routes/terminology');
  const layer = router.stack.find((l) => l.route && l.route.path === '/' && l.route.methods.get);
  search = layer.route.stack[layer.route.stack.length - 1].handle;
});

afterAll(() => {
  terminologyService._setTestDb(null);
  db && db.close();
});

beforeEach(() => {
  db.exec('DELETE FROM terminology_translation_subjects');
  db.exec('DELETE FROM terminology_translations');
  db.exec('DELETE FROM terminology_headwords');
});

describe('getBookSearchSubjects()', () => {
  it.each(Object.keys(BOOK_DOMAIN_PRIORITY))('%s: every subject its hints use', (slug) => {
    const hints = [...buildScope(db, slug).positionOf.keys()];
    expect(hints.length).toBeGreaterThan(0);
    expect(terminologyService.getBookSearchSubjects(slug)).toEqual(expect.arrayContaining(hints));
  });

  it("chemistry's search covers its hints' subjects and nothing else", () => {
    expect(terminologyService.getBookSearchSubjects(BOOK)).toEqual([OWN, ...FALLBACKS]);
  });

  it('a book with no hint subjects keeps its own subject', () => {
    registerBook('bok-an-roddar', 'biology');
    expect(terminologyService.getBookSearchSubjects('bok-an-roddar')).toEqual(['biology']);
  });

  it("a book's own subject is searched even when its hints do not use it", () => {
    const id = registerBook('bok-med-eigin-fag', 'microbiology');
    db.prepare(
      "INSERT INTO book_domain_priority (book_id, domain, position) VALUES (?, 'biology', 1)"
    ).run(id);
    expect(terminologyService.getBookSearchSubjects('bok-med-eigin-fag')).toEqual([
      'microbiology',
      'biology',
    ]);
  });

  it.each([null, undefined, '', 'engin-slik-bok'])('%s names no book: no subjects', (slug) => {
    expect(terminologyService.getBookSearchSubjects(slug)).toEqual([]);
  });
});

describe('GET /api/terminology limited to a book', () => {
  it.each(FALLBACKS)('finds a term tagged only %s', (subject) => {
    insertTerm('carbon dioxide', [subject]);
    expect(get({ q: 'carbon', bookSlug: BOOK }).found).toEqual(['carbon dioxide']);
  });

  it("finds a term tagged with the book's own subject", () => {
    insertTerm('carbon', [OWN]);
    expect(get({ q: 'carbon', bookSlug: BOOK }).found).toEqual(['carbon']);
  });

  it('leaves out a term tagged with a subject the hints do not use', () => {
    insertTerm('carbon dating curve', [OUTSIDE]);
    expect(get({ q: 'carbon' }).found).toEqual(['carbon dating curve']); // it is there to be found
    expect(get({ q: 'carbon', bookSlug: BOOK }).found).toEqual([]);
  });

  it('counts a term once when several of the subjects carry it', () => {
    insertTerm('carbon', [OWN, ...FALLBACKS]);
    expect(get({ q: 'carbon', bookSlug: BOOK })).toEqual({ found: ['carbon'], total: 1 });
  });

  it('a chosen subject still beats the book', () => {
    insertTerm('carbon', [OWN]);
    insertTerm('carbon dioxide', [FALLBACKS[0]]);
    expect(get({ q: 'carbon', bookSlug: BOOK, subject: OWN }).found).toEqual(['carbon']);
  });

  it('a book the server does not know narrows nothing', () => {
    insertTerm('carbon', [OUTSIDE]);
    expect(get({ q: 'carbon', bookSlug: 'engin-slik-bok' }).found).toEqual(['carbon']);
  });
});
