/**
 * The numbers on Heim's cards (IR-21, design three 2026-12-13, approved 2026-12-19).
 *
 * - "Bíður yfirlestrar" (an editor's edits waiting for review) stopped at 50, and "Þú kláraðir í vikunni"
 *   counted only among the 20 newest decisions. Both now come from getUserHeadlineCounts.
 * - A reviewer's "Bíða þíns úrskurðar" counted every pending edit in every book, the reader's own included.
 *   It is now the number Yfirlestrar's units add up to, over the books the reader HEADS that are open to
 *   editors (every book for an admin), without the reader's own edits where self-approval is refused.
 *   "Samþykkt, bíður birtingar" is held to the same books.
 * - Yfirlestrar lists every book the reader works in (lib/activityScope's readableLogBooks); Heim counts
 *   only the books they head. The last test shows the two side by side.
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
const work = mkdtempSync(path.join(tmpdir(), 'heim-counts-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const express = require('express');
const cookieParser = require('cookie-parser');
const { plantAssignment } = require('./helpers/plantAssignment.cjs');

const CHEM = 'efnafraedi-2e'; // open to editors, refuses self-approval, apply held (§C203)
const BIO = 'liffraedi-2e'; // closed to editors

const EDITOR = { id: 'p-counts-editor', username: 'counts.editor@skoli.example', role: 'editor' };
const HEAD = { id: 'p-counts-head', username: 'counts.head@skoli.example', role: 'head-editor' };
const HEAD_ELSEWHERE = {
  id: 'p-counts-head-bio',
  username: 'counts.head.bio@skoli.example',
  role: 'head-editor',
};
const ADMIN = { id: 'p-counts-admin', username: 'counts.admin@skoli.example', role: 'admin' };

let server;
let base;
let createToken;
let headElsewhereRow;

beforeAll(async () => {
  require('../services/migrationRunner').runAllMigrations();
  ({ createToken } = require('../services/auth'));

  const Database = require('better-sqlite3');
  const db = new Database(process.env.SESSIONS_DB_PATH);
  const addUser = db.prepare(
    `INSERT INTO users (provider_id, provider_username, display_name, role, is_active)
     VALUES (?, ?, ?, ?, 1)`
  );
  const rowOf = (p) => Number(addUser.run(p.id, p.username, p.username, p.role).lastInsertRowid);
  rowOf(EDITOR);
  const headRow = rowOf(HEAD);
  headElsewhereRow = rowOf(HEAD_ELSEWHERE);
  const access = db.prepare(
    `INSERT INTO user_book_access (user_id, book_slug, role_for_book) VALUES (?, ?, 'head-editor')`
  );
  access.run(headRow, CHEM);
  access.run(headRow, BIO);
  access.run(headElsewhereRow, BIO);
  // Heads only biology, and edits a chemistry chapter: Yfirlestrar lists chemistry for them.
  plantAssignment(db, { userId: headElsewhereRow, book: CHEM, chapter: 5 });

  const edit = db.prepare(
    `INSERT INTO segment_edits (book, chapter, module_id, segment_id, original_content, edited_content,
       status, editor_id, editor_username, reviewed_at, created_at)
     VALUES (?, 1, ?, ?, 'original', 'breytt', ?, ?, ?, ?, '2026-12-01 09:00:00')`
  );
  const seg = (m, i) => [m, `${m}:para:s${i}`];
  // Sixty of the editor's chemistry edits wait for review, and two in biology.
  for (let i = 1; i <= 60; i += 1)
    edit.run(CHEM, ...seg('m60000', i), 'pending', EDITOR.id, EDITOR.username, null);
  for (let i = 1; i <= 2; i += 1)
    edit.run(BIO, ...seg('m63000', i), 'pending', EDITOR.id, EDITOR.username, null);
  // The head editor's own chemistry edit, waiting.
  edit.run(CHEM, ...seg('m62000', 1), 'pending', HEAD.id, HEAD.username, null);
  // Twenty-five of the editor's edits approved this week (chemistry), and one long ago in biology,
  // not yet applied: biology's unit is ready to apply; chemistry's never is (held).
  const weekAgoish = db.prepare("SELECT datetime('now', '-1 day') AS t").get().t;
  for (let i = 1; i <= 25; i += 1) {
    edit.run(CHEM, ...seg('m61000', i), 'approved', EDITOR.id, EDITOR.username, weekAgoish);
  }
  edit.run(BIO, ...seg('m64000', 1), 'approved', EDITOR.id, EDITOR.username, '2026-01-10 10:00:00');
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
  const token = createToken({ ...person, name: person.username, books: [] });
  const res = await fetch(`${base}/api/my-work/today`, {
    headers: { cookie: `auth_token=${token}` },
  });
  expect(res.status).toBe(200);
  return res.json();
}

describe("an editor's own numbers", () => {
  it('counts every edit waiting for review: it stopped at 50', async () => {
    expect((await today(EDITOR)).quickStats.pendingReview).toBe(62);
  });

  it("counts the week's approvals beyond the 20 newest decisions", async () => {
    expect((await today(EDITOR)).quickStats.completedThisWeek).toBe(25);
  });
});

describe('what a reviewer can decide', () => {
  it('an admin counts every book', async () => {
    const { adminStats } = await today(ADMIN);
    expect(adminStats.globalPendingCount).toBe(63);
    expect(adminStats.readyToApplyCount).toBe(1);
  });

  it('a head editor counts the books they head that are open to editors, without their own edits', async () => {
    const { adminStats } = await today(HEAD);
    expect(adminStats.globalPendingCount).toBe(60);
    expect(adminStats.readyToApplyCount).toBe(0);
  });

  it('Yfirlestrar lists every book the reader works in; Heim counts only the books they head', async () => {
    const { readableLogBooks } = require('../lib/activityScope');
    const userService = require('../services/userService');
    const row = userService.findByProviderId(HEAD_ELSEWHERE.id);
    const asServerSeesThem = {
      id: HEAD_ELSEWHERE.id,
      role: row.role,
      books: userService.getHeadEditorBooks(row),
    };
    expect(readableLogBooks(asServerSeesThem)).toContain(CHEM);

    const { adminStats } = await today(HEAD_ELSEWHERE);
    expect(adminStats.globalPendingCount).toBe(0);
    expect(adminStats.readyToApplyCount).toBe(0);
  });
});
