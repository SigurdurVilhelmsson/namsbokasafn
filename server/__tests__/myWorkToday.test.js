/**
 * What the front page's data (GET /api/my-work/today) tells an editor (interface audit 2026-11-13, IA-4;
 * register §C221):
 *
 *   HM-01  the chapters assigned to them, each with a link into the editor (no page listed them);
 *   HM-03  a reviewer's question and a rejection as two kinds, with the first words of the text concerned
 *          (both were "Breytingar óskast" with "Laga nú", and neither named the sentence);
 *   HM-04  a link that opens the row, not only the module.
 *
 * Requests go through the real router with real tokens.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: the DB path and JWT config are read at module load.
const work = mkdtempSync(path.join(tmpdir(), 'my-work-today-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const express = require('express');
const cookieParser = require('cookie-parser');
const { plantAssignment } = require('./helpers/plantAssignment.cjs');

let server;
let base;
let createToken;
let BOOK;

const EDITOR = { id: 'p-heim-editor', username: 'heim.editor@skoli.example', role: 'editor' };
const NEW_EDITOR = { id: 'p-heim-new', username: 'heim.new@skoli.example', role: 'editor' };

beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  ({ createToken } = require('../services/auth'));
  const { VALID_BOOKS } = require('../config');
  if (!VALID_BOOKS.length) VALID_BOOKS.push('efnafraedi-2e');
  BOOK = VALID_BOOKS[0];

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const addUser = db.prepare(
    `INSERT INTO users (provider_id, provider_username, display_name, role, is_active)
     VALUES (?, ?, ?, 'editor', 1)`
  );
  const editorRow = Number(addUser.run(EDITOR.id, EDITOR.username, 'Heim Editor').lastInsertRowid);
  addUser.run(NEW_EDITOR.id, NEW_EDITOR.username, 'Heim New');

  const addEdit = db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username, reviewer_username, reviewer_note, reviewed_at, created_at)
     VALUES (?, 3, 'm11111', ?, 'original', ?, ?, ?, ?, 'Yfirlesari', ?, ?, ?)`
  );
  addEdit.run(
    BOOK,
    'm11111:para:fs-question',
    'Efnið er [[i:vatn]] og annað sem kemur fram í löngum texta sem nær langt út fyrir það sem sýnt er á forsíðunni',
    'discuss',
    EDITOR.id,
    EDITOR.username,
    'Á þetta að vera í nútíð eða þátíð?',
    '2026-11-13 10:00:00',
    '2026-11-13 09:00:00'
  );
  addEdit.run(
    BOOK,
    'm11111:para:fs-rejected',
    'Hafnaður texti',
    'rejected',
    EDITOR.id,
    EDITOR.username,
    'Rangt hugtak',
    '2026-11-13 09:30:00',
    '2026-11-13 09:00:00'
  );
  // Fixture rows, planted: assigning is gated (G1.13 spec §6.5), and this file tests the front page.
  plantAssignment(db, { userId: editorRow, book: BOOK, chapter: 2 });
  plantAssignment(db, { userId: editorRow, book: BOOK, chapter: -1 });
  db.close();

  const app = express();
  app.use(cookieParser());
  app.use('/api/my-work', require('../routes/my-work'));
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

async function today(person) {
  const token = createToken({
    id: person.id,
    username: person.username,
    name: person.username,
    role: person.role,
    books: [],
  });
  const res = await fetch(`${base}/api/my-work/today`, {
    headers: { cookie: `auth_token=${token}` },
  });
  expect(res.status).toBe(200);
  return res.json();
}

describe('the chapters assigned to the reader (HM-01)', () => {
  it('lists each assigned chapter with a link into the editor', async () => {
    const data = await today(EDITOR);
    const chapters = data.assignedChapters.map((c) => [c.book, c.chapter]);
    expect(chapters).toEqual([
      [BOOK, -1],
      [BOOK, 2],
    ]);
    const two = data.assignedChapters.find((c) => c.chapter === 2);
    expect(two.editorUrl).toBe(`/editor?book=${BOOK}&chapter=2`);
    expect(typeof two.bookLabel).toBe('string');
  });

  it('is an empty list for an editor with no chapter, and for a session with no account row', async () => {
    expect((await today(NEW_EDITOR)).assignedChapters).toEqual([]);
    const guest = { id: 'p-no-row', username: 'gestur@skoli.example', role: 'viewer' };
    expect((await today(guest)).assignedChapters).toEqual([]);
  });
});

describe("GET /chapters: the same list, for the editor's chapter picker (§C307 B7)", () => {
  const ask = (headers) => fetch(`${base}/api/my-work/chapters`, { headers });
  const as = (person) => ({
    cookie: `auth_token=${createToken({ ...person, name: person.username, books: [] })}`,
  });

  it('is what Heim lists', async () => {
    const res = await ask(as(EDITOR));
    expect(res.status).toBe(200);
    const { chapters } = await res.json();
    expect(chapters).toHaveLength(2); // control: two empty lists would agree as well
    expect(chapters).toEqual((await today(EDITOR)).assignedChapters);
  });

  it('is empty for a session with no account row, and creates none', async () => {
    const guest = { id: 'p-no-row', username: 'gestur@skoli.example', role: 'viewer' };
    expect(await (await ask(as(guest))).json()).toEqual({ chapters: [] });
    expect(require('../services/userService').findByProviderId(guest.id)).toBeFalsy();
  });

  it('refuses a request that is not signed in', async () => {
    expect((await ask({})).status).toBe(401);
  });
});

describe('a question and a rejection are two kinds (HM-03), and each opens its row (HM-04)', () => {
  it('a discussion is a question, and a rejection is a rejection', async () => {
    const data = await today(EDITOR);
    const byKind = Object.fromEntries(data.allTasks.map((t) => [t.kind, t]));
    expect(Object.keys(byKind).sort()).toEqual(['question', 'rejected']);
    expect(byKind.question.notes).toBe('Á þetta að vera í nútíð eða þátíð?');
    expect(byKind.rejected.notes).toBe('Rangt hugtak');
  });

  it('carries the first words of the text, without markers', async () => {
    const { allTasks } = await today(EDITOR);
    const question = allTasks.find((t) => t.kind === 'question');
    expect(question.excerpt.startsWith('Efnið er vatn og annað')).toBe(true);
    expect(question.excerpt).not.toContain('[[');
    expect(question.excerpt.length).toBeLessThanOrEqual(81);
    expect(question.excerpt.endsWith('…')).toBe(true);
    expect(allTasks.find((t) => t.kind === 'rejected').excerpt).toBe('Hafnaður texti');
  });

  it("each task's link names its segment", async () => {
    const { allTasks } = await today(EDITOR);
    const question = allTasks.find((t) => t.kind === 'question');
    const url = new URL(question.editorUrl, 'http://x');
    expect(url.pathname).toBe('/segment-editor');
    expect(url.searchParams.get('book')).toBe(BOOK);
    expect(url.searchParams.get('module')).toBe('m11111');
    expect(url.searchParams.get('segment')).toBe('m11111:para:fs-question');
  });
});

// ─── IR-21: every returned row the reader can still act on ─────────────────────────────────────────────────

/**
 * IR-21 (design three, 2026-12-13; approved with its question 2 on 2026-12-19). Heim read the 20 newest
 * decisions and only then looked for returned rows among them, so after 20 approvals an older returned row
 * was gone from Heim; the list after the first stopped at five; and the author was matched by sign-in
 * address. A returned row now leaves Heim only when the reader can no longer act on it: a rejection they
 * have since confirmed, or a row someone else has since edited (it would open on a newer edit that shows
 * no reason).
 */
