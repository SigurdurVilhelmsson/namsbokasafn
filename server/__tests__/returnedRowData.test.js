/**
 * IR-11 (design two, row 4): what a returned row draws for its author comes from the unit's rows as the server builds
 * them. This drives the real writes (saveSegmentEdit, then rejectEdit or markForDiscussion, the routes' own calls) and
 * reads the rows as the unit GET builds them (unitView.buildUnitRows) for the edit's author: the newest edit carries
 * its status, who returned it (reviewer_username), the reason (reviewer_note) and the proposed words (edited_content).
 * returned-row.spec.js draws the block from rows of this shape, planted on its own page.
 *
 * A real migrated database (SESSIONS_DB_PATH in a temp dir); nothing under books/ or pipeline-output/ is touched.
 */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Env BEFORE any server require: resolveDbPath()/JWT config load at import.
const work = mkdtempSync(path.join(tmpdir(), 'returned-row-data-'));
process.env.SESSIONS_DB_PATH = path.join(work, 'sessions.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'prufa-leyndarmal';

const { runAllMigrations } = require('../services/migrationRunner');
const service = require('../services/segmentEditorService');
const { buildUnitRows } = require('../lib/unitView');

const PLACE = { book: 'efnafraedi-2e', chapter: 1, moduleId: 'm97101' };
const AUTHOR = { id: 'u-author', role: 'editor', username: 'hofundur', books: [] };

beforeAll(() => runAllMigrations());
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The author's save on `segmentId`, returned by a head editor with `verb` and `note`; the author's rows after. */
function returned(segmentId, verb, note) {
  const saved = service.saveSegmentEdit({
    ...PLACE,
    segmentId,
    originalContent: 'Frumtexti.',
    editedContent: 'Tillaga höfundar.',
    editorId: AUTHOR.id,
    editorUsername: AUTHOR.username,
  });
  service[verb](saved.id, 'u-head', 'yfirlesari', note);
  const rows = buildUnitRows({ ...PLACE, segmentIds: null, viewer: AUTHOR });
  return rows.edits[segmentId][0];
}

describe('a returned row reaches its author with who, why and the words', () => {
  it('a rejection', () => {
    expect(returned('m97101:para:a', 'rejectEdit', 'Rangt hugtak.')).toMatchObject({
      status: 'rejected',
      editor_username: 'hofundur',
      reviewer_username: 'yfirlesari',
      reviewer_note: 'Rangt hugtak.',
      edited_content: 'Tillaga höfundar.',
    });
  });

  it('a question', () => {
    expect(returned('m97101:para:b', 'markForDiscussion', 'Hvers vegna?')).toMatchObject({
      status: 'discuss',
      reviewer_username: 'yfirlesari',
      reviewer_note: 'Hvers vegna?',
      edited_content: 'Tillaga höfundar.',
    });
  });

  it('a return with no reason carries a null note (the block then draws no reason line)', () => {
    expect(returned('m97101:para:c', 'rejectEdit', '').reviewer_note).toBe(null);
  });
});
