/**
 * newest-ruling-set.js — the ONE place that names the newest compiled term-ruling set.
 *
 * §C295 (6d), [USER] 2026-12-06 (docs/decisions/2026-12-06-term-pass-frozen-fable-trial-follows-newest.md):
 * the Fable trial follows the newest compiled set (experiments/fable-editor-trial/lib.mjs's
 * RULING_SET_PATH is this value), and a check that needs the rulings in force reads it here instead
 * of writing the path again.
 *
 * The rulings are provisional (docs/decisions/2026-12-05-chemistry-rulings-provisional-and-reversible.md).
 * A reversal is a new amendments file, a recompile by tools/ai-review/compile-ruling-set.js into a
 * new dated set, and then a move of this pointer, in that order. tools/__tests__/newest-ruling-set.test.js
 * fails while a newer dated set exists and this still names an older one.
 *
 * ⚠️ This is NOT the term pass's set. Its DEFAULT_RULING_SET (tools/ai-review/term-pass.js) stays
 * frozen on the 2026-11-02 set by docs/decisions/2026-11-01-ai-term-pass-prompt-freeze.md, and no
 * check may require the two to agree.
 */
export const NEWEST_RULING_SET =
  'experiments/terminology-consistency/results/2026-12-14/ruling-set-2026-12-14.json';
