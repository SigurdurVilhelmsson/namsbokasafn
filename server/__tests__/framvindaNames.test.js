/**
 * IR-28, the names, on Framvinda (interface design three, build note 7; section 6's wordings, approved 2026-12-19):
 *
 * - The lines that need attention name the unit by its label, in Icelandic: "9.1 Gasþrýstingur: 1 hafnað",
 *   "…: 1 í umræðu", "…: bíður yfirlestrar". The label carries the chapter, so the page stops adding "K9: ".
 * - Each unit in a chapter's table carries its `name`, "9.1 Gasþrýstingur", as the cards show it.
 * - A unit the route cannot name keeps its chapter in the line ("Kafli 9, m68750: 1 hafnað"), and naming never
 *   reorders the table or changes a number.
 *
 * Expected names come from the title reader on the real chemistry tree: no ruled title is pinned here.
 */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'framvinda-names-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const BOOK = 'efnafraedi-2e';
let handler;
let readListTitle;
let sectionOf;
let segmentParser;

function invoke(req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
      },
    };
    handler(req, res);
  });
}

async function chapter9() {
  const r = await invoke({
    params: { book: BOOK },
    query: {},
    user: { id: 'x', role: 'admin', books: [] },
  });
  expect(r.status).toBe(200);
  return r.body.chapters.find((c) => c.chapter === 9);
}

beforeAll(() => {
  require('../services/migrationRunner').runAllMigrations();
  segmentParser = require('../services/segmentParser');
  ({ readListTitle } = segmentParser);
  ({ sectionOf } = require('../services/bookDataLoader'));

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const edit = db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username)
     VALUES (?, 9, ?, ?, 'a', 'b', ?, 'u1', 'editor1')`
  );
  edit.run(BOOK, 'm68750', 'm68750:para:r', 'rejected');
  edit.run(BOOK, 'm68750', 'm68750:para:d', 'discuss');
  edit.run(BOOK, 'chapter-metadata', 'chapter:title:ch09', 'rejected');
  db.prepare(
    `INSERT INTO module_reviews (book, chapter, module_id, submitted_by, submitted_by_username)
     VALUES (?, 9, 'm68748', 'u1', 'editor1')`
  ).run(BOOK);
  db.close();

  const router = require('../routes/status');
  const layer = router.stack.find(
    (l) => l.route && l.route.path === '/:book/editorial-progress' && l.route.methods.get
  );
  handler = layer.route.stack[layer.route.stack.length - 1].handle;
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const numbered = () => sectionOf(BOOK, 'm68750') + ' ' + readListTitle(BOOK, 9, 'm68750');
const intro = () => 'Kafli 9, ' + readListTitle(BOOK, 9, 'm68748');

describe("IR-28: Framvinda's lines and table name each unit", () => {
  it('the real tree has a number and titles to show (control)', () => {
    expect(sectionOf(BOOK, 'm68750')).toBe('9.1');
    expect(sectionOf(BOOK, 'm68748')).toBe('intro');
    expect(readListTitle(BOOK, 9, 'm68750')).toBeTruthy();
    expect(readListTitle(BOOK, 9, 'm68748')).toBeTruthy();
  });

  it('the lines that need attention: the label, then the Icelandic words [English lines]', async () => {
    const ch = await chapter9();
    expect([...ch.needsAttention].sort()).toEqual(
      [
        numbered() + ': 1 hafnað',
        numbered() + ': 1 í umræðu',
        intro() + ': bíður yfirlestrar',
        'Kafli 9, Lýsigögn kafla: 1 hafnað',
      ].sort()
    );
  });

  it("naming reorders no chapter's table (the copies matter: enrichModules sorts its argument)", async () => {
    const r = await invoke({
      params: { book: BOOK },
      query: {},
      user: { id: 'x', role: 'admin', books: [] },
    });
    expect(r.body.chapters.length).toBeGreaterThan(20);
    for (const c of r.body.chapters) {
      expect(
        c.moduleDetails.map((m) => m.moduleId),
        'chapter ' + c.chapter
      ).toEqual(segmentParser.listChapterModules(BOOK, c.chapter).map((m) => m.moduleId));
    }
  });

  it("the chapter's table: each unit its name [no name sent]", async () => {
    const ch = await chapter9();
    const by = Object.fromEntries(ch.moduleDetails.map((m) => [m.moduleId, m]));
    expect(by.m68750.name).toBe(numbered());
    expect(by.m68748.name).toBe(readListTitle(BOOK, 9, 'm68748'));
    expect(by['chapter-metadata'].name).toBe('Lýsigögn kafla');
  });

  it('a failure to name keeps the chapter in each line, the order and every number', async () => {
    const plain = await chapter9();
    const loader = require('../services/bookDataLoader');
    const spy = vi.spyOn(loader, 'enrichModules').mockImplementation(() => {
      throw new Error('planted');
    });
    try {
      const ch = await chapter9();
      expect(spy).toHaveBeenCalled();
      expect([...ch.needsAttention].sort()).toEqual(
        [
          'Kafli 9, m68750: 1 hafnað',
          'Kafli 9, m68750: 1 í umræðu',
          'Kafli 9, m68748: bíður yfirlestrar',
          'Kafli 9, Lýsigögn kafla: 1 hafnað',
        ].sort()
      );
      const strip = (c) => c.moduleDetails.map(({ name: _name, ...rest }) => rest);
      expect(strip(ch)).toEqual(strip(plain));
      // Only the metadata unit keeps a name: "Lýsigögn kafla" needs no title.
      expect(ch.moduleDetails.filter((m) => m.name !== null).map((m) => m.moduleId)).toEqual([
        'chapter-metadata',
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});
