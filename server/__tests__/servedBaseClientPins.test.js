/**
 * G1.1 client wiring (spec §5.18), static pins. PRESENCE ONLY: the behaviour
 * (a declined re-render, the bodies sent) is server/e2e/served-base-client.spec.js,
 * and the value rules are segmentSaveState.test.js.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(serverDir, 'public', 'js', 'segment-editor.js'), 'utf-8');
const fnBody = (name, next) => {
  const start = src.indexOf(`function ${name}(`);
  const end = src.indexOf(`function ${next}(`, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
};

describe('the save and the accept read the row, not moduleData (§5.18, T23)', () => {
  it('rows render the served values as data- attributes', () => {
    const row = fnBody('renderSegmentRow', 'eligibilityView');
    expect(row).toContain('segmentSaveState.rowDataAttributes(');
    expect(row).toMatch(/id="row-\$\{cssId\(seg\.segmentId\)\}"\$\{rowAttrs\}/);
  });

  it('saveEdit builds its body from the row', () => {
    const save = fnBody('saveEdit', 'latestEditIdForSegment');
    expect(save).toContain('rowValues(segmentId)');
    expect(save).toContain('segmentSaveState.buildSaveBody(');
    expect(save).not.toMatch(/originalContent:\s*seg\.is/);
    expect(save).not.toMatch(/editedContent === seg\.is/);
    expect(save).toContain('applySaveEcho(segmentId, saveResult)');
  });

  it("acceptSegment attests the row's text and passes its origin", () => {
    const acc = fnBody('acceptSegment', 'acceptSegmentAndAdvance');
    // The row's own values, never moduleData's. IR-03 leaves no enabled confirm button on a row older than
    // moduleData, so served-base-client.spec.js's T4 cannot tell the two apart; this pin holds that half.
    expect(acc).toContain('rowValues(segmentId)');
    expect(acc).toContain('segmentSaveState.buildAcceptBody(');
    expect(acc).not.toMatch(/acceptedContent:\s*seg\.is/);
    expect(src).toContain("acceptSegmentAndAdvance(cur.segmentId, 'keyboard-stream')");
    expect(src).toMatch(
      /data-action="acceptSegmentAndAdvance" data-segment-id="\$\{escapeHtml\(seg\.segmentId\)\}" data-mode="single"/
    );
  });

  it('approve, reject and discuss send the hash of the edit the reviewer sees', () => {
    expect(fnBody('reviewEdit', 'unapproveEdit')).toMatch(
      /reviewedEditSha256:\s*reviewedEditSha256For\(editId\)/
    );
  });
});

describe('assists are recorded at their four sites and sent (§5.10)', () => {
  it('each site adds its own item type to the pane that received it', () => {
    // IR-11: the two sites that replace the whole text share putWholeText, which adds the item its caller builds.
    expect(fnBody('putWholeText', 'insertRepetition')).toMatch(
      /addAssist\(\s*segmentId,\s*itemFor\(text\)\s*\)/
    );
    expect(fnBody('insertRepetition', 'useReturnedText')).toMatch(
      /putWholeText\(\s*segmentId,[\s\S]*'repetition-insert',\s*'tm'/
    );
    expect(fnBody('useReturnedText', 'highlightQuery')).toMatch(
      /putWholeText\(\s*segmentId,[\s\S]*'returned-restore',\s*null/
    );
    expect(fnBody('insertTermFromLookup', 'wrapSelection')).toMatch(
      /addAssist\(\s*ta\._segmentId,[\s\S]*'term-insert',\s*'termbase'/
    );
    expect(fnBody('wrapSelection', 'waitFor')).toMatch(
      /'markup-wrap',\s*source === 'keyboard' \? 'keyboard' : 'toolbar'/
    );
    // §C248: the keyboard names the kind; wrapSelection asks markerIntegrity.wrapFor for the pair.
    expect(src).toMatch(/wrapSelection\(taId, 'bold', 'keyboard'\)/);
  });

  it("saveEdit sends the pane's list and clears it on success", () => {
    const save = fnBody('saveEdit', 'latestEditIdForSegment');
    expect(save).toMatch(/assists:\s*paneAssists\(segmentId\)/);
    expect(save).toContain('clearPaneState(segmentId)');
  });
});

describe('drafts are version 2 and a restore re-installs assists (§5.18)', () => {
  it("saveDraft writes through buildDraftValue with the pane's base and assists", () => {
    const save = fnBody('saveDraft', 'clearDraft');
    expect(save).toContain('segmentSaveState.draftEntry(');
    expect(save).toMatch(/writeDraft\(/);
    expect(src).toContain('segmentSaveState.buildDraftValue(');
  });

  it('restoreDraft reads every draft under the prefix, parses either format, and installs through installDraft', () => {
    const restore = fnBody('restoreDraft', 'installDraft');
    expect(restore).toContain('draftValuesUnder(prefix)'); // not only findNewestDraft: Review Focus 24
    expect(restore).toContain('segmentSaveState.mergeDraftValues(');
    expect(restore).toMatch(/installDraft\([^)]*addRestoreItem: true/);
    expect(src).toContain('segmentSaveState.restoredAssists(');
  });
});

describe('a refused save keeps the text (index decision 12)', () => {
  it('saveEdit keeps the text on a kept code and never sends a DUPLICATE_ID pane', () => {
    const save = fnBody('saveEdit', 'latestEditIdForSegment');
    expect(save).toMatch(/segmentSaveState\.keepsText\(err\.code\)/);
    expect(save).toMatch(/keepText\(\s*segmentId,\s*segmentSaveState\.refusedEntry\(/);
    expect(save).toMatch(/refused === 'DUPLICATE_ID'[\s\S]*return;/);
  });

  it('every notice a restored pane can show has its own wording key', () => {
    const require = createRequire(import.meta.url);
    const { NOTICE_CODES } = require('../public/js/segment-save-state');
    for (const code of NOTICE_CODES)
      expect(src).toMatch(new RegExp(`${code}: UI\\.draftNotice\\.\\w+`));
  });

  it('the Back button keeps kept texts, and a re-render carries them', () => {
    expect(fnBody('clearDraft', 'startDraftTimer')).toContain('keptEntries()');
    expect(fnBody('renderSegments', 'baselineTextFor')).toContain('reinstallHeldDrafts()');
  });

  it('a refused save is never propagated: the guard sits between the save and the preview (decision 32)', () => {
    expect(fnBody('propagateSegment', 'reviewEdit')).toMatch(
      /await saveEdit\(segmentId\)[\s\S]*heldDrafts\.has\(segmentId\)[\s\S]*return;[\s\S]*propagation-preview/
    );
  });
});

describe('a 409 to a replay comes back (index decision 12)', () => {
  it('segment saves park a refused replay and the editor takes it', () => {
    expect(src).toMatch(
      /setKeyPolicy\('seg:', \{[^}]*parkRefused: true[^}]*onParked: onSaveParked/
    );
    expect(fnBody('restoreDraft', 'installDraft')).toMatch(/takeParked\(parkedPrefix\(\)\)/);
    expect(fnBody('onSaveParked', 'reinstallHeldDrafts')).toMatch(
      /takeParked\(item\.key, \{ exact: true \}\)/
    );
  });
});

describe('a serve whose opening was not recorded (spec §5.4; PR2)', () => {
  // The catch's code without its comments: its comment names what it does NOT call (clearDraft), which must not
  // satisfy or trip a pin (measured on the Step 3 text: unstripped, the no-discard pin fails on that comment).
  const catchCode = () =>
    fnBody('loadModule', 'loadTermData')
      .split('} catch (err) {')[1]
      .replace(/\/\/[^\n]*/g, '');
  const DISCARD =
    /loadModule\(|fetchJson\(|clearDraft|clearDraftsByPrefix|localStorage|heldDrafts\.(clear|delete)|paneState\.(clear|delete)/;
  it("loadModule's error path names OPENING_UNRECORDED, shows its own text and returns to the module list", () => {
    const load = fnBody('loadModule', 'loadTermData');
    expect(load).toMatch(
      /err\.status === 503 && err\.data && err\.data\.error === 'OPENING_UNRECORDED'/
    );
    expect(load).toContain('UI.segmentEditor.openingUnrecorded');
    expect(load).toMatch(/getElementById\('module-selector'\)\.style\.display = 'block'/);
    // control: the generic text is still there, so the slice is loadModule's catch
    expect(load).toContain('UI.common.errorLoading + err.message');
  });
  it('a reload from an open pane: its texts go into the draft, then the editor leaves the unit (T6)', () => {
    const c = catchCode();
    expect(c).toContain("const pane = document.getElementById('editor-container');");
    const start = c.indexOf("if (unrecorded && pane.style.display !== 'none') {");
    expect(start).toBeGreaterThan(-1);
    const branch = c.slice(start, c.indexOf('showError(', start));
    // Exactly these statements, in this order: leaveModule empties dirtyEdits and heldDrafts, which saveDraft and
    // draftEntries read. Nothing else, so nothing drops a text before saveDraft writes it or, when storage refuses
    // it, keepUnwritten holds it (PR2 review R2; the behaviour is the E2E's).
    const body = branch.slice(branch.indexOf('{') + 1, branch.lastIndexOf('}'));
    expect(body.replace(/\s+/g, ' ').trim()).toBe(
      'if (!saveDraft()) keepUnwritten(draftPrefix(), draftEntries()); leaveModule();'
    );
    // control: neither runs outside the branch, so a first load and every other error keep today's path
    expect(c.slice(0, start)).not.toMatch(/saveDraft|leaveModule|dirtyEdits\.clear|'none'/);
  });
  it('the error path retries nothing and discards no draft', () => {
    const c = catchCode();
    expect(c).toBeTruthy();
    expect(c).not.toMatch(DISCARD);
    // control: the pin fires on a planted discard (showError( is in the catch before Step 3 and after it)
    expect(c.replace('showError(', 'clearDraft(); showError(')).toMatch(DISCARD);
  });
});

