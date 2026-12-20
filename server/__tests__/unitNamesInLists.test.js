/**
 * IR-28, the names (interface design three, build note 7 and section 6's wordings): one name for each unit.
 *
 * - Where the chapter shows beside it (the cards, Yfirlestrar, the unit's own heading), a unit is named by its
 *   section number and its title, "9.1 Gasþrýstingur"; a unit with no number by its title alone (the cards stop
 *   printing "intro"); the chapter metadata unit is "Lýsigögn kafla".
 * - Where nothing else shows the chapter (Heim, Framvinda), a unit with no number carries it: "Kafli 9, Inngangur",
 *   "Viðaukar, Lotukerfið", "Kafli 9, Lýsigögn kafla". A numbered section's number already does.
 *
 * Titles come from readListTitle (unitListTitles.test.js); the route checks below compute what they expect from it on
 * the real chemistry tree, so no ruled title is pinned here.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const work = mkdtempSync(path.join(tmpdir(), 'unit-names-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const BOOK = 'efnafraedi-2e';

describe('unitName and unitLabel', () => {
  let unitName;
  let unitLabel;
  beforeAll(() => {
    ({ unitName, unitLabel } = require('../lib/unitName'));
  });

  it('names a numbered section by its number and title, in both forms [no such module]', () => {
    const m = { chapter: 9, moduleId: 'm1', section: '9.1', titleIs: 'Titill A', title: 'Title A' };
    expect(unitName(m)).toBe('9.1 Titill A');
    expect(unitLabel(m)).toBe('9.1 Titill A');
  });

  it('names a unit with no number by its title, and adds the chapter where nothing else shows it', () => {
    const m = { chapter: 9, moduleId: 'm2', section: 'intro', titleIs: 'Titill B' };
    expect(unitName(m)).toBe('Titill B');
    expect(unitLabel(m)).toBe('Kafli 9, Titill B');
  });

  it('names an appendix unit under "Viðaukar"', () => {
    const m = { chapter: -1, moduleId: 'm3', section: null, titleIs: 'Titill C' };
    expect(unitName(m)).toBe('Titill C');
    expect(unitLabel(m)).toBe('Viðaukar, Titill C');
  });

  it('names the chapter metadata unit "Lýsigögn kafla", whatever its title', () => {
    const m = { chapter: '9', moduleId: 'chapter-metadata', titleIs: 'Kaflaheiti' };
    expect(unitName(m)).toBe('Lýsigögn kafla');
    expect(unitLabel(m)).toBe('Kafli 9, Lýsigögn kafla');
  });

  it('falls back to the English title, and gives null with no title at all', () => {
    expect(unitName({ chapter: 2, moduleId: 'm4', section: '2.3', title: 'Plain' })).toBe(
      '2.3 Plain'
    );
    expect(unitName({ chapter: 2, moduleId: 'm5', section: '2.4' })).toBeNull();
    expect(unitLabel({ chapter: 2, moduleId: 'm5', section: '2.4' })).toBeNull();
  });
});

describe('the routes send each unit its name', () => {
  let server;
  let base;
  let token;
  let readListTitle;
  let segmentParser;
  let enrichModules;

  beforeAll(async () => {
    require('../services/migrationRunner').runAllMigrations();
    segmentParser = require('../services/segmentParser');
    ({ readListTitle } = segmentParser);
    ({ enrichModules } = require('../services/bookDataLoader'));
    const { createToken } = require('../services/auth');
    const Database = require('better-sqlite3');
    const db = new Database(process.env.SESSIONS_DB_PATH);
    const addEdit = db.prepare(
      `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
         status, editor_id, editor_username, created_at)
       VALUES (?, ?, ?, ?, 'a', 'b', 'pending', 'e1', 'editor@skoli.example', '2026-12-01 08:00:00')`
    );
    addEdit.run(BOOK, 9, 'm68750', 'm68750:para:1');
    addEdit.run(BOOK, 9, 'm68748', 'm68748:para:1');
    addEdit.run(BOOK, 9, 'chapter-metadata', 'chapter:title:ch09');
    addEdit.run(BOOK, -1, 'm68859', 'm68859:para:1');
    db.close();

    const express = require('express');
    const cookieParser = require('cookie-parser');
    const app = express();
    app.use(cookieParser());
    app.use('/api/segment-editor', require('../routes/segment-editor'));
    app.use('/api/localization-editor', require('../routes/localization-editor'));
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
    token = createToken({
      id: 'p-admin',
      username: 'admin@skoli.example',
      name: 'Admin',
      role: 'admin',
      books: [],
    });
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(work, { recursive: true, force: true });
  });

  const get = async (p) => {
    const r = await fetch(base + p, { headers: { cookie: 'auth_token=' + token } });
    expect(r.status, p).toBe(200);
    return r.json();
  };

  it('the real tree has Icelandic titles to show (control)', () => {
    for (const [ch, m] of [
      [9, 'm68750'],
      [9, 'm68748'],
      [-1, 'm68859'],
    ]) {
      expect(readListTitle(BOOK, ch, m), m).toBeTruthy();
    }
  });

  it('Yfirlestrar: number and title, no "intro", the metadata unit by its label [no name sent]', async () => {
    const { modules } = await get('/api/segment-editor/review-list');
    const by = Object.fromEntries(modules.map((r) => [r.moduleId, r]));
    expect(by.m68750.name).toBe('9.1 ' + readListTitle(BOOK, 9, 'm68750'));
    expect(by.m68748.name).toBe(readListTitle(BOOK, 9, 'm68748'));
    expect(by['chapter-metadata'].name).toBe('Lýsigögn kafla');
    expect(by.m68859.name).toBe(readListTitle(BOOK, -1, 'm68859'));
  });

  it('the cards: the same names', async () => {
    const { modules } = await get('/api/segment-editor/' + BOOK + '/9');
    const by = Object.fromEntries(modules.map((r) => [r.moduleId, r]));
    expect(by.m68750.name).toBe('9.1 ' + readListTitle(BOOK, 9, 'm68750'));
    expect(by.m68748.name).toBe(readListTitle(BOOK, 9, 'm68748'));
    expect(by['chapter-metadata'].name).toBe('Lýsigögn kafla');
  });

  it("the metadata unit is not given its chapter's title as its own", async () => {
    const { modules } = await get('/api/segment-editor/' + BOOK + '/9');
    const meta = modules.find((r) => r.moduleId === 'chapter-metadata');
    expect(meta.titleIs ?? null).toBeNull();
  });

  it("the unit's heading: the card's name, from the unit's own answer [no name sent]", async () => {
    const unit = await get('/api/segment-editor/' + BOOK + '/9/m68750');
    expect(unit.name).toBe('9.1 ' + readListTitle(BOOK, 9, 'm68750'));
    const meta = await get('/api/segment-editor/' + BOOK + '/9/chapter-metadata');
    expect(meta.name).toBe('Lýsigögn kafla');
  });

  // [USER] 2026-12-20, V17 (b): design three keeps Pass 2's names until after the study (its section 3), so Pass 2's
  // list of units reads no served title and shows what it showed before IR-28, the data file's. Its chapter box keeps
  // the corrected chapter titles, as section 2 has them change "in the menus". Neither value is pinned: both are
  // computed from the readers, so a later ruling on a title changes nothing here.
  it("Pass 2's list keeps today's titles, the data file's, never the served one [V17 (b)]", async () => {
    const { modules } = await get('/api/localization-editor/' + BOOK + '/9');
    const today = segmentParser.listChapterModules(BOOK, 9);
    enrichModules(BOOK, today);
    const shown = (r) => [r.moduleId, r.titleIs ?? null, r.title ?? null];
    expect(modules.map(shown)).toEqual(today.map(shown));
    const m = modules.find((r) => r.moduleId === 'm68750');
    // Control: the served title differs from what the list shows, so the check above can tell them apart.
    expect(m.titleIs || m.title).not.toBe(readListTitle(BOOK, 9, 'm68750'));
  });

  it("Pass 2's chapter box keeps the chapters' own titles [V17 (b)]", async () => {
    const { chapters } = await get('/api/localization-editor/' + BOOK + '/chapters');
    const five = chapters.find((c) => c.chapter === 5);
    expect(five.titleIs).toBe(readListTitle(BOOK, 5, 'chapter-metadata'));
  });
});