describe('IR-21: Heim lists every returned row the reader can still act on', () => {
  const MANY = { id: 'p-heim-many', username: 'heim.many@skoli.example', role: 'editor' };
  const RENAMED = {
    id: 'p-heim-renamed',
    username: 'heim.renamed.ny@skoli.example',
    role: 'editor',
  };
  const SOLO = { id: 'p-heim-solo', username: 'heim.solo@skoli.example', role: 'editor' };
  const SOMEONE_ELSE = 'p-heim-someone-else';
  // editor_id is a TEXT column that can hold "99999.0" for user 99999 (reviewPolicy's isSameAuthor).
  const NUMERIC = { id: 99999, username: 'heim.numeric@skoli.example', role: 'editor' };

  beforeAll(() => {
    const Database = require('better-sqlite3');
    const db = new Database(process.env.SESSIONS_DB_PATH);
    const addEdit = db.prepare(
      `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
         status, editor_id, editor_username, reviewer_username, reviewer_note, reviewed_at, created_at)
       VALUES (?, 4, ?, ?, 'original', ?, ?, ?, ?, 'Yfirlesari', 'Athugasemd', ?, ?)`
    );
    const edit = (person, moduleId, seg, status, reviewedAt, createdAt, editorId = person.id) =>
      addEdit.run(
        BOOK,
        moduleId,
        `${moduleId}:para:${seg}`,
        `Texti ${seg}`,
        status,
        editorId,
        person.username,
        reviewedAt,
        createdAt
      );

    // MANY: seven returned rows, then twenty-five newer approvals.
    for (let i = 1; i <= 7; i += 1) {
      edit(
        MANY,
        'm22222',
        `r${i}`,
        i % 2 ? 'rejected' : 'discuss',
        `2026-11-20 10:0${i}:00`,
        '2026-11-20 09:00:00'
      );
    }
    for (let i = 1; i <= 25; i += 1) {
      const t = `2026-12-${String(1 + (i % 9)).padStart(2, '0')} 1${i % 10}:00:00`;
      edit(MANY, 'm22222', `a${i}`, 'approved', t, '2026-11-30 09:00:00');
    }

    // RENAMED: one row saved under an earlier sign-in address (same account), and one row that carries the
    // reader's address but another account's id.
    addEdit.run(
      BOOK,
      'm44444',
      'm44444:para:own',
      'Texti own',
      'rejected',
      RENAMED.id,
      'heim.renamed.gamalt@skoli.example',
      '2026-11-20 10:00:00',
      '2026-11-20 09:00:00'
    );
    addEdit.run(
      BOOK,
      'm44444',
      'm44444:para:not-own',
      'Texti not-own',
      'rejected',
      SOMEONE_ELSE,
      RENAMED.username,
      '2026-11-20 10:00:00',
      '2026-11-20 09:00:00'
    );

    addEdit.run(
      BOOK,
      'm55555',
      'm55555:para:numeric',
      'Texti numeric',
      'rejected',
      '99999.0',
      NUMERIC.username,
      '2026-11-20 10:00:00',
      '2026-11-20 09:00:00'
    );

    // SOLO: what removes a returned row, each with its control.
    const t0 = ['2026-11-20 10:00:00', '2026-11-20 09:00:00'];
    edit(SOLO, 'm33333', 'confirmed', 'rejected', ...t0);
    edit(SOLO, 'm33333', 'confirmed-then-lapsed', 'rejected', ...t0);
    edit(SOLO, 'm33333', 'question-confirmed', 'discuss', ...t0);
    edit(SOLO, 'm33333', 'edited-since', 'rejected', ...t0);
    edit(SOLO, 'm33333', 'question-edited-since', 'discuss', ...t0);
    edit(SOLO, 'm33333', 'edited-before', 'rejected', ...t0);
    // A returned row stranded beside the reader's own newer edit: saves before migration 039 never
    // superseded it (segmentEditorService's comment at its update path), so production can hold one.
    edit(SOLO, 'm33333', 'own-newer', 'rejected', ...t0);
    edit(SOLO, 'm33333', 'own-newer', 'pending', null, '2026-11-21 09:00:00');
    const other = { id: SOMEONE_ELSE, username: 'yfirlesari@skoli.example' };
    edit(other, 'm33333', 'edited-since', 'pending', null, '2026-11-21 09:00:00');
    edit(
      other,
      'm33333',
      'question-edited-since',
      'approved',
      '2026-11-22 09:00:00',
      '2026-11-21 09:00:00'
    );
    edit(
      other,
      'm33333',
      'edited-before',
      'approved',
      '2026-11-19 10:00:00',
      '2026-11-19 09:00:00'
    );

    const accept = db.prepare(
      `INSERT INTO segment_acceptances (book, chapter, module_id, segment_id, accepted_content, accepted_by,
         accepted_by_username, status, superseded_at)
       VALUES (?, 4, 'm33333', ?, 'Texti', ?, ?, ?, ?)`
    );
    accept.run(BOOK, 'm33333:para:confirmed', SOLO.id, SOLO.username, 'active', null);
    accept.run(
      BOOK,
      'm33333:para:confirmed-then-lapsed',
      SOLO.id,
      SOLO.username,
      'superseded',
      '2026-11-21 09:00:00'
    );
    accept.run(BOOK, 'm33333:para:question-confirmed', SOLO.id, SOLO.username, 'active', null);
    db.close();
  });

  const segmentsOf = (tasks) =>
    tasks.map((t) => new URL(t.editorUrl, 'http://x').searchParams.get('segment'));

  it('keeps an older returned row after twenty newer approvals', async () => {
    const { allTasks } = await today(MANY);
    expect(segmentsOf(allTasks).sort()).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((i) => `m22222:para:r${i}`)
    );
  });

  it('lists every row after the first, newest decision first', async () => {
    const data = await today(MANY);
    expect(segmentsOf([data.currentTask])).toEqual(['m22222:para:r7']);
    expect(segmentsOf(data.upNext)).toEqual([6, 5, 4, 3, 2, 1].map((i) => `m22222:para:r${i}`));
    expect(data.quickStats.changesRequested).toBe(7);
    expect(data.quickStats.totalTasks).toBe(7);
  });

  it('matches the author by account, not by sign-in address', async () => {
    const { allTasks } = await today(RENAMED);
    expect(segmentsOf(allTasks)).toEqual(['m44444:para:own']);
  });

  it('matches a numeric account id stored as text ("99999.0" is user 99999)', async () => {
    expect(segmentsOf((await today(NUMERIC)).allTasks)).toEqual(['m55555:para:numeric']);
  });

  it('drops a rejection the reader has since confirmed, and only while the confirmation stands', async () => {
    const segs = segmentsOf((await today(SOLO)).allTasks);
    expect(segs).not.toContain('m33333:para:confirmed');
    expect(segs).toContain('m33333:para:confirmed-then-lapsed');
  });

  it('keeps a question whose row is confirmed: a confirmation does not answer it', async () => {
    expect(segmentsOf((await today(SOLO)).allTasks)).toContain('m33333:para:question-confirmed');
  });

  it('drops a returned row someone else has since edited, and keeps one they edited before it', async () => {
    const segs = segmentsOf((await today(SOLO)).allTasks);
    expect(segs).not.toContain('m33333:para:edited-since');
    expect(segs).not.toContain('m33333:para:question-edited-since');
    expect(segs).toContain('m33333:para:edited-before');
  });

  it("keeps a returned row beside the reader's own newer edit: question 2 is about someone else's", async () => {
    expect(segmentsOf((await today(SOLO)).allTasks)).toContain('m33333:para:own-newer');
  });

  it("the detailed view counts and lists the same rows as Heim's card", async () => {
    const token = createToken({
      id: MANY.id,
      username: MANY.username,
      name: MANY.username,
      role: MANY.role,
      books: [],
    });
    const res = await fetch(`${base}/api/my-work`, { headers: { cookie: `auth_token=${token}` } });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.summary.changesRequestedCount).toBe(7);
    expect(segmentsOf(data.changesRequested).sort()).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((i) => `m22222:para:r${i}`)
    );
  });
});

