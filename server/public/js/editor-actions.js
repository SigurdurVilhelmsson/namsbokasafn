/**
 * editor-actions.js — the segment editor's click-action table and the rule that
 * turns a clicked element's data-* attributes into a handler's arguments
 * (§C305 slice 2).
 *
 * 🔴 WHY A SEPARATE FILE. segment-editor.js touches the DOM at load and cannot
 * be required, so the argument-type rule lives here, where `npm test` can run
 * it. The delegated dispatcher in segment-editor.js assembles `fields` and calls
 * `editorActionArgs`; it never decides a type itself. Dual-loadable (browser
 * global + CommonJS), the idiom of segment-save-state.js.
 *
 * 🔴 TYPES MATTER. A data-* attribute is always a string, but several handlers
 * compare ids with ===, so a numeric id must arrive as a number
 * (showTermPopup would silently refuse a string). A `number` field must be
 * decimal digits only (ids are SQLite rowids) whose value is a safe integer.
 */
(function (root) {
  'use strict';

  /** Action name -> [[field, type], ...] in the order the handler takes its arguments. */
  const EDITOR_ACTIONS = Object.freeze({
    loadModule: Object.freeze([['moduleId', 'string']]),
    acceptSuggestionGroup: Object.freeze([
      ['rowSegmentId', 'string'],
      ['groupKey', 'string'],
    ]),
    rejectSuggestionGroup: Object.freeze([
      ['rowSegmentId', 'string'],
      ['groupKey', 'string'],
    ]),
    toggleFableComparison: Object.freeze([['rowSegmentId', 'string']]),
    insertRepetition: Object.freeze([['segmentId', 'string']]),
    useReturnedText: Object.freeze([['segmentId', 'string']]),
    openEditPanel: Object.freeze([['segmentId', 'string']]),
    saveEdit: Object.freeze([['segmentId', 'string']]),
    toggleEditMore: Object.freeze([['segmentId', 'string']]),
    propagateSegment: Object.freeze([['segmentId', 'string']]),
    revertEdit: Object.freeze([['segmentId', 'string']]),
    closeEditPanel: Object.freeze([['segmentId', 'string']]),
    openDiscussion: Object.freeze([['editId', 'number']]),
    reopenEdit: Object.freeze([['editId', 'number']]),
    unapproveEdit: Object.freeze([['editId', 'number']]),
    reviewEdit: Object.freeze([
      ['editId', 'number'],
      ['verdict', 'string'],
    ]),
    revokeAcceptance: Object.freeze([['acceptanceId', 'number']]),
    acceptSegmentAndAdvance: Object.freeze([
      ['segmentId', 'string'],
      ['mode', 'string'],
    ]),
    wrapSelection: Object.freeze([
      ['textareaId', 'string'],
      ['format', 'string'],
    ]),
    showTermPopup: Object.freeze([
      ['termId', 'number'],
      ['element', 'element'],
    ]),
    closeTermPopup: Object.freeze([]),
  });

  const DIGITS = /^[0-9]+$/;

  /**
   * The arguments a click action's handler takes, typed, or null when the click
   * cannot be answered (unknown action, a missing or malformed field).
   * @param {string} name The data-action value.
   * @param {Object} fields The element's dataset, plus `rowSegmentId` and `element`.
   * @returns {Array|null}
   */
  function editorActionArgs(name, fields) {
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(EDITOR_ACTIONS, name)) {
      return null;
    }
    const src = fields || {};
    const args = [];
    for (const [field, type] of EDITOR_ACTIONS[name]) {
      const raw = Object.prototype.hasOwnProperty.call(src, field) ? src[field] : undefined;
      if (type === 'string') {
        if (typeof raw !== 'string' || raw === '') return null;
        args.push(raw);
      } else if (type === 'number') {
        if (typeof raw !== 'string' || !DIGITS.test(raw)) return null;
        const n = Number(raw);
        if (!Number.isSafeInteger(n)) return null;
        args.push(n);
      } else if (type === 'element') {
        if (raw === null || typeof raw !== 'object') return null;
        args.push(raw);
      } else {
        return null;
      }
    }
    return args;
  }

  const api = {
    EDITOR_ACTIONS: EDITOR_ACTIONS,
    editorActionArgs: editorActionArgs,
  };
  if (typeof root !== 'undefined') root.editorActions = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
