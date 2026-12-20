/**
 * IR-15 (Pass 1 design two, row 8): the row "Halda áfram við bút N" offers when an editor comes back to a unit, and the
 * one rule for a handled row that the title bar's count (IR-14) also uses.
 *
 * The offer is the first unhandled row, in unit order, after the editor's own last work in the unit: read from the
 * edits and confirmations the unit's answer already carries (design three, question 4), so nothing is stored and it
 * works in every browser. "Own" is the page's own rule: the row's username is the signed-in person's. Every own edit
 * counts, whatever its status now, since it was work when it was written; an edit "Beita víðar" wrote (origin
 * `propagation`) does not. An edit and a confirmation stamped in the same second cannot be ordered (whole seconds,
 * two id sequences), so the row further on is taken.
 *
 * Dual-loadable (the unit-rows.js idiom): the page reads the global `resumeRow`, npm test requires it.
 */
(function (root) {
  'use strict';

  /**
   * A row is handled when it has an edit of any status or an active confirmation (the unit's answer carries only active
   * ones).
   * @param {string} segmentId
   * @param {Object<string, object[]>|undefined} edits the unit answer's edits, by segment
   * @param {Object<string, object>|undefined} acceptances the unit answer's confirmations, by segment
   * @returns {boolean}
   */
  function isHandled(segmentId, edits, acceptances) {
    const list = edits && edits[segmentId];
    return (
      (Array.isArray(list) && list.length > 0) || Boolean(acceptances && acceptances[segmentId])
    );
  }

  /**
   * A stamp as a key that sorts by the time it names: SQLite writes "YYYY-MM-DD HH:MM:SS" (UTC), and an ISO stamp
   * ("…THH:MM:SS.sssZ", also UTC) is read to the same second.
   * @param {unknown} stamp
   * @returns {string|null}
   */
  function timeKey(stamp) {
    if (typeof stamp !== 'string') return null;
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(stamp);
    return m ? m[1] + ' ' + m[2] : null;
  }

  /**
   * @param {{ segments: {segmentId: string}[], edits?: Object<string, object[]>,
   *   acceptances?: Object<string, object>, userName: string|null }} unit
   * @returns {{ segmentId: string, place: number }|null} the row to offer, and its place in the unit (1-based); null when
   *   the editor has no own work in the unit, or every row after it is handled
   */
  function offeredRow({ segments, edits, acceptances, userName }) {
    if (!Array.isArray(segments) || typeof userName !== 'string' || userName === '') return null;
    let last = null; // { place, key }
    const consider = (place, stamp) => {
      const key = timeKey(stamp);
      if (key === null) return;
      if (!last || key > last.key || (key === last.key && place > last.place))
        last = { place, key };
    };
    segments.forEach((seg, i) => {
      const list = (edits && edits[seg.segmentId]) || [];
      for (const e of list) {
        if (e && e.editor_username === userName && e.origin !== 'propagation')
          consider(i + 1, e.created_at);
      }
      const a = acceptances && acceptances[seg.segmentId];
      if (a && a.accepted_by_username === userName) consider(i + 1, a.accepted_at);
    });
    if (!last) return null;
    for (let i = last.place; i < segments.length; i++) {
      if (!isHandled(segments[i].segmentId, edits, acceptances))
        return { segmentId: segments[i].segmentId, place: i + 1 };
    }
    return null;
  }

  const api = { isHandled, offeredRow };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.resumeRow = api;
})(typeof self !== 'undefined' ? self : this);
