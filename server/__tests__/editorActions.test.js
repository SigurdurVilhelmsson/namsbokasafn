// server/__tests__/editorActions.test.js
//
// The segment editor's click-action table and its argument-type rule (§C305 slice 2).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { EDITOR_ACTIONS, editorActionArgs } = require('../public/js/editor-actions.js');

describe('editorActionArgs', () => {
  it('a number field arrives as a number', () => {
    expect(editorActionArgs('reviewEdit', { editId: '42', verdict: 'approve' })).toEqual([
      42,
      'approve',
    ]);
  });
  it('showTermPopup gets a number, which its strict === compare needs', () => {
    const el = {};
    const args = editorActionArgs('showTermPopup', { termId: '7', element: el });
    expect(typeof args[0]).toBe('number');
  });
  it('the element is passed through as the same object', () => {
    const el = {};
    expect(editorActionArgs('showTermPopup', { termId: '7', element: el })[1]).toBe(el);
  });
  it('the suggestion buttons read the row id, not their own', () => {
    expect(
      editorActionArgs('acceptSuggestionGroup', {
        rowSegmentId: 'm1:para:a',
        groupKey: 'k',
        segmentId: 'other',
      })
    ).toEqual(['m1:para:a', 'k']);
  });
  it.each(['constructor', 'toString', '__proto__', 'noSuchAction'])('%s is not an action', (n) => {
    expect(editorActionArgs(n, {})).toBeNull();
  });
  it.each([{}, { editId: '' }, { editId: 'abc' }, { editId: '1.5' }])(
    'a bad edit id %o refuses',
    (f) => {
      expect(editorActionArgs('reopenEdit', f)).toBeNull();
    }
  );
  it.each(['0x10', '1e3', ' 7', '-1'])(
    'an edit id that is not plain decimal digits refuses: %j',
    (v) => {
      expect(editorActionArgs('reopenEdit', { editId: v })).toBeNull();
    }
  );
  it('a missing string field refuses', () => {
    expect(editorActionArgs('saveEdit', {})).toBeNull();
  });
  it.each([42, null, {}, ['x']])('a string field given %j refuses', (v) => {
    expect(editorActionArgs('saveEdit', { segmentId: v })).toBeNull();
  });
  it.each([null, undefined, 'el', 7, true])('an element field given %j refuses', (v) => {
    expect(editorActionArgs('showTermPopup', { termId: '7', element: v })).toBeNull();
  });
  it('closeTermPopup takes no arguments', () => {
    expect(editorActionArgs('closeTermPopup', {})).toEqual([]);
  });
  it('the table is frozen, entries too', () => {
    expect(
      Object.isFrozen(EDITOR_ACTIONS) && Object.values(EDITOR_ACTIONS).every(Object.isFrozen)
    ).toBe(true);
  });
  it('the table has the 21 actions the page calls', () => {
    // IR-11 added useReturnedText, the returned row's button; §C307 B4 added toggleEditMore, the open box's "Meira".
    expect(Object.keys(EDITOR_ACTIONS)).toHaveLength(21);
  });
});