// ─── IR-19: an answer reaches the person who asked ─────────────────────────────────────────────────────────

/**
 * IR-19, the rest (design three, 2026-12-13; approved with its question 3 on 2026-12-19). The answer to a
 * reviewer's question was shown only inside the unit. Heim now lists, for the person who asked, each question
 * whose newest reply is someone else's: the first words of that reply, who wrote it, and a link to the row. At
 * the same time the question leaves the author's Heim, and comes back when the asker, or anyone else, writes.
 */
describe('IR-19: answers reach the person who asked, and leave the author until someone writes again', () => {
  const ASKER = { id: 'p-heim-asker', username: 'heim.asker@skoli.example', role: 'head-editor' };
  const AUTHOR = { id: 'p-heim-author', username: 'heim.author@skoli.example', role: 'editor' };
  const THIRD = { id: 'p-heim-third', username: 'heim.third@skoli.example', role: 'editor' };
  const ASKED_AT = '2026-11-20 10:00:00';

  beforeAll(() => {
    const Database = require('better-sqlite3');
    const db = new Database(process.env.SESSIONS_DB_PATH);
    const addEdit = db.prepare(
      `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
         status, editor_id, editor_username, reviewer_id, reviewer_username, reviewer_note, reviewed_at, created_at)
       VALUES (?, 6, 'm77777', ?, 'original', ?, ?, ?, ?, ?, ?, 'Spurning', ?, ?)`
    );
    const ids = {};
    const edit = (
      seg,
      {
        by = AUTHOR,
        status = 'discuss',
        asker = ASKER,
        reviewedAt = ASKED_AT,
        createdAt = '2026-11-20 09:00:00',
      } = {}
    ) => {
      ids[seg] = Number(
        addEdit.run(
          BOOK,
          `m77777:para:${seg}`,
          `Texti ${seg}`,
          status,
          by.id,
          by.username,
          asker ? asker.id : null,
          asker ? asker.username : null,
          reviewedAt,
          createdAt
        ).lastInsertRowid
      );
    };
    const addReply = db.prepare(
      `INSERT INTO segment_discussions (segment_edit_id, user_id, username, comment, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const reply = (seg, who, at, text = `Svar ${who.username}`) =>
      addReply.run(ids[seg], who.id, who.username, text, at);

    edit('answered');
    reply(
      'answered',
      AUTHOR,
      '2026-11-20 11:00:00',
      'Þetta á að vera í [[i:nútíð]], eins og í fyrri kafla og víðar í bókinni þar sem talað er um sama efni'
    );
    edit('unanswered');
    edit('asker-wrote-last');
    reply('asker-wrote-last', AUTHOR, '2026-11-20 11:00:00');
    reply('asker-wrote-last', ASKER, '2026-11-20 12:00:00');
    edit('reply-before-question');
    reply('reply-before-question', AUTHOR, '2026-11-19 10:00:00');
    edit('third-wrote-last');
    reply('third-wrote-last', AUTHOR, '2026-11-20 11:00:00');
    reply('third-wrote-last', THIRD, '2026-11-20 12:30:00');
    edit('same-second', {});
    reply('same-second', ASKER, '2026-11-20 11:00:00');
    reply('same-second', AUTHOR, '2026-11-20 11:00:00');
    edit('own-question', { by: ASKER });
    reply('own-question', ASKER, '2026-11-20 11:00:00');
    edit('own-question-answered', { by: ASKER });
    reply('own-question-answered', AUTHOR, '2026-11-20 11:00:00');
    edit('edited-since');
    reply('edited-since', AUTHOR, '2026-11-20 11:00:00');
    edit('edited-since', {
      by: THIRD,
      status: 'pending',
      asker: null,
      reviewedAt: null,
      createdAt: '2026-11-21 09:00:00',
    });
    edit('decided', { status: 'approved' });
    reply('decided', AUTHOR, '2026-11-20 11:00:00');
    db.close();
  });

  const segs = (rows) =>
    (rows || []).map((t) => new URL(t.editorUrl, 'http://x').searchParams.get('segment'));
  const seg = (s) => `m77777:para:${s}`;

  it("lists for the asker each question whose newest reply is someone else's, newest answer first", async () => {
    const { answers } = await today(ASKER);
    expect(segs(answers)).toEqual([seg('third-wrote-last'), seg('same-second'), seg('answered')]);
  });

  it('carries the first words of the answer, who wrote it, and a link to the row', async () => {
    const { answers } = await today(ASKER);
    const a = answers.find((x) => x.editorUrl.includes('answered'));
    expect(a.excerpt.startsWith('Þetta á að vera í nútíð, eins og')).toBe(true);
    expect(a.excerpt).not.toContain('[[');
    expect(a.excerpt.endsWith('…')).toBe(true);
    expect(a.answeredBy).toBe(AUTHOR.username);
    const url = new URL(a.editorUrl, 'http://x');
    expect(url.searchParams.get('module')).toBe('m77777');
  });

  it('a reply made before the question belongs to an earlier one, and the asker writing last takes it back', async () => {
    const { answers } = await today(ASKER);
    expect(segs(answers)).not.toContain(seg('reply-before-question'));
    expect(segs(answers)).not.toContain(seg('asker-wrote-last'));
    expect(segs(answers)).not.toContain(seg('unanswered'));
  });

  it("lists no question on the asker's own edit, none on an edited-since row, and none already decided", async () => {
    const { answers } = await today(ASKER);
    expect(segs(answers)).not.toContain(seg('own-question'));
    expect(segs(answers)).not.toContain(seg('own-question-answered'));
    expect(segs(answers)).not.toContain(seg('edited-since'));
    expect(segs(answers)).not.toContain(seg('decided'));
  });

  it("the author's Heim drops a question they answered, and keeps it once anyone else writes again", async () => {
    const tasks = segs((await today(AUTHOR)).allTasks);
    expect(tasks).not.toContain(seg('answered'));
    expect(tasks).not.toContain(seg('same-second'));
    expect(tasks).toEqual(
      expect.arrayContaining([
        seg('unanswered'),
        seg('asker-wrote-last'),
        seg('reply-before-question'),
        seg('third-wrote-last'),
      ])
    );
  });

  it('a question a head editor asked on their own edit stays on their Heim, as today', async () => {
    expect(segs((await today(ASKER)).allTasks)).toContain(seg('own-question'));
  });

  it('an editor who asked nothing gets an empty list', async () => {
    expect((await today(THIRD)).answers).toEqual([]);
  });
});

/**
 * IR-19 through the real writers. The fixtures above type ids and times by hand; here "Ræða"
 * (markForDiscussion), a reply (addDiscussionComment) and "Opna aftur" (returnEditToPending) write the rows,
 * with the ids their routes pass (req.user.id, read in segment-editor.js) and the times SQLite writes
 * (CURRENT_TIMESTAMP, in whole seconds). The routes are not mounted here; the service functions are what they call.
 */
describe('IR-19 through the real writers: ask, answer, reopen and ask again', () => {
  const ASKER = { id: 'p-real-asker', username: 'real.asker@skoli.example', role: 'head-editor' };
  const AUTHOR = { id: 'p-real-author', username: 'real.author@skoli.example', role: 'editor' };
  const SEG = 'm88888:para:real';
  let editId;
  let editor;
  const answerFor = async (who) => ((await today(who)).answers || []).find((a) => a.id === editId);
  const onAuthorsHeim = async () =>
    (await today(AUTHOR)).allTasks.some(
      (t) => new URL(t.editorUrl, 'http://x').searchParams.get('segment') === SEG
    );

  beforeAll(() => {
    editor = require('../services/segmentEditorService');
    const Database = require('better-sqlite3');
    const db = new Database(process.env.SESSIONS_DB_PATH);
    editId = Number(
      db
        .prepare(
          `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
             status, editor_id, editor_username, created_at)
           VALUES (?, 7, 'm88888', ?, 'original', 'Nýr texti', 'pending', ?, ?, '2026-11-20 09:00:00')`
        )
        .run(BOOK, SEG, AUTHOR.id, AUTHOR.username).lastInsertRowid
    );
    db.close();
  });

  it('a question asked with "Ræða" waits on the author\'s Heim, and on nobody\'s answers list', async () => {
    editor.markForDiscussion(editId, ASKER.id, ASKER.username, 'Nútíð eða þátíð?');
    expect(await onAuthorsHeim()).toBe(true);
    expect(await answerFor(ASKER)).toBeUndefined();
  });

  it("the author's reply reaches the asker's list and leaves the author's Heim", async () => {
    editor.addDiscussionComment(
      editId,
      AUTHOR.id,
      AUTHOR.username,
      'Nútíð, eins og í fyrri kafla.'
    );
    const answer = await answerFor(ASKER);
    expect(answer.answeredBy).toBe(AUTHOR.username);
    expect(answer.excerpt).toBe('Nútíð, eins og í fyrri kafla.');
    expect(await onAuthorsHeim()).toBe(false);
  });

  it('after "Opna aftur" and a new question, the old reply belongs to the old question', async () => {
    editor.returnEditToPending(editId);
    await new Promise((resolve) => setTimeout(resolve, 1100)); // the next whole second
    editor.markForDiscussion(editId, ASKER.id, ASKER.username, 'Og hér?');
    expect(await answerFor(ASKER)).toBeUndefined();
    expect(await onAuthorsHeim()).toBe(true);
  });
});