describe('leaving a unit: Back and the OPENING_UNRECORDED branch share leaveModule (PR2 review U1-U5, U13-U15)', () => {
  // The body without its comments, which name what it does not call (saveDraft, clearDraft).
  const leaveCode = () => {
    const start = src.indexOf('function leaveModule(');
    const end = src.indexOf('// BACK BUTTON', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return src.slice(start, end).replace(/\/\/[^\n]*/g, '');
  };
  const WRITES =
    /saveDraft|writeDraft|clearDraft|clearDraftsByPrefix|localStorage|loadModule\(|fetchJson\(/;
  it('it closes every pane and leaves nothing in memory that belongs to the unit', () => {
    const body = leaveCode();
    const steps = [
      "querySelectorAll('.edit-panel.active')",
      "classList.remove('active')",
      "classList.remove('editing')",
      'dirtyEdits.clear();',
      'heldDrafts.clear();',
      'paneState.clear();',
      'clearInterval(draftTimer)',
      'tabGuard.release();',
      "getElementById('editor-container').style.display = 'none';",
      "getElementById('save-status-bar').style.display = 'none';",
      'moduleData = null;',
      'cursorSegmentId = null;',
    ];
    expect(steps.filter((s) => !body.includes(s))).toEqual([]);
  });
  it('it writes nothing to storage: the caller decides what the draft keeps', () => {
    const body = leaveCode();
    expect(body).not.toMatch(WRITES);
    // control: the pin fires on a planted write
    expect(body.replace('dirtyEdits.clear();', 'saveDraft(); dirtyEdits.clear();')).toMatch(WRITES);
  });
  it('Back discards first (clearDraft keeps only refused texts), then leaves', () => {
    const start = src.indexOf("getElementById('btn-back').addEventListener('click'");
    const end = src.indexOf('// CONCORDANCE SEARCH WIRING', start);
    expect(start).toBeGreaterThan(-1);
    const back = src.slice(start, end).replace(/\/\/[^\n]*/g, '');
    expect(back.indexOf('clearDraft();')).toBeGreaterThan(-1);
    expect(back.indexOf('clearDraft();')).toBeLessThan(back.indexOf('leaveModule();'));
  });
});

describe('an action answered after its unit was left touches nothing of it (PR2 review R1)', () => {
  // Code without its line comments, which name what a body does not call.
  const code = (s) => s.replace(/\/\/[^\n]*/g, '');
  it('openUnit is the open unit or null, and reloadIfOpen reloads only the unit an action started on', () => {
    expect(code(fnBody('openUnit', 'reloadIfOpen'))).toContain(
      'return moduleData ? draftPrefix() : null;'
    );
    expect(code(fnBody('reloadIfOpen', 'keepLeftText'))).toContain(
      'return openUnit() === unit ? loadModule(currentModuleId, options) : Promise.resolve();'
    );
  });
  it("saveEdit compares the unit after its await; a left unit's kept-code refusal goes to that unit's draft only", () => {
    const save = code(fnBody('saveEdit', 'latestEditIdForSegment'));
    expect(save).toMatch(/const unit = openUnit\(\);[\s\S]*await saveRetry\.attempt\(retryKey/);
    expect(save).toMatch(/if \(openUnit\(\) !== unit\) return;\s*applySaveEcho\(/);
    expect(save).toContain('await reloadIfOpen(unit, { force: true });');
    expect(save).toMatch(
      /if \(openUnit\(\) !== unit\) \{[\s\S]*?keepLeftText\(unit, \{ key: retryKey, body: saveOptions\.body, code: err\.code \}\)[\s\S]*?return;\s*\}\s*if \(err\.status === 409 && segmentSaveState\.keepsText\(err\.code\)\)/
    );
    // and without leaveModule's docblock, which the slice ends on
    const keep = code(fnBody('keepLeftText', 'leaveModule')).replace(/\/\*\*[\s\S]*?\*\//g, '');
    expect(keep).toContain('const entries = segmentSaveState.mergeRestoreSources(draft, [item]);');
    expect(keep).toMatch(
      /if \(writeDraft\(entries, key\)\) unwrittenDrafts\.delete\(unit\);\s*else keepUnwritten\(unit, entries\);/
    );
    expect(keep).not.toMatch(/saveDraft|heldDrafts|paneState|dirtyEdits|loadModule/);
  });
  it('accept, propagate and restore compare the unit before each reload or send', () => {
    const accept = code(fnBody('acceptSegment', 'acceptSegmentAndAdvance'));
    expect(accept).toMatch(/const unit = openUnit\(\);[\s\S]*await saveRetry\.attempt\(/);
    expect(accept.match(/if \(openUnit\(\) !== unit\) return;/g)).toHaveLength(2);
    const prop = code(fnBody('propagateSegment', 'reviewEdit'));
    expect(prop).toMatch(/await saveEdit\(segmentId\);\s*if \(openUnit\(\) !== unit\) return;/);
    expect(prop).toMatch(
      /await fetchJson\([\s\S]*propagation-preview[\s\S]*?\);\s*if \(openUnit\(\) !== unit\) return;/
    );
    expect(code(fnBody('restoreToVersion', 'showTermPopup'))).toMatch(
      /if \(openUnit\(\) !== unit\) return;\s*await loadModule\(currentModuleId/
    );
  });
  it('the review actions and revoke reload through reloadIfOpen', () => {
    const bodies = {
      reviewEdit: code(fnBody('reviewEdit', 'unapproveEdit')),
      unapproveEdit: code(fnBody('unapproveEdit', 'reopenEdit')),
      reopenEdit: code(
        src.slice(
          src.indexOf('function reopenEdit('),
          src.indexOf("getElementById('btn-done').addEventListener")
        )
      ),
      revokeAcceptance: code(fnBody('revokeAcceptance', 'openEditPanel')),
    };
    for (const [name, body] of Object.entries(bodies)) {
      expect(body, name).toContain('const unit = openUnit();');
      expect(body, name).toMatch(/await reloadIfOpen\(unit/);
      expect(body, name).not.toMatch(/loadModule\(/);
    }
  });
  // "Merkja sem lokið" (register §C222) changes no edit, so it reloads nothing; it paints its trace only on the unit
  // it was pressed in, since the reader may have opened another one while the press was in flight.
  it('the done press paints the trace only on the unit it was pressed in, and reloads nothing', () => {
    const done = code(
      src.slice(
        src.indexOf("getElementById('btn-done').addEventListener"),
        src.indexOf('function openUnit(')
      )
    );
    expect(done).toContain('const unit = openUnit();');
    expect(done).toMatch(/openUnit\(\) === unit/);
    expect(done).not.toMatch(/loadModule\(|reloadIfOpen\(/);
  });
  it('every direct reload of the open unit is one of the sites above (a new one must be checked)', () => {
    // reloadIfOpen, onSaveParked (synchronous, behind its own moduleData check), saveEdit's two open-unit refusal
    // paths (behind the catch's openUnit check), acceptSegment's two and restoreToVersion's.
    expect(code(src).match(/loadModule\(currentModuleId/g)).toHaveLength(7);
  });
});

describe("a left unit's draft that storage refused stays in memory for its next opening (PR2 review R2)", () => {
  const code = (s) => s.replace(/\/\/[^\n]*/g, '');
  it('saveDraft and writeDraft report whether storage took the write', () => {
    const save = code(fnBody('saveDraft', 'draftEntries'));
    expect(save).toContain('return writeDraft(entries);');
    expect(code(fnBody('writeDraft', 'saveDraft'))).toMatch(/return true;[\s\S]*return false;/);
  });
  it("restoreDraft merges the unit's unwritten value with what storage holds, then forgets it", () => {
    expect(code(fnBody('restoreDraft', 'installDraft'))).toMatch(
      /const values = draftValuesUnder\(prefix\);\s*if \(unwrittenDrafts\.has\(prefix\)\) \{\s*values\.push\(unwrittenDrafts\.get\(prefix\)\);\s*unwrittenDrafts\.delete\(prefix\);\s*\}\s*const found = values\.length > 0;/
    );
  });
  it('leaving the page tries storage again, and asks first while memory alone holds a text', () => {
    const unload = code(
      src.slice(
        src.indexOf("window.addEventListener('beforeunload'"),
        src.indexOf("window.addEventListener('auth-expired'")
      )
    );
    expect(unload).toMatch(/storeUnwritten\(\);[\s\S]*unwrittenDrafts\.size > 0/);
  });
});

// G1.21 (spec §5, §10). PRESENCE ONLY, like the rest of this file: the values are unitRows.test.js and the
// behaviour (no unit GET after an action, Ctrl+Enter) is Task 10's E2E.
describe('a successful action draws its rows in place and reloads only without `unit` (G1.21)', () => {
  const code = (s) => s.replace(/\/\/[^\n]*/g, '');
  it('applyUnit folds the payload in, redraws the touched rows and the counters, and reloads nothing', () => {
    const apply = code(fnBody('applyUnit', 'keepsRowInPlace'));
    expect(apply).toMatch(
      /const ids = unitRows\.applyUnitPayload\(moduleData, payload\);\s*if \(ids\.length === 0\) return false;\s*rerenderRows\(ids\);\s*renderStats\(\);\s*renderProgress\(\);\s*renderReviewBar\(\);\s*schedulePanelRefresh\(\);\s*return true;/
    );
    expect(apply).not.toMatch(/loadModule\(|reloadIfOpen\(|fetch|renderSegments\(/);
  });
  it('applyUnit answers false, so the caller reloads, when unitRows is missing (stale HTML, fresh JS)', () => {
    // Final review, minor 2: inside saveEdit's try, after the save committed, an unguarded unitRows would throw and
    // a landed save would read as failed.
    const apply = code(fnBody('applyUnit', 'keepsRowInPlace'));
    expect(apply).toMatch(
      /^function applyUnit\(payload\) \{\s*if \(typeof unitRows === 'undefined'\) return false;/
    );
    expect(apply.indexOf("typeof unitRows === 'undefined'")).toBeLessThan(
      apply.indexOf('unitRows.')
    );
  });
  it('rerenderRows leaves a row with unsaved or kept text alone, marked, and applies no filter', () => {
    expect(code(fnBody('keepsRowInPlace', 'rerenderRows'))).toMatch(
      /dirtyEdits\.has\(segmentId\) \|\| heldDrafts\.has\(segmentId\) \|\| !!\(st && st\.refused\)/
    );
    const redraw = code(fnBody('rerenderRows', 'schedulePanelRefresh'));
    expect(redraw).toContain("tr.getAttribute('data-segment-id')");
    expect(redraw).toMatch(/keepsRowInPlace\(id\)[\s\S]*setAttribute\('data-render-skipped', ''\)/);
    expect(redraw).toContain('renderSegmentRow(seg)');
    expect(redraw).not.toMatch(/filteredSegments\(|renderSegments\(|loadModule\(/);
  });
  it('the panel refresh is debounced, checks the unit, redraws rows in place and never fetches the unit', () => {
    const refresh = code(fnBody('schedulePanelRefresh', 'saveAndOpenNext'));
    expect(refresh).toContain('if (openUnit() !== unit) return;');
    expect(refresh.match(/\{ inPlace: true \}/g)).toHaveLength(2);
    expect(refresh).not.toMatch(/loadModule\(|reloadIfOpen\(|fetch/);
    const terms = code(fnBody('loadTermData', 'loadRepetitions'));
    expect(terms).toMatch(
      /if \(inPlace\) \{\s*rerenderRows\(unitRows\.changedIds\(before, termData\), \{ leaveOpenPanes: true \}\);\s*renderStats\(\);\s*return;\s*\}/
    );
  });
  it('save, revoke, propagate and the review actions apply `unit` only in the unit they started in', () => {
    const sites = {
      saveEdit: [
        code(fnBody('saveEdit', 'latestEditIdForSegment')),
        'saveResult && saveResult.unit',
      ],
      revokeAcceptance: [code(fnBody('revokeAcceptance', 'openEditPanel')), 'body && body.unit'],
      propagateSegment: [code(fnBody('propagateSegment', 'reviewEdit')), 'pr.unit'],
      reviewEdit: [code(fnBody('reviewEdit', 'unapproveEdit')), 'body && body.unit'],
      unapproveEdit: [code(fnBody('unapproveEdit', 'reopenEdit')), 'body && body.unit'],
      reopenEdit: [
        code(
          src.slice(
            src.indexOf('function reopenEdit('),
            src.indexOf("getElementById('btn-done').addEventListener")
          )
        ),
        'body && body.unit',
      ],
    };
    for (const [name, [body, arg]] of Object.entries(sites)) {
      expect(body, name).toContain(`const applied = openUnit() === unit && applyUnit(${arg});`);
      expect(body, name).toMatch(/if \(!applied\) await reloadIfOpen\(unit/);
    }
    const accept = code(fnBody('acceptSegment', 'acceptSegmentAndAdvance'));
    expect(accept).toMatch(
      /if \(openUnit\(\) !== unit\) return;\s*lastServerSaveTime = Date\.now\(\);\s*if \(applyUnit\(body && body\.unit\)\)/
    );
  });
  it('Ctrl+Enter saves and opens the next row by the progress-bar rule; Ctrl+Shift+Enter keeps its own rule', () => {
    expect(src).toContain('if (saveBtn && !saveBtn.disabled && segId) saveAndOpenNext(segId);');
    const next = code(fnBody('saveAndOpenNext', 'keepLeftText'));
    expect(next).toMatch(
      /const saved = await saveEdit\(segmentId\);\s*if \(saved === 'unchanged'\) \{\s*pointAtAcceptKey\(segmentId, unit\);\s*return;\s*\}\s*if \(saved !== true \|\| openUnit\(\) !== unit/
    );
    // §C262 (ruled 2026-11-28): an unchanged pane accepts nothing and opens nothing. Only where Ctrl+Shift+Enter would
    // accept the row does it get the cursor and the hint; the behaviour is unit-review.spec.js's.
    expect(code(fnBody('saveEdit', 'latestEditIdForSegment'))).toContain("return 'unchanged';");
    const point = code(fnBody('pointAtAcceptKey', 'keepLeftText'));
    expect(point).toMatch(
      /if \(!seg \|\| !isKeyboardAcceptTarget\(seg\)\) return;\s*cursorSegmentId = segmentId;\s*paintCursor\(\);\s*saveRetry\.showToast\(editorLabels\(\)\.unchangedCtrlEnterHint, 'info'\);/
    );
    expect(point).not.toMatch(/acceptSegment|fetch|openEditPanel/);
    expect(next).toContain('unitRows.nextUnhandledAfter(moduleData, segmentId)');
    expect(next).toContain('openEditPanel(next, { focus: true })');
    // the keyboard-accept stream's own successor (ruling P2) is untouched
    expect(code(fnBody('nextUnhandledAfter', 'paintCursor'))).toContain(
      'if (isKeyboardAcceptTarget(segs[i])) return segs[i].segmentId;'
    );
    expect(code(fnBody('saveEdit', 'latestEditIdForSegment'))).toContain('return !typedOn;');
  });
});

// s25 (spec §6, §7, §8, §10). PRESENCE ONLY: the values (what the bar counts, the request body, when an answer
// reloads, the toast's reasons) are unitRows.test.js, and the behaviour is Task 10's E2E.
describe('the unit review bar, the ✓ by `approvable`, and the reviewer Ctrl+Enter (s25)', () => {
  const code = (s) => s.replace(/\/\/[^\n]*/g, '');
  it("a row draws its ✓ only when the server says this reader may approve the edit; the note only on the reader's own edit", () => {
    const row = code(fnBody('renderSegmentRow', 'eligibilityView'));
    expect(row).toMatch(
      /latestEdit\.approvable === true\s*\?\s*`<button class="btn btn-sm btn-approve" data-action="reviewEdit" data-edit-id="\$\{latestEdit\.id\}" data-verdict="approve"/
    );
    expect(row.match(/data-verdict="approve"/g)).toHaveLength(1);
    // §C262: "another head editor approves it" is true only of the reader's own edit (self-approval refused). A closed
    // book or a head editor of another book also leaves `approvable` false, and there the note would be untrue.
    expect(row).toMatch(
      /latestEdit\.approvable !== true && latestEdit\.editor_username === userName\s*\?\s*`<div class="review-note">\$\{escapeHtml\(UI\.unitReview\.otherApproves\)\}<\/div>`\s*:\s*''/
    );
    // reject and discuss are not gated on it
    expect(row).toContain(
      '<button class="btn btn-sm btn-reject" data-action="reviewEdit" data-edit-id="${latestEdit.id}" data-verdict="reject"'
    );
    expect(row).toContain(
      'data-action="reviewEdit" data-edit-id="${latestEdit.id}" data-verdict="discuss"'
    );
  });
  it('the bar counts the rows drawn, less the rows the in-place redraw protects, and redraws after every change', () => {
    const select = code(fnBody('reviewBarSelection', 'renderReviewBar'));
    expect(select).toContain("document.getElementById('segments-body')");
    expect(select).toContain('.filter((id) => keepsRowInPlace(id))');
    expect(select).toContain(
      'unitRows.reviewBarItems(moduleData, { shownSegmentIds, dirtySegmentIds })'
    );
    const bar = code(fnBody('renderReviewBar', 'approveShownEdits'));
    // ruling P16: shown whenever the unit holds an approvable edit, even if the filters hide all of them; the button
    // is then disabled (it would send nothing). §C307 A1: never in a unit the reader may not write in.
    expect(bar).toMatch(
      /if \(!unitMayWrite \|\| items\.length \+ hiddenCount === 0\) \{\s*bar\.hidden = true;\s*return;\s*\}/
    );
    expect(bar).toContain('UI.unitReview.approveAll(items.length)');
    expect(bar).toContain('button.disabled = unitApprovalInFlight || items.length === 0;');
    expect(code(fnBody('renderSegments', 'rebuildSkippedRow'))).toMatch(
      /renderReviewBar\(\);\s*return true;\s*\}/
    );
    expect(code(fnBody('updateSaveStatusBar', 'draftKey'))).toContain('renderReviewBar();');
    expect(src).toContain(
      "document.getElementById('review-bar-approve')?.addEventListener('click', approveShownEdits);"
    );
  });
  it('the button sends exactly { items } with the hashes as drawn (plus the tick session id, B1 §7.7), in its own unit only, and reloads on P13', () => {
    const send = code(fnBody('approveShownEdits', 'cursorToNextApprovable'));
    expect(send).toMatch(
      /const \{ items, hiddenCount \} = reviewBarSelection\(\);[\s\S]*if \(!askConfirm\('other', UI\.unitReview\.confirm\(items\.length, hiddenCount\)\)\) return;\s*const unit = openUnit\(\);\s*const pressedModuleId = currentModuleId;\s*const requestBody = unitRows\.unitApprovalBody\(items, reviewedEditSha256For\);/
    );
    expect(send).toContain('/approve-edits`');
    expect(send).toContain('body: JSON.stringify(withTickSession(requestBody)),');
    // §C262: an answer after the reviewer left the unit is a toast naming the unit, and nothing else (R1): no rows
    // applied, no reload. An error then is a toast too, not an alert over another unit.
    expect(send).toMatch(
      /if \(openUnit\(\) !== unit\) \{\s*saveRetry\.showToast\(`\$\{pressedModuleId\}: \$\{message\}`, kind\);\s*return;\s*\}\s*const applied = !unitRows\.unitApprovalNeedsReload\(items, body\) && applyUnit\(body\.unit\);/
    );
    expect(send).toMatch(
      /if \(openUnit\(\) === unit\) showError\(UI\.common\.errorPrefix \+ err\.message\);\s*else\s+saveRetry\.showToast\(`\$\{pressedModuleId\}: \$\{UI\.common\.errorPrefix\}\$\{err\.message\}`, 'error'\);/
    );
    expect(send).toContain('if (!applied) await reloadIfOpen(unit, { force: true });');
    expect(send).toMatch(/finally \{\s*unitApprovalInFlight = false;\s*renderReviewBar\(\);\s*\}/);
    // the hash is the row's, never moduleData's
    expect(send).not.toMatch(/contentSha256|moduleData\.edits/);
    expect(send.match(/(?<![.\w])askConfirm\(/g)).toHaveLength(1);
  });
  it('a refused row ✓ applies the row it answers with, in its own unit only; one with no rows reloads', () => {
    const review = code(fnBody('reviewEdit', 'unapproveEdit'));
    expect(review).toMatch(
      /const rowsShown =\s*!!\(err\.data && err\.data\.unit\) && openUnit\(\) === unit && applyUnit\(err\.data\.unit\);/
    );
    // §C262: a refused approval whose answer the page could not draw reloads the unit, as P13 does; never for an
    // answer the server did not send (no status) or a lapsed sign-in.
    expect(review).toMatch(
      /if \(action === 'approve' && err\.status && err\.status !== 401 && !rowsShown\) \{\s*await reloadIfOpen\(unit, \{ force: true \}\);\s*\}/
    );
  });
  it('Ctrl+Enter outside an edit box moves the cursor to the next approvable row and approves nothing', () => {
    expect(src).toContain(
      '} else if (!focusOwnsKey(focused) && !historyOverlayOpen() && cursorToNextApprovable()) {'
    );
    // §C262: the version history is the view's only class-toggled overlay; the guard reads whether it is open, not
    // where the focus is (a click on its list leaves the focus on the page under it).
    // ... and Ctrl+Shift+Enter, which would accept the row under the cursor, does nothing then either (ruled 2026-11-28).
    expect(code(src)).toMatch(
      /e\.shiftKey\) \{\s*e\.preventDefault\(\);\s*if \(historyOverlayOpen\(\)\) return;\s*acceptAtCursor\(\);\s*return;\s*\}/
    );
    expect(code(fnBody('historyOverlayOpen', 'liveRows'))).toMatch(
      /document\.getElementById\('vh-overlay'\);\s*return !!overlay && overlay\.classList\.contains\('active'\);/
    );
    const move = code(fnBody('cursorToNextApprovable', 'focusOwnsKey'));
    expect(move).toContain('unitRows.nextApprovableAfter(moduleData, cursorSegmentId)');
    expect(move).toMatch(/cursorSegmentId = next;\s*paintCursor\(\);\s*return true;/);
    expect(move).not.toMatch(/fetch|approve-edits|reviewEdit\(|approveShownEdits\(/);
    // the edit box's own Ctrl+Enter is unchanged
    expect(src).toContain('if (saveBtn && !saveBtn.disabled && segId) saveAndOpenNext(segId);');
  });
  it('a focused button, link or role=button owns Ctrl+Enter, so the key never depends on whether a next row exists', () => {
    // Final review, minor 5. focusOwnsKey runs here on stand-in elements: the function's own source, evaluated.
    const focusOwnsKey = new Function(
      'document',
      `${fnBody('focusOwnsKey', 'liveRows')}; return focusOwnsKey;`
    )({ body: { tagName: 'BODY' } });
    const el = (tagName, { role = null, inPane = false, editable = false } = {}) => ({
      tagName,
      isContentEditable: editable,
      getAttribute: (name) => (name === 'role' ? role : null),
      closest: () => (inPane ? {} : null),
    });
    expect({
      button: focusOwnsKey(el('BUTTON')),
      link: focusOwnsKey(el('A')),
      roleButton: focusOwnsKey(el('DIV', { role: 'button' })),
      input: focusOwnsKey(el('INPUT')),
      textarea: focusOwnsKey(el('TEXTAREA')),
      inOpenPane: focusOwnsKey(el('DIV', { inPane: true })),
      // controls: the filter select keeps the reviewer's Ctrl+Enter, as do a plain row cell and no focus
      select: focusOwnsKey(el('SELECT')),
      cell: focusOwnsKey(el('TD')),
      none: focusOwnsKey(null),
    }).toEqual({
      button: true,
      link: true,
      roleButton: true,
      input: true,
      textarea: true,
      inOpenPane: true,
      select: false,
      cell: false,
      none: false,
    });
  });
});
