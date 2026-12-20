/**
 * IR-15 (Pass 1 design two, row 8): the row "Halda áfram við bút N" offers when an editor comes back to a unit. It is the
 * first unhandled row after the editor's own last work in the unit, read from the edits and confirmations the unit's
 * answer already carries (design three, question 4), so nothing is stored. A row that "Beita víðar" wrote (origin
 * `propagation`) is not the editor's own work. The rule lives in public/js/resume-row.js (the unit-rows.js idiom), so it
 * runs here without a page; what the page does with it is server/e2e/line-and-resume.spec.js.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const R = require('../public/js/resume-row');

const ME = 'e2e-me';
const OTHER = 'e2e-other';
// Unit order is the order of the list, not of the ids.
const IDS = [
  'para-k',
  'title-b',
  'para-a',
  'para-z',
  'para-c',
  'para-y',
  'para-d',
  'para-x',
  'para-e',
  'para-w',
];
const segments = IDS.map((segmentId) => ({ segmentId }));
const at = (n) => '2026-12-20 01:00:' + String(n).padStart(2, '0'); // SQLite's CURRENT_TIMESTAMP, UTC
const edit = (username, created_at, extra = {}) => ({
  editor_username: username,
  created_at,
  status: 'pending',
  ...extra,
});
const accept = (username, accepted_at) => ({ accepted_by_username: username, accepted_at });
const id = (place) => IDS[place - 1];

/** Own confirmation on row 3, own edit on row 5 (later), another editor's edit on row 6: the offer is row 7. */
function base() {
  return {
    segments,
    edits: { [id(5)]: [edit(ME, at(20))], [id(6)]: [edit(OTHER, at(40))] },
    acceptances: { [id(3)]: accept(ME, at(10)) },
    userName: ME,
  };
}

describe('IR-15: the row the button offers', () => {
  it('is the first unhandled row after the own last work, in unit order', () => {
    expect(R.offeredRow(base())).toEqual({ segmentId: id(7), place: 7 });
  });

  it('skips a row someone else handled: it is not own work, and it is handled', () => {
    const input = base();
    // The control: without the other editor's edit, row 6 is the offer.
    delete input.edits[id(6)];
    expect(R.offeredRow(input)).toEqual({ segmentId: id(6), place: 6 });
  });

  it('counts neither another editor\'s later work nor a later row "Beita víðar" wrote', () => {
    const input = base();
    input.edits[id(8)] = [edit(OTHER, at(50))];
    input.edits[id(9)] = [edit(ME, at(55), { origin: 'propagation' })];
    // Row 8 and 9 are now handled; the own last work is still row 5, so the offer is still row 7.
    expect(R.offeredRow(input)).toEqual({ segmentId: id(7), place: 7 });
    // The control: the same edit on row 9, written by the editor, moves the offer to row 10.
    input.edits[id(9)] = [edit(ME, at(55))];
    expect(R.offeredRow(input)).toEqual({ segmentId: id(10), place: 10 });
  });

  it('counts an own edit in any status: it was work when it was written', () => {
    const input = base();
    input.edits[id(8)] = [edit(ME, at(30), { status: 'rejected' })];
    expect(R.offeredRow(input)).toEqual({ segmentId: id(9), place: 9 });
  });

  it('reads every edit of a row, not only the newest', () => {
    const input = base();
    // The row's newest edit is someone else's; an older one is the editor's own, and the latest own work.
    input.edits[id(8)] = [edit(OTHER, at(31)), edit(ME, at(30))];
    expect(R.offeredRow(input)).toEqual({ segmentId: id(9), place: 9 });
  });

  it('takes the row further on when an edit and a confirmation share their second', () => {
    const input = base();
    input.edits = { [id(7)]: [edit(ME, at(20))] };
    input.acceptances = { [id(4)]: accept(ME, at(20)) };
    expect(R.offeredRow(input)).toEqual({ segmentId: id(8), place: 8 });
    // The same pair the other way round: still the row further on.
    input.edits = { [id(4)]: [edit(ME, at(20))] };
    input.acceptances = { [id(7)]: accept(ME, at(20)) };
    expect(R.offeredRow(input)).toEqual({ segmentId: id(8), place: 8 });
  });

  it('orders a stamp with T and Z by the time it names, as SQLite writes one without', () => {
    const input = base();
    // One second after the edit on row 5, on row 2: written as an ISO stamp it is still later.
    input.acceptances[id(2)] = accept(ME, '2026-12-20T01:00:21.000Z');
    expect(R.offeredRow(input)).toEqual({ segmentId: id(4), place: 4 });
    // The control: one second before, it is earlier, and the offer stays row 7.
    input.acceptances[id(2)] = accept(ME, '2026-12-20T01:00:19.000Z');
    expect(R.offeredRow(input)).toEqual({ segmentId: id(7), place: 7 });
  });

  it('offers nothing without own work in the unit', () => {
    const input = base();
    input.edits = { [id(6)]: [edit(OTHER, at(40))] };
    input.acceptances = { [id(3)]: accept(OTHER, at(10)) };
    expect(R.offeredRow(input)).toBeNull();
  });

  it('offers nothing when every row after the own last work is handled', () => {
    const input = base();
    for (const place of [7, 8, 9, 10]) input.acceptances[id(place)] = accept(OTHER, at(1));
    expect(R.offeredRow(input)).toBeNull();
    // The control: one row after it left unhandled is offered.
    delete input.acceptances[id(9)];
    expect(R.offeredRow(input)).toEqual({ segmentId: id(9), place: 9 });
  });

  it('offers nothing when the page does not know who is signed in', () => {
    expect(R.offeredRow({ ...base(), userName: null })).toBeNull();
    expect(R.offeredRow({ ...base(), userName: '' })).toBeNull();
  });

  it('offers nothing for a unit with no rows, and survives an answer with no edits or confirmations', () => {
    expect(R.offeredRow({ ...base(), segments: [] })).toBeNull();
    expect(
      R.offeredRow({ segments, edits: undefined, acceptances: undefined, userName: ME })
    ).toBeNull();
  });
});

describe('IR-14 and IR-15: one rule for a handled row', () => {
  it('is handled with an edit of any status or an active confirmation, as the title bar counts', () => {
    expect(R.isHandled('a', { a: [edit(OTHER, at(1), { status: 'rejected' })] }, {})).toBe(true);
    expect(R.isHandled('a', {}, { a: accept(OTHER, at(1)) })).toBe(true);
    expect(R.isHandled('a', { a: [] }, {})).toBe(false);
    expect(R.isHandled('a', undefined, undefined)).toBe(false);
  });
});
