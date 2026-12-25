/**
 * Segment Editor — Pass 1 linguistic review
 *
 * All state and functions are encapsulated in this IIFE.
 * Only functions the HTML or other scripts call by name are exposed on window; clicks run through one delegated
 * dispatcher (data-action), not inline handlers.
 */
(function () {
  'use strict';

  // ================================================================
  // NATIVE DIALOGS (§7.3, §12)
  // Every confirm and prompt goes through ActivityTicks.modal, so a dialog's whole length is one
  // modal record rather than idle or away time. ActivityTicks is loaded on two pages only; without it
  // each helper calls the native function directly. Return values are the native ones.
  // §C307 A2 (ruling W3 (a), 2026-12-20): errors are no longer native alerts; showError, below, shows them in the
  // page. The decisions (confirm, prompt) stay native until after the study.
  // ================================================================
  // No catch here around ActivityTicks.modal: modal() itself returns fn's value even when its own bookkeeping
  // throws (activityTicks.test.js drives that throw), and a catch that re-ran fn would show the dialog twice.
  function viaModal(purpose, fn) {
    return window.ActivityTicks ? window.ActivityTicks.modal(purpose, fn) : fn();
  }
  /** @returns {boolean} */
  function askConfirm(purpose, message) {
    return viaModal(purpose, () => window.confirm(message));
  }
  /** @returns {string|null} the entered text, or null when cancelled */
  function askPrompt(purpose, message) {
    return viaModal(purpose, () => window.prompt(message));
  }

  /**
   * An error, shown in the page (§C307 A2): a lasting notice in IR-18's frame at the top of the window (saveRetry.js),
   * which stays until it is closed. It lies outside the table, so a reload of the unit or a redraw of its rows leaves it
   * in place and moves no row. It does not block, as an alert did: what follows a call runs at once. The discussion
   * window is modal, so its errors go in a line inside it instead (showDiscussionError).
   *
   * A repeat is a new notice. IR-18 counts a repeat on the notice already up (data-shown), which nothing draws and the
   * frame does not announce, where an alert answered every failure. So the error notice with the same text goes first,
   * and the new one is added to the frame as a new node, which flashes once (toast-again, common.css): the second
   * failure shows on screen too. Whether a screen reader reads it again is not measured.
   * @param {string} message
   * @returns {HTMLElement} the notice
   */
  function showError(message) {
    const frame = document.getElementById('toast-container');
    let again = false;
    if (frame) {
      for (const shown of frame.querySelectorAll('.toast-error')) {
        if (shown.firstChild && shown.firstChild.nodeValue === String(message)) {
          shown.remove();
          again = true;
        }
      }
    }
    const notice = saveRetry.showToast(message, 'error', true);
    if (again) notice.classList.add('toast-again');
    return notice;
  }

  // ================================================================
  // STATE
  // ================================================================
  let currentBook = '';
  let currentChapter = 0;
  let currentModuleId = '';
  let _loadingModuleId = null; // re-entrancy guard for loadModule()
  let openedLast = null; // the unit opened last, as book/chapter/unit; it outlives leaving the unit (§C307 A2)
  let openFailed = null; // the notice of an open that failed, until a unit opens (§C307 A2)
  let moduleData = null;
  /**
   * §C307 A1: whether this reader may write in the open unit, as the unit's answer says (`mayWrite`). The page never
   * infers it from the role (the role preview included): the server's write routes answer from the same rule.
   */
  let unitMayWrite = true;
  let termData = null; // Per-segment term matches and issues
  /**
   * Register §C267, [USER]'s ruling of 2026-11-29 (option A): the term QA issues are NOT SHOWN until the
   * QA population is defined. Measured first on the served chemistry text: 1.12 issues per segment,
   * 44.7% of segments flagged, and at least a third of the missing and tie flags on correct text. In a
   * study of editing effort a flag on correct text can prompt an edit the comparison then counts.
   *
   * One switch for all five displays of them: the module's "hugtakavandamál" chip, the "Hugtakavandamál"
   * filter, the per-segment list, the head editor's "Hugtakafrávik" list (showReviewSummary) and the
   * "Hugtakaviðvörun" message after a save (the last two: [USER], 2026-12-12). Only the display is off: the
   * server still computes the issues for GET /terms, GET /terminology-report and a save's termWarnings.
   *
   * ⚠️ Before switching them back on: the "Hugtakafrávik" list has no limit on its terms and stands above
   * the segment rows, which it pushed several screens down. It needs a limit or another place first.
   */
  const TERM_ISSUES_SHOWN = false;
  let repetitionData = {}; // segmentId → { suggestion: {is_text, book, chapter, module_id} }
  let userRole = 'viewer';
  let userName = null;
  let termLookupTimer = null;
  const dirtyEdits = new Set(); // Track segment IDs with unsaved textarea edits
  const savesInFlight = new Set(); // segment ids whose save has been sent and not yet answered (saveEdit)
  /**
   * E1: each save sent and not yet answered: the unit it was sent from, its segment, its retry key and its body. When
   * the sign-in expires, 'auth-expired' keeps the text of one whose unit has been left (keepLeftText), or puts back in
   * its pane the text of one taken out of its pane in the open unit (V1), before the move to sign-in starts: the save's
   * own catch may run too late, or not at all. One entry per save, removed by that save alone: a later save of the
   * same row can start before the earlier one's finally (savesInFlight is cleared on its answer).
   */
  const savesOnTheirWay = new Set();
  let draftTimer = null;
  let figDraftTimer = null;
  let lastServerSaveTime = null;
  const recentlySaved = new Set(); // Track recently saved segment IDs for indicators
  let lastFocusedTextarea = null; // Track last-focused edit textarea for term insertion
  let cursorSegmentId = null; // keyboard accept-and-advance cursor (item 20b)
  let unitApprovalInFlight = false; // a unit approval is on its way: the review bar's button stays disabled (s25)
  // §5.10 / §5.18: per open pane, the assists since it opened, the base its text
  // was started from, and (Task 19) why a refused save kept it.
  const paneState = new Map();
  // Index decision 12: texts kept by a refused save, waiting for their pane.
  // addRestoreItem: true when the text left the screen (a refusal), false when
  // it is only being carried across a re-render.
  const heldDrafts = new Map();
  // PR2 review R2: per unit (its draft prefix), the draft value that leaving it could not store because the browser's
  // storage was full (the OPENING_UNRECORDED branch, or a refusal answered after leaving: keepLeftText). Leaving
  // empties heldDrafts and paneState, so without this a kept text would be lost; restoreDraft takes it on the unit's
  // next opening, and storeUnwritten tries storage again when the page is left.
  const unwrittenDrafts = new Map();

  // Track textarea focus so term lookup can insert at the right place
  document.addEventListener('focusin', (e) => {
    if (e.target.tagName === 'TEXTAREA' && e.target.id?.startsWith('textarea-')) {
      lastFocusedTextarea = e.target;
    }
  });

  // ================================================================
  // LABELS THAT NAME THE STARTING TEXT
  // ================================================================

  /**
   * The accept, contested-edit, unchanged-text, revert, legend and preview-version labels for the open unit. A unit served
   * from the Fable layer (chemistry) names its starting text "upphafstexti", as its source label does
   * (serving spec, dated note of 2026-11-25); every other unit keeps the MT wording. Read these strings only
   * through here.
   */
  function editorLabels() {
    const fable = !!(moduleData && moduleData.isSource === 'fable');
    if (fable) return UI.fableLabels;
    return {
      acceptButton: UI.acceptance.acceptButton,
      previewStart: UI.acceptance.previewStart,
      acceptTooltip: UI.acceptance.acceptTooltip,
      contestedRejected: UI.acceptance.contestedRejected,
      contestedSuperseded: UI.acceptance.contestedSuperseded,
      noneLeftContested: UI.acceptance.noneLeftContested,
      unchangedNothingSaved: UI.acceptance.unchangedNothingSaved,
      unchangedWithdrawConfirm: UI.acceptance.unchangedWithdrawConfirm,
      unchangedCtrlEnterHint: UI.acceptance.unchangedCtrlEnterHint,
      revertTooltip: UI.segmentEditor.revertTooltip,
      sourceTypes: UI.tooltips.sourceTypes,
    };
  }

  // ================================================================
  // SAVE STATUS BAR
  // ================================================================

  /** Texts not yet saved: open panes with typing, and kept texts whose row the filters hide (they wait in heldDrafts). */
  function unsavedCount() {
    return dirtyEdits.size + [...heldDrafts.keys()].filter((id) => !dirtyEdits.has(id)).length;
  }

  function updateSaveStatusBar() {
    renderTitleStatus();
    const bar = document.getElementById('save-status-bar');
    if (!bar) return;
    const count = unsavedCount();
    bar.classList.remove('has-unsaved', 'all-saved', 'saving');
    if (count > 0) {
      bar.classList.add('has-unsaved');
      document.getElementById('save-status-text').textContent = UI.save.unsaved(count);
    } else {
      bar.classList.add('all-saved');
      // Interface audit ED-04: after a discard nothing was saved, so the line says only what it knows.
      document.getElementById('save-status-text').textContent = UI.save.nothingUnsaved;
    }
    document.getElementById('save-status-time').textContent = lastServerSaveTime
      ? UI.save.lastSaved +
        new Date(lastServerSaveTime).toLocaleTimeString('is-IS', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
    // A row whose pane holds unsaved text is not counted by the review bar (spec §10), so the bar follows this set.
    renderReviewBar();
    // ... and its confirm button waits for Vista or Hætta við (IR-03).
    refreshAcceptButtons();
  }

  // ================================================================
  // DRAFT PERSISTENCE (localStorage)
  // ================================================================

  function draftKey() {
    return draftPrefix() + tabGuard.tabId;
  }

  /**
   * The signed-in person's drafts of the open unit, every tab's (§C218: a draft is offered only to the person who
   * typed it). userStorage.scope throws until the id is known; loadModule waits for it before a unit opens.
   */
  function draftPrefix() {
    return (
      userStorage.scope('seg-draft:') +
      currentBook +
      '/' +
      currentChapter +
      '/' +
      currentModuleId +
      ':'
    );
  }

  /** Writes a draft value (this tab's, of the open unit, unless `key` names another); false when storage refused it. */
  function writeDraft(entries, key = draftKey()) {
    try {
      localStorage.setItem(
        key,
        JSON.stringify(segmentSaveState.buildDraftValue(entries, Date.now()))
      );
      return true;
    } catch {
      if (typeof saveRetry !== 'undefined')
        saveRetry.showToast(UI.common.localStorageFull, 'error');
      return false;
    }
  }

  /** Writes this tab's draft of the open unit; false when storage refused the write (R2). */
  function saveDraft() {
    if (!currentModuleId) return true;
    const entries = draftEntries();
    if (Object.keys(entries).length === 0) {
      localStorage.removeItem(draftKey());
      return true;
    }
    return writeDraft(entries);
  }

  /** §5.18: per segment the text, the base it was started from, its occurrence and its assists. */
  function draftEntries() {
    const entries = {};
    for (const segId of dirtyEdits) {
      const ta = document.getElementById('textarea-' + cssId(segId));
      if (!ta) continue;
      const st = paneState.get(segId) || freshPaneState(segId);
      entries[segId] = segmentSaveState.draftEntry({
        text: ta.value,
        baseSha256: st.baseSha256,
        occurrence: st.occurrence,
        assists: st.assists,
        refused: st.refused,
      });
    }
    for (const [segId, held] of heldDrafts) if (!entries[segId]) entries[segId] = held.entry;
    return entries;
  }

  /** Try storage again with what leaving a unit could not store (R2); what it still refuses stays in memory. */
  function storeUnwritten() {
    for (const [prefix, value] of unwrittenDrafts) {
      try {
        localStorage.setItem(prefix + tabGuard.tabId, JSON.stringify(value));
        unwrittenDrafts.delete(prefix);
      } catch {
        // still full: it stays here, and leaving the page asks first
      }
    }
  }

  function clearDraft() {
    if (!currentModuleId) return;
    const kept = keptEntries(); // a refused save's text outlives leaving the module
    tabGuard.clearDraftsByPrefix(draftPrefix());
    if (Object.keys(kept).length > 0) writeDraft(kept);
    heldDrafts.clear();
    paneState.clear();
  }

  function startDraftTimer() {
    if (draftTimer) clearInterval(draftTimer);
    draftTimer = setInterval(saveDraft, 5000);
  }

  /** Every parseable draft value stored under `prefix`, in storage order (mergeDraftValues orders them by ts). */
  function draftValuesUnder(prefix) {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      try {
        out.push(JSON.parse(localStorage.getItem(k)));
      } catch {
        // a corrupt entry holds nothing usable; clearDraftsByPrefix removes it with the rest
      }
    }
    return out;
  }

  function restoreDraft() {
    // §C307 A1: no pane opens where the reader may not write, so every stored and parked text stays where it is, for
    // when they may.
    if (!unitMayWrite) return;
    const prefix = draftPrefix();
    // EVERY tab's draft for this module, not only tabGuard.findNewestDraft's: a kept text can sit in an older
    // tab's key (an F5 gives the page a new tabId), and clearDraftsByPrefix below removes them all (plan decision 31).
    const values = draftValuesUnder(prefix);
    // What leaving this unit could not store (R2): built when the unit was left, so newer than what storage holds.
    if (unwrittenDrafts.has(prefix)) {
      values.push(unwrittenDrafts.get(prefix));
      unwrittenDrafts.delete(prefix);
    }
    const found = values.length > 0;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000; // tabGuard's own window
    const fromStorage = segmentSaveState.mergeDraftValues(
      values.filter((v) => v && typeof v.ts === 'number' && v.ts >= weekAgo)
    );
    const parked =
      typeof saveRetry !== 'undefined' && typeof saveRetry.takeParked === 'function'
        ? saveRetry.takeParked(parkedPrefix())
        : [];
    const entries = segmentSaveState.mergeRestoreSources(fromStorage, parked);
    // A pane already holding text on screen is left alone: its row was not rebuilt by this load (renderSegments).
    const ids = Object.keys(entries).filter((id) => !paneState.has(id) && !dirtyEdits.has(id));
    // A parked replay for this module comes back even with no draft stored: a body queued by a page loaded before
    // the deploy, replayed by this page after F5 (decision 28).
    if (!found && parked.length === 0) return;
    if (found) tabGuard.clearDraftsByPrefix(prefix);
    // A kept text (a refused save) comes back unasked; only the others ask (index decision 12).
    const kept = ids.filter((id) => entries[id].refused);
    const others = ids.filter((id) => !entries[id].refused);
    // The first restored pane takes the focus at the end (and so scrolls into view), unless the editor is in a
    // pane already.
    const active = document.activeElement;
    const typing = !!(
      active &&
      typeof active.closest === 'function' &&
      active.closest('.edit-panel')
    );
    const restored = [];
    for (const segId of kept) {
      restored.push(segId);
      if (!installDraft(segId, entries[segId], { addRestoreItem: true })) {
        heldDrafts.set(segId, { entry: entries[segId], addRestoreItem: true });
      }
    }
    if (others.length > 0 && askConfirm('other', UI.confirm.draftRecovery(others.length))) {
      for (const segId of others) {
        restored.push(segId);
        // The editor asked for it back: a row the filters hide must not make that answer a deletion. It waits in
        // the hold for its row. A segment the module no longer has gets no row, so its draft is dropped as before
        // (held, it could never be installed and would be offered again at every reload).
        if (
          !installDraft(segId, entries[segId], { addRestoreItem: true }) &&
          moduleData.segments.some((s) => s.segmentId === segId)
        ) {
          heldDrafts.set(segId, { entry: entries[segId], addRestoreItem: true });
        }
      }
    }
    // A held text's row is rendered whatever the filters say (renderSegments), which installs it.
    if (heldDrafts.size > 0) renderSegments();
    if (!typing) {
      const first = restored.map((segId) => openBox(segId)).find(Boolean);
      if (first) first.focus();
    }
    updateSaveStatusBar();
    saveDraft(); // the restored panes are dirty: persist them under this tab's key now
  }

  /**
   * Put a draft entry into its pane. `addRestoreItem`: the text came back from
   * storage, so its assists are re-installed BEFORE a draft-restore item
   * (§5.18). Returns false when the row is not on screen (its segment is gone).
   * `fields`: the category and note the pane held when its text was taken out
   * (paneFields), put back so the rebuilt row's own do not replace them.
   */
  function installDraft(segId, entry, { addRestoreItem, fields = null }) {
    if (!rowElement(segId)) return false;
    openEditPanel(segId, { focus: false }); // it never takes the focus itself: its callers decide who has it
    const ta = document.getElementById('textarea-' + cssId(segId));
    if (!ta) return false;
    heldDrafts.delete(segId);
    ta.value = entry.text;
    if (fields) {
      const cat = document.getElementById('cat-' + cssId(segId));
      const note = document.getElementById('note-' + cssId(segId));
      if (cat) cat.value = fields.category;
      if (note) note.value = fields.note;
    }
    const row = rowValues(segId);
    // A kept text on a row that is another editor's to finish is not saved from here (rowNotEditable).
    const blocked = !!entry.refused && entry.refused !== 'DUPLICATE_ID' && rowNotEditable(segId);
    paneState.set(segId, {
      baseSha256: entry.baseSha256, // the base it was typed on; null when unknown (legacy)
      // A parked save names none (entryFromParked; PR1 review C17): the row's.
      occurrence: entry.occurrence !== null ? entry.occurrence : row ? row.occurrence : null,
      assists: addRestoreItem
        ? segmentSaveState.restoredAssists(entry, Date.now())
        : entry.assists.slice(),
      refused: entry.refused || null,
      blocked,
    });
    dirtyEdits.add(segId);
    paintPreview(segId, ta.value);
    refreshBackdrop(segId);
    // The text was set without an input event: redraw, so the restored accepts come back tagged (G1.23).
    refreshSuggestionView(segId);
    showDraftNotice(
      segId,
      blocked ? 'ROW_NOT_YOURS' : segmentSaveState.noticeFor(entry, row ? row.baseSha256 : null)
    );
    setSaveBlocked(segId, entry.refused === 'DUPLICATE_ID' || blocked);
    return true;
  }

  /** Get effective role (respects admin role preview override) */
  function getEffectiveRole() {
    if (window.navUtils && typeof window.navUtils.getEffectiveRole === 'function') {
      return window.navUtils.getEffectiveRole(userRole);
    }
    return userRole;
  }

  const API_BASE = '/api/segment-editor';

  // Index decision 12, decision 28: a refused replay of a segment save comes back to its pane. markReplayed is
  // repeated because a second setKeyPolicy for a prefix replaces the first (Task 7's DEFAULT_KEY_POLICIES).
  // A replay that succeeds writes its echo on the row (PR1 review C5).
  // Guarded: a cached saveRetry.js older than this file has no setKeyPolicy.
  if (typeof saveRetry !== 'undefined' && typeof saveRetry.setKeyPolicy === 'function') {
    saveRetry.setKeyPolicy('seg:', {
      markReplayed: true,
      parkRefused: true,
      onParked: onSaveParked,
      onReplayed: onSaveReplayed,
    });
  }

  /**
   * The row's own values, read from its DOM. Never moduleData: a declined
   * re-render (renderSegments returns false, renderModule ignores it) leaves
   * moduleData newer than the screen (§5.18).
   */
  function rowElement(segmentId) {
    return document.getElementById('row-' + cssId(segmentId));
  }
  function rowValues(segmentId) {
    return segmentSaveState.readRowValues(rowElement(segmentId));
  }

  /** G1.21: what the next save from this row must echo, kept on the row itself. */
  function applySaveEcho(segmentId, result) {
    const tr = rowElement(segmentId);
    if (!tr) return;
    const current = segmentSaveState.readRowValues(tr);
    for (const [name, value] of segmentSaveState.echoAttributeUpdates(result, current.baseEditId)) {
      if (value === null) tr.removeAttribute(name);
      else tr.setAttribute(name, value);
    }
  }

  /** The hash of the edit the reviewer is looking at: the row that displays it. */
  function reviewedEditSha256For(editId) {
    const id = Number(editId);
    const tr = document.querySelector('#segments-body tr[data-displayed-edit-id="' + id + '"]');
    const row = segmentSaveState.readRowValues(tr);
    return row && row.displayedEditId === id ? row.displayedEditSha256 : null;
  }

  function freshPaneState(segmentId) {
    const row = rowValues(segmentId);
    return {
      baseSha256: row ? row.baseSha256 : null,
      occurrence: row ? row.occurrence : null,
      assists: [],
      refused: null,
    };
  }
  /** Attribute the item to the segment whose textarea received it (§5.10). */
  function addAssist(segmentId, item) {
    if (!paneState.has(segmentId)) paneState.set(segmentId, freshPaneState(segmentId));
    paneState.get(segmentId).assists.push(item);
  }
  function paneAssists(segmentId) {
    const st = paneState.get(segmentId);
    return st ? st.assists : [];
  }
  function clearPaneState(segmentId) {
    paneState.delete(segmentId);
    heldDrafts.delete(segmentId);
    showDraftNotice(segmentId, null);
    setSaveBlocked(segmentId, false);
  }

  const DRAFT_NOTICE_TEXT = {
    STALE_BASE: UI.draftNotice.staleBase,
    STALE_DISPLAYED: UI.draftNotice.staleDisplayed,
    UNSEEN_EDIT: UI.draftNotice.unseenEdit,
    BASE_MISSING: UI.draftNotice.baseMissing,
    DUPLICATE_ID: UI.draftNotice.duplicateId,
    BOOK_NOT_MINTED: UI.draftNotice.bookNotMinted,
    NO_LAYER: UI.draftNotice.noLayer,
    conflict: UI.draftNotice.conflict, // the save route's { error: 'conflict' } (segmentSaveState.CONFLICT_CODE)
    REFUSED: UI.draftNotice.refused,
    ROW_NOT_YOURS: UI.draftNotice.rowNotYours, // a kept text whose row is another editor's to finish (installDraft)
  };

  function showDraftNotice(segmentId, code) {
    const panel = document.getElementById('edit-' + cssId(segmentId));
    if (!panel) return;
    const old = panel.querySelector('.draft-notice');
    if (old) old.remove();
    if (!code) return;
    const div = document.createElement('div');
    div.className = 'draft-notice';
    div.setAttribute('data-notice', code);
    div.setAttribute('role', 'status');
    div.textContent = DRAFT_NOTICE_TEXT[code] || UI.draftNotice.refused;
    panel.insertBefore(div, panel.firstChild);
  }

  /** R4: a DUPLICATE_ID text is never sent (Vista, Ctrl+Enter, propagate). */
  function setSaveBlocked(segmentId, blocked) {
    const panel = document.getElementById('edit-' + cssId(segmentId));
    if (!panel) return;
    for (const sel of ['.edit-controls .btn-primary', '.edit-controls .btn-propagate']) {
      const btn = panel.querySelector(sel);
      if (btn) btn.disabled = blocked;
    }
  }

  /**
   * A kept text is never dropped silently. It is kept while its pane says so, and also while it waits in the hold
   * for the reload that follows its refusal: the pane is still open on screen then, with no state of its own.
   */
  function confirmDiscardKept(segmentId) {
    const st = paneState.get(segmentId);
    return (
      !((st && st.refused) || heldDrafts.has(segmentId)) ||
      askConfirm('other', UI.draftNotice.discardKept)
    );
  }

  /** Whether the pane holds text the editor changed: dirty, and not typed back to what the pane started with. */
  function paneTextChanged(segmentId) {
    const ta = document.getElementById('textarea-' + cssId(segmentId));
    return !!ta && dirtyEdits.has(segmentId) && ta.value !== ta.defaultValue;
  }

  /**
   * Interface audit ED-04: Hætta við, Endurstilla and Escape in the text box threw changed text away unasked.
   * One question per gesture: a kept text asks its own (confirmDiscardKept), any other changed text asks
   * discardChanges, and a pane with nothing changed asks nothing.
   */
  function confirmDiscard(segmentId) {
    const st = paneState.get(segmentId);
    if ((st && st.refused) || heldDrafts.has(segmentId)) return confirmDiscardKept(segmentId);
    return !paneTextChanged(segmentId) || askConfirm('other', UI.confirm.discardChanges);
  }

  /** Back's question, also asked before another unit is opened over this one (loadModule). */
  function confirmLeaveUnit() {
    // It asks when leaving would discard a changed text, and says that it will; a text a refused save kept is not
    // discarded (clearDraft writes it back), so it does not count that one.
    const losing = [...dirtyEdits].filter(
      (id) =>
        !(paneState.get(id) && paneState.get(id).refused) &&
        paneTextChanged(id) &&
        !savesInFlight.has(id) // its save is on its way and lands; an answer after leaving is handled (R1)
    ).length;
    return losing === 0 || askConfirm('other', UI.confirm.leaveDiscards(losing));
  }

  /**
   * Whether the row is another editor's to finish: the row's own Breyta rule (segmentEditAllowed) says no. A text
   * a refused save kept is not saved from such a row, whatever the refusal was: the re-installed pane would save a
   * competing edit over the other editor's waiting one, which the row then no longer shows. The block lifts when
   * that edit has been decided (a kept pane is re-installed, and this asked again, at every re-render).
   */
  function rowNotEditable(segmentId) {
    return !!moduleData && !segmentEditAllowed(moduleData.edits[segmentId]?.[0]);
  }

  /**
   * §C307 B4: open or close a pane's "Meira", which holds Beita víðar and Endurstilla. It opens in place, not over the
   * rows: the table's frame would cut a floating one off on the last row.
   * @returns {boolean} whether this changed anything
   */
  function setMoreOpen(panel, open, { refocus = false } = {}) {
    const button = panel && panel.querySelector('.edit-more-button');
    if (!button || (button.getAttribute('aria-expanded') === 'true') === open) return false;
    button.setAttribute('aria-expanded', String(open));
    panel.querySelector('.edit-more-items').hidden = !open;
    if (refocus) button.focus({ preventScroll: true });
    return true;
  }
  function toggleEditMore(segmentId) {
    const panel = document.getElementById('edit-' + cssId(segmentId));
    if (!setMoreOpen(panel, true)) setMoreOpen(panel, false);
  }
  /** A choice in Meira closes it. Its button takes the focus, so a key still finds this pane. */
  function closeMoreAfterChoice(segmentId) {
    setMoreOpen(document.getElementById('edit-' + cssId(segmentId)), false, { refocus: true });
  }

  /** The textarea of the segment's pane while that pane is open; null otherwise. */
  function openBox(segmentId) {
    const tr = rowElement(segmentId);
    return tr ? tr.querySelector('.edit-panel.active textarea') : null;
  }

  /** The category and note a pane holds now; they are not part of a draft entry, so a carried pane brings them. */
  function paneFields(segmentId) {
    const cat = document.getElementById('cat-' + cssId(segmentId));
    const note = document.getElementById('note-' + cssId(segmentId));
    return { category: cat ? cat.value : '', note: note ? note.value : '' };
  }

  function keptPaneEntries() {
    const out = {};
    for (const [segId, st] of paneState) {
      if (!st.refused) continue;
      const ta = document.getElementById('textarea-' + cssId(segId));
      if (!ta) continue;
      out[segId] = segmentSaveState.draftEntry({
        text: ta.value,
        baseSha256: st.baseSha256,
        occurrence: st.occurrence,
        assists: st.assists,
        refused: st.refused,
      });
    }
    return out;
  }
  function keptEntries() {
    const out = keptPaneEntries();
    for (const [segId, held] of heldDrafts) if (!out[segId]) out[segId] = held.entry;
    return out;
  }

  /** Move a refused text into the hold and the draft, so the reload restores it. */
  function keepText(segmentId, entry) {
    // `rereadBox`: the pane is open and holds exactly this text, so what is typed in it before the reload redraws
    // the row belongs to it (renderSegments reads the box again). A text that did not come from the box (a parked
    // replay's, when the pane was reverted meanwhile) is left as it is.
    const box = openBox(segmentId);
    heldDrafts.set(segmentId, {
      entry,
      addRestoreItem: true,
      fields: paneFields(segmentId),
      rereadBox: !!box && box.value === entry.text,
    });
    dirtyEdits.delete(segmentId);
    paneState.delete(segmentId);
    saveDraft(); // every dirty pane's text, plus the held one, before the reload
  }

  function parkedPrefix() {
    return 'seg:' + currentBook + '/' + currentChapter + '/' + currentModuleId + ':';
  }

  /**
   * A replay of a save in THIS module was refused, or ran out of retries on
   * 5xx answers or network failures (saveRetry parked it; decision 28; a
   * network one has status null). Keep the newest text: the
   * pane's, if the editor kept typing; else a text already held for the
   * segment (a newer save's refusal kept it while its pane is not back yet,
   * PR1 review C1), with its base and assists, by the rule a restore applies
   * (mergeRestoreSources: it takes the parked code only if it has none); else
   * the replayed body's. A parked item with no refusal code restores with the
   * generic notice (entryFromParked). A replay for another module waits for
   * that module's next load, and so does one that parks while no unit is open
   * (moduleData null: after Back, or after a reload answered
   * OPENING_UNRECORDED; leaveModule): restoreDraft takes it then, and the
   * drafted text, if newer, wins (mergeRestoreSources).
   */
  function onSaveParked(item) {
    if (!moduleData || item.key.indexOf(parkedPrefix()) !== 0) return;
    saveRetry.takeParked(item.key, { exact: true }); // handled here, not at the next load
    const parked = segmentSaveState.entryFromParked(item);
    if (!parked) return;
    const segId = parked.segmentId;
    const st = paneState.get(segId);
    const ta = document.getElementById('textarea-' + cssId(segId));
    const held = heldDrafts.get(segId);
    const heldEntry = held
      ? segmentSaveState.mergeRestoreSources({ entries: { [segId]: held.entry } }, [item])[segId]
      : null;
    const entry =
      st && ta && dirtyEdits.has(segId)
        ? segmentSaveState.draftEntry({
            text: ta.value,
            baseSha256: st.baseSha256,
            occurrence: st.occurrence,
            assists: st.assists,
            refused: parked.entry.refused,
          })
        : heldEntry || parked.entry;
    keepText(segId, entry);
    loadModule(currentModuleId, { force: true });
  }

  /**
   * A replay of a save in THIS module succeeded (PR1 review C5). Its live
   * attempt failed, so saveEdit wrote no echo and left the pane open and
   * dirty: write the replay's echo on the row now, so the pane's next save
   * sends the edit the segment displays since the replay. The pane stays open
   * and the module is not reloaded: the editor may still be typing. Only while
   * that pane is still dirty: a pane closed since was reset to the text the
   * row shows, which the replay has replaced, so a save from it should meet
   * the displayed check. A replay for another module, or one that lands while
   * no unit is open (leaveModule), waits for that module's next load, which
   * renders its rows from the server.
   */
  function onSaveReplayed(item, data) {
    if (!moduleData || item.key.indexOf(parkedPrefix()) !== 0) return;
    const segId = item.key.slice(parkedPrefix().length);
    if (!dirtyEdits.has(segId)) return;
    applySaveEcho(segId, data);
  }

  function reinstallHeldDrafts() {
    for (const [segId, held] of [...heldDrafts]) {
      // No row (the segment is gone from the module): it stays held.
      installDraft(segId, held.entry, {
        addRestoreItem: held.addRestoreItem,
        fields: held.fields || null,
      });
    }
    updateSaveStatusBar();
  }

  function refusalAlertText(err) {
    if (err.code === 'BASE_MISSING') return UI.refusal.baseMissing;
    return (err.message || UI.refusal.generic) + '\n\n' + UI.refusal.textKept;
  }

  // ================================================================
  // AUTH
  // ================================================================
  async function checkAuth() {
    try {
      const data = await fetchJson('/api/auth/me', { credentials: 'include' });
      userRole = data.user?.role || 'viewer';
      userName = data.user?.username || null;
    } catch {
      window.location.href =
        '/api/auth/login?redirect=' +
        encodeURIComponent(window.location.pathname + window.location.search);
    }
  }

  // ================================================================
  // MODULE SELECTOR
  // ================================================================
  const bookSelect = document.getElementById('book-select');
  const chapterSelect = document.getElementById('chapter-select');

  // IR-26: the newest run of the book box's change handler owns the chapter box. A link that names a book starts
  // three runs (bookSelector's init, its second init in autoLoadFromParams, the dispatch after the value is set), and
  // each used to append its list when its answer came, so the box held the list three times, at first another book's.
  let chapterListRun = 0;
  const MY_CHAPTERS_WAIT_MS = 2000; // how long a list waits for the reader's cards above it

  /** A chapter as the chapter box and the reader's cards name it: "Kafli 9 — Gös", the appendices by their title. */
  function chapterName({ chapter, title, titleIs }) {
    const label = titleIs || title;
    if (chapter === -1) return label || 'Viðaukar';
    return label ? `Kafli ${chapter} — ${label}` : `Kafli ${chapter}`;
  }

  /**
   * IR-24: "12/202 bútar afgreiddir" for a unit or a chapter, the numbers the open unit's bar counts by. '' when the
   * server could not count, and for one with no rows. Shown in plain grey: a row sent back counts as handled too.
   */
  function countText({ handled, total }) {
    const counted = Number.isInteger(handled) && Number.isInteger(total) && total > 0;
    return counted ? UI.segmentEditor.progress(handled, total) : '';
  }

  /**
   * §C307 B7: the chapters assigned to the reader, as cards above the two boxes. A card is a link, so it opens its
   * chapter the way a link from Heim does. The names and the order are the chapter box's; a chapter that its book does
   * not offer gets no card. With no chapter assigned, or none readable, the boxes stand alone.
   */
  async function showMyChapters() {
    const asJson = { credentials: 'include' };
    try {
      const { chapters: held } = await fetchJson('/api/my-work/chapters', asJson);
      const books = [...new Set(held.map((c) => c.book))];
      const cards = await Promise.all(
        books.map(async (book) => {
          try {
            const mine = new Map(held.filter((c) => c.book === book).map((c) => [c.chapter, c]));
            const { chapters } = await fetchJson(
              `${API_BASE}/${encodeURIComponent(book)}/chapters`,
              asJson
            );
            return chapters
              .filter((ch) => mine.has(ch.chapter))
              .map((ch) => ({ ...mine.get(ch.chapter), name: chapterName(ch) }));
          } catch (err) {
            // One book that cannot be read takes only its own cards away.
            console.error('Failed to load the chapters of an assigned book:', book, err);
            return [];
          }
        })
      );
      const shown = cards.flat();
      if (!shown.length) return;
      // Yfirlestrar's view goes along: it filters the rows of the unit opened next.
      const view = new URLSearchParams(window.location.search).get('view');
      const keepView = view === 'reviews' ? '&view=reviews' : '';
      document.getElementById('my-chapter-cards').innerHTML = shown
        .map(
          (c) =>
            `<a class="chapter-card" href="${escapeHtml(c.editorUrl + keepView)}" data-book="${escapeHtml(c.book)}" data-chapter="${escapeHtml(String(c.chapter))}"><span class="chapter-card-name">${escapeHtml(c.name)}</span><span class="chapter-card-book">${escapeHtml(c.bookLabel)}</span>${countText(c) ? `<span class="chapter-card-count">${escapeHtml(countText(c))}</span>` : ''}</a>`
        )
        .join('');
      markMyChapter();
      revealMyChapters();
    } catch (err) {
      console.error('Failed to load the assigned chapters:', err);
    }
  }

  /**
   * Show the cards, unless units are listed below them, there or in Yfirlestrar's list: the list would move down under the pointer, and a press meant
   * for one unit would open another, which is recorded. Cards that come too late wait for the next choice in a box.
   */
  function revealMyChapters() {
    const drawn = document.querySelector('#my-chapter-cards .chapter-card');
    const listed =
      (document.getElementById('modules-list').style.display !== 'none' &&
        document.querySelector('#modules-container .module-card')) ||
      document.querySelector('#review-list a');
    if (drawn && !listed) document.getElementById('my-chapters').hidden = false;
  }

  /** Mark the card of the chapter whose units are listed, if the reader holds it. */
  function markMyChapter() {
    for (const card of document.querySelectorAll('#my-chapter-cards .chapter-card')) {
      const listed =
        card.dataset.book === bookSelect.value && card.dataset.chapter === chapterSelect.value;
      if (listed) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    }
  }

  bookSelect.addEventListener('change', async () => {
    // A session is bound to its book (§7.2): another book ends it, and the next unit load asks for the new book's.
    // Only a real switch: bookSelector.js dispatches `change` again whenever it repopulates, keeping the value.
    if (bookSelect.value !== currentBook) stopTicks();
    currentBook = bookSelect.value;
    const run = ++chapterListRun;
    chapterSelect.disabled = !currentBook;
    chapterSelect.innerHTML = '<option value="">' + UI.common.loadingChapter + '</option>';
    document.getElementById('modules-list').style.display = 'none';
    markMyChapter();
    revealMyChapters();

    if (currentBook) {
      try {
        const data = await fetchJson(`${API_BASE}/${currentBook}/chapters`, {
          credentials: 'include',
        });
        if (run !== chapterListRun) return; // a later run owns the box
        for (const ch of data.chapters) {
          const opt = document.createElement('option');
          opt.value = ch.chapter;
          opt.textContent = chapterName(ch);
          chapterSelect.appendChild(opt);
        }
        chapterSelect.options[0].textContent = UI.common.selectChapter; // it said that the chapters were on their way
      } catch (err) {
        if (run !== chapterListRun) return; // also after a failed request
        console.error('Failed to load chapters:', err);
      }
      // Restore placeholder if no chapters loaded (fetch failed or empty)
      if (chapterSelect.options.length <= 1) {
        chapterSelect.innerHTML = '<option value="">' + UI.common.selectChapter + '</option>';
      }
    } else {
      chapterSelect.innerHTML = '<option value="">' + UI.common.selectChapter + '</option>';
    }
  });

  // The newest choice in the chapter box owns the list of units: an earlier choice's answer can come last, and its cards
  // would stand under the chapter chosen since, whose number they are opened with (loadModule).
  let unitListRun = 0;

  chapterSelect.addEventListener('change', async () => {
    currentChapter = parseInt(chapterSelect.value, 10);
    markMyChapter();
    if (!currentChapter) return;
    const run = ++unitListRun;

    const container = document.getElementById('modules-container');
    container.innerHTML =
      '<div class="loading-state"><span class="spinner"></span><span>' +
      UI.common.loading +
      '</span></div>';
    revealMyChapters(); // while the spinner stands in the units' place
    document.getElementById('modules-list').style.display = 'block';

    try {
      const data = await fetchJson(`${API_BASE}/${currentBook}/${currentChapter}`, {
        credentials: 'include',
      });
      if (run !== unitListRun) return; // a later choice owns the list

      if (!data.modules || data.modules.length === 0) {
        container.innerHTML = '<p class="text-muted">' + UI.common.noModulesFound + '</p>';
        return;
      }

      // §C307 A5: the pipeline's id is for head editors and admins, on hover
      const showIds = ['head-editor', 'admin'].includes(getEffectiveRole());
      container.innerHTML = data.modules
        .map((m) => {
          // IR-28: the server's name for the unit (lib/unitName), "9.1 Gasþrýstingur", and the unit's heading says
          // the same. It is text that editors change, so it is escaped like everything else here.
          const displayTitle = m.name || m.moduleId;
          const count = countText(m);
          // IR-29: a button, so the keyboard opens it too; a button holds only inline elements
          return `
            <button type="button" class="module-card" data-action="loadModule" data-module-id="${escapeHtml(m.moduleId)}" title="${showIds ? escapeHtml(m.moduleId) + ' — ' : ''}Smelltu til að opna">
              <span class="module-card-name">
                <strong>${escapeHtml(displayTitle)}</strong>
                ${count ? `<span class="module-count">${escapeHtml(count)}</span>` : ''}
              </span>
              <span class="module-badges">
                ${m.hasEnSource ? '<span class="module-badge en">EN</span>' : ''}
                ${m.hasMtOutput ? `<span class="module-badge mt">${escapeHtml(m.hasFable ? UI.badges.fable : UI.badges.mt)}</span>` : ''}
                ${m.hasFaithful ? '<span class="module-badge faithful">Ritstýrt</span>' : ''}
                ${m.hasLocalized ? '<span class="module-badge localized">Staðfært</span>' : ''}
                ${m.mtFindingCount > 0 ? `<span class="module-badge mt-finding" title="Vélþýðingarskoðun fann ${m.mtFindingCount} bút til skoðunar">&#9888; ${m.mtFindingCount}</span>` : ''}
              </span>
            </button>
          `;
        })
        .join('');
    } catch (err) {
      if (run !== unitListRun) return; // also after a failed request
      container.innerHTML = `<p style="color: var(--error);">Villa: ${escapeHtml(err.message)}</p>`;
    }
  });

  // ================================================================
  // ACTIVITY TICKS (B1 spec §7.3, §7.7, §7.8)
  // ================================================================
  /**
   * Ask for a tick session for the open unit's book (activity-ticks.js). Called at every unit load. Leaving a unit
   * and changing book end the session first (stopTicks), so a load after either asks for a new one; a reload of the
   * open unit keeps it. A page without the tick client does nothing.
   */
  function startTicks() {
    if (!window.ActivityTicks) return;
    window.ActivityTicks.start({
      page: 'segment-editor',
      book: currentBook,
      getContext: tickContext,
    });
  }

  /**
   * End the tick session (activity-ticks.js stop(): beacon with finalSeq, line hidden). Called when the editor leaves
   * the unit and when the book changes, so the module list is never captured: the consent line stands above the rows, below the save
   * status, which the module list hides (§7.8), and time there would be filed under a book left behind (§7.2).
   * Guarded: a page without the tick client, or a cached one older than stop(), does nothing.
   */
  function stopTicks() {
    if (!window.ActivityTicks || typeof window.ActivityTicks.stop !== 'function') return;
    window.ActivityTicks.stop();
  }

  /**
   * An act's body with the tick session id while a session captures (§7.7; segmentSaveState.withSessionId). Guarded:
   * a cached segment-save-state.js older than this file has no withSessionId, and a tick never fails an act.
   */
  function withTickSession(body) {
    if (typeof segmentSaveState.withSessionId !== 'function') return body;
    return segmentSaveState.withSessionId(body, window.ActivityTicks);
  }

  /**
   * Where the editor is, for each tick (§7.3): the open pane's segment, else the row holding the keyboard cursor.
   * With several panes open, the one holding the focus, else the first in the table. Every field is null while no
   * unit is open: leaveModule nulls moduleData, and currentModuleId outlives it.
   */
  function tickContext() {
    const panes = [...document.querySelectorAll('#segments-body .edit-panel.active')];
    const pane = panes.find((p) => p.contains(document.activeElement)) || panes[0];
    const tr = pane ? pane.closest('tr') : document.querySelector('#segments-body tr.kbd-cursor');
    return segmentSaveState.tickContext({
      unitOpen: !!moduleData,
      chapter: currentChapter,
      moduleId: currentModuleId,
      row: segmentSaveState.readRowValues(tr),
    });
  }

  // ================================================================
  // LOAD MODULE
  // ================================================================
  /**
   * §C218: whether `now`, a fresh answer to "who is signed in" (userStorage.signedInNow()), says this page is no
   * longer its person's: someone else is signed in, or nobody is. `undefined` (the page could not ask) is not a change.
   * @param {string|null|undefined} now
   */
  function signedInChanged(now) {
    return now === null || (typeof now === 'string' && now !== userStorage.userId());
  }

  async function loadModule(moduleId, { force = false } = {}) {
    if (!force && _loadingModuleId === moduleId) return; // already loading this module
    // Another unit while one is open: after a failed reload the module list is on screen above the open unit.
    // The open one is left first, as Back leaves it and with Back's question. Otherwise its rows with unsaved
    // text would stay in the other unit's table (renderSegments leaves such rows alone), and the draft timer
    // would write their text under the other unit's key.
    if (moduleData && moduleId !== currentModuleId) {
      if (!confirmLeaveUnit()) return;
      clearDraft();
      leaveModule();
    }
    _loadingModuleId = moduleId;
    if (moduleId !== currentModuleId) resetFableComparisons();
    currentModuleId = moduleId;
    // §C307 A2: the errors up now go when another unit than the last one has opened. One that comes while it is on its
    // way (the refusal of a save the editor left) stays, and so does every error where the same unit is read again.
    // The page's first unit clears nothing: what is up by then is the save queue's, about texts from before the load.
    const opening = `${currentBook}/${currentChapter}/${moduleId}`;
    const oldErrors =
      openedLast === null || openedLast === opening
        ? []
        : [...document.querySelectorAll('#toast-container .toast-error.toast-lasting')];

    // Show loading spinner immediately to prevent double-clicks
    const modulesContainer = document.getElementById('modules-container');
    if (modulesContainer) {
      modulesContainer.innerHTML =
        '<div class="loading-state"><span class="spinner"></span><span>' +
        UI.common.loadingModule +
        '</span></div>';
    }

    try {
      // §C218: every draft key is the signed-in person's, so nothing opens until the page knows who that is. A page
      // that cannot learn it goes to sign-in, as checkAuth does, and opens nothing.
      if ((await userStorage.ready()) === null) {
        window.location.href =
          '/api/auth/login?redirect=' +
          encodeURIComponent(window.location.pathname + window.location.search);
        return;
      }
      // §C218: that id is the one this page learned, and someone else may have signed in since (another tab of the
      // same browser). So ask who is signed in now. Someone else, or nobody: reload, which learns it again (nobody
      // then goes to sign-in), and open and restore nothing here; reload() does not stop this script, so return at
      // once. The reload fires the page's beforeunload, whose saveDraft stores the open pane's unsaved text, as any
      // reload does. Could not ask (ruling R12c): open nothing. The error takes this function's own failure path, the
      // catch below, as any failed open does: the module list again, one alert, and on a reload from an open pane the
      // pane stays. Either way this open itself fetches, claims, renders and restores nothing and starts no timer.
      // Opened over another open unit, it has already left that unit by the block above (confirmLeaveUnit, clearDraft,
      // leaveModule), with the editor's consent, as on main for any open that then fails. Opening it with the restores
      // skipped lost drafts: measured on Back, leaving the unit deleted the segment drafts it had not offered, and a
      // reload of an open pane dropped its typed figure text; leaving it for another unit takes the same clearDraft
      // (read from the code, not measured). Read from the code, the draft timer would also have removed this tab's own
      // draft, which the skipped restore would have written back.
      const now = await userStorage.signedInNow();
      if (signedInChanged(now)) {
        window.location.reload();
        return;
      }
      if (now === undefined) throw new Error(UI.pipeline.connectionLost);
      moduleData = await fetchJson(`${API_BASE}/${currentBook}/${currentChapter}/${moduleId}`, {
        credentials: 'include',
      });
      for (const notice of oldErrors) notice.remove();
      if (openFailed) openFailed.remove();
      openFailed = null;
      openedLast = opening;

      // IR-25: before the first render, which shows the rows the filter lets through. Not when the same unit is read
      // again: by then the address may have lost its view, and the filter can be one the reader chose.
      if (!force) endReviewMode(moduleId);

      // §C307 A1: a reader who may not write here reads the unit: the banner, and no edit action. Set before the first
      // render, so the banner is drawn with the rows. Only an answer that says false makes it read-only.
      unitMayWrite = moduleData.mayWrite !== false;
      const readOnlyBanner = document.getElementById('read-only-banner');
      readOnlyBanner.textContent = UI.segmentEditor.readOnly(currentChapter);
      readOnlyBanner.style.display = unitMayWrite ? 'none' : '';
      document.getElementById('btn-done').style.display = unitMayWrite ? '' : 'none';

      // Claim module for cross-tab conflict detection
      tabGuard.claim('seg:' + currentBook + '/' + currentChapter + '/' + moduleId);

      document.getElementById('module-selector').style.display = 'none';
      document.getElementById('editor-container').style.display = 'block';

      renderModule();
      nameUnitInAddress(moduleId);
      if (!force) offerResumeRow(); // IR-15: only when the unit opens
      showPipelinePanel();
      showPreviewPanel();
      showApplyPanel();
      showReviewSummary();
      showManageMenu();
      restoreDraft();
      startDraftTimer();
      // Safe to start before any card exists: figSaveDraft no-ops until
      // figuresModuleId matches, which only loadFigures sets.
      figStartDraftTimer();

      // Show save status bar and update it
      document.getElementById('save-status-bar').style.display = 'flex';
      updateSaveStatusBar();
      // The consent line stands below the toolbar and shows only while a session captures (§7.8).
      startTicks();

      // Load term data + repetition suggestions in background (non-blocking)
      loadTermData(moduleId);
      loadRepetitions(moduleId);
      // Figure-text review cards. Also non-blocking, and it clears the
      // container first, so switching modules cannot leave a stale card
      // offering to approve a figure the open module does not have.
      loadFigures(moduleId);
    } catch (err) {
      // Restore module list on error so users can retry
      document.getElementById('module-selector').style.display = 'block';
      chapterSelect.dispatchEvent(new Event('change'));
      // spec §5.4: a serve whose opening could not be recorded answers 503 OPENING_UNRECORDED. fetchJson builds
      // err.message from data.error first (htmlUtils.js), which is the bare code here, so the text comes from UI.
      // No retry: the editor opens the unit again from the list.
      const unrecorded = err.status === 503 && err.data && err.data.error === 'OPENING_UNRECORDED';
      const pane = document.getElementById('editor-container');
      if (unrecorded && pane.style.display !== 'none') {
        // A reload from an open pane (after a save, a review action, or a refused save's keepText). The editor leaves
        // the unit as Back leaves it, so nothing on the module list can save, accept or discard for a unit whose
        // opening was not recorded (spec §5.4; T6); but unlike Back nothing is discarded. saveDraft first writes
        // every dirty pane's text and every held (kept) text to this tab's draft; if storage refuses it (full), the
        // same entries stay in memory for this unit (keepUnwritten, PR2 review R2). leaveModule then empties the
        // memory a later saveDraft would rebuild that draft from. Both kinds come back through restoreDraft when the
        // unit is opened again. Writes sent before this reload can still land, their texts typed while the unit was open
        // (Review Focus 8): a save saveRetry queued, and a save, accept or review action still awaiting its answer.
        // That answer touches nothing of the unit and re-serves nothing (openUnit, PR2 review R1); a kept code's
        // text is added to this draft (keepLeftText). On a first load nothing is on screen and this is skipped:
        // saveDraft there would remove this tab's draft, which can hold a text Back kept.
        if (!saveDraft()) keepUnwritten(draftPrefix(), draftEntries());
        leaveModule();
      }
      // Spec of 2026-11-24, §6.4: a unit whose Fable layer is missing or incomplete answers 409 FABLE_LAYER_MISSING
      // with the §6.10 refusal as its message; err.message is the bare code, so the text comes from err.data.
      const fableMissing =
        err.status === 409 &&
        err.data &&
        err.data.error === 'FABLE_LAYER_MISSING' &&
        err.data.message;
      openFailed = showError(
        unrecorded
          ? UI.segmentEditor.openingUnrecorded
          : fableMissing
            ? err.data.message
            : UI.common.errorLoading + err.message
      );
    } finally {
      _loadingModuleId = null;
    }
  }

  /**
   * `inPlace` (G1.21, schedulePanelRefresh only): the answer redraws just the shown rows whose term data changed
   * (rerenderRows, leaving a row with an open pane alone), never the table. A full render after an action would
   * redraw the row whose pane Ctrl+Enter just opened and apply the filters to rows updated in place (plan ruling 5). It also
   * answers only into the unit it was asked from (Back does not change currentModuleId), and a failed refresh keeps
   * the data the rows were drawn with.
   */
  async function loadTermData(moduleId, { inPlace = false } = {}) {
    const requestedModule = currentModuleId; // capture at call time
    const requestedUnit = openUnit();
    try {
      const res = await fetch(`${API_BASE}/${currentBook}/${currentChapter}/${moduleId}/terms`, {
        credentials: 'include',
      });
      if (!res.ok || currentModuleId !== requestedModule) return; // stale
      const data = await res.json();
      if (currentModuleId !== requestedModule) return; // stale after parse
      if (inPlace && openUnit() !== requestedUnit) return; // the unit was left meanwhile
      const before = termData;
      termData = data.termMatches || {};
      if (inPlace) {
        rerenderRows(unitRows.changedIds(before, termData), { leaveOpenPanes: true });
        renderStats();
        return;
      }

      // Re-render to show term highlights and issues
      renderSegments({ keepOpenPanes: true });
      renderStats();
    } catch {
      // Term loading is non-critical, fail silently
      if (!inPlace) termData = null;
    }
  }

  // Fetch exact-match review-deduplication suggestions: segments whose EN was
  // already approved elsewhere get a "þegar samþykkt" hint with one-click insert.
  // `inPlace`: as loadTermData's.
  async function loadRepetitions(moduleId, { inPlace = false } = {}) {
    const requestedModule = currentModuleId;
    const requestedUnit = openUnit();
    try {
      const res = await fetch(
        `${API_BASE}/${currentBook}/${currentChapter}/${moduleId}/repetitions`,
        { credentials: 'include' }
      );
      if (!res.ok || currentModuleId !== requestedModule) return;
      const data = await res.json();
      if (currentModuleId !== requestedModule) return;
      if (inPlace && openUnit() !== requestedUnit) return; // the unit was left meanwhile
      const before = repetitionData;
      repetitionData = {};
      for (const rep of data.repetitions || []) {
        repetitionData[rep.segmentId] = rep;
      }
      if (inPlace) {
        rerenderRows(unitRows.changedIds(before, repetitionData), { leaveOpenPanes: true });
        return;
      }
      renderSegments({ keepOpenPanes: true });
    } catch {
      // Non-critical
      if (!inPlace) repetitionData = {};
    }
  }

  // ================================================================
  // FIGURE-TEXT REVIEW CARDS
  // ================================================================
  /**
   * A translated figure's Icelandic text lives in a COMMITTED sidecar; its
   * review state lives in SQLite; the badge is DERIVED from both and is never
   * stored client-side. So every mutation below re-fetches /figures instead of
   * guessing: an approved figure whose blocks just changed reverts to
   * mt-preview on its own, and a local guess would disagree with the renderer.
   *
   * ⚠️ Every value here is assigned through the DOM (input.value, textContent,
   * setAttribute) and never interpolated into innerHTML. Block text is MT
   * output plus editor free-text, and a caption warning's note contains double
   * quotes BY CONSTRUCTION (`the module's caption/alt uses "X"`), so a
   * `value="${text}"` template would break the attribute or inject markup.
   *
   * ⚠️ The <img> URL is SERVER-SUPPLIED, in fig.imageUrl, and this file must
   * never build one. Two measured reasons: this app serves no /content mount
   * (express.static covers server/public only), so the URL the plan originally
   * sketched would have 404'd on every card for every book; and assembling the
   * filename here would hardcode DEFAULT_SUFFIX, whose owner is
   * tools/generate-image-mapping.js and which CLAUDE.md says to read from its
   * owner rather than restate. The server resolves it FORWARD through
   * books/<slug>/media/image-mapping.json instead, and sends null when the
   * figure has no translated image — which is most of them.
   * Pinned by server/__tests__/figureCardImagePins.test.js.
   */
  function figureCardsContainer() {
    return document.getElementById('figure-cards');
  }

  /**
   * Which module the figure cards currently on screen belong to.
   *
   * 🔴 NOT the same thing as `currentModuleId`. `loadModule` sets that FIRST and
   * calls `loadFigures` last, without awaiting it, so there is a window in which
   * the variable names the new module while the DOM still shows the previous
   * one's cards. Capturing or drafting in that window files one module's text
   * under another module's id. Everything that reads the figure DOM checks this.
   */
  let figuresModuleId = null;

  /**
   * The unit (openUnit's key) the fold's open or closed state belongs to. Every unit opens folded; a reload of the same
   * unit, after a save or a refusal, leaves the fold as the editor had it. leaveModule clears it.
   */
  let figureFoldUnit = null;

  /** The role the figures on screen, or on their way, are drawn for: an admin can preview another with a unit open. */
  let figuresRole = null;

  /** What is in the figure inputs right now, keyed the way the payload is. */
  function captureLiveFigureEdits() {
    const live = {};
    const container = figureCardsContainer();
    if (!container) return live;
    for (const card of container.querySelectorAll('[data-figure-card]')) {
      const basename = card.getAttribute('data-figure-card');
      const blocks = {};
      for (const input of card.querySelectorAll('[data-block-input]')) {
        blocks[input.getAttribute('data-block-key')] = input.value;
      }
      const noteInput = card.querySelector('[data-figure-note-input]');
      live[basename] = { blocks, note: noteInput ? noteInput.value : '' };
    }
    return live;
  }

  /**
   * Write carried-forward text back into the freshly rebuilt cards and MARK it,
   * so "this is not saved" is visible rather than inferred from memory.
   */
  function applyFigureEdits(edits) {
    const container = figureCardsContainer();
    if (!container) return;
    for (const basename of Object.keys(edits)) {
      const card = container.querySelector(`[data-figure-card="${CSS.escape(basename)}"]`);
      if (!card) continue;
      const entry = edits[basename];
      for (const key of Object.keys(entry.blocks || {})) {
        const input = card.querySelector(`[data-block-input][data-block-key="${CSS.escape(key)}"]`);
        if (!input) continue;
        input.value = entry.blocks[key];
        markFigureBlockUnsaved(input);
      }
      if (entry.note) {
        const noteInput = card.querySelector('[data-figure-note-input]');
        if (noteInput) noteInput.value = entry.note;
      }
    }
  }

  /** The visible "not saved yet" state for one block. */
  function markFigureBlockUnsaved(input) {
    input.classList.add('figure-block-unsaved');
    const row = input.closest('.figure-block');
    if (row) row.setAttribute('data-block-unsaved', '');
  }

  /**
   * @param {string} moduleId
   * @param {object} [opts]
   * @param {boolean} [opts.preserve] carry unsaved input across the rebuild.
   *        Only ever true for a refresh of the module already on screen — on the
   *        module-load path there is nothing of THIS module's to preserve, and
   *        capturing would file the previous module's text under this one's id.
   * @param {{basename: string, blockKey: string}|null} [opts.justSaved]
   *
   * What is typed is stored as a draft first, so it outlives this rebuild however
   * it ends: fields again, no fields (the read-only list) or no answer. The draft
   * is restored whenever there were no fields on screen to carry text from: a
   * fresh module, or fields that come back after the read-only list. It cannot
   * live in `loadModule`: the inputs a draft writes into are created by
   * `renderFigureCards`, which runs here and is not awaited there.
   */
  async function loadFigures(moduleId, { preserve = false, justSaved = null } = {}) {
    const requestedModule = currentModuleId; // capture at call time
    const role = getEffectiveRole();
    figuresRole = role;
    // Read the inputs BEFORE the clear below destroys them.
    const carry = preserve && figuresModuleId === moduleId;
    const live = carry ? captureLiveFigureEdits() : {};
    figSaveDraft(justSaved);
    const section = document.getElementById('figure-review-section');
    if (section && figureFoldUnit !== openUnit()) section.open = false;
    figureFoldUnit = openUnit();
    // Clear FIRST: a module with no reviewable figures must show none, and a
    // re-load must not stack a second copy of every card.
    figuresModuleId = null;
    renderFigureCards([]);
    try {
      const res = await fetch(`${API_BASE}/${currentBook}/${currentChapter}/${moduleId}/figures`, {
        credentials: 'include',
      });
      if (!res.ok || currentModuleId !== requestedModule) return; // stale
      const data = await res.json();
      if (currentModuleId !== requestedModule) return; // stale after parse
      if (figuresRole !== role) return; // the role preview changed meanwhile: a newer request draws them
      const figures = data.figures || [];
      // The server names the roles its figure saves refuse (lib/heldBookWrites.js rolesRefused), so this page keeps no
      // list of its own. For them there is nothing to type in, so nothing to carry, restore or draft either:
      // figuresModuleId stays null, and a draft stored earlier is left as it is.
      // §C307 A1: also for a reader the unit's answer says may not write here.
      const readOnly = !unitMayWrite || (data.readOnlyFor || []).includes(role);
      renderFigureCards(figures, { readOnly });
      if (readOnly) return;
      figuresModuleId = moduleId;
      applyFigureEdits(figureDrafts.unsavedFigureEdits(figures, live, justSaved));
      if (!carry) figRestoreDraft(figures);
      figSaveDraft();
    } catch {
      // Advisory surface: a figure-review outage must never block segment work.
      renderFigureCards([]);
    }
  }

  // ================================================================
  // FIGURE DRAFTS (localStorage) — survive a reload, a crash, a closed tab
  // ================================================================

  /**
   * Store what is typed into the figure fields and not saved; drop the stored draft when that is nothing.
   * @param {{basename: string, blockKey?: string, note?: boolean}|null} [justSaved] what the server has just taken:
   *        still on screen, and no longer unsaved
   */
  function figSaveDraft(justSaved = null) {
    // Guarded by figuresModuleId, not currentModuleId: see its docstring.
    if (!currentModuleId || figuresModuleId !== currentModuleId) return;
    const key = figureDrafts.figDraftKey(
      userStorage.userId(),
      currentBook,
      currentChapter,
      currentModuleId,
      tabGuard.tabId
    );
    // Only what is genuinely unsaved — the same decision the rebuild uses, so a
    // draft can never disagree with what the card shows as unsaved.
    const container = figureCardsContainer();
    const unsaved = {};
    if (container) {
      for (const row of container.querySelectorAll('[data-block-unsaved]')) {
        const input = row.querySelector('[data-block-input]');
        const card = row.closest('[data-figure-card]');
        if (!input || !card) continue;
        const basename = card.getAttribute('data-figure-card');
        const blockKey = input.getAttribute('data-block-key');
        if (justSaved?.basename === basename && justSaved.blockKey === blockKey) continue;
        unsaved[basename] = unsaved[basename] || { blocks: {} };
        unsaved[basename].blocks[blockKey] = input.value;
      }
      for (const noteInput of container.querySelectorAll('[data-figure-note-input]')) {
        if (!noteInput.value) continue;
        const card = noteInput.closest('[data-figure-card]');
        if (!card) continue;
        const basename = card.getAttribute('data-figure-card');
        if (justSaved?.basename === basename && justSaved.note) continue;
        unsaved[basename] = unsaved[basename] || { blocks: {} };
        unsaved[basename].note = noteInput.value;
      }
    }
    if (Object.keys(unsaved).length === 0) {
      localStorage.removeItem(key);
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), figures: unsaved }));
    } catch {
      if (typeof saveRetry !== 'undefined')
        saveRetry.showToast(UI.common.localStorageFull, 'error');
    }
  }

  function figStartDraftTimer() {
    if (figDraftTimer) clearInterval(figDraftTimer);
    figDraftTimer = setInterval(() => figSaveDraft(), 5000);
  }

  /**
   * Re-apply a draft into the cards that were just built.
   *
   * ⚠️ SILENT, unlike the segment and localization editors, which `confirm()`.
   * Those run one prompt per module load; a second one for figures would mean
   * two dialogs before the editor can read the page. The unsaved MARKER is the
   * notice here, and it is on the block itself rather than in a dialog the
   * editor has already dismissed.
   */
  function figRestoreDraft(figures) {
    const prefix = figureDrafts.figDraftPrefix(
      userStorage.userId(),
      currentBook,
      currentChapter,
      currentModuleId
    );
    const found = tabGuard.findNewestDraft(prefix);
    if (!found) return;
    try {
      const draft = found.data;
      if (Date.now() - draft.ts > 7 * 24 * 60 * 60 * 1000) {
        tabGuard.clearDraftsByPrefix(prefix);
        return;
      }
      // Through the same decision the rebuild uses: a draft older than the
      // server's own value must not resurrect text an editor already saved
      // elsewhere, and a figure that has since gone must not come back.
      const edits = figureDrafts.unsavedFigureEdits(figures, draft.figures || {}, null);
      applyFigureEdits(edits);
      // The marker on the block is the only notice (see above), so the fold must not cover it.
      if (Object.keys(edits).length) document.getElementById('figure-review-section').open = true;
      tabGuard.clearDraftsByPrefix(prefix);
    } catch {
      tabGuard.clearDraftsByPrefix(prefix);
    }
  }

  /**
   * @param {object[]} figures
   * @param {{readOnly?: boolean}} [options] readOnly: for a reader whose figure saves the server refuses
   */
  function renderFigureCards(figures, { readOnly = false } = {}) {
    const container = figureCardsContainer();
    const section = document.getElementById('figure-review-section');
    if (!container || !section) return;
    container.replaceChildren();
    // A figure with no sidecar is not returned at all (there are ~1,500
    // untranslated OpenStax figures), so an empty list is the ordinary case.
    // ⚠️ `visibility`, not `display`: the line keeps its space, so the rows below never move when it appears.
    section.style.visibility = figures.length ? 'visible' : 'hidden';
    const heading = document.getElementById('figure-review-heading');
    if (heading && figures.length) {
      const words = readOnly ? 'Þýddar myndir' : 'Myndatexti til yfirlestrar';
      heading.textContent = `${words} (${figures.length})`;
    }
    const renderCard = readOnly ? renderFigureCardReadOnly : renderFigureCard;
    for (const fig of figures) container.appendChild(renderCard(fig));
  }

  function figureWarning(text) {
    const em = document.createElement('em');
    em.className = 'figure-warning';
    em.setAttribute('data-block-warning', '');
    em.textContent = text;
    return em;
  }

  /**
   * How many source lines a block key has: its '|'-segments, not counting a segment of only spaces
   * (the next row's indent, which the composer folds into its neighbour; ruling R-17). A key whose
   * segments are all spaces counts its raw segments, so the result is never 0.
   *
   * ⚠️ A BROWSER COPY of tools/lib/figure-text-sidecar.cjs `keyInkLineCount`, the rule's one owner,
   * which a page script cannot require. server/__tests__/figureCardClientPins.test.js runs this
   * function against the owner over every committed block key, so the two cannot drift silently.
   */
  function figureKeyInkLineCount(key) {
    const segs = String(key).split('|');
    const ink = segs.filter((s) => !(s !== '' && /^ +$/.test(s)));
    return ink.length || segs.length;
  }

  function renderFigureBlock(basename, key, text, warnings) {
    const li = document.createElement('li');
    li.className = 'figure-block';

    const label = document.createElement('code');
    label.className = 'figure-block-key';
    label.textContent = key;

    // §C140 '6' R-5a ([USER] 2026-10-05): a block with two or more source lines is edited in a
    // TEXTAREA, so an editor can type an explicit line break (an LF), which the composer draws as a
    // line of its own. An <input type=text> DELETES an LF and fuses the words around it, so a break
    // typed, pasted or already stored would be lost on the next save. A single-line block keeps the
    // input: it takes no break (the save route refuses one). The variable keeps its name and every
    // data-* hook, so the selectors, the draft code and the save path read either element alike.
    const isMultiline = figureKeyInkLineCount(key) >= 2;
    const input = document.createElement(isMultiline ? 'textarea' : 'input');
    if (isMultiline) {
      input.rows = figureKeyInkLineCount(key);
    } else {
      input.type = 'text'; // a textarea's `type` is read-only, and this IIFE is strict
    }
    input.className = 'figure-block-input';
    input.setAttribute('data-block-input', '');
    input.setAttribute('data-block-key', key);
    // The block key is the English source text, so it is also the field's name.
    input.setAttribute('aria-label', key);
    input.value = text == null ? '' : String(text);
    // Typing marks the block unsaved immediately. The marker is what makes the
    // loss visible instead of silent, and it is also what figSaveDraft reads —
    // so what the card SHOWS as unsaved and what the draft PERSISTS cannot drift.
    const serverText = text == null ? '' : String(text);
    input.addEventListener('input', () => {
      if (input.value === serverText) {
        input.classList.remove('figure-block-unsaved');
        li.removeAttribute('data-block-unsaved');
      } else {
        markFigureBlockUnsaved(input);
      }
    });

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-sm';
    save.setAttribute('data-block-save', '');
    save.textContent = 'Vista';
    save.addEventListener('click', () => saveFigureBlock(basename, key, input.value));

    li.append(label, input, save);

    // Both advisory checks, each rendering ITS OWN field: decimal carries a
    // whole suggested string, caption carries a note about one word.
    //
    // ⑭, [USER]-ruled 2026-09-04: the decimal suggestion is APPLICABLE in one
    // click, and only in one click — never automatically. Icelandic writes the
    // decimal separator as a comma, but it INVERTS the thousands separator too,
    // so a wrong conversion silently changes a number in a chemistry textbook.
    // Offering it keeps a human in the loop and keeps the sidecar a record of
    // what somebody approved.
    //
    // 🔴 The conversion is NEVER computed here. `w.suggested` is the server's
    // string, and the rule's one owner is tools/lib/figure-consistency.cjs.
    for (const w of warnings.decimal) {
      if (w.blockKey !== key) continue;
      li.appendChild(figureWarning(`⚠ Tillaga: ${w.suggested}`));

      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'btn btn-sm figure-block-apply';
      apply.setAttribute('data-block-apply', '');
      apply.textContent = 'Nota';
      apply.setAttribute('aria-label', `Nota tillögu fyrir ${key}`);
      // ⚠️ The suggestion was derived server-side from the SAVED text. If the
      // editor has typed since, applying it would silently discard that typing.
      // Disabling is the honest fix; recomputing the conversion here to cope
      // with the newer value would put a second implementation of the rule in
      // the browser, which is exactly what the comment above forbids. Saving
      // re-fetches and recomputes the suggestion, so the button comes back.
      const syncApplyEnabled = () => {
        apply.disabled = input.value !== w.current;
      };
      syncApplyEnabled();
      input.addEventListener('input', syncApplyEnabled);
      apply.addEventListener('click', () => saveFigureBlock(basename, key, w.suggested));
      li.appendChild(apply);
    }
    // No apply control here on purpose: a caption warning is a note ABOUT a
    // word, not a replacement for the block, so there is nothing to apply.
    for (const w of warnings.caption) {
      if (w.blockKey === key) li.appendChild(figureWarning(`⚠ ${w.figureText}: ${w.note}`));
    }
    // §C140 ㉔ — the joined and per-label MT disagreed; the block holds the joined wording and the
    // per-label one is offered in one click, never automatically ([USER] 2026-09-15). Same guard
    // as the decimal suggestion: the offer was computed from the SAVED text, so typing disables it.
    // A formula/empty fallback carries no `suggested` and renders as a note only.
    for (const w of warnings.mt) {
      if (w.blockKey !== key) continue;
      if (!w.suggested) {
        li.appendChild(
          figureWarning(
            w.reason === 'formula'
              ? '⚠ Samhengisþýðing breytti tölu eða formúlu — stök vélþýðing notuð.'
              : '⚠ Samhengisþýðing skilaði engu — stök vélþýðing notuð.'
          )
        );
        continue;
      }
      li.appendChild(figureWarning(`⚠ Orðalag MT stakra merkinga: ${w.suggested}`));
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'btn btn-sm figure-block-apply';
      apply.setAttribute('data-block-apply', '');
      apply.textContent = 'Nota';
      apply.setAttribute('aria-label', `Nota orðalag stakra merkinga fyrir ${key}`);
      const syncApplyEnabled = () => {
        apply.disabled = input.value !== w.current;
      };
      syncApplyEnabled();
      input.addEventListener('input', syncApplyEnabled);
      apply.addEventListener('click', () => saveFigureBlock(basename, key, w.suggested));
      li.appendChild(apply);
    }
    return li;
  }

  function renderFigureCard(fig) {
    const basename = fig.basename;
    const card = document.createElement('section');
    card.className = 'figure-card';
    card.setAttribute('data-figure-card', basename);

    const header = document.createElement('header');
    header.className = 'figure-card-header';
    const name = document.createElement('code');
    name.textContent = basename;
    const state = String(fig.effectiveState || '');
    const badge = document.createElement('span');
    badge.className = `figure-state-badge state-${state}`;
    badge.setAttribute('data-figure-state', '');
    badge.textContent = state.toUpperCase();
    header.append(name, badge);
    card.appendChild(header);

    appendFigureImage(card, fig);

    // Only ever non-null once a review row exists (a flag or an approval note).
    if (fig.note) {
      const note = document.createElement('p');
      note.className = 'figure-note';
      note.setAttribute('data-figure-note', '');
      note.textContent = fig.note;
      card.appendChild(note);
    }

    const warnings = {
      decimal: (fig.warnings && fig.warnings.decimal) || [],
      caption: (fig.warnings && fig.warnings.caption) || [],
      mt: (fig.warnings && fig.warnings.mt) || [],
    };
    // §C140 ㉔ — every label on this figure fell back to its per-label MT, i.e. without the
    // sibling labels' context: the wrong-sense risk the joined arm exists to remove.
    if (fig.warnings && fig.warnings.mtFigure) {
      const figWarn = document.createElement('p');
      figWarn.className = 'figure-warning';
      figWarn.setAttribute('data-figure-mt-warning', '');
      figWarn.textContent = `⚠ ${fig.warnings.mtFigure}`;
      card.appendChild(figWarn);
    }
    const list = document.createElement('ul');
    list.className = 'figure-blocks';
    list.setAttribute('data-figure-blocks', '');
    for (const [key, text] of Object.entries(fig.blocks || {})) {
      list.appendChild(renderFigureBlock(basename, key, text, warnings));
    }
    card.appendChild(list);

    const actions = document.createElement('div');
    actions.className = 'figure-card-actions';
    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'figure-note-input';
    noteInput.setAttribute('data-figure-note-input', '');
    noteInput.placeholder = 'Athugasemd (valkvæð)';
    noteInput.setAttribute('aria-label', `Athugasemd um mynd ${basename}`);

    const approve = document.createElement('button');
    approve.type = 'button';
    approve.className = 'btn btn-sm btn-primary';
    approve.setAttribute('data-figure-approve', '');
    approve.textContent = 'Samþykkja';
    approve.addEventListener('click', () =>
      setFigureState(basename, { state: 'approved', note: noteInput.value })
    );

    const flag = document.createElement('button');
    flag.type = 'button';
    flag.className = 'btn btn-sm';
    flag.setAttribute('data-figure-flag', '');
    flag.textContent = 'Merkja villu';
    // flagKind is required to be one of the service's enum values when present;
    // 'text' is the kind this card can actually describe.
    flag.addEventListener('click', () =>
      setFigureState(basename, { state: 'flagged', flagKind: 'text', note: noteInput.value })
    );

    actions.append(noteInput, approve, flag);
    card.appendChild(actions);
    return card;
  }

  /**
   * The picture the text belongs to. Rendered ONLY when the server offered a
   * URL: a figure whose image has not been composed yet gets no element at
   * all, rather than a broken-image icon on a card that is otherwise fine.
   */
  function appendFigureImage(card, fig) {
    if (!fig.imageUrl) return;
    const img = document.createElement('img');
    img.className = 'figure-card-image';
    img.setAttribute('data-figure-image', '');
    img.alt = `Þýdd mynd: ${fig.basename}`;
    img.loading = 'lazy';
    // Through the DOM, never innerHTML — the rule this whole card follows.
    img.src = fig.imageUrl;
    card.appendChild(img);
  }

  /**
   * A figure for reading: its name, its picture and its labels, English beside Icelandic. No field, button, review
   * state, note or warning: those belong to a review this reader cannot do (the server refuses it).
   */
  function renderFigureCardReadOnly(fig) {
    const card = document.createElement('section');
    card.className = 'figure-card';
    card.setAttribute('data-figure-card', fig.basename);

    const header = document.createElement('header');
    header.className = 'figure-card-header';
    const name = document.createElement('code');
    name.textContent = fig.basename;
    header.appendChild(name);
    card.appendChild(header);
    appendFigureImage(card, fig);

    const list = document.createElement('ul');
    list.className = 'figure-blocks';
    list.setAttribute('data-figure-blocks', '');
    for (const [key, text] of Object.entries(fig.blocks || {})) {
      const li = document.createElement('li');
      li.className = 'figure-block';
      const label = document.createElement('code');
      label.className = 'figure-block-key';
      label.textContent = key.replaceAll('|', ' '); // '|' is a line break in the picture
      const is = document.createElement('span');
      is.className = 'figure-block-text';
      is.textContent = text == null ? '' : String(text);
      li.append(label, is);
      list.appendChild(li);
    }
    card.appendChild(list);
    return card;
  }

  function figureUrl(basename, leaf) {
    return (
      `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}` +
      `/figures/${encodeURIComponent(basename)}/${leaf}`
    );
  }

  async function saveFigureBlock(basename, blockKey, isText) {
    try {
      await fetchJson(figureUrl(basename, 'block'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ blockKey, isText }),
      });
    } catch (err) {
      showError('Ekki tókst að vista myndatexta: ' + err.message);
      return;
    }
    // The route returns {ok:true} and deliberately no state — re-read it.
    // `preserve` is what stops that re-read from destroying text typed into the
    // OTHER blocks; `justSaved` is what stops it from undoing this one.
    await loadFigures(currentModuleId, {
      preserve: true,
      justSaved: { basename, blockKey },
    });
  }

  async function setFigureState(basename, { state, flagKind = null, note = '' }) {
    try {
      await fetchJson(figureUrl(basename, 'state'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ state, flagKind, note: note || null }),
      });
    } catch (err) {
      showError('Ekki tókst að uppfæra stöðu myndar: ' + err.message);
      return;
    }
    // Approving or flagging rebuilds the cards too, so it loses sibling typing
    // by the same mechanism. Every block's live value is still unsaved — this
    // wrote a review state, not a block — but the NOTE was just submitted, so
    // carrying it forward would show it twice and let the next approval send it
    // again.
    await loadFigures(currentModuleId, { preserve: true, justSaved: { basename, note: true } });
  }

  // Put a whole text into a segment's edit box, as a button beside the row offers it (the repetition hint's and the
  // returned row's), still saved through the normal QA path (no silent auto-apply). It replaces the whole text, so a
  // kept text asks first and, replaced, takes its notice, its block and its draft entry with it (PR1 review C10).
  // `itemFor(text)` builds the save's assist item from the text as given, as insertRepetition always did (the box may
  // normalise its line ends; the item keeps the text its source gave, which the server's check hashes).
  function putWholeText(segmentId, text, itemFor) {
    // It replaces the pane's whole text: a kept text asks its own question, any other changed text asks
    // discardChanges (interface audit ED-18; it used to ask only about a kept text).
    if (!confirmDiscard(segmentId)) return;
    const discardsKept = Boolean(paneState.get(segmentId)?.refused) || heldDrafts.has(segmentId);
    openEditPanel(segmentId);
    const ta = document.getElementById('textarea-' + cssId(segmentId));
    if (ta) {
      if (discardsKept) clearPaneState(segmentId); // the pane starts afresh, as Endurstilla leaves it
      ta.value = text;
      addAssist(segmentId, itemFor(text));
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      // The new text is in the box: the rendered text is drawn now, not by the input's timer, so the box stands
      // where it stays when it is shown (IR-05). refreshSuggestionView draws only a row with suggestions.
      paintPreview(segmentId, ta.value);
      refreshSuggestionView(segmentId);
      ta.focus({ preventScroll: true });
      showOpenBox(segmentId);
      if (discardsKept) saveDraft(); // the draft holds the new text now, not the kept one (PR1 review C12)
    }
  }

  // Insert a repetition suggestion into a segment's edit box.
  function insertRepetition(segmentId) {
    const rep = repetitionData?.[segmentId];
    if (!rep?.suggestion) return;
    putWholeText(segmentId, rep.suggestion.is_text, (text) =>
      segmentSaveState.assistItem('repetition-insert', 'tm', Date.now(), {
        text, // the whole text right after the item (§5.10)
        book: rep.suggestion.book,
        chapter: rep.suggestion.chapter,
        moduleId: rep.suggestion.module_id,
      })
    );
  }

  // IR-11: put the reader's own returned words back in the box, to correct them instead of typing them again. The save
  // lists a returned-restore item with the text, so the words typed in the first round are not counted again.
  function useReturnedText(segmentId) {
    const latestEdit = moduleData?.edits?.[segmentId]?.[0];
    const acceptance = moduleData?.acceptances?.[segmentId] || null;
    if (!ownReturnedEdit(latestEdit, acceptance)) return;
    putWholeText(segmentId, latestEdit.edited_content, (text) =>
      segmentSaveState.assistItem('returned-restore', null, Date.now(), { text })
    );
  }

  // ================================================================
  // CONCORDANCE SEARCH ("how did we translate this before?")
  // ================================================================
  function highlightQuery(text, q) {
    const escaped = escapeHtml(text);
    if (!q) return escaped;
    // Highlight the (escaped) query as a literal, case-insensitively.
    const needle = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return escaped.replace(new RegExp(needle, 'gi'), (m) => `<mark>${m}</mark>`);
    } catch {
      return escaped;
    }
  }

  async function searchConcordance() {
    const input = document.getElementById('concordance-q');
    const resultsEl = document.getElementById('concordance-results');
    if (!input || !resultsEl) return;
    const q = input.value.trim();
    if (q.length < 2) {
      resultsEl.innerHTML = '<div class="text-muted">Sláðu inn a.m.k. 2 stafi.</div>';
      return;
    }
    if (!currentBook) return;
    resultsEl.innerHTML = '<div class="text-muted">Leita…</div>';
    try {
      const data = await fetchJson(
        `${API_BASE}/concordance?q=${encodeURIComponent(q)}&book=${encodeURIComponent(currentBook)}`,
        { credentials: 'include' }
      );
      const results = data.results || [];
      if (!results.length) {
        resultsEl.innerHTML = '<div class="text-muted">Engar fyrri þýðingar fundust.</div>';
        return;
      }
      resultsEl.innerHTML = results
        .map((r) => {
          const provChapter =
            Number(r.chapter) === -1 ? 'Viðaukar' : `kafli ${escapeHtml(String(r.chapter))}`;
          const prov = `${escapeHtml(r.module_id)} · ${provChapter}`;
          const href =
            `/segment-editor?book=${encodeURIComponent(r.book)}` +
            `&chapter=${encodeURIComponent(r.chapter)}&module=${encodeURIComponent(r.module_id)}`;
          return `
          <div class="concordance-hit">
            <div class="concordance-en">${highlightQuery(r.en_text, q)}</div>
            <div class="concordance-is">${highlightQuery(r.is_text, q)}</div>
            <a class="concordance-prov" href="${href}" target="_blank" rel="noopener">${prov} &#8599;</a>
          </div>`;
        })
        .join('');
    } catch (err) {
      resultsEl.innerHTML = `<div class="text-muted">Leit mistókst: ${escapeHtml(err.message || '')}</div>`;
    }
  }

  // ================================================================
  // REVIEW SUMMARY (head-editor): terminology violations + repeated sentences
  // ================================================================
  function showReviewSummary() {
    const isHeadEditor = ['head-editor', 'admin'].includes(getEffectiveRole());
    const panel = document.getElementById('review-summary-panel');
    if (!panel) return;
    panel.style.display = isHeadEditor ? 'block' : 'none';
    if (isHeadEditor && TERM_ISSUES_SHOWN) loadTerminologyReport(); // §C267
  }

  /** Most ids to list per violation before collapsing the rest into a count. */
  const TERM_JUMP_LIMIT = 8;

  async function loadTerminologyReport() {
    const el = document.getElementById('review-summary-terms');
    if (!el || !currentModuleId) return;
    const requestedModule = currentModuleId; // capture at call time
    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${requestedModule}/terminology-report`,
        { credentials: 'include' }
      );
      // Stale: the editor switched modules while this was in flight. The two
      // sibling fetches already guard this; before the ids were rendered it only
      // meant stale text, but they are controls now and would move ANOTHER
      // module's cursor and filters.
      if (currentModuleId !== requestedModule) return;
      const violations = data.violations || [];
      if (!violations.length) {
        el.innerHTML = '<div class="text-muted">Engin hugtakafrávik.</div>';
        return;
      }
      el.innerHTML =
        '<div class="rs-label">Hugtakafrávik</div>' +
        violations
          .map((v) => {
            // U2: buildModuleTerminologyReport has always returned `segments` per
            // violation and this panel always dropped it, so a head editor was told
            // a term was wrong N times with no way to reach the N. Rendering them
            // uses the same .rs-seg shape as the repetition report.
            // Capped: chemistry measures ~2.8 terminology issues per segment and
            // biology 4.8, so an uncapped list is hundreds of focusable buttons
            // sitting ahead of the filter bar and the table in tab order.
            const all = v.segments || [];
            const shown = all.slice(0, TERM_JUMP_LIMIT);
            const rest = all.length - shown.length;
            const segs =
              shown
                .map((segId) => {
                  const shortId = escapeHtml(segId.split(':').slice(1).join(':'));
                  return `<button type="button" class="rs-jump" data-seg="${escapeHtml(segId)}" title="Fara í þennan bút">${shortId}</button>`;
                })
                .join(' ') + (rest > 0 ? ` <span class="rs-count">+${rest}</span>` : '');
            return (
              `<div class="rs-term">„${escapeHtml(v.english)}“ &#8594; „${escapeHtml(v.expected)}“ <span class="rs-count">(${v.count})</span></div>` +
              (segs ? `<div class="rs-seg">${segs}</div>` : '')
            );
          })
          .join('');
      el.querySelectorAll('.rs-jump').forEach((btn) =>
        btn.addEventListener('click', () => jumpToSegment(btn.dataset.seg))
      );
    } catch {
      el.innerHTML = '';
    }
  }

  async function runRepetitionReport() {
    const el = document.getElementById('review-summary-repetition');
    if (!el) return;
    el.innerHTML = '<div class="text-muted">Sæki endurtekningar…</div>';
    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/repetition-report`,
        { credentials: 'include' }
      );
      const report = data.report || [];
      if (!report.length) {
        el.innerHTML =
          '<div class="rs-label">Endurtekningar</div><div class="text-muted">Engar endurteknar setningar.</div>';
        return;
      }
      el.innerHTML =
        '<div class="rs-label">Endurtekningar í kafla</div>' +
        report
          .map((r) => {
            const mark = r.agree ? '&#10003;' : '&#9888;';
            const cls = r.agree ? 'rs-agree' : 'rs-disagree';
            const snippet = r.en_text.length > 90 ? r.en_text.slice(0, 90) + '…' : r.en_text;
            const extra = r.agree ? '' : ', ' + r.distinctTranslations + ' þýðingar';
            return `<div class="rs-seg"><span class="${cls}">${mark}</span> ${escapeHtml(snippet)} <span class="rs-count">(&times;${r.count}${extra})</span></div>`;
          })
          .join('');
    } catch (err) {
      el.innerHTML = `<div class="text-muted">Mistókst: ${escapeHtml(err.message || '')}</div>`;
    }
  }

  // ================================================================
  // RENDER MODULE
  // ================================================================
  function renderModule() {
    // Editor-facing header speaks the human title; head editors and admins find the
    // pipeline module id on hover (§C307 A5; de-jargon, audit 4.3).
    const isHeadEditorView = ['head-editor', 'admin'].includes(getEffectiveRole());
    const titleEl = document.getElementById('module-title');
    // IR-28: the name the unit's card gives it, "9.1 Gasþrýstingur", sent with the unit.
    titleEl.textContent =
      moduleData.name || moduleData.titleIs || moduleData.title || moduleData.moduleId;
    titleEl.title = isHeadEditorView ? moduleData.moduleId : '';
    const sourceLabels = UI.sourceLabels;
    const sourceLabel = sourceLabels[moduleData.isSource] || moduleData.isSource || 'engin';
    const metaEl = document.getElementById('module-meta');
    const missing = moduleData.segmentCount - moduleData.translatedCount;
    let metaText =
      `${moduleData.chapter === -1 ? 'Viðaukar' : 'Kafli ' + moduleData.chapter} · ${moduleData.segmentCount} bútar · ` +
      `${moduleData.translatedCount} þýddar · Heimild: ${sourceLabel}`;
    if (missing > 0) {
      metaText += ` · ${missing} óþýdd(ar)`;
    }
    metaEl.innerHTML =
      missing > 0
        ? metaText.replace(
            `${missing} óþýdd(ar)`,
            `<span style="color: var(--warning); font-weight: 600;">${missing} óþýdd(ar)</span>`
          )
        : metaText;
    metaEl.title = editorLabels().sourceTypes;
    document.querySelector('#preview-track option[value="mt-preview"]').textContent =
      editorLabels().previewStart;
    document.querySelector('#pipeline-track option[value="mt-preview"]').textContent =
      `${editorLabels().previewStart} (mt-preview)`;
    renderDoneTrace(moduleData.myLastDoneAt); // register §C222: the reader's own last "Merkja sem lokið"

    // Update topbar breadcrumb — human title, not the pipeline module id
    const topbarTitle = document.getElementById('topbar-title');
    if (topbarTitle) {
      topbarTitle.textContent =
        moduleData.titleIs ||
        moduleData.title ||
        (moduleData.chapter === -1 ? 'Viðaukar' : 'Kafli ' + moduleData.chapter);
    }

    renderStats();
    renderProgress();
    renderSegments();
  }

  /**
   * Rows handled in the open unit: those with at least one edit (any status) or an active acceptance (item 20b:
   * edits ∪ acceptances drive the progress bar and, since IR-14, the title bar).
   * @returns {{ handled: number, total: number }}
   */
  function handledCounts() {
    const total = moduleData.segmentCount || moduleData.segments?.length || 0;
    let handled = 0;
    for (const seg of moduleData.segments) {
      // One rule for a handled row, which IR-15's button also uses (resume-row.js).
      if (resumeRow.isHandled(seg.segmentId, moduleData.edits, moduleData.acceptances)) handled++;
    }
    return { handled, total };
  }

  /**
   * IR-14: beside the title, not in it (layout.js builds the title bar for every page, so this page adds its own
   * element and leaveModule removes it): how many rows are left, and whether anything is unsaved. Shown only where the
   * toolbar, which says the same, does not stay in view (§C307 B1; the view's style).
   */
  function renderTitleStatus() {
    const existing = document.getElementById('topbar-status');
    const title = document.getElementById('topbar-title');
    if (!moduleData || !title) {
      if (existing) existing.remove();
      return;
    }
    const { handled, total } = handledCounts();
    if (total === 0) {
      if (existing) existing.remove();
      return;
    }
    let el = existing;
    if (!el) {
      el = document.createElement('span');
      el.id = 'topbar-status';
      el.className = 'topbar-status';
      title.insertAdjacentElement('afterend', el);
    }
    const unsaved = unsavedCount();
    el.textContent =
      UI.segmentEditor.remaining(total - handled, total) +
      (unsaved > 0 ? ' · ' + UI.save.unsaved(unsaved) : '');
    el.classList.toggle('has-unsaved', unsaved > 0);
  }

  function renderProgress() {
    const progressEl = document.getElementById('module-progress');
    const textEl = document.getElementById('module-progress-text');
    const fillEl = document.getElementById('module-progress-fill');
    if (!progressEl || !moduleData) return;

    const { handled: editedCount, total } = handledCounts();
    if (total === 0) {
      progressEl.style.display = 'none';
      renderTitleStatus();
      return;
    }

    const pct = Math.round((editedCount / total) * 100);
    textEl.textContent = UI.segmentEditor.remaining(total - editedCount, total);
    fillEl.style.width = pct + '%';
    renderTitleStatus();

    // Color the bar based on completion. IR-14: compare the counts, not the rounded percentage, which reached 100 one
    // row early in a unit of 200 rows or more.
    if (editedCount === total) {
      fillEl.style.background = 'var(--success)';
    } else if (pct > 0) {
      fillEl.style.background = 'var(--accent)';
    }

    progressEl.style.display = '';
  }

  /** The count shortcuts of the Sía menu (§C307 B1): the word, and the one filter each sets. */
  const COUNT_SHORTCUTS = [
    { word: 'breytingar', filter: 'type', value: 'edited' },
    { word: 'bíða', filter: 'type', value: 'pending' },
    { word: 'samþykkt', filter: 'status', value: 'approved' },
    { word: 'staðfest', filter: 'status', value: 'accepted' },
    { word: 'hafnað', filter: 'status', value: 'rejected' },
    { word: 'umræða', filter: 'status', value: 'discuss' },
    ...(TERM_ISSUES_SHOWN
      ? [{ word: 'hugtakavandamál', filter: 'type', value: 'term-issues' }]
      : []),
  ];
  const NO_FILTERS = { type: 'all', category: 'all', status: 'all' };

  /** What the three filters are set to. */
  function filterValues() {
    return Object.fromEntries(
      Object.keys(NO_FILTERS).map((name) => [name, document.getElementById('filter-' + name).value])
    );
  }

  /** Set the three filters (those not named show everything) and draw the rows. */
  function setFilters(values) {
    for (const [name, value] of Object.entries({ ...NO_FILTERS, ...values })) {
      document.getElementById('filter-' + name).value = value;
    }
    renderSegments();
  }

  /**
   * The Sía menu's counts, its clear button, and the number of filters in force on its button. A count is the rows its
   * filter shows, never the edits in the unit (moduleData.stats): an edit sent back and then replaced is still an edit,
   * and a shortcut that offered it would open an empty table. A count of zero is not shown.
   */
  function renderStats() {
    const now = filterValues();
    const shortcuts = COUNT_SHORTCUTS.map((s) => ({
      ...s,
      count: filteredSegments({ ...NO_FILTERS, [s.filter]: s.value }).length,
    })).filter((s) => s.count > 0);
    let termMatches = 0;
    for (const td of Object.values(termData || {})) termMatches += (td.matches || []).length;

    document.getElementById('stats-bar').innerHTML =
      shortcuts
        .map(
          (s) =>
            `<button type="button" class="stat-chip has-value" data-filter="${s.filter}" data-value="${s.value}" aria-pressed="${now[s.filter] === s.value}"><strong>${s.count}</strong> ${s.word}</button>`
        )
        .join('') +
      // No filter shows the rows with terms, so this one is a count and no shortcut.
      (termMatches > 0
        ? `<span class="stat-chip terms"><strong>${termMatches}</strong> hugtök</span>`
        : '');

    const inForce = Object.values(now).filter((value) => value !== 'all').length;
    const button = document.getElementById('btn-tool-filter');
    button.textContent = UI.segmentEditor.filterButton(inForce);
    button.classList.toggle('has-filter', inForce > 0);
    document.getElementById('btn-filter-clear').hidden = inForce === 0;
  }

  // ================================================================
  // THE UNIT REVIEW BAR (G1.21 + s25, spec §8, §10)
  // ================================================================
  /**
   * Whether this page is drawn for a reviewer. The rows' review buttons need it (renderSegmentRow), so the bar and the
   * reviewer's Ctrl+Enter follow it too, and never offer what the rows do not (a role preview, for instance). It only
   * narrows: what may be approved is the server's `approvable`, never this.
   */
  function reviewerView() {
    return ['head-editor', 'admin'].includes(getEffectiveRole());
  }

  /**
   * What the review bar counts, and sends, now (unitRows.reviewBarItems): the rows drawn in the table, less those
   * keepsRowInPlace protects. The in-place redraw leaves exactly those rows alone, so a row the bar sends always draws
   * what moduleData holds for it; one whose pane holds unsaved text is never counted or sent (spec §10).
   * @returns {{items: Array<{editId: number, segmentId: string}>, hiddenCount: number}}
   */
  function reviewBarSelection() {
    if (!moduleData || !reviewerView()) return { items: [], hiddenCount: 0 };
    const tbody = document.getElementById('segments-body');
    const shownSegmentIds = tbody
      ? [...tbody.children].map((tr) => tr.getAttribute('data-segment-id')).filter(Boolean)
      : [];
    const dirtySegmentIds = moduleData.segments
      .map((s) => s.segmentId)
      .filter((id) => keepsRowInPlace(id));
    return unitRows.reviewBarItems(moduleData, { shownSegmentIds, dirtySegmentIds });
  }

  /**
   * Draw the review bar above the table whenever the unit holds an edit this reader may approve (spec §10, ruling
   * P16): how many of them are shown and may be sent, how many more the filters hide, and "Samþykkja allar N". When
   * the filters hide all of them the bar says so and its button is disabled, since it would send nothing; it is hidden
   * only when there is nothing to approve at all. Called after every full render (renderSegments), every in-place
   * update (applyUnit), and every change to the unsaved texts (updateSaveStatusBar). Safe with no unit open.
   */
  function renderReviewBar() {
    const bar = document.getElementById('review-bar');
    if (!bar) return;
    const { items, hiddenCount } = reviewBarSelection();
    // §C307 A1: not in a unit this reader may not write in (the server marks no edit approvable there either).
    if (!unitMayWrite || items.length + hiddenCount === 0) {
      bar.hidden = true;
      return;
    }
    document.getElementById('review-bar-text').textContent = UI.unitReview.summary(
      items.length,
      hiddenCount
    );
    const button = document.getElementById('review-bar-approve');
    button.textContent = UI.unitReview.approveAll(items.length);
    button.disabled = unitApprovalInFlight || items.length === 0;
    bar.hidden = false;
  }

  // Why an edit was left out of a unit approval, by the code the server answers (spec §8).
  const UNIT_LEFT_OUT_TEXT = {
    NOT_PENDING: UI.unitReview.leftOutNotPending,
    SELF_APPROVAL: UI.unitReview.leftOutSelfApproval,
    REVIEW_TEXT_CHANGED: UI.unitReview.leftOutTextChanged,
    SUPERSEDED_BY_NEWER: UI.unitReview.leftOutSuperseded,
  };

  /**
   * "Samþykkja allar N" (spec §8, §10): approve, in one request, every edit the bar counts at the press. The
   * selection is made again here, so what is sent is what is shown now: a row the filters hide, or whose pane holds
   * unsaved text, is never sent. Each item carries the hash of the edit as its row draws it (reviewedEditSha256For,
   * spec §7; null when no row draws it, which the server refuses for that item). One confirmation; the button stays
   * disabled until the answer. The answer's rows are applied in place, only in the unit the press was made in (R1);
   * an answer the rows cannot carry (ruling P13: an edit withdrawn meanwhile) or that covers no row reloads the unit.
   */
  async function approveShownEdits() {
    if (unitApprovalInFlight) return;
    const { items, hiddenCount } = reviewBarSelection();
    if (items.length === 0) {
      renderReviewBar();
      return;
    }
    if (!askConfirm('other', UI.unitReview.confirm(items.length, hiddenCount))) return;
    const unit = openUnit();
    const pressedModuleId = currentModuleId;
    const requestBody = unitRows.unitApprovalBody(items, reviewedEditSha256For);
    unitApprovalInFlight = true;
    renderReviewBar();
    try {
      const body = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/approve-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(withTickSession(requestBody)),
        }
      );
      const reasons = unitRows.leftOutCounts(body.leftOut).map(({ code, count }) => ({
        text: UNIT_LEFT_OUT_TEXT[code] || UI.unitReview.leftOutOther,
        count,
      }));
      const approved = Array.isArray(body.approved) ? body.approved.length : 0;
      const message = UI.unitReview.result(approved, reasons);
      const kind = reasons.length > 0 ? 'info' : 'success';
      if (openUnit() !== unit) {
        // §C262: the reviewer left the unit before the answer came. Say what happened, naming the unit, and touch
        // nothing else: its rows are not drawn here and the unit left is not served again (R1).
        saveRetry.showToast(`${pressedModuleId}: ${message}`, kind);
        return;
      }
      const applied = !unitRows.unitApprovalNeedsReload(items, body) && applyUnit(body.unit);
      saveRetry.showToast(message, kind);
      if (!applied) await reloadIfOpen(unit, { force: true });
    } catch (err) {
      if (openUnit() === unit) showError(UI.common.errorPrefix + err.message);
      else
        saveRetry.showToast(`${pressedModuleId}: ${UI.common.errorPrefix}${err.message}`, 'error');
    } finally {
      unitApprovalInFlight = false;
      renderReviewBar();
    }
  }

  /**
   * Ctrl+Enter outside an edit box (spec §10): move the cursor to the next row, after it, whose displayed edit this
   * reader may approve (unitRows.nextApprovableAfter), and scroll to it. Nothing is approved. A row the filters hide
   * is passed over, as saveAndOpenNext passes one over: the cursor is also Ctrl+Shift+Enter's, and must not aim at a
   * row the reader cannot see (jumpToSegment). Returns whether it moved.
   * @returns {boolean}
   */
  function cursorToNextApprovable() {
    if (!moduleData || !reviewerView()) return false;
    const drawn = (id) => !!document.getElementById('row-' + cssId(id));
    const tried = new Set();
    let next = unitRows.nextApprovableAfter(moduleData, cursorSegmentId);
    // `tried` ends the walk if a duplicated id ever led it back to a row it has passed.
    while (next && !tried.has(next) && !drawn(next)) {
      tried.add(next);
      next = unitRows.nextApprovableAfter(moduleData, next);
    }
    if (!next || !drawn(next)) return false;
    cursorSegmentId = next;
    paintCursor();
    return true;
  }

  /**
   * The row Enter opens (IR-12): the row of a focused text cell, or, with the focus on the page body, the painted
   * highlight. Only a row that offers a Breyta and holds no open pane. Any other focus (a field, button, link, select)
   * is the focused thing's own, so it yields none. None while no unit is open, and none that is not drawn: Back
   * (leaveModule) hides the table but leaves its rows and the painted highlight in the page, and a box opened there
   * would be found by the next Escape on the module list.
   * @param {Element|null} el the focused element
   * @returns {string|null} a segmentId
   */
  function enterTargetRow(el) {
    if (!moduleData) return null;
    let row = null;
    if (!el || el === document.body) {
      row = document.querySelector('#segments-body tr.kbd-cursor');
    } else if (el.classList && el.classList.contains('segment-content')) {
      row = el.closest('#segments-body tr');
    }
    if (!row || !row.querySelector('.btn-edit') || row.querySelector('.edit-panel.active'))
      return null;
    if (row.getClientRects().length === 0) return null;
    return row.getAttribute('data-segment-id') || null;
  }

  /**
   * Whether a key pressed with the focus here belongs to something other than the table: a text control (an edit box,
   * a pane's note, the term lookup), a button or link (a row's ✓ among them), anything inside an open pane, or an open
   * dialog. On a focused button the key is the button's whether or not a next approvable row exists, so it never
   * moves the cursor there. A filter select is not one: the focus stays on it after a change, and the reviewer's
   * Ctrl+Enter must still work there.
   */
  function focusOwnsKey(el) {
    if (!el || el === document.body) return false;
    if (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable) return true;
    if (['BUTTON', 'A'].includes(el.tagName)) return true;
    if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'button') return true;
    return typeof el.closest === 'function' && !!el.closest('.edit-panel.active, dialog[open]');
  }

  /**
   * Whether the version history is open (§C262). It is a class-toggled overlay, not a <dialog>, and a click on its
   * list leaves the focus on the page under it, where focusOwnsKey cannot see it; it is the view's only such overlay.
   * While it is open, Ctrl+Enter leaves the table behind it alone.
   */
  function historyOverlayOpen() {
    const overlay = document.getElementById('vh-overlay');
    return !!overlay && overlay.classList.contains('active');
  }

  /**
   * The rows whose pane holds unsaved text that is not a refused save's kept text, by segment id. A re-render
   * never rebuilds them (interface audit 2026-11-13, ED-03): renderSegments used to ask closePanels, up to three
   * times after one save, and OK closed every pane and lost its text. A kept text is not in this set: its pane is
   * carried by re-install on the rebuilt row (index decision 12), because the row values its save was refused on
   * are the stale ones.
   */
  function liveRows() {
    const rows = new Map();
    for (const segId of dirtyEdits) {
      const st = paneState.get(segId);
      if ((st && st.refused) || heldDrafts.has(segId)) continue;
      const tr = rowElement(segId);
      const panel = tr && tr.querySelector('.edit-panel.active');
      if (panel) rows.set(segId, tr);
    }
    return rows;
  }

  /**
   * §C311: the other open panes, with nothing typed in the box: what each holds that a redrawn row does not (its
   * category and note, its state, an open Meira, its caret, and whether a looked-up term goes into it). A pane with
   * unsaved text is live; a kept text's is in the hold.
   * @param {Map<string, Element>} live the rows of liveRows()
   */
  function untypedPanes(live) {
    const panes = [];
    for (const tr of document.querySelectorAll('#segments-body tr[data-segment-id]')) {
      const segmentId = tr.getAttribute('data-segment-id');
      if (live.has(segmentId) || heldDrafts.has(segmentId)) continue;
      const panel = tr.querySelector('.edit-panel.active');
      if (!panel) continue;
      const box = panel.querySelector('textarea');
      panes.push({
        segmentId,
        fields: paneFields(segmentId),
        state: paneState.get(segmentId),
        moreOpen: !!panel.querySelector('.edit-more-button[aria-expanded="true"]'),
        caret: [box.selectionStart, box.selectionEnd],
        takesTerms: box === lastFocusedTextarea,
      });
    }
    return panes;
  }

  /** §C311: open these panes again on their redrawn rows, as they were. The focus is renderSegments' to give back. */
  function reopenUntypedPanes(panes) {
    const press = openingPress; // no press opens a pane here, so the double click on Breyta (B4) is judged as before
    for (const { segmentId, fields, state, moreOpen, caret, takesTerms } of panes) {
      openEditPanel(segmentId, { focus: false });
      const box = openBox(segmentId);
      if (!box) continue;
      box.setSelectionRange(caret[0], caret[1]);
      if (takesTerms) lastFocusedTextarea = box;
      const cat = document.getElementById('cat-' + cssId(segmentId));
      const note = document.getElementById('note-' + cssId(segmentId));
      if (cat) cat.value = fields.category;
      if (note) note.value = fields.note;
      if (state) paneState.set(segmentId, state);
      setMoreOpen(document.getElementById('edit-' + cssId(segmentId)), moreOpen);
    }
    openingPress = press;
    if (panes.length > 0) refreshAcceptButtons(); // a note or category put back greys the row's confirm button
  }

  /** The module's segments the three filters (as set, unless given) let through, in module order. */
  function filteredSegments(filters = filterValues()) {
    const { type: filterType, category: filterCat, status: filterStatus } = filters;

    let segments = moduleData.segments;

    // Apply type filters
    if (filterType === 'edited') {
      segments = segments.filter((s) => moduleData.edits[s.segmentId]?.length > 0);
    } else if (filterType === 'pending') {
      segments = segments.filter((s) => {
        const edits = moduleData.edits[s.segmentId] || [];
        return edits.some((e) => e.status === 'pending');
      });
    } else if (filterType === 'term-issues' && TERM_ISSUES_SHOWN) {
      segments = segments.filter((s) => {
        const td = termData?.[s.segmentId];
        return td && td.issues && td.issues.length > 0;
      });
    } else if (filterType !== 'all') {
      segments = segments.filter((s) => s.segmentType === filterType);
    }

    if (filterCat !== 'all') {
      segments = segments.filter((s) => {
        const edits = moduleData.edits[s.segmentId] || [];
        return edits.some((e) => e.category === filterCat);
      });
    }

    // Apply status filter
    if (filterStatus !== 'all') {
      segments = segments.filter((s) => {
        const edits = moduleData.edits[s.segmentId] || [];
        const latestEdit = edits[0];
        if (filterStatus === 'accepted') {
          return !!moduleData.acceptances?.[s.segmentId];
        }
        if (filterStatus === 'unhandled') {
          // MTA-R3: the shared backlog predicate, so the facet can no longer
          // disagree with the button (it used to omit hasTranslation, and to
          // exclude every contested row the button now offers).
          return isUnreviewedBacklog(s);
        }
        if (filterStatus === 'unedited') {
          return !latestEdit;
        }
        return latestEdit && latestEdit.status === filterStatus;
      });
    }
    return segments;
  }

  /**
   * Rebuild the table from moduleData. It asks nothing and loses no text (ED-03): a row whose pane holds unsaved
   * text stays in the page exactly as it is (liveRows), never detached, so its text, caret, category and note
   * survive, and every other row is rebuilt around it. Such a row keeps the values it was rendered with (the base,
   * the displayed pair), which are the ones its text was typed against and the ones its save echoes (§5.18): if
   * they are no longer current the server refuses the save and the text is kept. It also stays on screen when the
   * filters would hide it. A live row is marked, and rebuilt once its text is saved (the reload) or discarded
   * (rebuildSkippedRow). Always returns true; the return value is kept for jumpToSegment, which used to roll back
   * a declined render.
   */
  /** IR-14: a row's place in the whole unit, so a filter leaves gaps. Rebuilt when the unit's list changes. */
  let placeList = null;
  let placeMap = null;
  function placeInUnit(segmentId) {
    if (!moduleData) return '';
    if (placeList !== moduleData.segments) {
      placeList = moduleData.segments;
      placeMap = new Map(placeList.map((s, i) => [s.segmentId, i + 1]));
    }
    return placeMap.get(segmentId) ?? '';
  }

  /**
   * IR-15: once a unit has loaded, the address names it, so a reload brings it back. segment and view go when the
   * unit changes. Only from loadModule's success path, never in leaveModule: a failed reload from an open pane leaves
   * the unit, and F5 must still bring it back. In a try of its own, so the address can never stop a unit opening.
   * @param {string} moduleId the unit now open
   */
  function nameUnitInAddress(moduleId) {
    try {
      const url = new URL(window.location.href);
      const params = url.searchParams;
      if (params.get('module') !== moduleId) {
        params.delete('segment');
        params.delete('view');
      }
      params.set('book', currentBook);
      params.set('chapter', String(currentChapter));
      params.set('module', moduleId);
      if (url.href !== window.location.href) history.replaceState(history.state, '', url.href);
    } catch (err) {
      console.warn('The address could not name the unit:', err);
    }
  }

  /**
   * IR-15 (design two, row 8): the row the button offers, worked out when a unit opens (never on the reload after a save,
   * a confirmation or a review action, which is loadModule with force) and kept until it is pressed or the unit is left.
   * Nothing moves until it is pressed: the button takes no focus and the window does not scroll.
   */
  let resumeOffer = null;
  function offerResumeRow() {
    const button = document.getElementById('resume-row');
    if (!button) return;
    resumeOffer = moduleData
      ? resumeRow.offeredRow({
          segments: moduleData.segments,
          edits: moduleData.edits,
          acceptances: moduleData.acceptances,
          userName,
        })
      : null;
    if (!resumeOffer) {
      button.hidden = true;
      return;
    }
    // The number the row itself shows (IR-14's place in the whole unit).
    button.textContent = UI.segmentEditor.resumeAt(
      placeInUnit(resumeOffer.segmentId) || resumeOffer.place
    );
    button.hidden = false;
  }
  function withdrawResumeRow() {
    resumeOffer = null;
    const button = document.getElementById('resume-row');
    if (button) button.hidden = true;
  }
  document.getElementById('resume-row')?.addEventListener('click', () => {
    const offer = resumeOffer;
    withdrawResumeRow();
    // As a review panel's jump: a filter that hides the row is set to show all, and the row becomes the cursor.
    if (offer) jumpToSegment(offer.segmentId);
  });

  /**
   * `keepOpenPanes` (§C311): for a redraw the editor did not ask for, as the terms or the repetitions arrive. A pane
   * with nothing typed in it then stays open on its redrawn row; any other redraw closes it.
   */
  function renderSegments({ keepOpenPanes = false } = {}) {
    // Whoever is typing keeps the focus and the caret: a kept pane re-installed below must not take them.
    const focused = document.activeElement;
    const caret =
      focused && typeof focused.selectionStart === 'number'
        ? [focused.selectionStart, focused.selectionEnd, focused.scrollTop]
        : null;
    // Which control of which row holds the focus, for a row that is rebuilt under it: a kept pane's row is
    // rebuilt at every render, so the element itself goes and the same control of the re-installed pane takes over.
    const focusedRow =
      focused && typeof focused.closest === 'function'
        ? focused.closest('#segments-body tr')
        : null;
    const focusedSeg = focusedRow ? focusedRow.getAttribute('data-segment-id') : null;
    const focusedKind =
      focusedRow && focused.id
        ? ['textarea-', 'note-', 'cat-'].find((prefix) => focused.id.startsWith(prefix)) || null
        : null;
    // A text waiting in the hold whose pane is still open (its refusal's reload is on its way): what the box
    // holds now is the text, and its category and note come along.
    for (const [segId, held] of heldDrafts) {
      const ta = held.rereadBox ? openBox(segId) : null;
      if (!ta) continue;
      held.entry = Object.assign({}, held.entry, { text: ta.value });
      held.fields = paneFields(segId);
    }
    const live = liveRows();
    for (const [segId, entry] of Object.entries(keptPaneEntries())) {
      if (!heldDrafts.has(segId)) {
        heldDrafts.set(segId, { entry, addRestoreItem: false, fields: paneFields(segId) });
      }
    }
    const untyped = keepOpenPanes ? untypedPanes(live) : [];
    const reopened = new Set(untyped.map((pane) => pane.segmentId));
    // Every other pane closes with its row: it holds no unsaved text (a kept one is in the hold above).
    for (const segId of [...dirtyEdits]) if (!live.has(segId)) dirtyEdits.delete(segId);
    for (const segId of [...paneState.keys()]) if (!live.has(segId)) paneState.delete(segId);
    // O4: Clear stale DOM reference
    if (!(lastFocusedTextarea && live.has(lastFocusedTextarea._segmentId))) {
      lastFocusedTextarea = null;
    }
    updateSaveStatusBar();
    renderStats(); // the Sía button says which filters the rows below are drawn with

    const tbody = document.getElementById('segments-body');
    // A row with unsaved text, and the row of a text waiting in the hold, are on screen whatever the filters say:
    // the first is not touched at all, the second is rebuilt so its text has a pane to come back to.
    const passes = new Set(filteredSegments());
    const segments = moduleData.segments.filter(
      (seg) =>
        passes.has(seg) ||
        live.has(seg.segmentId) ||
        heldDrafts.has(seg.segmentId) ||
        reopened.has(seg.segmentId)
    );
    if (live.size === 0) {
      tbody.innerHTML = segments.map((seg) => renderSegmentRow(seg)).join('');
    } else {
      const kept = new Set(live.values());
      for (const node of [...tbody.childNodes]) if (!kept.has(node)) node.remove();
      let html = '';
      const flushBefore = (node) => {
        if (!html) return;
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        tbody.insertBefore(tpl.content, node);
        html = '';
      };
      const placed = new Set();
      for (const seg of segments) {
        const tr = live.get(seg.segmentId);
        if (tr && !placed.has(tr)) {
          placed.add(tr);
          tr.setAttribute('data-render-skipped', '');
          flushBefore(tr);
        } else {
          html += renderSegmentRow(seg);
        }
      }
      flushBefore(null);
    }
    reinstallHeldDrafts();
    reopenUntypedPanes(untyped);
    let refocus = focused && focused.isConnected ? focused : null;
    if (!refocus && focusedSeg && focusedKind) {
      const again = document.getElementById(focusedKind + cssId(focusedSeg));
      if (again && again.closest('.edit-panel.active')) refocus = again;
    }
    if (refocus && document.activeElement !== refocus) {
      refocus.focus({ preventScroll: true });
      if (caret && typeof refocus.setSelectionRange === 'function') {
        refocus.setSelectionRange(caret[0], caret[1]);
        refocus.scrollTop = caret[2];
      }
    }
    pauseSuggestionButtons(); // every row may have moved, often with no click (an opening's term reload)
    renderReviewBar(); // the rows shown, and so the review bar's count, change with every full render (s25)
    return true;
  }

  /**
   * A live row that a re-render skipped is older than moduleData. Once its text is discarded, rebuild it from
   * moduleData (or drop it, if the filters hide it and its pane has closed). Returns whether it did; a row no
   * re-render skipped is left alone.
   */
  function rebuildSkippedRow(segmentId, { keep = false } = {}) {
    const tr = rowElement(segmentId);
    if (!tr || !tr.hasAttribute('data-render-skipped') || !moduleData) return false;
    const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
    // `keep`: the pane stays open (Endurstilla), so the row stays too, whatever the filters say.
    if (!seg || (!keep && !filteredSegments().includes(seg))) {
      tr.remove();
      return true;
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = renderSegmentRow(seg);
    tr.replaceWith(tpl.content);
    // Kept on screen although the filters hide it: still marked, so it goes when its pane closes.
    if (keep && !filteredSegments().includes(seg)) {
      const again = rowElement(segmentId);
      if (again) again.setAttribute('data-render-skipped', '');
    }
    return true;
  }

  /**
   * The IS text an editor should SEE and EDIT for a segment: the faithful file,
   * unless an edit is still in flight (MTA-R12).
   *
   * One rule, shared by the row renderer and the three textarea
   * restore paths (cancel, "Til baka", Escape-close), which had drifted into
   * three different answers: two restored ANY latest edit's text (so cancelling
   * on a rejected row replaced the baseline with the rejected text the row had
   * never shown) and one counted applied edits as active.
   */
  function baselineTextFor(seg, latestEdit) {
    return acceptEligibility.isEditInFlight(latestEdit) ? latestEdit.edited_content : seg.is;
  }

  // ================================================================
  // AI TERM SUGGESTIONS (G1.23, spec §4 and §7)
  // ================================================================
  // The server serves `seg.suggestions` = { groups, tagged } only on segments that have a group or a tag; every
  // other row renders exactly as before. Placement and the fail-closed drawing are suggestion-placement.js
  // (drawSuggestions); what follows builds the HTML and wires the row, the pane and the save.

  /**
   * Whether this editor may edit a segment whose newest edit is `latestEdit`: the row's Breyta rule (its cases are
   * listed where renderSegmentRow calls it). One predicate, so the suggestion controls appear exactly where the row
   * offers editing (spec §7: anyone who can edit the segment can accept or reject).
   */
  function segmentEditAllowed(latestEdit) {
    if (!unitMayWrite) return false; // §C307 A1: not in a unit this reader may not write in
    const isPublished = !!(latestEdit && latestEdit.status === 'approved' && latestEdit.applied_at);
    return (
      !latestEdit ||
      latestEdit.status === 'rejected' ||
      latestEdit.status === 'discuss' ||
      latestEdit.status === 'superseded' ||
      (latestEdit.status === 'pending' && latestEdit.editor_username === userName) ||
      (latestEdit.status === 'approved' &&
        !latestEdit.applied_at &&
        latestEdit.editor_username === userName) ||
      isPublished
    );
  }

  // ================================================================
  // RETURNED ROWS (design two, IR-11 and IR-19)
  // ================================================================

  /**
   * IR-11 (design two, questions 3 to 5): the reader's own row whose newest edit a head editor rejected or questioned,
   * on a row with no active acceptance. Its block (who returned it, why, the proposed words and the button that puts
   * them back) is drawn exactly where this is true, and "Opna aftur" is withheld exactly there (question 5: on your
   * own returned row it would erase the reason). One predicate for both, so the two never disagree.
   */
  function ownReturnedEdit(latestEdit, acceptance) {
    return returnedEdit(latestEdit, acceptance) && latestEdit.editor_username === userName;
  }

  /**
   * A row's newest edit, rejected or questioned and not applied, on a row with no active acceptance (design two §7.4):
   * the condition for the returned block wherever it is drawn. The discussion window (IR-19) is every reader's
   * (§C210), so it asks only this; the row's block and its button ask ownReturnedEdit.
   */
  function returnedEdit(latestEdit, acceptance) {
    return (
      !!latestEdit &&
      (latestEdit.status === 'rejected' || latestEdit.status === 'discuss') &&
      !latestEdit.applied_at &&
      !acceptance
    );
  }

  /** The returned words marked against the served text, by edit id; rebuilt only when either text changes. */
  const returnedDiffCache = new Map();

  /**
   * The proposed words marked against the served text: seg.is, never baselineTextFor (a returned edit is not in flight,
   * so that would give seg.is anyway, and design two §7.4 forbids a seventh call). wordDiffLib escapes every token and,
   * past its cell budget, gives the two texts whole.
   */
  function returnedDiffHtml(seg, edit) {
    const before = typeof seg.is === 'string' ? seg.is : '';
    const after = typeof edit.edited_content === 'string' ? edit.edited_content : '';
    const hit = returnedDiffCache.get(edit.id);
    if (hit && hit.before === before && hit.after === after) return hit.html;
    const html = window.wordDiffLib.comparisonHtml(before, after);
    returnedDiffCache.set(edit.id, { before, after, html });
    return html;
  }

  /**
   * One block for the row and the discussion window (design two §7.4). In the row: who returned it, the reason, the
   * proposed words marked, and the button that puts them back. In the window: the English and the marked words (the
   * window's own topic line already names who asked and why). Every value is escaped, so it is set with innerHTML.
   */
  function returnedBlockHtml(seg, edit, { inWindow = false, button = true } = {}) {
    const words = `<div class="returned-words">${returnedDiffHtml(seg, edit)}</div>`;
    if (inWindow) {
      // The English as the row's English cell renders it (renderMarkdownPreview escapes first).
      return `<div class="returned-block in-window"><div class="returned-en" lang="en">${renderMarkdownPreview(seg.en || '')}</div>${words}</div>`;
    }
    const who = edit.reviewer_username || UI.discussion.reviewerFallback;
    const head =
      edit.status === 'discuss' ? UI.returnedRow.questionFrom(who) : UI.returnedRow.rejectedBy(who);
    const reason = edit.reviewer_note
      ? `<div class="returned-reason"><strong>${escapeHtml(UI.returnedRow.reasonLabel)}</strong> ${escapeHtml(edit.reviewer_note)}</div>`
      : '';
    return `
          <div class="returned-block">
            <div class="returned-head">${escapeHtml(head)}</div>
            ${reason}
            ${words}
            ${button ? `<button type="button" class="btn btn-sm btn-secondary" data-action="useReturnedText" data-segment-id="${escapeHtml(seg.segmentId)}">${escapeHtml(UI.returnedRow.useButton)}</button>` : ''}
          </div>`;
  }

  /** The served segment, only if it has suggestions; null otherwise. */
  function suggestionSegment(segmentId) {
    const seg = moduleData?.segments?.find((s) => s.segmentId === segmentId);
    return seg && seg.suggestions ? seg : null;
  }

  /** Every change a segment's suggestions name, by opId (its groups' and its tagged), for acceptedFromAssists. */
  function suggestionChangesByOpId(seg) {
    const out = new Map();
    const sugg = seg && seg.suggestions;
    if (!sugg) return out;
    for (const g of sugg.groups || []) for (const c of g.changes || []) out.set(c.opId, c);
    for (const c of sugg.tagged || []) if (!out.has(c.opId)) out.set(c.opId, c);
    return out;
  }

  /** What a row with suggestions displays (R13): the open pane's text, else the baseline. */
  function shownSuggestionText(seg) {
    const panel = document.getElementById('edit-' + cssId(seg.segmentId));
    const ta = document.getElementById('textarea-' + cssId(seg.segmentId));
    if (panel && ta && panel.classList.contains('active')) return { open: true, text: ta.value };
    const latestEdit = moduleData.edits[seg.segmentId]?.[0];
    return { open: false, text: baselineTextFor(seg, latestEdit) };
  }

  /** A pane's live preview: the suggestions drawn without controls on a row that has them (R13), else as before. */
  function panePreviewHtml(segmentId, text) {
    const seg = suggestionSegment(segmentId);
    return seg
      ? suggestionDisplay(seg, text, paneAssists(segmentId), { controls: false }).html
      : renderMarkdownPreview(text);
  }

  /**
   * Draw a pane's rendered text, and show it only where it says more than the box does (§C307 B4): where drawing the
   * text changes nothing, it would be a second copy of it. The drawing itself is asked, so no list of codes is kept here.
   */
  function paintPreview(segmentId, text) {
    const previewEl = document.getElementById('preview-' + cssId(segmentId));
    if (!previewEl) return;
    const html = panePreviewHtml(segmentId, text);
    previewEl.innerHTML = html;
    previewEl.closest('.edit-preview').hidden = html === escapeHtml(text);
  }

  function suggestionTagHtml() {
    return `<span class="sugg-tag" title="${escapeHtml(UI.suggestions.tagTitle)}">${escapeHtml(UI.suggestions.tag)}</span>`;
  }

  /**
   * A group's accept button. The key travels in an escaped data attribute and reaches the handler as
   * dataset.groupKey: a key holds '#', '|' and ':', so it is written only as an escaped data attribute (R14). The
   * segment id is read from the row the button sits in (every reader selects the `tr[data-segment-id]`).
   * `named`: the one-change button, named by aria-label (and title) rather than by its visible text (R20).
   */
  function suggestionAcceptButton(group, label, named) {
    const name = named
      ? ` title="${escapeHtml(UI.suggestions.notaTitle)}" aria-label="${escapeHtml(UI.suggestions.notaTitle)}"`
      : '';
    return `<button type="button" class="sugg-btn sugg-nota" data-group-key="${escapeHtml(group.key)}"${name} data-action="acceptSuggestionGroup">${escapeHtml(label)}</button>`;
  }

  /**
   * A group's reject button (Hafna), drawn exactly where Nota is drawn and by the same mechanism: an escaped
   * data-group-key, read as dataset.groupKey. The one-change button is named "Hafna tillögu" by aria-label and
   * title (R20), distinct from the head editor's own Hafna.
   */
  function suggestionRejectButton(group, label, named) {
    const name = named
      ? ` title="${escapeHtml(UI.suggestions.hafnaTitle)}" aria-label="${escapeHtml(UI.suggestions.hafnaTitle)}"`
      : '';
    return `<button type="button" class="sugg-btn sugg-hafna" data-group-key="${escapeHtml(group.key)}"${name} data-action="rejectSuggestionGroup">${escapeHtml(label)}</button>`;
  }

  /**
   * One change of an offered group, drawn on its word: the old word struck through, the new word, the GG tag; then
   * the group's number (two or more changes) or, with controls, its accept button (one change). No whitespace
   * between tags: the display is white-space: pre-wrap. `innerHtml` is the renderer's own escaped text.
   */
  function suggestionSwapHtml(offer, changeIndex, innerHtml, controls) {
    const group = offer.group;
    const change = group.changes[changeIndex];
    let after = suggestionTagHtml();
    if (group.changes.length > 1) after += `<sup class="sugg-num">${offer.number}</sup>`;
    else if (controls) {
      after += suggestionAcceptButton(group, UI.suggestions.nota, true);
      after += suggestionRejectButton(group, UI.suggestions.hafna, true);
    }
    return `<span class="sugg-swap" data-group-key="${escapeHtml(group.key)}"><del class="sugg-old">${innerHtml}</del><ins class="sugg-new">${escapeHtml(change.replace)}</ins>${after}</span>`;
  }

  /** One ruling line below the text: number, `en → is`, the change count, and (controls) a multi-change button. */
  function suggestionRulingHtml(offer, controls) {
    const group = offer.group;
    const n = group.changes.length;
    const label = group.label || {};
    let buttons = '';
    if (controls && n > 1) {
      const text = n === 2 ? UI.suggestions.notaBadar : UI.suggestions.notaAllar(n);
      buttons = suggestionAcceptButton(group, text, false);
      const rejectText = n === 2 ? UI.suggestions.hafnaBadum : UI.suggestions.hafnaOllum(n);
      buttons += suggestionRejectButton(group, rejectText, false);
    }
    return `<div class="sugg-ruling" data-group-key="${escapeHtml(group.key)}"><span class="sugg-num">${offer.number}</span><span class="sugg-label">${escapeHtml(label.en || group.rulingId)} → ${escapeHtml(label.is || '')}</span><span class="sugg-count">(${n})</span>${buttons}</div>`;
  }

  // ---- The double-click guard (spec ✏️ AMENDED 2026-11-11; register §C216) ----
  // Nota and Hafna redraw the page, so a second click can land on whatever moved under the pointer, and a wrong
  // reject can be neither undone on screen nor told apart from a deliberate one in the records. Every suggestion
  // button therefore ignores a click within SUGGESTION_PAUSE_MS of a click on any control, or of a redraw the editor
  // did not click for: Hafna's answer, renderSegments, and a pane closing (Escape, or closeEditPanel, which Ctrl+S
  // reaches with no click). Typing redraws do not pause.

  /** Windows' default double-click time. Changing it changes the measured task: a register entry and a spec amendment. */
  const SUGGESTION_PAUSE_MS = 500;
  /** A click on one of these starts the pause; a click in the text (a textarea, plain words) does not. */
  const PAUSING_CONTROLS = 'button, a[href], [data-action], [role="button"]';
  let suggestionPauseUntil = 0;
  let suggestionPauseTimer = null;

  /**
   * Start, or restart, the pause. <html> carries data-sugg-paused meanwhile, which dims the buttons (never
   * click-through: a click passing to what lies beneath would be the defect again). The marker is cleared only once
   * the time has passed, so a button that is not dimmed always takes its click.
   */
  function pauseSuggestionButtons() {
    suggestionPauseUntil = performance.now() + SUGGESTION_PAUSE_MS;
    document.documentElement.setAttribute('data-sugg-paused', '');
    if (suggestionPauseTimer === null) {
      suggestionPauseTimer = setTimeout(endSuggestionPause, SUGGESTION_PAUSE_MS);
    }
  }

  /** The pause's timer: a restart moved the end, so it waits again until the end has passed. */
  function endSuggestionPause() {
    const left = suggestionPauseUntil - performance.now();
    if (left > 0) {
      suggestionPauseTimer = setTimeout(endSuggestionPause, left);
      return;
    }
    suggestionPauseTimer = null;
    document.documentElement.removeAttribute('data-sugg-paused');
  }

  // In the capture phase on document, so it runs before the delegated click dispatcher: a swallowed click reaches no handler,
  // sends nothing and records nothing. It restarts the pause, so a quick third click is swallowed too. Mouse and
  // keyboard alike (Enter on a focused button is a click).
  document.addEventListener(
    'click',
    (e) => {
      const control = e.target instanceof Element ? e.target.closest(PAUSING_CONTROLS) : null;
      if (!control) return;
      if (control.classList.contains('sugg-btn') && performance.now() < suggestionPauseUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
      pauseSuggestionButtons();
    },
    true
  );

  // ---- The second click of a double click on Breyta (§C307 B4) ----
  // The box opens under the pointer, and a format button can come to stand where Breyta stood: measured on m68667, 4 in
  // 10 double clicks there put an empty code in the text. So a press where, and right after, the press that opened a
  // pane is not answered, by a control or by the caret. Decided by place and time, not by the browser's click count,
  // and only in the row it opened: a press on another row's Breyta is a new one, wherever it is. Text entered in
  // between ends it too, or a quick Vista, which can stand where Breyta stood, would save nothing.
  const REOPEN_PRESS_MS = 500; // Windows' default double-click time
  const REOPEN_PRESS_PX = 5;
  let lastPress = null; // the latest press of the mouse
  let openingPress = null; // the press that opened a pane
  let pressSwallowed = false;
  const rowIdAt = (target) => target.closest?.('tr[data-segment-id]')?.dataset.segmentId;
  document.addEventListener(
    'mousedown',
    (e) => {
      const from = openingPress;
      pressSwallowed =
        from !== null &&
        e.timeStamp - from.at < REOPEN_PRESS_MS &&
        rowIdAt(e.target) === from.rowId &&
        Math.abs(e.clientX - from.x) <= REOPEN_PRESS_PX &&
        Math.abs(e.clientY - from.y) <= REOPEN_PRESS_PX;
      if (pressSwallowed) {
        e.preventDefault(); // the caret stays in the box, and no list opens
      } else {
        lastPress = { at: e.timeStamp, x: e.clientX, y: e.clientY, rowId: rowIdAt(e.target) };
        openingPress = null; // a press answered in between: what follows is no part of that double click
      }
    },
    true
  );
  document.addEventListener('input', () => (openingPress = null), true);
  document.addEventListener(
    'click',
    (e) => {
      if (!pressSwallowed || e.detail === 0) return; // detail 0: a key pressed the button
      e.stopPropagation();
      e.preventDefault();
    },
    true
  );

  // ================================================================
  // CLICK ACTIONS (§C305 slice 2)
  // ================================================================
  // Every button this page draws names its action in `data-action`, and ONE document listener answers it, instead
  // of an inline handler per button. The argument types (a numeric id must arrive as a number) are
  // editor-actions.js's rule, unit-tested there; the table of action names is pinned against this one by
  // editorNoInlineHandlers.test.js, so an action with no handler fails a test instead of a click doing nothing.
  const ACTION_HANDLERS = {
    loadModule,
    acceptSuggestionGroup,
    rejectSuggestionGroup,
    toggleFableComparison,
    insertRepetition,
    useReturnedText,
    openEditPanel,
    saveEdit,
    toggleEditMore,
    propagateSegment,
    revertEdit,
    closeEditPanel,
    openDiscussion,
    reopenEdit,
    unapproveEdit,
    reviewEdit,
    revokeAcceptance,
    acceptSegmentAndAdvance,
    wrapSelection,
    showTermPopup,
    closeTermPopup,
  };

  /** The delegated click handler: `data-action` names the handler, the element's data-* and its row give the arguments. */
  function onEditorActionClick(event) {
    const target = event.target;
    const el = target instanceof Element ? target.closest('[data-action]') : null;
    if (!el) return;
    const name = el.dataset.action;
    if (!Object.prototype.hasOwnProperty.call(ACTION_HANDLERS, name)) return;
    const fields = {
      ...el.dataset,
      rowSegmentId: el.closest('tr')?.dataset.segmentId,
      element: el,
    };
    const args = window.editorActions.editorActionArgs(name, fields);
    if (args === null) {
      console.warn(
        'segment editor: click action refused (missing or malformed data attribute)',
        name
      );
      return;
    }
    ACTION_HANDLERS[name](...args);
  }
  // Bubble phase and registered here, before any showTermPopup adds closeTermPopupOnOutside: the capture-phase
  // swallow above stops a paused suggestion click before it reaches this, and the popup's outside-click listener
  // runs after it.
  document.addEventListener('click', onEditorActionClick);

  /** Groups whose reject request is in flight ("segmentId|groupKey"), so a double click sends one request. */
  const rejectsInFlight = new Set();

  /**
   * Hafna (spec §4): close one suggestion group for good. Posts to the reject route; on success, or when the server
   * says the group is not in its kept log (404 SUGGESTION_UNKNOWN: it is already gone), the group leaves
   * moduleData's suggestions.groups and the row is redrawn in place. Any other failure (a missing module is a 404
   * too, with another error) alerts and changes nothing. It never reloads, re-renders the table, writes a textarea
   * or closes a pane. seg.suggestions itself is never deleted: refreshSuggestionView must still draw the row plain.
   */
  async function rejectSuggestionGroup(segmentId, groupKey) {
    const seg = suggestionSegment(segmentId);
    const group = seg ? (seg.suggestions.groups || []).find((g) => g.key === groupKey) : null;
    if (!group || !segmentEditAllowed(moduleData.edits[segmentId]?.[0])) return;
    const inFlightKey = segmentId + '|' + groupKey;
    if (rejectsInFlight.has(inFlightKey)) return;
    rejectsInFlight.add(inFlightKey);
    const row = rowValues(segmentId);
    const body = {
      segmentId,
      occurrence: row ? row.occurrence : null,
      groupKey,
      groupActionId: segmentSaveState.newClientActionId(window.crypto),
      clientActionId: segmentSaveState.newClientActionId(window.crypto),
      clientActionTime: Date.now(),
    };
    if (row && row.baseSha256) body.baseSha256 = row.baseSha256;
    try {
      try {
        await fetchJson(
          `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/suggestions/reject`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(body),
          }
        );
      } catch (err) {
        const unknownGroup =
          err && err.status === 404 && err.data && err.data.error === 'SUGGESTION_UNKNOWN';
        if (!unknownGroup) {
          showError(UI.suggestions.rejectFailed);
          return;
        }
      }
      const current = suggestionSegment(segmentId);
      if (current) {
        current.suggestions.groups = (current.suggestions.groups || []).filter(
          (g) => g.key !== groupKey
        );
      }
      refreshSuggestionView(segmentId);
      pauseSuggestionButtons(); // the row moved when the server answered, not when the editor clicked
    } finally {
      rejectsInFlight.delete(inFlightKey);
    }
  }

  /**
   * A row's IS display with its suggestions drawn (spec §4, R13, R14), and its ruling lines.
   * A segment without `suggestions` gets exactly today's output: renderMarkdownPreview(text) and no ruling lines.
   * Groups accepted in the pane (its ai-suggestion items) are not offered again and their words carry the GG tag.
   * @param {object} seg a served segment
   * @param {string} text the displayed text
   * @param {Array<object>} assists the open pane's assist items ([] when no pane is open)
   * @param {{controls?: boolean}} [opts] controls false draws no buttons: the pane preview (R13), whose caller
   *   ignores the ruling lines, and a row this editor may not edit (segmentEditAllowed)
   * @returns {{html: string, rulingsHtml: string}}
   */
  function suggestionDisplay(seg, text, assists, { controls = true } = {}) {
    if (!seg || !seg.suggestions) return { html: renderMarkdownPreview(text), rulingsHtml: '' };
    const paneAccepted = (assists || [])
      .filter((it) => it && it.itemType === 'ai-suggestion')
      .map((it) => it.opId);
    const drawn = suggestionPlacement.drawSuggestions(text, seg.suggestions, paneAccepted, {
      render: renderMarkdownPreview,
      swap: (offer, changeIndex, innerHtml) =>
        suggestionSwapHtml(offer, changeIndex, innerHtml, controls),
      tag: (change, innerHtml) =>
        `<span class="sugg-accepted">${innerHtml}</span>${suggestionTagHtml()}`,
    });
    return {
      html: drawn.html,
      rulingsHtml: drawn.offered.map((offer) => suggestionRulingHtml(offer, controls)).join(''),
    };
  }

  /**
   * Redraw one row's suggestions in place (R11): its IS display, its ruling lines and, while its pane is open, the
   * preview. It never writes the textarea and never closes the pane. A row without suggestions is left alone.
   */
  function refreshSuggestionView(segmentId) {
    const seg = suggestionSegment(segmentId);
    if (!seg) return;
    const shown = shownSuggestionText(seg);
    const controls = segmentEditAllowed(moduleData.edits[segmentId]?.[0]);
    const view = suggestionDisplay(seg, shown.text, shown.open ? paneAssists(segmentId) : [], {
      controls,
    });
    const isEl = document.getElementById('is-' + cssId(segmentId));
    if (isEl) isEl.innerHTML = view.html || '<em class="text-muted">Engin þýðing</em>';
    const rulingsEl = document.getElementById('sugg-' + cssId(segmentId));
    if (rulingsEl) rulingsEl.innerHTML = view.rulingsHtml;
    if (!shown.open) return;
    paintPreview(segmentId, shown.text);
  }

  /**
   * Nota (spec §4, §7): write one group's changes into the pane's pending text, on the screen only. A closed pane
   * opens first, as insertRepetition opens it. A group that no longer applies to the pane's text changes nothing.
   * Each change becomes an ai-suggestion assist item; the server hears of the accept only at Vista, through
   * acceptedFromAssists, so Hætta við forgets it like any unsaved change.
   */
  function acceptSuggestionGroup(segmentId, groupKey) {
    const seg = suggestionSegment(segmentId);
    const group = seg ? (seg.suggestions.groups || []).find((g) => g.key === groupKey) : null;
    if (!group || !segmentEditAllowed(moduleData.edits[segmentId]?.[0])) return;
    if (!shownSuggestionText(seg).open) {
      if (!confirmDiscardKept(segmentId)) return;
      openEditPanel(segmentId);
    }
    const ta = document.getElementById('textarea-' + cssId(segmentId));
    if (!ta) return;
    const placed = suggestionPlacement.placeGroup(ta.value, group);
    if (!placed.ok) {
      refreshSuggestionView(segmentId); // the text changed under the button
      return;
    }
    ta.value = placed.result;
    const groupActionId = segmentSaveState.newClientActionId(window.crypto);
    for (const item of segmentSaveState.suggestionItems(group, groupActionId, Date.now())) {
      addAssist(segmentId, item);
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    refreshSuggestionView(segmentId);
    showOpenBox(segmentId); // the pane's text changed after it opened, so its box may have grown (IR-05)
  }

  function renderSegmentRow(seg) {
    const edits = moduleData.edits[seg.segmentId] || [];
    const latestEdit = edits[0]; // Most recent
    const acceptance = moduleData.acceptances?.[seg.segmentId] || null;
    let rowClass = 'segment-row';
    if (latestEdit) {
      rowClass += ` has-edit ${latestEdit.status}`;
    }
    if (!seg.is && !latestEdit) {
      rowClass += ' no-translation';
    }
    // MTA-R3: an acceptance can now coexist with a non-active edit, so the
    // tint follows the acceptance itself rather than the absence of history.
    if (acceptance) {
      rowClass += ' accepted-row';
    }
    if (seg.segmentId === cursorSegmentId) {
      rowClass += ' kbd-cursor';
    }
    // §C307 B2: a title looks like one. Styling only, no heading element: a unit holds many, twice over.
    if (seg.segmentType === 'title') rowClass += ' title-row';
    else if (/-title$/.test(seg.segmentType)) rowClass += ' subtitle-row';

    // Determine what IS text to display and what to pre-fill in the editor.
    //
    // MTA-R12: only an edit still IN FLIGHT gets to override the file. This
    // used to count applied edits too, so after a "Útgáfusaga" restore past an
    // applied edit the row displayed the edit's stale text while "Staðfesta"
    // attested the on-disk bytes (the accept posts the row's data-is, which
    // rowDataAttributes renders from seg.is — anything else 409s STALE_CONTENT).
    // The editor read one string and attested another.
    //
    // For an applied edit the faithful file IS the truth: loadModuleForEditing
    // rebuilds seg.is from it. Showing seg.is is also the more correct pre-fill
    // for "Breyta aftur" — edited_content is the raw stored text, so pre-filling
    // it made an open-and-save with no typing produce a spurious diff against
    // the normalized baseline.
    const hasActiveEdit = acceptEligibility.isEditInFlight(latestEdit);
    const displayIs = baselineTextFor(seg, latestEdit);
    const editableText = displayIs;
    // §5.18: what a save and an accept echo, rendered ON the row, so a declined
    // re-render cannot make them disagree with what the editor is looking at.
    const rowAttrs = segmentSaveState.rowDataAttributeHtml(
      segmentSaveState.rowDataAttributes(
        seg,
        hasActiveEdit ? latestEdit : null,
        latestEditIdForSegment(seg.segmentId)
      ),
      escapeHtml
    );

    let enHtml = renderMarkdownPreview(seg.en);

    // Show word-level inline diff when an active edit changes the text
    let originalHint = '';
    if (hasActiveEdit && latestEdit.edited_content !== seg.is) {
      const diffHtml = renderInlineDiff(seg.is || '', latestEdit.edited_content || '');
      originalHint = `<div class="diff-hint" title="Breytingar frá upprunalegu">${diffHtml}</div>`;
    }

    // Apply term highlights to EN text
    const segTerms = termData?.[seg.segmentId];
    if (segTerms?.matches?.length > 0) {
      enHtml = highlightTermsInHtml(enHtml, segTerms.matches);
    }
    // IR-13: the row's formulas on a line under its English, each beside its code. Added after the term marking, so
    // no term is ever marked inside a formula.
    enHtml += rowFormulas.lineHtml(rowFormulas.lineFor(seg.en, moduleData && moduleData.equations));

    // Build term issue indicators for IS column
    let termIssuesHtml = '';
    if (TERM_ISSUES_SHOWN && segTerms?.issues?.length > 0) {
      termIssuesHtml = segTerms.issues
        .map(
          (issue) => `
          <div class="term-issue ${issue.type}">
            <span class="term-issue-icon">${issue.type === 'inconsistent' ? '&#9888;' : '&#8505;'}</span>
            <span>${escapeHtml(issue.message)}</span>
          </div>
        `
        )
        .join('');
    }

    // §C124: the MT finding for THIS segment, from the residue report the
    // pipeline already wrote at inject time.
    //
    // ⚠️ ADVISORY AND POSSIBLY STALE, BY DESIGN. The report is a snapshot from
    // the last inject, so a segment already fixed can still carry a flag. It is
    // shown WITH its date and nothing is filtered — suppressing a flag because
    // the segment was edited would hide it whenever someone edited the segment
    // without fixing the flagged problem.
    let mtFindingHtml = '';
    if (seg.mtFinding) {
      const when = moduleData.mtFindingsGeneratedAt
        ? new Date(moduleData.mtFindingsGeneratedAt).toLocaleDateString('is-IS')
        : 'dagsetning óþekkt';
      const label =
        seg.mtFinding.kind === 'exact'
          ? 'Vélþýðingarskoðun: virðist óþýdd enska'
          : `Vélþýðingarskoðun: líkist enska frumtextanum (${Math.round(seg.mtFinding.ratio * 100)}%)`;
      mtFindingHtml = `
          <div class="term-issue mt-finding" title="Úr residue-report frá vélþýðingarkeyrslu — ráðgefandi, ekki lifandi próf">
            <span class="term-issue-icon">&#9888;</span>
            <span>${escapeHtml(label)} <em class="text-muted">· ${escapeHtml(when)}</em></span>
          </div>
        `;
    }

    // Spec of 2026-11-24, §6.8: Fable changed this segment's meaning. A flag line and a button that opens
    // a read-only before/after comparison. The server sends fableMeaning only on a flag the unit's opening
    // lets this editor see. Every token of editor text is escaped by renderWordDiffHtml / escapeHtml.
    let fableFlagHtml = '';
    if (seg.fableMeaning && typeof seg.fableMeaning.before === 'string') {
      const open = fableComparisonOpen.has(seg.segmentId);
      // The diff is built when the panel is first opened (toggleFableComparison), never on a table render: an
      // appendix table summary is a diff of thousands of words. A re-render of an open panel reuses the cache.
      const diffHtml = open ? fableComparisonDiffHtml(seg) : '';
      fableFlagHtml = `
          <div class="term-issue fable-flag" data-fable-flag="1">
            <span class="term-issue-icon">&#9888;</span>
            <span>${escapeHtml(UI.fableFlag.line)}</span>
            <button type="button" class="btn btn-secondary fable-flag-btn" aria-expanded="${open ? 'true' : 'false'}" data-action="toggleFableComparison">${escapeHtml(UI.fableFlag.button)}</button>
          </div>
          <div class="fable-comparison" data-fable-comparison="1"${open ? '' : ' hidden'}>
            <div class="fable-comparison-heading">${escapeHtml(UI.fableFlag.heading)}</div>
            <div class="fable-comparison-diff">${diffHtml}</div>
          </div>
        `;
    }

    // Build exact-match repetition hint (an approved translation of the same
    // EN sentence elsewhere — outranks the MT draft).
    let repetitionHint = '';
    const rep = repetitionData?.[seg.segmentId];
    if (rep?.suggestion) {
      const s = rep.suggestion;
      const where =
        Number(s.chapter) === -1
          ? `${escapeHtml(s.module_id)} (Viðaukar)`
          : `${escapeHtml(s.module_id)} (kafli ${escapeHtml(String(s.chapter))})`;
      repetitionHint = `
          <div class="repetition-hint" title="Sama setning var þegar samþykkt annars staðar">
            <div class="repetition-hint-label">&#10003; Þegar samþykkt í ${where}</div>
            <div class="repetition-hint-text">${escapeHtml(s.is_text)}</div>
            ${unitMayWrite ? `<button type="button" class="btn btn-sm btn-secondary" data-action="insertRepetition" data-segment-id="${escapeHtml(seg.segmentId)}">Nota þessa þýðingu</button>` : ''}
          </div>`;
    }

    const isHeadEditor = ['head-editor', 'admin'].includes(getEffectiveRole());
    // §C307 A1: the head editor's actions on a row, and revoking another reader's acceptance, are writes the server
    // refuses to every reader whose unit answer says mayWrite false, so they are drawn only where it says true.
    const reviewer = isHeadEditor && unitMayWrite;

    // Determine whether editing is allowed:
    // - No edit yet -> can edit
    // - Own pending edit -> can re-edit
    // - Rejected edit -> can try again
    // - Discuss edit -> can re-edit based on feedback
    // - Superseded edit (latest, e.g. after a withdraw) -> can re-edit
    // - Published (approved + applied) -> can revise: a new edit supersedes the
    //   old one on the next "Vista + Birta". Open to any editor, since published
    //   content is settled like baseline. loadModuleForEditing reads the
    //   faithful file as the baseline, so other segments' edits are preserved.
    const isPublished = !!(latestEdit && latestEdit.status === 'approved' && latestEdit.applied_at);
    const canEdit = segmentEditAllowed(latestEdit);

    // IR-11: the reader's own returned row says who returned it, why, and what was proposed (design two, row 4). Its
    // button is drawn where the row's edit button is (canEdit; for a returned row that is always, today).
    const returnedHtml = ownReturnedEdit(latestEdit, acceptance)
      ? returnedBlockHtml(seg, latestEdit, { button: canEdit })
      : '';

    // G1.23: a row without suggestions gets renderMarkdownPreview(displayIs) and no ruling lines, as before.
    // The suggestion buttons appear only where the row offers editing (spec §7).
    const suggestionView = suggestionDisplay(seg, displayIs, paneAssists(seg.segmentId), {
      controls: canEdit,
    });
    const isHtml = suggestionView.html;

    let actionsHtml = '';
    if (latestEdit) {
      actionsHtml = `
          <div>
            <span class="edit-status ${latestEdit.status}">${statusLabel(latestEdit.status)}</span>
            ${latestEdit.category ? `<span class="category-badge ${latestEdit.category}">${categoryLabel(latestEdit.category)}</span>` : ''}
          </div>
          ${
            // §C210: an edit in discussion carries a thread — the head editor's
            // topic, then the replies — which anyone on the page can read and answer.
            latestEdit.status === 'discuss'
              ? `
            <button class="btn btn-sm btn-secondary btn-thread" data-edit-id="${latestEdit.id}" data-action="openDiscussion" title="${UI.discussion.openTitle}">
              &#128172; ${UI.discussion.open}
            </button>
          `
              : ''
          }
          ${
            // Head-editors/admins may reject or discuss any pending edit, their
            // own included; editors can't reach these actions at all. The ✓ is
            // drawn only when the server says this reader may approve this edit
            // (`approvable`, G1.21 + s25 spec §6), never inferred from the role:
            // in a book that refuses self-approval, a head editor's own edit
            // shows a note instead (another head editor approves it).
            reviewer && latestEdit.status === 'pending'
              ? `
            <div class="review-actions">
              ${
                latestEdit.approvable === true
                  ? `<button class="btn btn-sm btn-approve" data-action="reviewEdit" data-edit-id="${latestEdit.id}" data-verdict="approve" title="Samþykkja">&#10003;</button>`
                  : ''
              }
              <button class="btn btn-sm btn-reject" data-action="reviewEdit" data-edit-id="${latestEdit.id}" data-verdict="reject" title="Hafna">&#10007;</button>
              <button class="btn btn-sm btn-discuss" data-action="reviewEdit" data-edit-id="${latestEdit.id}" data-verdict="discuss" title="Ræða">&#128172;</button>
            </div>
            ${
              // §C262: "another head editor approves it" is true only of the reader's own edit, where self-approval is
              // refused. A closed book or a head editor of another book also leaves `approvable` false; there no note.
              latestEdit.approvable !== true && latestEdit.editor_username === userName
                ? `<div class="review-note">${escapeHtml(UI.unitReview.otherApproves)}</div>`
                : ''
            }
          `
              : ''
          }
          ${
            // Stale discuss/rejected rows: a head-editor can reopen the edit for
            // fresh review without waiting for the editor to submit a new revision.
            // Not on the reader's own returned row: there it would erase the reason (design two, question 5).
            reviewer &&
            (latestEdit.status === 'discuss' || latestEdit.status === 'rejected') &&
            !latestEdit.applied_at &&
            !ownReturnedEdit(latestEdit, acceptance)
              ? `
            <button class="btn btn-sm btn-reopen" data-action="reopenEdit" data-edit-id="${latestEdit.id}" title="${UI.tooltips.reopenEdit}">
              &#8634; Opna aftur
            </button>
          `
              : ''
          }
          ${
            reviewer && latestEdit.status === 'approved' && !latestEdit.applied_at
              ? `
            <button class="btn btn-sm btn-secondary" data-action="unapproveEdit" data-edit-id="${latestEdit.id}" title="Afturkalla samþykki — breytir stöðu í 'bíður'">
              &#8617; Afturkalla
            </button>
          `
              : ''
          }
          ${
            canEdit
              ? `
            <button class="btn btn-sm btn-secondary btn-edit" data-action="openEditPanel" data-segment-id="${escapeHtml(seg.segmentId)}" title="${isPublished ? UI.editAgain.tooltip : UI.editRow.tooltip}">
              ${isPublished ? UI.editAgain.button : 'Breyta'}
            </button>
          `
              : ''
          }
        `;
    }

    // ── MT acceptance, rendered INDEPENDENTLY of edit history (MTA-R3) ──
    // The old chain was `if (latestEdit) … else if (acceptance) … else`, so the
    // Staðfest chip and the revoke button — which live only in the acceptance
    // arm — were permanently shadowed by any edit. A segment holding both an
    // edit and an acceptance showed neither: an attestation the editor could
    // enter but never see or undo. Eligibility comes from the shared predicate
    // that mirrors the server guard, never from ad-hoc conditions here.
    // Via the SAME adapter the facet and keyboard stream use. Building the
    // predicate's input twice is how two gates drift apart — which is MTA-R3
    // itself; the shared scenario table cannot see an adapter, only the rule.
    const blockReason = acceptEligibility.acceptBlockReason(eligibilityView(seg));

    if (acceptance) {
      // A reader may revoke their own acceptance where the server lets them (no chapter check), so that arm stays.
      const canRevoke = acceptance.accepted_by_username === userName || reviewer;
      // Shown NEXT TO the retained history chip, never instead of it: hiding
      // that a segment was contested would trade one honesty hole for another.
      actionsHtml += `
          <div>
            <span class="edit-status accepted" title="${escapeHtml(UI.acceptance.chipTitle(acceptance.accepted_by_username, acceptance.accepted_at))}">${UI.acceptance.chip}</span>
          </div>
          ${
            canRevoke
              ? `<button class="btn btn-sm btn-secondary" data-action="revokeAcceptance" data-acceptance-id="${acceptance.id}">&#8617; ${UI.acceptance.revokeButton}</button>`
              : ''
          }
        `;
    } else if (!unitMayWrite) {
      // §C307 A1: no acceptance action where the reader may not write (an acceptance already made still shows above).
    } else if (!blockReason) {
      // Contested rows get their reason ON SCREEN — a title= tooltip is
      // invisible on a keyboard or touch pass, and this is an attestation.
      const contestedHint =
        latestEdit && latestEdit.status === 'rejected'
          ? `<div class="accept-context-hint">${editorLabels().contestedRejected}</div>`
          : latestEdit && latestEdit.status === 'superseded'
            ? `<div class="accept-context-hint">${editorLabels().contestedSuperseded}</div>`
            : '';
      actionsHtml += `
          ${contestedHint}
          <button class="btn btn-sm btn-secondary btn-accept" data-action="acceptSegmentAndAdvance" data-segment-id="${escapeHtml(seg.segmentId)}" data-mode="single" title="${editorLabels().acceptTooltip}">&#10003; ${editorLabels().acceptButton}</button>
        `;
    } else if (blockReason === 'DISCUSS_OPEN') {
      actionsHtml += `<div class="accept-context-hint">${UI.acceptance.discussBlocked}</div>`;
    }

    // The edit branch renders its own (conditional, sometimes "Breyta aftur")
    // edit button; rows without history still need the plain one, where the row offers editing (§C307 A1).
    if (!latestEdit && canEdit) {
      actionsHtml += `
          <button class="btn btn-sm btn-secondary btn-edit" data-action="openEditPanel" data-segment-id="${escapeHtml(seg.segmentId)}" title="${UI.editRow.tooltip}">
            Breyta
          </button>
        `;
    }

    // Pre-select the category, and pre-fill the note, when the editor is re-editing their OWN edit. Another
    // editor's are theirs: pre-filled, a save from this pane would store them under this editor's name.
    const ownLatest = latestEdit && latestEdit.editor_username === userName ? latestEdit : null;
    const selectedCat = ownLatest?.category || '';

    // Cross-editor conflict indicator
    const hasOtherEdits = (moduleData.otherPendingSegments || []).includes(seg.segmentId);
    const conflictHtml = hasOtherEdits
      ? '<span class="other-editor-badge" title="' + UI.tooltips.otherEditor + '">&#9998;</span>'
      : '';

    // §C307 B2: the type in words, or nothing where it would say nothing. A type without an entry shows its code.
    const typeLabel = UI.segmentTypes[seg.segmentType] ?? seg.segmentType;

    return `
        <tr class="${rowClass}${seg.suggestions ? ' has-suggestions' : ''}" id="row-${cssId(seg.segmentId)}"${rowAttrs}>
          <td class="col-en">
            <div class="segment-content" tabindex="0" lang="en">${enHtml || '<em class="text-muted" lang="is">' + UI.segmentEditor.noEnglish + '</em>'}</div>
            <div class="row-meta">
              <span class="seg-num">${placeInUnit(seg.segmentId)}</span>
              ${typeLabel ? `<span class="segment-type-badge">${escapeHtml(typeLabel)}</span>` : ''}
              ${conflictHtml}
            </div>
          </td>
          <td class="col-is">
            <div class="segment-content" id="is-${cssId(seg.segmentId)}" tabindex="0">${isHtml || '<em class="text-muted">Engin þýðing</em>'}</div>${seg.suggestions ? `<div class="sugg-rulings" id="sugg-${cssId(seg.segmentId)}">${suggestionView.rulingsHtml}</div>` : ''}
            <div class="edit-panel" id="edit-${cssId(seg.segmentId)}">
              <div class="editor-overlay-wrap">
                <div class="marker-backdrop" id="backdrop-${cssId(seg.segmentId)}" aria-hidden="true"></div>
                <textarea id="textarea-${cssId(seg.segmentId)}" aria-label="Íslenski textinn">${escapeHtml(editableText)}</textarea>
              </div>
              <div class="format-toolbar">${formatButtonsHtml(seg.segmentId)}</div>
              <div class="edit-controls">
                <select id="cat-${cssId(seg.segmentId)}" aria-label="${UI.editCategoryChoice.name}">${categoryOptionsHtml(selectedCat)}</select>
                <input type="text" id="note-${cssId(seg.segmentId)}" placeholder="Athugasemd (valkvætt)" value="${escapeHtml(ownLatest?.editor_note || '')}">
                <div class="edit-buttons">
                  <button class="btn btn-sm btn-primary" data-action="saveEdit" data-segment-id="${escapeHtml(seg.segmentId)}">Vista</button>
                  <button class="btn btn-sm btn-secondary" data-action="closeEditPanel" data-segment-id="${escapeHtml(seg.segmentId)}">Hætta við</button>
                  <button type="button" class="btn btn-sm btn-secondary edit-more-button" data-action="toggleEditMore" data-segment-id="${escapeHtml(seg.segmentId)}" aria-expanded="false" aria-controls="more-${cssId(seg.segmentId)}">${UI.editBox.more}</button>
                  <span class="edit-more-items" id="more-${cssId(seg.segmentId)}" hidden>
                    <button class="btn btn-sm btn-secondary btn-propagate" data-action="propagateSegment" data-segment-id="${escapeHtml(seg.segmentId)}" title="${UI.segmentEditor.propagateTooltip}">${UI.segmentEditor.propagateButton}</button>
                    <button class="btn btn-sm btn-secondary btn-revert" data-action="revertEdit" data-segment-id="${escapeHtml(seg.segmentId)}" title="${editorLabels().revertTooltip}">&#8617; ${UI.segmentEditor.revertButton}</button>
                  </span>
                </div>
              </div>
              <div class="edit-preview" hidden>
                <div class="edit-preview-label">${UI.editBox.previewLabel}</div>
                <div class="preview-panel" id="preview-${cssId(seg.segmentId)}"></div>
              </div>
            </div>
            ${originalHint}
            ${mtFindingHtml}
            ${fableFlagHtml}
            ${termIssuesHtml}
            ${repetitionHint}
            ${returnedHtml}
            <div class="row-actions">${actionsHtml}<span class="seg-save-ind${recentlySaved.has(seg.segmentId) ? ' saved' : ''}" id="seg-ind-${cssId(seg.segmentId)}">${recentlySaved.has(seg.segmentId) ? 'Vistað' : ''}</span></div>
          </td>
        </tr>
      `;
  }

  // ================================================================
  // MT ACCEPTANCE ("Staðfesta vélþýðingu", item 20b)
  // ================================================================

  /** The format buttons of a pane (§C307 B4): words, with the key in the tooltip where the browser leaves it to us. */
  function formatButtonsHtml(segmentId) {
    return UI.editBox.formats
      .map(
        ({ format, label, sign, title }) =>
          `<button type="button" class="tb-${format}" data-action="wrapSelection" data-textarea-id="textarea-${escapeHtml(cssId(segmentId))}" data-format="${escapeHtml(format)}"${title ? ` title="${title}"` : ''}>${label}${sign ? ` <span aria-hidden="true">${sign}</span>` : ''}</button>`
      )
      .join('');
  }

  /** Shape the shared eligibility predicate expects, from editor state. */
  function eligibilityView(seg) {
    return {
      hasTranslation: seg.hasTranslation,
      is: seg.is,
      edits: moduleData.edits[seg.segmentId] || [],
    };
  }

  /**
   * The unreviewed backlog — what the Óyfirfarnir facet lists.
   *
   * Everything still awaiting attestation, INCLUDING contested rows (a
   * rejected or withdrawn edit leaves the MT standing and unreviewed).
   */
  function isUnreviewedBacklog(seg) {
    if (moduleData.acceptances?.[seg.segmentId]) return false;
    return acceptEligibility.canAcceptMt(eligibilityView(seg));
  }

  /**
   * The Ctrl+Shift+Enter rapid-accept stream — virgin MT rows only.
   *
   * Deliberately NARROWER than accept-eligibility (MTA-R3). The stream (the key with the focus outside any open box,
   * on the highlighted row) skips every row with an edit history, contested rows included: it is a motor rhythm —
   * read, press, read, press — built for rows whose only judgment is "is this sentence fine", and sweeping contested
   * rows into it is where blind attestation happens. The facet above intentionally disagrees, and says so in the
   * exhausted-stream toast.
   *
   * The key pressed with the focus inside a row's open box is not the stream and does not ask this: it confirms the
   * row the box belongs to whenever that row offers its confirm button, whatever its history, contested rows included
   * (IR-04, R9). Both are recorded as acceptOrigin 'keyboard-stream'.
   */
  function isKeyboardAcceptTarget(seg) {
    return (
      !(moduleData.edits[seg.segmentId] || []).length &&
      !moduleData.acceptances?.[seg.segmentId] &&
      acceptEligibility.canAcceptMt(eligibilityView(seg))
    );
  }

  /** Next keyboard-acceptable segment AFTER the given one (document order) that the stream sees (streamRowShown). */
  function nextUnhandledAfter(segmentId) {
    const segs = moduleData?.segments || [];
    const start = segs.findIndex((s) => s.segmentId === segmentId);
    for (let i = start + 1; i < segs.length; i++) {
      if (!streamRowShown(segs[i].segmentId)) continue;
      if (isKeyboardAcceptTarget(segs[i])) return segs[i].segmentId;
    }
    return null;
  }

  /** Re-apply the cursor class (rows are re-rendered on reload) and scroll it into view. */
  function paintCursor() {
    document
      .querySelectorAll('.segment-row.kbd-cursor')
      .forEach((r) => r.classList.remove('kbd-cursor'));
    if (!cursorSegmentId) return;
    const row = document.getElementById('row-' + cssId(cursorSegmentId));
    if (row) {
      row.classList.add('kbd-cursor');
      measureToolbar(); // IR-14: the padding below is read now, so the line's height must be current now
      // A row taller than the window less the scroll padding cannot be centred: start it at the padding.
      const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const tall = row.getBoundingClientRect().height > window.innerHeight - padding;
      row.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'smooth' });
    }
  }

  /**
   * U2: jump to a segment named in the head-editor review panel.
   *
   * The row may be filtered out of the current view, and `paintCursor` fails
   * silently when its row is absent — which reads as a broken button rather than
   * as an active filter. So widen the filters first when the target is not in the
   * DOM, and only then paint.
   * @param {string} segmentId - full segment id as the report emits it
   */
  function jumpToSegment(segmentId) {
    if (!segmentId) return;
    closeTool(); // the row must not come up behind the menu that named it
    const rowFor = (id) => document.getElementById('row-' + cssId(id));

    if (!rowFor(segmentId)) {
      // The row is filtered out. renderSegments() used to DECLINE (it asked
      // before closing a dirty pane), so the selects are snapshotted and
      // rolled back if it ever answers false. It no longer asks or declines
      // (a row with unsaved text is left in place), so the rollback is a
      // guard that does not fire today.
      const sels = ['filter-type', 'filter-category', 'filter-status']
        .map((id) => document.getElementById(id))
        .filter(Boolean);
      const prev = sels.map((s) => s.value);
      sels.forEach((s) => {
        s.value = 'all';
      });
      if (renderSegments() === false) {
        sels.forEach((s, i) => {
          s.value = prev[i];
        });
        return;
      }
    }

    // Only now commit the cursor. It is the ACCEPT-AND-ADVANCE cursor, so
    // moving it to a row that is not on screen would re-aim Ctrl/Cmd+Shift+Enter
    // at a segment the editor cannot see.
    if (!rowFor(segmentId)) return;
    cursorSegmentId = segmentId;
    paintCursor();
  }

  async function acceptSegment(segmentId, acceptOrigin) {
    if (!moduleData?.segments) return;
    const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
    if (!seg || !seg.hasTranslation) return;
    const row = rowValues(segmentId);
    if (!row || row.is === null) return; // nothing on screen to attest
    const unit = openUnit(); // R1: an answer after the unit was left reloads nothing

    try {
      const body = await saveRetry.attempt(
        `acc:${currentBook}/${currentChapter}/${currentModuleId}:${segmentId}`,
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(
            withTickSession(
              segmentSaveState.buildAcceptBody({
                segmentId,
                row,
                acceptOrigin,
                clientActionId: segmentSaveState.newClientActionId(window.crypto),
                clientActionTime: Date.now(),
              })
            )
          ),
        }
      );
      if (openUnit() !== unit) return;
      lastServerSaveTime = Date.now();
      // G1.21: the answer carries the row under `unit`; without it (or covering no row here) the unit reloads.
      if (applyUnit(body && body.unit)) updateSaveStatusBar();
      else await loadModule(currentModuleId, { force: true });
      paintCursor(); // the cursor moved before the request (acceptSegmentAndAdvance)
    } catch (err) {
      if (err.status === 409) {
        // Content changed or an edit is in flight — reload to the fresh state
        // (parity with the edit-save conflict flow).
        showError(err.message || UI.acceptance.conflict);
        if (openUnit() !== unit) return;
        await loadModule(currentModuleId, { force: true });
        paintCursor();
      } else if (!saveRetry.isRetryable(err)) {
        showError(UI.common.errorPrefix + err.message);
      }
      // Retryable errors queue in saveRetry; the STALE_CONTENT guard makes
      // a late replay safe (it 409s instead of blessing changed bytes).
    }
  }

  /** Accept a segment and advance the cursor to the next unhandled row. */
  async function acceptSegmentAndAdvance(segmentId, acceptOrigin = 'single') {
    // R7: never over text that is not saved yet (its confirm button is grey, IR-03); the toast says why.
    if (rowHoldsUnsavedText(segmentId)) {
      saveRetry.showToast(UI.save.unsaved(1), 'info');
      return;
    }
    cursorSegmentId = nextUnhandledAfter(segmentId);
    await acceptSegment(segmentId, acceptOrigin);
  }

  /**
   * Keyboard entry point (Ctrl/Cmd+Shift+Enter). In an open box (the focus inside an active pane) it acts on that
   * box's row and never on the highlighted one (R9). Otherwise: a press with the cursor on an unhandled row the
   * stream sees accepts it and advances; any other press moves the visible cursor to the next such row after it,
   * from the top when none follows, and accepts nothing (R10). Never blind-accepts a row the editor hasn't seen
   * highlighted, or one the filters hide.
   */
  function acceptAtCursor() {
    if (!moduleData?.segments) return;
    if (!unitMayWrite) return; // §C307 A1: the key confirms nothing where the reader may not write
    const focused = document.activeElement;
    const box =
      focused && typeof focused.closest === 'function'
        ? focused.closest('.edit-panel.active')
        : null;
    if (box) {
      // R9, in this order. A row that offers no confirm button at all (drawn, enabled or not): nothing, said or done.
      const row = box.closest('tr');
      const segmentId = row && row.getAttribute('data-segment-id');
      if (!segmentId || !row.querySelector('.btn-accept[data-mode="single"]')) return;
      if (rowHoldsUnsavedText(segmentId)) {
        saveRetry.showToast(UI.save.unsaved(1), 'info'); // R7
        return;
      }
      if (paneHoldsNewNote(segmentId)) {
        showError(UI.acceptance.noteNotConfirmed); // R8
        return;
      }
      acceptSegmentAndAdvance(segmentId, 'keyboard-stream');
      return;
    }
    const cur = cursorSegmentId && moduleData.segments.find((s) => s.segmentId === cursorSegmentId);
    if (cur && isKeyboardAcceptTarget(cur) && streamRowShown(cur.segmentId)) {
      acceptSegmentAndAdvance(cur.segmentId, 'keyboard-stream');
      return;
    }
    const first = moduleData.segments.find(isKeyboardAcceptTarget);
    if (!first) {
      // The keyboard stream skips contested rows on purpose, so "none left"
      // must not imply the module is done while accept buttons remain (MTA-R3).
      const contested = moduleData.segments.filter(isUnreviewedBacklog).length;
      saveRetry.showToast(
        contested ? editorLabels().noneLeftContested(contested) : UI.acceptance.noneLeft,
        'info'
      );
      return;
    }
    // R10: rows are left, but perhaps not where the editor can see them.
    const next = nextUnhandledAfter(cursorSegmentId) || nextUnhandledAfter(null);
    if (!next) {
      saveRetry.showToast(UI.acceptance.noneShown, 'info');
      return;
    }
    cursorSegmentId = next;
    paintCursor();
  }

  async function revokeAcceptance(acceptanceId) {
    if (!askConfirm('other', UI.acceptance.revokeConfirm)) return;
    const unit = openUnit();
    try {
      const body = await fetchJson(`${API_BASE}/acceptance/${acceptanceId}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      // G1.21: the row in place (R1: only in the unit it was pressed in); without `unit`, reload as before.
      const applied = openUnit() === unit && applyUnit(body && body.unit);
      if (!applied) await reloadIfOpen(unit, { force: true });
    } catch (err) {
      showError(UI.common.errorPrefix + err.message);
    }
  }

  // ================================================================
  // EDIT ACTIONS
  // ================================================================
  /** `focus: false`: a text put back into its pane by the page (installDraft), which must not move the caret. */
  function openEditPanel(segmentId, { focus = true } = {}) {
    if (!unitMayWrite) return; // §C307 A1: no pane opens in a unit this reader may not write in
    const panel = document.getElementById('edit-' + cssId(segmentId));
    if (panel) {
      if (!paneState.has(segmentId)) paneState.set(segmentId, freshPaneState(segmentId));
      if (!panel.classList.contains('active')) openingPress = lastPress;
      panel.classList.add('active');
      // Add copper left-border to the row
      const row = document.getElementById('row-' + cssId(segmentId));
      if (row) row.classList.add('editing');
      // Focus the textarea and track dirty state
      const textarea = document.getElementById('textarea-' + cssId(segmentId));
      if (textarea) {
        textarea._segmentId = segmentId;

        // P1: Skip listener attachment if already bound (prevents accumulation on open/close/open)
        if (!textarea._listenersAttached) {
          textarea._listenersAttached = true;

          // Live preview: render initial content and update on input
          let previewTimer = null;
          textarea.addEventListener('input', function onPreview() {
            clearTimeout(previewTimer);
            previewTimer = setTimeout(() => {
              paintPreview(segmentId, textarea.value);
              refreshSuggestionView(segmentId); // a typed-over group leaves the row (G1.23)
            }, 150);
          });

          textarea.addEventListener('input', function onInput() {
            // A pane with text in it always has a state (it has none while its kept text waits in the hold).
            if (!paneState.has(segmentId)) paneState.set(segmentId, freshPaneState(segmentId));
            dirtyEdits.add(segmentId);
            // Update per-segment indicator
            const ind = document.getElementById('seg-ind-' + cssId(segmentId));
            if (ind) {
              ind.textContent = UI.save.changed;
              ind.className = 'seg-save-ind dirty';
            }
            updateSaveStatusBar();
          });

          // B-4: keep the marker backdrop in sync with edits + scrolling
          textarea.addEventListener('input', function onBackdrop() {
            refreshBackdrop(segmentId);
          });
          textarea.addEventListener('scroll', function onScroll() {
            const bd = document.getElementById('backdrop-' + cssId(segmentId));
            if (bd) {
              bd.scrollTop = textarea.scrollTop;
              bd.scrollLeft = textarea.scrollLeft;
            }
          });
        }

        // Always render initial preview + backdrop when opening
        paintPreview(segmentId, textarea.value);
        refreshBackdrop(segmentId);
        setMoreOpen(panel, false); // a box opened again starts with Meira closed
        // The box stands where it stays: focus it without the browser's own scroll, then bring it and its Vista into
        // the window (IR-05).
        if (focus) {
          textarea.focus({ preventScroll: true });
          showOpenBox(segmentId);
        }
      }
      // A box opened again can still hold the note or category it was closed with (Hætta við resets the text only).
      refreshAcceptButtons();
    }
  }

  /** The row's "Breytt" mark goes when its text is discarded, so the row and the status line agree. */
  function clearDirtyIndicator(segmentId) {
    const ind = document.getElementById('seg-ind-' + cssId(segmentId));
    if (ind && ind.classList.contains('dirty')) {
      ind.textContent = '';
      ind.className = 'seg-save-ind';
    }
  }

  /**
   * `unchanged`: saveEdit's call for a save that changes nothing, which has no text to ask about.
   * `confirmed`: the caller has asked already (revertEdit).
   */
  function closeEditPanel(segmentId, { unchanged = false, confirmed = false } = {}) {
    if (!confirmed && !(unchanged ? confirmDiscardKept(segmentId) : confirmDiscard(segmentId)))
      return;
    const panel = document.getElementById('edit-' + cssId(segmentId));
    if (panel) {
      panel.classList.remove('active');
      const row = document.getElementById('row-' + cssId(segmentId));
      if (row) row.classList.remove('editing');
      // Restore original text when cancelling (discard unsaved edits)
      const textarea = document.getElementById('textarea-' + cssId(segmentId));
      if (textarea && moduleData) {
        const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
        if (seg) {
          const latestEdit = moduleData.edits[segmentId]?.[0];
          textarea.value = baselineTextFor(seg, latestEdit);
        }
      }
    }
    dirtyEdits.delete(segmentId);
    clearDirtyIndicator(segmentId);
    rebuildSkippedRow(segmentId); // a row a re-render left alone while it held this text is rebuilt now (ED-03)
    clearPaneState(segmentId);
    refreshSuggestionView(segmentId); // the pane's accepts are gone: their groups are offered again (G1.23)
    updateSaveStatusBar();
    saveDraft(); // a discarded text leaves the draft now, not at the next tick (PR1 review C12)
    pauseSuggestionButtons(); // the rows below moved up; Ctrl+S on a pane with nothing to save comes with no click
  }

  /**
   * IR-05: scroll the window, instantly, so that the open pane's box top and its Vista's bottom lie between the
   * scroll padding (below the sticky bar) and the window's bottom. Nothing moves when they lie there already. When
   * both cannot fit, the box's top goes to the padding: the box wins over the rest of the row.
   * @param {string} segmentId
   */
  function showOpenBox(segmentId) {
    const box = openBox(segmentId);
    if (!box) return;
    const vista = box
      .closest('.edit-panel')
      .querySelector('.edit-controls [data-action="saveEdit"]');
    // A Vista with no box of its own (not drawn) leaves the box's bottom as the end to show.
    const end = vista && vista.getClientRects().length > 0 ? vista : box;
    const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const windowBottom = document.documentElement.clientHeight;
    const top = box.getBoundingClientRect().top;
    const bottom = end.getBoundingClientRect().bottom;
    if (top >= padding && bottom <= windowBottom) return;
    const by =
      top < padding || bottom - top > windowBottom - padding
        ? Math.floor(top - padding)
        : Math.ceil(bottom - windowBottom);
    window.scrollBy({ top: by, behavior: 'instant' });
  }

  /**
   * Revert a segment's edit textarea to the last-saved (pending/approved) edit
   * or the original MT text, without closing the edit panel. (B-4)
   */
  function revertEdit(segmentId) {
    const textarea = document.getElementById('textarea-' + cssId(segmentId));
    if (!textarea || !moduleData) return;
    const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
    if (!seg) return;
    closeMoreAfterChoice(segmentId);
    if (!confirmDiscard(segmentId)) return;
    // On a row that is another editor's to finish there is nothing of this editor's to reset the pane to: left
    // open, it would be a pane with a working Vista on a row that offers no Breyta. It closes.
    if (rowNotEditable(segmentId)) {
      closeEditPanel(segmentId, { confirmed: true });
      return;
    }
    dirtyEdits.delete(segmentId);
    if (rebuildSkippedRow(segmentId, { keep: true })) {
      // The row was older than moduleData (a re-render left it alone while it held this text, ED-03): it has been
      // rebuilt, and the pane opens again on the new row with the text that row shows.
      clearPaneState(segmentId);
      if (rowElement(segmentId)) openEditPanel(segmentId);
    } else {
      const latestEdit = moduleData.edits[segmentId]?.[0];
      textarea.value = baselineTextFor(seg, latestEdit);
      paneState.set(segmentId, freshPaneState(segmentId)); // the pane stays open; its list starts again
      heldDrafts.delete(segmentId); // and it no longer holds a kept text
      showDraftNotice(segmentId, null);
      setSaveBlocked(segmentId, false);
    }
    const ind = document.getElementById('seg-ind-' + cssId(segmentId));
    if (ind) {
      ind.textContent = UI.segmentEditor.reverted;
      ind.className = 'seg-save-ind saved';
      setTimeout(() => {
        ind.textContent = '';
        ind.className = 'seg-save-ind';
      }, 2000);
    }
    const shownText = document.getElementById('textarea-' + cssId(segmentId));
    if (shownText) paintPreview(segmentId, shownText.value);
    refreshBackdrop(segmentId);
    refreshSuggestionView(segmentId); // the pane's list started again: its groups are offered again (G1.23)
    updateSaveStatusBar();
    saveDraft(); // a discarded text leaves the draft now, not at the next tick (PR1 review C12)
  }

  /**
   * Validate a segment edit before saving. Rules live in the shared
   * segment-validation.js module (also enforced server-side, SR-OOS-2);
   * this wrapper only maps violation codes to the pane's wording.
   * Returns { blocked: string[]|null, warnings: string[]|null }
   */
  function validateSegmentEdit(enText, originalIs, editedIs) {
    const result = segmentValidation.validateStructure(enText, originalIs, editedIs);
    const PAIR_NAMES = {
      '**': UI.validation.pairNames.bold,
      __: UI.validation.pairNames.term,
      '++': UI.validation.pairNames.underline,
    };
    const BLOCK_MSG = {
      'math-missing': (p) => UI.validation.mathMissing(p.marker),
      'br-removed': (p) => UI.validation.brRemoved(p.from, p.to),
      'xref-missing': (p) => UI.validation.xrefMissing(p.ref),
      'link-removed': (p) => UI.validation.linkRemoved(p.link),
      'docref-missing': (p) => UI.validation.docRefMissing(p.ref),
      'media-missing': (p) => UI.validation.mediaMissing(p.marker),
      'space-removed': (p) => UI.validation.spaceRemoved(p.from, p.to),
      'seg-marker-injected': (p) => UI.validation.segMarkerInjected(p.marker),
      // G1.11 + §C248 (marker-integrity.js)
      'marker-spaced': (p) => UI.validation.markerSpaced(p.type),
      'marker-unbalanced': (p) => UI.validation.markerUnbalanced(p.open, p.close),
      'marker-empty': (p) => UI.validation.markerEmpty(p.type),
      'marker-dropped': (p) =>
        p.marker
          ? UI.validation.markerDroppedExact(p.marker)
          : UI.validation.markerDropped(p.type, p.from, p.to),
    };
    const WARN_MSG = {
      'unmatched-pair': (p) => UI.validation.unmatchedPair(PAIR_NAMES[p.marker], p.count),
      'unmatched-emphasis': (p) => UI.validation.unmatchedEmphasis(p.open, p.close),
      'unmatched-subscript': (p) => UI.validation.unmatchedSubscript(p.count),
      'unmatched-superscript': (p) => UI.validation.unmatchedSuperscript(p.count),
      'segment-cleared': () => UI.validation.segmentCleared,
      // G1.11 + §C248 (marker-integrity.js)
      'formatting-dropped': (p) => UI.validation.formattingDropped(p.type, p.from, p.to),
      'marker-unknown': (p) => UI.validation.markerUnknown(p.type),
      'marker-lb-rb': (p) => UI.validation.markerLbRb(p.lb, p.rb),
      'legacy-wrap': (p) =>
        p.direction === 'flip'
          ? UI.validation.legacyWrapFlip
          : UI.validation.legacyWrapAdded(p.marker),
    };
    return {
      blocked: result.blocked ? result.blocked.map((v) => BLOCK_MSG[v.code](v.params)) : null,
      warnings: result.warnings ? result.warnings.map((v) => WARN_MSG[v.code](v.params)) : null,
    };
  }

  /**
   * Save the segment's pane. Resolves `true` only when the server took the save, the unit it was sent from is still
   * open, and the pane holds nothing unsaved now (Ctrl+Enter then opens the next row, saveAndOpenNext). It resolves
   * `'unchanged'` when the pane was closed with nothing to save (no change, no note, no edit to withdraw), so
   * Ctrl+Enter can say so (§C262). Anything else (a declined warning, a refusal, a queued retry, text typed on
   * meanwhile) is neither.
   * @param {string} segmentId
   * @returns {Promise<boolean|'unchanged'|undefined>}
   */
  async function saveEdit(segmentId) {
    const pressedAt = performance.now(); // E2: when the editor asked for this save (htmlUtils.js)
    // O3: Guard against null moduleData if user navigated away mid-save
    if (!moduleData?.segments) return;
    // One save per segment at a time: a second one sent before the first's answer would name the displayed pair
    // the first is about to replace, and be refused against the editor's own save.
    if (savesInFlight.has(segmentId)) return;
    const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
    if (!seg) return;
    const kept = paneState.get(segmentId);
    if (kept && kept.refused === 'DUPLICATE_ID') {
      showError(UI.draftNotice.duplicateId); // R4: never sent
      return;
    }
    if (kept && kept.blocked) {
      showError(UI.draftNotice.rowNotYours); // not sent while another editor's edit of the row is undecided
      return;
    }
    // §5.18: the base, the displayed pair and the text compared against all
    // come from the ROW, not from moduleData.
    const row = rowValues(segmentId);
    if (!row || row.is === null) return; // the pane's row is gone (navigated away mid-save)
    const shownIs = row.is;

    const editedContent = document.getElementById('textarea-' + cssId(segmentId)).value;
    const category = document.getElementById('cat-' + cssId(segmentId)).value;
    const editorNote = document.getElementById('note-' + cssId(segmentId)).value;

    // If content matches original and no annotation, check if there's an existing edit to withdraw
    const existingEdits = moduleData.edits[segmentId] || [];
    const hasPendingEdit = existingEdits.some((e) => e.status === 'pending');
    if (editedContent === shownIs && !category && !editorNote && !hasPendingEdit) {
      closeEditPanel(segmentId, { unchanged: true });
      return 'unchanged'; // No change from original, no annotation, no edit to withdraw
    }

    // Withdraw-branch honesty (item 20b, spec §6): an unchanged save that
    // carries a category/note is NOT an edit — the server's withdraw branch
    // would silently drop the annotation (and delete a pending edit).
    // With no pending edit, explain and say to take the category and note out
    // before confirming the starting text; with one, ask before withdrawing it
    // (cancelling keeps it). Server behavior unchanged.
    if (editedContent === shownIs && (category || editorNote)) {
      if (!hasPendingEdit) {
        showError(editorLabels().unchangedNothingSaved);
        return;
      }
      if (!askConfirm('other', editorLabels().unchangedWithdrawConfirm)) return;
    }

    // Validate before saving
    const validation = validateSegmentEdit(seg.en, shownIs, editedContent);
    if (validation.blocked) {
      showError(
        UI.confirm.validationBlocked +
          validation.blocked.join('\n') +
          UI.confirm.validationRevertHint
      );
      return;
    }
    if (validation.warnings) {
      if (
        !askConfirm(
          'other',
          UI.confirm.validationWarnings +
            validation.warnings.join('\n') +
            UI.confirm.validationContinue
        )
      ) {
        return;
      }
    }

    const saveUrl = `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/edit`;
    const retryKey = `seg:${currentBook}/${currentChapter}/${currentModuleId}:${segmentId}`;
    const unit = openUnit(); // R1: the unit this save is sent from, which it may have left when the answer comes
    const saveOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      pressedAt, // E2 (htmlUtils.js); a replay is sent without it (saveRetry.js, replayOptions)
      body: JSON.stringify(
        withTickSession(
          segmentSaveState.buildSaveBody({
            segmentId,
            row,
            editedContent,
            category,
            editorNote,
            assists: paneAssists(segmentId),
            // G1.23 §7: the pane's accepted groups whose words are still in the saved text ([] without suggestions).
            acceptedSuggestions: segmentSaveState.acceptedFromAssists(
              paneAssists(segmentId),
              editedContent,
              suggestionChangesByOpId(seg)
            ),
            clientActionId: segmentSaveState.newClientActionId(window.crypto),
            clientActionTime: Date.now(),
          })
        )
      ),
    };

    // Update per-segment indicator to "saving"
    const savingInd = document.getElementById('seg-ind-' + cssId(segmentId));
    if (savingInd) {
      savingInd.textContent = UI.save.saving;
      savingInd.className = 'seg-save-ind saving';
    }

    savesInFlight.add(segmentId);
    refreshAcceptButtons(); // its row's confirm button waits for the answer (IR-03)
    const assistsSent = paneAssists(segmentId).length; // what the body above carries; later ones are not in it
    /** The pane's box, only while the pane is still open and dirty: closed or reset meanwhile, it holds no typing. */
    const boxNow = () => (dirtyEdits.has(segmentId) ? openBox(segmentId) : null);
    let onItsWay = null; // this save's entry in savesOnTheirWay (E1)
    try {
      onItsWay = { unit, segmentId, key: retryKey, body: saveOptions.body };
      savesOnTheirWay.add(onItsWay);
      const saveResult = await saveRetry.attempt(retryKey, saveUrl, saveOptions);

      // Live terminology QA (non-blocking): warn if the edit contradicts an
      // approved term. Advisory only — the save already succeeded. Not shown while
      // TERM_ISSUES_SHOWN is off (§C267).
      if (
        TERM_ISSUES_SHOWN &&
        saveResult &&
        Array.isArray(saveResult.termWarnings) &&
        saveResult.termWarnings.length
      ) {
        // ⚠️ THE SERVER'S OWN `message`, NOT A RECONSTRUCTION — whole-branch
        // review, 2026-08-11. This used to rebuild the text from `english` and
        // `expected` and append a hardcoded "fannst ekki í þýðingunni", which is
        // a FALSE STATEMENT for the `alternative` tier: there the editor DID use
        // a known Icelandic term, just a different approved one, and the server
        // already says so — „atom“ → „frumeind“ (notað: „atóm“). On the pinned
        // C24 fixture `alternative` is 15 of 22 issues, i.e. the MAJORITY tier,
        // and this toast fires on EVERY save.
        //
        // The server writes an accurate message per type (terminologyService.js,
        // the issues.push at the end of findTermsInSegments): missing says
        // "fannst ekki", alternative names what was used instead, and a position
        // tie lists every equally-ranked option. Rendering `w.message` keeps
        // this client correct for a type it has never heard of — which is what
        // the previous version got wrong, since B4b-1 introduced exactly that.
        //
        // The `??` arm is for a server old enough not to send `message`; it
        // reproduces the previous wording rather than inventing a third one.
        const names = saveResult.termWarnings
          .map((w) => w.message || `„${w.english}“ → „${w.expected}“ fannst ekki í þýðingunni`)
          .join(', ');
        saveRetry.showToast(`Hugtakaviðvörun: ${names}`, 'warn');
      }
      // Mechanical QA findings (number slips, untranslated-EN residue) — advisory.
      if (saveResult && Array.isArray(saveResult.qaFindings) && saveResult.qaFindings.length) {
        for (const f of saveResult.qaFindings) {
          saveRetry.showToast(f.message, 'warn');
        }
      }

      // The unit was left while the save was in flight (Back, or a reload answered OPENING_UNRECORDED): its panes,
      // dirty set and hold are gone, and its draft holds what leaving kept. The save landed; nothing here may touch
      // that draft (saveDraft would rebuild it from an empty memory) or re-serve the unit (PR2 review R1).
      if (openUnit() !== unit) return;
      applySaveEcho(segmentId, saveResult);
      // Interface audit ED-18: text typed after Vista was pressed was not in this save. The pane stays dirty, so
      // the in-place update below (rerenderRows), or the reload without one (renderSegments), leaves its row and that
      // text alone; the row now carries this save's echo, so the next save is made over it. Its list of assists
      // keeps what was done after the body was built.
      const typedSince = boxNow();
      const typedOn = !!typedSince && typedSince.value !== editedContent;
      if (typedOn) {
        const next = freshPaneState(segmentId);
        next.assists = paneAssists(segmentId).slice(assistsSent);
        paneState.set(segmentId, next);
        showDraftNotice(segmentId, null);
        dirtyEdits.add(segmentId);
        if (savingInd) {
          savingInd.textContent = UI.save.changed; // not "Vistar...": what is in the box now is unsaved
          savingInd.className = 'seg-save-ind dirty';
        }
      } else {
        dirtyEdits.delete(segmentId);
        clearPaneState(segmentId);
      }
      savesInFlight.delete(segmentId); // the answer is applied: the next Vista need not wait for the reload
      refreshAcceptButtons();
      lastServerSaveTime = Date.now();
      recentlySaved.add(segmentId);
      setTimeout(() => {
        recentlySaved.delete(segmentId);
      }, 4000);
      saveDraft(); // update draft (or clear if empty)
      updateSaveStatusBar();
      // G1.21: the answer carries the saved row under `unit`, drawn in place (a pane still dirty is left alone,
      // rerenderRows). Without it, reload the module as before (O2: force bypass re-entrancy guard).
      const applied = openUnit() === unit && applyUnit(saveResult && saveResult.unit);
      if (!applied) await reloadIfOpen(unit, { force: true });
      // Ctrl+Enter moves on only from a pane this save emptied: text typed on meanwhile keeps the editor there.
      return !typedOn;
    } catch (err) {
      savesInFlight.delete(segmentId); // answered: the next Vista need not wait for the reload below
      refreshAcceptButtons();
      // Revert per-segment indicator on error
      if (savingInd) {
        savingInd.textContent = UI.save.changed;
        savingInd.className = 'seg-save-ind dirty';
      }
      if (openUnit() !== unit) {
        // Left while in flight (R1): no pane, hold or reload. A kept code's text goes to the unit's draft for its
        // next opening (keepLeftText), and so does a 401's, kept by 'auth-expired' (E1); any other answer is only
        // reported. A retryable one is queued as before.
        if (err.status === 409 && segmentSaveState.keepsText(err.code)) {
          keepLeftText(unit, { key: retryKey, body: saveOptions.body, code: err.code });
          showError(refusalAlertText(err));
        } else if (err.status === 401) {
          // E1 (a): the sign-in expired, and 'auth-expired' has already kept this text in the unit's draft
          // (savesOnTheirWay). No alert: it could only race the move to sign-in (htmlUtils.js).
        } else if (!saveRetry.isRetryable(err)) {
          showError(UI.common.errorSaving + err.message);
        }
        return;
      }
      if (err.status === 409 && segmentSaveState.keepsText(err.code)) {
        // Index decision 12: the typed text, its assists and the base it was
        // sent with go into the draft, then the module reloads and restores it.
        // The text kept is what the box holds NOW: the editor may have typed on while the save was on its way.
        // (A pane closed or reset meanwhile holds no typing: then it is the text that was sent.)
        const box = boxNow();
        keepText(
          segmentId,
          segmentSaveState.refusedEntry({
            text: box ? box.value : editedContent,
            row,
            assists: paneAssists(segmentId),
            code: err.code,
          })
        );
        showError(refusalAlertText(err));
        await loadModule(currentModuleId, { force: true });
      } else if (err.status === 409) {
        // Any other 409 (a withdraw refused because the edit has a discussion): say why and reload. The pane is
        // still dirty, so the reload leaves its row and its text alone (renderSegments, ED-03). A conflict with
        // another editor's save is a kept code and took the branch above (ED-02).
        showError(err.message || UI.refusal.generic);
        await loadModule(currentModuleId, { force: true });
      } else if (!saveRetry.isRetryable(err) && err.status !== 401) {
        // M3: a 401 has already started the move to sign-in (htmlUtils.js), and 'auth-expired' kept the box's text
        // as a draft, so an alert here could only race that move. (Left while in flight, above: 'auth-expired'
        // keeps it, E1.)
        showError(UI.common.errorSaving + err.message);
      }
    } finally {
      savesInFlight.delete(segmentId);
      savesOnTheirWay.delete(onItsWay);
      refreshAcceptButtons();
    }
  }

  /**
   * Highest edit id seen on a segment at load time — the optimistic-concurrency
   * token sent with a save. moduleData.edits is keyed by segmentId; 0 means the
   * client saw no edits on the segment.
   */
  function latestEditIdForSegment(segmentId) {
    const list = (moduleData && moduleData.edits && moduleData.edits[segmentId]) || [];
    let max = 0;
    for (const e of list) {
      if (e && typeof e.id === 'number' && e.id > max) max = e.id;
    }
    return max;
  }

  /**
   * Save the segment (if needed), then offer to propagate the translation to
   * its other book-wide occurrences. Manual — the O(book) scan runs only here,
   * never on an ordinary save. (Item O)
   */
  /**
   * Design two, IR-16: why a propagation can write nothing, by the preview's skip reasons, for propagateNothingWritten.
   * A reason this client does not know is counted as a place the page cannot write in.
   */
  function nothingWrittenCounts(skipped) {
    const counts = { same: 0, notYours: 0, edited: 0, cannot: 0 };
    for (const s of skipped) {
      if (s && s.reason === 'already-matches') counts.same++;
      else if (s && s.reason === 'not-your-chapter') counts.notYours++;
      else if (s && s.reason === 'conflict') counts.edited++;
      else counts.cannot++;
    }
    return counts;
  }

  /** Counts the G1.13 scope skips in a propagation `skipped` list (spec §6.3). */
  function scopeSkipCounts(skipped) {
    const list = Array.isArray(skipped) ? skipped : [];
    return {
      notYours: list.filter((s) => s.reason === 'not-your-chapter').length,
      notEditable: list.filter((s) => s.reason === 'chapter-not-editable').length,
    };
  }

  async function propagateSegment(segmentId) {
    if (!moduleData?.segments) return;
    closeMoreAfterChoice(segmentId);
    const st = paneState.get(segmentId);
    if (st && st.refused === 'DUPLICATE_ID') return; // R4: never sent
    if (st && st.blocked) return; // nor a kept text whose Vista is blocked (installDraft)
    if (heldDrafts.has(segmentId)) return; // nor a refused text waiting for its reload (its pane has no state)
    const unit = openUnit(); // R1: nothing is sent from a unit left on the way (the save's reload, the preview)
    // Ensure the current edit is persisted first so the propagated text is the
    // saved text. saveEdit reloads the module on success.
    if (dirtyEdits.has(segmentId)) {
      await saveEdit(segmentId);
      if (openUnit() !== unit) return;
      // Decision 32: a refused save is never propagated. Its refusal path has just put the kept text back in this
      // textarea (keepText → loadModule → reinstallHeldDrafts → installDraft), so reading it below would send it:
      // a DUPLICATE_ID text to POST /propagate (R4), or a STALE_BASE text to every other occurrence.
      const after = paneState.get(segmentId);
      if (heldDrafts.has(segmentId) || (after && after.refused)) return;
      // Still dirty: the save did not land (a refusal that is not kept, a queued retry, a declined warning),
      // or more was typed while it was on its way. Either way the box holds text the server does not.
      if (dirtyEdits.has(segmentId)) return;
    }
    const editedContent = document.getElementById('textarea-' + cssId(segmentId))?.value;
    const category = document.getElementById('cat-' + cssId(segmentId))?.value;
    if (!editedContent) return;
    try {
      const pv = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/propagation-preview?segmentId=${encodeURIComponent(segmentId)}`
      );
      if (openUnit() !== unit) return;
      if (!pv || !pv.eligible || pv.eligible.length === 0) {
        // Design two, IR-16: an occurrence the page may not, or need not, write is not "nowhere else", so say why
        // nothing can be written. Only a text with no other occurrence at all finds "nowhere else".
        const skipped = pv && Array.isArray(pv.skipped) ? pv.skipped : [];
        saveRetry.showToast(
          skipped.length
            ? UI.segmentEditor.propagateNothingWritten(nothingWrittenCounts(skipped))
            : UI.segmentEditor.propagateNone,
          'info'
        );
        return;
      }
      const where = pv.eligible.map((e) => e && e.chapter); // IR-16: the question names the chapters
      if (!askConfirm('propagation', UI.segmentEditor.propagateConfirm(pv.eligible.length, where)))
        return;
      const pr = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/propagate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(
            withTickSession({ segmentId, editedContent, category: category || undefined })
          ),
        }
      );
      const applyScope = scopeSkipCounts(pr.skipped);
      const structureBlockedCount = pr.skipped.filter(
        (s) => s.reason === 'structure_blocked'
      ).length;
      saveRetry.showToast(
        UI.segmentEditor.propagateResult(
          pr.created.length,
          pr.skipped.length,
          structureBlockedCount,
          applyScope.notYours,
          applyScope.notEditable
        ),
        'success'
      );
      // The rows it wrote to are in this module: show them, so the next save on one names the edit it now
      // displays (a save that names none is refused, UNSEEN_EDIT). Rows with unsaved text are left alone.
      // G1.21: `unit` carries the source and every row it created an edit in, drawn in place; without it, reload.
      if (pr.created.length > 0) {
        const applied = openUnit() === unit && applyUnit(pr.unit);
        if (!applied) await reloadIfOpen(unit, { force: true });
      }
    } catch (err) {
      // A refusal answers { error: CODE, message } (sendRefusal; PR1 review C3), and fetchJson builds err.message
      // from the code: show the server's message when the body carries one, else what fetchJson read.
      const detail =
        (err.data && typeof err.data.message === 'string' && err.data.message) || err.message;
      saveRetry.showToast(UI.segmentEditor.propagateError(detail), 'error');
    }
  }

  async function reviewEdit(editId, action) {
    const note =
      action === 'reject' || action === 'discuss'
        ? askPrompt('review-note', action === 'reject' ? 'Ástæða höfnunar:' : 'Umræðuefni:')
        : null;

    if ((action === 'reject' || action === 'discuss') && note === null) return; // Cancelled
    const unit = openUnit();

    try {
      const body = await fetchJson(`${API_BASE}/edit/${editId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(
          withTickSession({ note, reviewedEditSha256: reviewedEditSha256For(editId) })
        ),
      });

      // G1.21: the row in place, only in the unit it was pressed in (R1); without `unit`, reload as before.
      const applied = openUnit() === unit && applyUnit(body && body.unit);
      if (!applied) await reloadIfOpen(unit);
    } catch (err) {
      // s25 (spec §7): a refused approval (SELF_APPROVAL, REVIEW_TEXT_CHANGED, SUPERSEDED_BY_NEWER, or an edit someone
      // already decided) answers with the row as it is now, so the reviewer sees what changed instead of pressing ✓ on
      // the old one again.
      const rowsShown =
        !!(err.data && err.data.unit) && openUnit() === unit && applyUnit(err.data.unit);
      showError(UI.common.errorPrefix + err.message);
      // §C262: a refused approval whose answer carries no rows the page could draw (the unit view failed to build,
      // ruling P10) reloads the unit, as a unit approval's unplaceable answer does (P13), so the row shows what
      // changed. Only when the server answered (err.status), and not for a lapsed sign-in, which redirects anyway.
      if (action === 'approve' && err.status && err.status !== 401 && !rowsShown) {
        await reloadIfOpen(unit, { force: true });
      }
    }
  }

  // ── §C210: discussion thread on an edit marked "Ræða" ───────────────
  // The topic is the edit's reviewer_note (from the module payload); the
  // replies come from GET /edit/:id/comments. A reply posts to
  // POST /edit/:id/comment and never changes the edit's status: the head
  // editor still decides, with "Opna aftur" or a review action.

  function findEditById(editId) {
    if (!moduleData || !moduleData.edits) return null;
    for (const list of Object.values(moduleData.edits)) {
      const hit = (list || []).find((e) => e.id === editId);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * IR-19: the window's returned block for `edit`, or '' when the edit is not its row's newest returned edit (the
   * window then shows what it showed before: the topic and the thread).
   */
  function discussionTextHtml(edit) {
    if (!edit || !moduleData) return '';
    const latest = moduleData.edits?.[edit.segment_id]?.[0];
    if (!latest || latest.id !== edit.id) return '';
    if (!returnedEdit(latest, moduleData.acceptances?.[edit.segment_id] || null)) return '';
    const seg = moduleData.segments.find((s) => s.segmentId === edit.segment_id);
    return seg ? returnedBlockHtml(seg, latest, { inWindow: true }) : '';
  }

  /** The HTML the discussion window's text holds now (IR-19); null before the window is first drawn. */
  let shownDiscussionText = null;

  function discussionDialog() {
    let dlg = document.getElementById('discussion-dialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'discussion-dialog';
    dlg.className = 'discussion-dialog';
    dlg.innerHTML = `
      <h3>${escapeHtml(UI.discussion.heading)}</h3>
      <div class="discussion-topic"></div>
      <div class="discussion-text"></div>
      <ol class="discussion-thread"></ol>
      <textarea id="discussion-reply" rows="3" placeholder="${escapeHtml(UI.discussion.replyPlaceholder)}"></textarea>
      <p class="discussion-error" role="alert"></p>
      <div class="discussion-actions">
        <button type="button" class="btn btn-sm btn-primary" id="discussion-send">${escapeHtml(UI.discussion.send)}</button>
        <button type="button" class="btn btn-sm btn-secondary" id="discussion-close">${escapeHtml(UI.discussion.close)}</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('#discussion-close').addEventListener('click', () => dlg.close());
    dlg.querySelector('#discussion-send').addEventListener('click', () => sendDiscussionReply(dlg));
    return dlg;
  }

  /**
   * The discussion window's own error line (§C307 A2). The window is modal, so the page behind it, IR-18's notices
   * included, cannot be reached while it is open. The line is in the window from the start, empty, as an alert region,
   * so a screen reader hears the text when it comes. An empty text clears it.
   */
  function showDiscussionError(dlg, text) {
    dlg.querySelector('.discussion-error').textContent = text;
  }

  // Comment text is user input: every value goes in through textContent, never innerHTML.
  function renderDiscussion(dlg, edit, comments) {
    const topic = dlg.querySelector('.discussion-topic');
    topic.textContent = '';
    const who = document.createElement('strong');
    who.textContent = (edit && edit.reviewer_username) || UI.discussion.reviewerFallback;
    topic.append(
      who,
      document.createTextNode(': ' + ((edit && edit.reviewer_note) || UI.discussion.noTopic))
    );
    // IR-19: the text the discussion is about, the English and the proposed words marked. Every value in the block is
    // escaped (returnedBlockHtml), so it goes in through innerHTML.
    // Written only when it changes: the thread's load renders the window again, and a long text's box scrolls, so the
    // browser may have focused it when the window opened; writing it again would drop the focus to the page behind.
    const textHtml = discussionTextHtml(edit);
    if (textHtml !== shownDiscussionText) {
      dlg.querySelector('.discussion-text').innerHTML = textHtml;
      shownDiscussionText = textHtml;
    }

    const list = dlg.querySelector('.discussion-thread');
    list.textContent = '';
    if (comments === null || comments.length === 0) {
      const li = document.createElement('li');
      li.className = 'discussion-empty';
      li.textContent = comments === null ? UI.discussion.loading : UI.discussion.noReplies;
      list.appendChild(li);
      return;
    }
    for (const c of comments) {
      const li = document.createElement('li');
      li.className = 'discussion-comment';
      const name = document.createElement('strong');
      name.textContent = c.username || '';
      const when = document.createElement('span');
      when.className = 'discussion-when';
      when.textContent = c.created_at ? ` ${String(c.created_at).slice(0, 16)}` : '';
      const body = document.createElement('div');
      body.textContent = c.comment;
      li.append(name, when, body);
      list.appendChild(li);
    }
  }

  async function loadDiscussion(dlg, editId) {
    const data = await fetchJson(`${API_BASE}/edit/${editId}/comments`, { credentials: 'include' });
    renderDiscussion(dlg, findEditById(editId), data.comments || []);
  }

  async function openDiscussion(editId) {
    const dlg = discussionDialog();
    dlg.dataset.editId = String(editId);
    dlg.querySelector('#discussion-reply').value = '';
    renderDiscussion(dlg, findEditById(editId), null);
    if (!dlg.open) dlg.showModal();
    // The reply box takes the focus, as it did before IR-19: a long text's box scrolls, and the browser would focus it.
    dlg.querySelector('#discussion-reply').focus();
    showDiscussionError(dlg, '');
    try {
      await loadDiscussion(dlg, editId);
    } catch (err) {
      showDiscussionError(dlg, UI.common.errorPrefix + err.message);
    }
  }

  async function sendDiscussionReply(dlg) {
    const editId = parseInt(dlg.dataset.editId, 10);
    const box = dlg.querySelector('#discussion-reply');
    const comment = box.value.trim();
    if (!comment) {
      box.focus();
      return;
    }
    const send = dlg.querySelector('#discussion-send');
    send.disabled = true;
    // Empty while the reply is on its way, so its answer is a change the line announces, even the same error again.
    showDiscussionError(dlg, '');
    try {
      await fetchJson(`${API_BASE}/edit/${editId}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ comment }),
      });
      box.value = '';
      await loadDiscussion(dlg, editId);
    } catch (err) {
      showDiscussionError(dlg, UI.common.errorPrefix + err.message);
    } finally {
      send.disabled = false;
    }
  }

  async function unapproveEdit(editId) {
    if (!askConfirm('other', UI.confirm.unapprove)) return;
    const unit = openUnit();

    try {
      const body = await fetchJson(`${API_BASE}/edit/${editId}/unapprove`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const applied = openUnit() === unit && applyUnit(body && body.unit); // as reviewEdit (G1.21)
      if (!applied) await reloadIfOpen(unit);
    } catch (err) {
      showError(UI.common.errorPrefix + err.message);
    }
  }

  async function reopenEdit(editId) {
    const unit = openUnit();
    try {
      const body = await fetchJson(`${API_BASE}/edit/${editId}/return-to-pending`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const applied = openUnit() === unit && applyUnit(body && body.unit); // as reviewEdit (G1.21)
      if (!applied) await reloadIfOpen(unit);
    } catch (err) {
      showError(UI.common.errorPrefix + err.message);
    }
  }

  // ================================================================
  // MERKJA SEM LOKIÐ (register §C222)
  // ================================================================
  // A recorded moment, never a status: every press records, nothing changes for the unit's edits, and the trace
  // shows only the reader's own last press. It replaced "Senda til yfirlestrar" on 2026-11-17.
  document.getElementById('btn-done').addEventListener('click', async () => {
    // Refused before asking: a "finished" moment recorded before the last edit lands would precede that edit.
    if (unsavedBlocksDone()) {
      showError(UI.alert.doneUnsaved);
      return;
    }
    if (!askConfirm('other', UI.confirm.markDone)) return;
    const unit = openUnit();
    const btn = document.getElementById('btn-done');
    btn.disabled = true; // a double click would record two moments a fraction of a second apart
    try {
      const body = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/done`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        }
      );
      // Paint only the unit it was pressed in: the reader may have opened another one meanwhile.
      if (openUnit() === unit) renderDoneTrace(body.doneAt);
    } catch (err) {
      // A refusal (403: under chapter enforcement an editor can open a unit and not press) carries the server's own
      // reason, and retrying will not change it; every other failure may pass on a retry (§C222's final review).
      const reason =
        err && err.status === 403 && err.data && typeof err.data.message === 'string'
          ? err.data.message
          : null;
      showError(reason || UI.alert.doneNotRecorded);
    } finally {
      btn.disabled = false;
    }
  });

  /**
   * Whether the unit holds text that is not saved yet: a pane with changed text, a text a refused save kept, or a
   * save still on its way. "Merkja sem lokið" refuses while any holds.
   */
  function unsavedBlocksDone() {
    if (savesInFlight.size > 0 || heldDrafts.size > 0) return true;
    for (const st of paneState.values()) if (st && st.refused) return true;
    return [...dirtyEdits].some((id) => paneTextChanged(id));
  }

  /**
   * The reader's own last press (a SQLite UTC "YYYY-MM-DD HH:MM:SS"), or empty when there is none. The element is a
   * polite live region and stays in the page, empty, rather than hidden: a region hidden when its text arrives is not
   * announced by many screen readers (§C222's final review). The text carries seconds, so each press reads anew.
   */
  function renderDoneTrace(raw) {
    const el = document.getElementById('done-trace');
    if (!el) return;
    el.textContent = raw ? UI.segmentEditor.doneTrace(vhFormatDate(raw)) : '';
  }

  // ================================================================
  // LEAVING A UNIT (Back, and a reload answered OPENING_UNRECORDED)
  // ================================================================
  /**
   * The open unit, by its draft prefix; null while none is open (leaveModule nulls moduleData). An action that awaits
   * the server captures it first and compares after the await: a different answer means the unit it acted on was left
   * meanwhile, and perhaps it or another unit opened since (PR2 review R1). A reopening of the same unit compares
   * equal, and the action then finishes as in any open unit; that opening rendered its own panes from the draft.
   */
  function openUnit() {
    return moduleData ? draftPrefix() : null;
  }

  /** Reload the unit an action started on, only while it is still the open one: never re-serve a unit left (R1). */
  function reloadIfOpen(unit, options) {
    return openUnit() === unit ? loadModule(currentModuleId, options) : Promise.resolve();
  }

  // ================================================================
  // ROWS IN PLACE (G1.21, spec §5 and §10)
  // ================================================================
  /**
   * Apply an action's `unit` (the rows it touched, built by the server) to the open unit instead of reloading it:
   * the values go into moduleData (unitRows.applyUnitPayload), the touched rows are redrawn where they stand, the
   * counters follow, and the side panels refresh in the background. Call it only for the unit the action started in
   * (the caller's `openUnit() === unit`, R1). Returns whether it applied anything: false for a missing payload (a
   * server that could not build it, ruling P10) or one covering no row of the open unit, and the caller then reloads
   * as before.
   * @param {object|undefined} payload the response's `unit`
   * @returns {boolean}
   */
  function applyUnit(payload) {
    // Stale HTML with fresh JS can lack unit-rows.js: fall back to the reload, so a save that landed never reads as
    // failed (saveEdit calls this inside its try, after the commit).
    if (typeof unitRows === 'undefined') return false;
    if (!moduleData || !payload) return false;
    const ids = unitRows.applyUnitPayload(moduleData, payload);
    if (ids.length === 0) return false;
    rerenderRows(ids);
    renderStats();
    renderProgress();
    renderReviewBar();
    schedulePanelRefresh();
    return true;
  }

  /**
   * A row that is never redrawn under the editor: its pane holds unsaved text (dirtyEdits, ED-03), a refused save's
   * kept text (its pane's state says so), or a kept text waiting in the hold. renderSegments re-installs a kept pane
   * on its rebuilt row; rerenderRows has no such step, so it leaves all three alone.
   */
  function keepsRowInPlace(segmentId) {
    const st = paneState.get(segmentId);
    return dirtyEdits.has(segmentId) || heldDrafts.has(segmentId) || !!(st && st.refused);
  }

  /** IR-03, IR-04: the row holds text that is not saved yet, or whose save has not been answered. */
  function rowHoldsUnsavedText(segmentId) {
    return keepsRowInPlace(segmentId) || savesInFlight.has(segmentId);
  }

  /**
   * IR-03: a row's confirm button ("Staðfesta") is grey while its row holds unsaved text or its open box holds a new
   * note or category, until Vista or Hætta við. renderSegmentRow always draws the button enabled, so this runs
   * wherever that state can change: the status line's update, a save sent and answered, a pane opened, a note or a
   * category changed.
   */
  function refreshAcceptButtons() {
    const buttons = document.querySelectorAll('#segments-body .btn-accept[data-mode="single"]');
    for (const button of buttons) {
      const id = button.getAttribute('data-segment-id');
      button.disabled = rowHoldsUnsavedText(id) || paneHoldsNewNote(id);
    }
  }

  /**
   * IR-04 (R10): the Ctrl+Shift+Enter stream sees a row only while it is drawn and its confirm button would be enabled
   * (IR-03): it holds no unsaved text, and its open box holds no new note or category. So with the focus outside such
   * a box the key neither confirms that row, which would lose the note with the pane, nor highlights it.
   */
  function streamRowShown(segmentId) {
    return (
      !!rowElement(segmentId) && !rowHoldsUnsavedText(segmentId) && !paneHoldsNewNote(segmentId)
    );
  }

  /**
   * R8: the row's open pane holds a note or a category the editor added. A confirmation carries neither, so it would
   * lose them. A note or category the pane opened with (the editor's own older edit's) is stored with that edit and
   * does not count. A category list's opening value is its `defaultSelected` option's, else its first option's: a
   * placeholder with no `selected` attribute is selected but not defaultSelected, in every untouched fresh pane.
   * False when the row has no open pane.
   */
  function paneHoldsNewNote(segmentId) {
    const pane = document.getElementById('edit-' + cssId(segmentId));
    if (!pane || !pane.classList.contains('active')) return false;
    const note = document.getElementById('note-' + cssId(segmentId));
    const noteText = note ? note.value.trim() : '';
    if (noteText !== '' && noteText !== note.defaultValue.trim()) return true;
    const category = document.getElementById('cat-' + cssId(segmentId));
    if (!category || category.value === '') return false;
    const options = [...category.options];
    const opening = options.find((option) => option.defaultSelected) || options[0];
    return category.value !== (opening ? opening.value : '');
  }

  // IR-03: a note typed or a category chosen in an open pane greys or frees its row's confirm button.
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      const field = e.target;
      if (!(field instanceof Element) || !/^(note|cat)-/.test(field.id)) return;
      if (field.closest('#segments-body .edit-panel')) refreshAcceptButtons();
    });
  }

  /**
   * Redraw the shown rows of these segments from moduleData with renderSegmentRow, each where it stands: no filter is
   * applied, so a row that no longer matches the filters stays until the next full render (plan ruling 5), and a row
   * the filters hide is not added. A row keepsRowInPlace protects is left as it is and marked, as renderSegments marks
   * the rows it skips, so closing its pane rebuilds it (rebuildSkippedRow). `leaveOpenPanes` (a background refresh)
   * also leaves a row whose pane is open, with or without changes: only an action's own rows close their panes, as
   * the reload closed them. A duplicated segment id (G1.12) has a row per occurrence, found by data-segment-id and
   * paired with its own segment by data-occurrence where the row carries one, else in module order.
   * @param {string[]} ids
   * @param {{leaveOpenPanes?: boolean}} [options]
   */
  function rerenderRows(ids, { leaveOpenPanes = false } = {}) {
    const tbody = document.getElementById('segments-body');
    if (!tbody || !moduleData || !ids || ids.length === 0) return;
    const wanted = new Set(ids);
    const rowsById = new Map();
    for (const tr of [...tbody.children]) {
      const id = tr.getAttribute('data-segment-id');
      if (id === null || !wanted.has(id)) continue;
      if (!rowsById.has(id)) rowsById.set(id, []);
      rowsById.get(id).push(tr);
    }
    let redrawn = false;
    for (const [id, rows] of rowsById) {
      const keep =
        keepsRowInPlace(id) ||
        (leaveOpenPanes && rows.some((tr) => tr.querySelector('.edit-panel.active')));
      if (keep) {
        rows.forEach((tr) => tr.setAttribute('data-render-skipped', ''));
        continue;
      }
      const unclaimed = moduleData.segments.filter((s) => s.segmentId === id);
      if (unclaimed.length === 0) continue;
      for (const tr of rows) {
        if (unclaimed.length === 0) break; // more rows than occurrences: not drawn by renderSegments
        const occurrence = segmentSaveState.readRowValues(tr).occurrence;
        const at = unclaimed.findIndex((s) => occurrence !== null && s.occurrence === occurrence);
        const seg = unclaimed.splice(at < 0 ? 0 : at, 1)[0];
        if (lastFocusedTextarea && tr.contains(lastFocusedTextarea)) lastFocusedTextarea = null;
        const tpl = document.createElement('template');
        tpl.innerHTML = renderSegmentRow(seg);
        tr.replaceWith(tpl.content);
        redrawn = true;
      }
      paneState.delete(id); // its pane closed with the row; it held no unsaved text (keepsRowInPlace)
    }
    if (redrawn) pauseSuggestionButtons(); // rows below may have moved on a server answer, with no click
    // A row redrawn while its save is on its way is drawn with its confirm button enabled (IR-03). The in-place
    // refresh calls this with no status-line update after it.
    if (redrawn) refreshAcceptButtons();
  }

  /** Side-panel refresh delay after an in-place update: one refresh after a burst of actions (spec §5). */
  const PANEL_REFRESH_MS = 1500;
  let panelRefreshTimer = null;

  /**
   * Refresh, once the actions stop for PANEL_REFRESH_MS, what an action can change outside its rows: the term data
   * and the repetition hints (redrawn row by row, loadTermData's `inPlace`), and for a head editor the review summary
   * and the apply status. Each loader keeps its own guard against a module switch mid-request; the timer also does
   * nothing if the unit it was set in has been left. Never the unit GET.
   */
  function schedulePanelRefresh() {
    const unit = openUnit();
    if (!unit) return;
    clearTimeout(panelRefreshTimer);
    panelRefreshTimer = setTimeout(() => {
      panelRefreshTimer = null;
      if (openUnit() !== unit) return; // left, or another unit opened: its own load fetched these
      loadTermData(currentModuleId, { inPlace: true });
      loadRepetitions(currentModuleId, { inPlace: true });
      if (['head-editor', 'admin'].includes(getEffectiveRole())) {
        showReviewSummary();
        loadApplyStatus();
      }
    }, PANEL_REFRESH_MS);
  }

  /**
   * Ctrl+Enter in an edit box (spec §10): save, then open the next row the progress bar counts as unhandled
   * (unitRows.nextUnhandledAfter, ruling P2; not the Ctrl+Shift+Enter stream's narrower nextUnhandledAfter) and
   * focus its box. Nothing moves unless the save landed with its pane emptied (saveEdit resolves true) in the unit it
   * was sent from, and not if the editor has put the focus somewhere else meanwhile. A next row the filters hide is
   * passed over for the next shown one; with none, only the save happens. An unchanged pane accepts nothing and
   * opens nothing (§C262, ruled 2026-11-28: an acceptance is a recorded act, so it stays deliberate): it puts the
   * cursor on the row and says that Ctrl+Shift+Enter accepts it, only where that key would.
   * @param {string} segmentId
   */
  async function saveAndOpenNext(segmentId) {
    const unit = openUnit();
    const saved = await saveEdit(segmentId);
    if (saved === 'unchanged') {
      pointAtAcceptKey(segmentId, unit);
      return;
    }
    if (saved !== true || openUnit() !== unit || !moduleData) return;
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      active.isConnected &&
      active.id !== 'textarea-' + cssId(segmentId)
    ) {
      return;
    }
    const tried = new Set();
    let next = unitRows.nextUnhandledAfter(moduleData, segmentId);
    // `tried` ends the walk if a duplicated id ever led it back to a row it has passed.
    while (next && !tried.has(next) && !document.getElementById('edit-' + cssId(next))) {
      tried.add(next);
      next = unitRows.nextUnhandledAfter(moduleData, next);
    }
    if (next && document.getElementById('edit-' + cssId(next)))
      openEditPanel(next, { focus: true });
  }

  /**
   * After Ctrl+Enter closed an unchanged pane (§C262): where Ctrl+Shift+Enter would accept this row
   * (isKeyboardAcceptTarget, the test acceptAtCursor applies to the row under its cursor), put the cursor on it, so
   * that key acts on this row and no other, and say so. On any other row, nothing more happens: the hint would
   * promise what the key does not do.
   * @param {string} segmentId
   * @param {string|null} unit openUnit() when the key was pressed
   */
  function pointAtAcceptKey(segmentId, unit) {
    if (openUnit() !== unit || !moduleData) return;
    const seg = moduleData.segments.find((s) => s.segmentId === segmentId);
    if (!seg || !isKeyboardAcceptTarget(seg)) return;
    cursorSegmentId = segmentId;
    paintCursor();
    saveRetry.showToast(editorLabels().unchangedCtrlEnterHint, 'info');
  }

  /**
   * A save refused with a kept code after its unit was left (R1). Its pane and the hold are gone, so the text goes to
   * that unit's draft in this tab, where restoreDraft installs it unasked at the next opening (index decision 12). It
   * merges by the rule a restore applies to a parked refusal (mergeRestoreSources): a drafted text of the segment is
   * newer typing, so it stays and takes the code. It writes that one key only, never through saveDraft, which would
   * rebuild the draft from a memory that leaving emptied.
   */
  function keepLeftText(unit, item) {
    const key = unit + tabGuard.tabId;
    let stored = null;
    try {
      stored = JSON.parse(localStorage.getItem(key));
    } catch {
      // a corrupt value holds nothing usable: the refusal's own text is all there is
    }
    // What leaving could not store is newer than what storage holds (R2); mergeDraftValues orders them by ts.
    const draft = segmentSaveState.mergeDraftValues([stored, unwrittenDrafts.get(unit)]);
    const entries = segmentSaveState.mergeRestoreSources(draft, [item]);
    if (writeDraft(entries, key)) unwrittenDrafts.delete(unit);
    else keepUnwritten(unit, entries);
  }

  /** A left unit's draft that storage refused (R2): it stays in memory for the unit's next opening. */
  function keepUnwritten(unit, entries) {
    unwrittenDrafts.set(unit, segmentSaveState.buildDraftValue(entries, Date.now()));
  }

  /**
   * Leave the open unit for the module list. It writes nothing to storage: the caller has already put in the draft
   * what should outlive the unit (Back: clearDraft, which keeps only a refused save's texts; the OPENING_UNRECORDED
   * branch in loadModule: saveDraft, which keeps every text, or keepUnwritten when storage refuses it, PR2 review R2).
   * Afterwards nothing in memory belongs to the unit but that refused draft value, waiting for restoreDraft, so
   * nothing on the module list can act on it (spec §5.4, T6): no pane is open for Escape or Ctrl/Cmd+S to find;
   * moduleData is null for saveEdit, acceptAtCursor and a parked or replayed save (onSaveParked, onSaveReplayed);
   * and nothing is dirty or held that the draft timer, beforeunload, auth-expired or the next unit's draft could
   * write over this unit's draft with. An action still awaiting the server when the unit is left (a save, an accept,
   * a review action; "Vista" and the start of a "Vista + Birta" or pipeline run, §C153) compares openUnit() after its
   * await, so its answer leaves all of this alone and re-serves nothing; a save refused with a kept code adds its
   * text to this unit's draft (keepLeftText; PR2 review R1). What the draft keeps comes back through restoreDraft when
   * the unit is opened again (a kept text unasked, index decision 12).
   */
  function leaveModule() {
    // First, while the unit is still open: the session's final partial tick names the segment being worked on.
    stopTicks();
    // Close every pane as renderSegments does, without its confirm and without reverting a text: hidden panes left
    // open would be found by Escape, which would close one and save the draft without it.
    document.querySelectorAll('.edit-panel.active').forEach((panel) => {
      panel.classList.remove('active');
      const row = panel.closest('tr');
      if (row) row.classList.remove('editing');
    });
    // Nothing stays dirty (the next load would leave rows nobody can see in place, as rows with unsaved text) and nothing stays held
    // (a later saveDraft would rewrite the draft from it alone, or write it under another unit's key).
    dirtyEdits.clear();
    heldDrafts.clear();
    paneState.clear();
    // A unit opened again starts with its comparisons closed, so opening one records it again.
    resetFableComparisons();
    lastFocusedTextarea = null;
    if (draftTimer) clearInterval(draftTimer);
    tabGuard.release();
    document.getElementById('editor-container').style.display = 'none';
    document.getElementById('module-selector').style.display = 'block';
    document.getElementById('save-status-bar').style.display = 'none';
    figureFoldUnit = null; // opened again, the unit starts with its figures folded
    moduleData = null;
    termData = null;
    repetitionData = {};
    cursorSegmentId = null;
    lastServerSaveTime = null;
    recentlySaved.clear();
    stopPipelinePoll();
    resetPipelinePanel();
    stopApplyRenderPoll();
    closeTool();
    document.getElementById('preview-badge').style.display = 'none'; // it spoke of the unit left
    const concResults = document.getElementById('concordance-results');
    if (concResults) concResults.innerHTML = '';
    const concInput = document.getElementById('concordance-q');
    if (concInput) concInput.value = '';
    const rsTerms = document.getElementById('review-summary-terms');
    if (rsTerms) rsTerms.innerHTML = '';
    const rsRep = document.getElementById('review-summary-repetition');
    if (rsRep) rsRep.innerHTML = '';

    // Reset topbar title
    const topbarTitle = document.getElementById('topbar-title');
    if (topbarTitle) {
      topbarTitle.textContent = UI.segmentEditor.title;
    }
    // IR-14: the status beside it belonged to the unit
    const topbarStatus = document.getElementById('topbar-status');
    if (topbarStatus) topbarStatus.remove();
    withdrawResumeRow(); // IR-15: the offer belonged to the unit too
  }

  // ================================================================
  // BACK BUTTON
  // ================================================================
  document.getElementById('btn-back').addEventListener('click', () => {
    if (!confirmLeaveUnit()) return; // interface audit ED-01: Back asked nothing
    const fromReviews = isReviewAddressOf(currentModuleId); // read before the unit is left
    clearDraft(); // writes back only the texts refused saves kept, and discards the rest
    leaveModule();
    if (fromReviews) {
      returnToReviews();
      return;
    }

    // Reload module list (otherwise the spinner from loadModule persists)
    // Guard: if no chapter selected, show clean state instead of infinite spinner
    if (chapterSelect.value && parseInt(chapterSelect.value, 10)) {
      chapterSelect.dispatchEvent(new Event('change'));
    } else {
      const container = document.getElementById('modules-container');
      if (container) container.innerHTML = '';
    }
  });

  // ================================================================
  // CONCORDANCE SEARCH WIRING
  // ================================================================
  const concordanceBtn = document.getElementById('btn-concordance');
  if (concordanceBtn) {
    concordanceBtn.addEventListener('click', searchConcordance);
  }
  const concordanceInput = document.getElementById('concordance-q');
  if (concordanceInput) {
    concordanceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        searchConcordance();
      }
    });
  }
  const repetitionBtn = document.getElementById('btn-repetition-report');
  if (repetitionBtn) {
    repetitionBtn.addEventListener('click', runRepetitionReport);
  }

  // ================================================================
  // IR-13: FORMULA BOXES
  // ================================================================
  // A formula box takes the focus exactly when its formula is wider than the column, so the keyboard can scroll it,
  // and the others add no tab stop. Every render path writes rows as HTML, so the boxes are found as they arrive and
  // measured whenever their size changes (the formula's font arriving, the column resizing).
  (function watchFormulaBoxes() {
    const body = document.getElementById('segments-body');
    if (!body || typeof ResizeObserver !== 'function' || typeof MutationObserver !== 'function')
      return;
    const mark = (box) => {
      if (box.scrollWidth > box.clientWidth) box.setAttribute('tabindex', '0');
      else box.removeAttribute('tabindex');
    };
    const sizes = new ResizeObserver((entries) => entries.forEach((entry) => mark(entry.target)));
    const boxesIn = (node) => {
      if (node.nodeType !== 1) return [];
      return node.matches('.row-formula-box')
        ? [node]
        : [...node.querySelectorAll('.row-formula-box')];
    };
    new MutationObserver((records) => {
      for (const record of records) {
        record.removedNodes.forEach((node) => boxesIn(node).forEach((box) => sizes.unobserve(box)));
        record.addedNodes.forEach((node) => boxesIn(node).forEach((box) => sizes.observe(box)));
      }
    }).observe(body, { childList: true, subtree: true });
  })();

  // ================================================================
  // IR-14: THE LINE THAT STAYS
  // ================================================================
  // In a window of at least 1024 × 600 px the filter line stays under the title bar (segment-editor.html), and the scroll
  // padding is the title bar, the line and a space. The line can wrap, so its height is measured here.
  // A ResizeObserver answers after the next layout, which is too late for a scroll in the same task (pressing IR-15's
  // button hides it, and the line can lose a wrapped row just before the page scrolls), so paintCursor measures too.
  function measureToolbar() {
    const bar = document.getElementById('unit-toolbar');
    if (!bar) return;
    const height = Math.ceil(bar.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--unit-toolbar-height', height + 'px');
  }
  (function watchToolbar() {
    const bar = document.getElementById('unit-toolbar');
    if (!bar || typeof ResizeObserver !== 'function') return;
    new ResizeObserver(measureToolbar).observe(bar);
  })();

  // ================================================================
  // THE TOOLBAR'S MENUS (§C307 B1): Leita, Sía, Forskoða, Umsjón
  // ================================================================
  /** The open menu's box (its button and panel), or null. One is open at a time. */
  let openTool = null;

  function closeTool({ refocus = false } = {}) {
    if (!openTool) return;
    const button = openTool.querySelector('.tool-button');
    openTool.querySelector('.tool-panel').hidden = true;
    button.setAttribute('aria-expanded', 'false');
    openTool = null;
    if (refocus) button.focus({ preventScroll: true });
  }

  document.querySelectorAll('.unit-toolbar .tool').forEach((tool) => {
    const button = tool.querySelector('.tool-button');
    button.addEventListener('click', () => {
      const opening = openTool !== tool;
      closeTool();
      if (!opening) return;
      openTool = tool;
      tool.querySelector('.tool-panel').hidden = false;
      button.setAttribute('aria-expanded', 'true');
      if (button.id === 'btn-tool-search') {
        document.getElementById('term-lookup').focus({ preventScroll: true });
      }
    });
  });

  // A press outside, or the focus moving outside, closes it: it would otherwise stand over the rows worked on.
  // pointerdown, not click: a lookup's answer is redrawn under its own click and would then count as outside.
  for (const type of ['pointerdown', 'focusin']) {
    document.addEventListener(type, (e) => {
      if (openTool && !openTool.contains(e.target)) closeTool();
    });
  }

  document.getElementById('stats-bar').addEventListener('click', (e) => {
    const chip = e.target.closest('button.stat-chip');
    if (!chip) return;
    const pressed = chip.getAttribute('aria-pressed') === 'true';
    setFilters(pressed ? {} : { [chip.dataset.filter]: chip.dataset.value });
    closeTool({ refocus: true });
  });
  document.getElementById('btn-filter-clear').addEventListener('click', () => {
    setFilters({});
    closeTool({ refocus: true });
  });

  /** Umsjón is offered only while one of its panels is: each panel keeps its own rule for who sees it. */
  function showManageMenu() {
    const tool = document.getElementById('btn-tool-manage').closest('.tool');
    const any = ['review-summary-panel', 'pipeline-panel', 'apply-panel'].some(
      (id) => document.getElementById(id).style.display !== 'none'
    );
    if (!any && openTool === tool) closeTool();
    tool.hidden = !any;
  }

  /** A run or a preview can fail, or still be running, behind a closed menu: its button says so. */
  function markToolState(tool) {
    const button = tool.querySelector('.tool-button');
    const shown = [...tool.querySelectorAll('.pipeline-status-badge')].filter(
      (badge) => badge.style.display !== 'none'
    );
    const failed = shown.some((badge) => badge.classList.contains('failed'));
    const running = !failed && shown.some((badge) => badge.classList.contains('running'));
    button.classList.toggle('has-failure', failed);
    button.classList.toggle('has-running', running);
    const label = button.textContent.trim();
    if (failed) button.setAttribute('aria-label', UI.segmentEditor.toolFailed(label));
    else if (running) button.setAttribute('aria-label', UI.segmentEditor.toolRunning(label));
    else button.removeAttribute('aria-label');
  }
  document.querySelectorAll('.pipeline-status-badge').forEach((badge) => {
    const tool = badge.closest('.tool');
    if (!tool || typeof MutationObserver !== 'function') return;
    new MutationObserver(() => markToolState(tool)).observe(badge, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  });

  // ================================================================
  // FILTERS
  // ================================================================
  // §C267: the "Hugtakavandamál" filter goes with the issues it filters on (TERM_ISSUES_SHOWN).
  if (!TERM_ISSUES_SHOWN)
    document.querySelector('#filter-type option[value="term-issues"]')?.remove();
  document.getElementById('filter-type').addEventListener('change', renderSegments);
  document.getElementById('filter-category').addEventListener('change', renderSegments);
  document.getElementById('filter-status').addEventListener('change', renderSegments);

  // The unit review bar's "Samþykkja allar N" (G1.21 + s25, spec §10)
  document.getElementById('review-bar-approve')?.addEventListener('click', approveShownEdits);

  // ================================================================
  // HELPERS
  // ================================================================
  function highlightMath(html) {
    return html.replace(/\[\[MATH:(\d+)\]\]/g, '<span class="math-placeholder">[[MATH:$1]]</span>');
  }

  /**
   * Render markdown preview from raw segment text.
   * Converts formatting markers to styled HTML for display.
   * Order matters: most specific patterns first, then general.
   */
  function renderMarkdownPreview(text) {
    if (!text) return '';
    let html = escapeHtml(text);

    // 1. [[MATH:N]] placeholders
    html = html.replace(/\[\[MATH:(\d+)\]\]/g, '<span class="math-placeholder">[[MATH:$1]]</span>');

    // 1b. [[MEDIA:N]] placeholders
    html = html.replace(
      /\[\[MEDIA:(\d+)\]\]/g,
      '<span class="math-placeholder" title="Mynd/miðill">[[MEDIA:$1]]</span>'
    );

    // 1c. [[SPACE]] / [[SPACE:N]] placeholders
    html = html.replace(
      /\[\[SPACE(?::(\d+))?\]\]/g,
      '<span class="preview-br" title="Bil">·</span>'
    );

    // 2. [[BR]] line breaks
    html = html.replace(/\[\[BR\]\]/g, '<span class="preview-br">[BR]</span><br>');

    // ── Bracket family (B-4): MUST precede single-bracket + markdown rules ──
    // [[TABLE:id]] → table chip
    html = html.replace(
      /\[\[TABLE:([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Tafla: $1">&#128203;</span>'
    );
    // reference markers WITH display text (text|target) — keep text
    html = html.replace(
      /\[\[link:([^|\]]+)\|([^\]]+)\]\]/g,
      '<span class="link-chip" title="Hlekkur: $2">$1 &#128279;</span>'
    );
    html = html.replace(
      /\[\[xref:([^|\]]+)\|([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Tilvísun: $2">$1</span>'
    );
    html = html.replace(
      /\[\[docref:([^|\]]+)\|([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Skjal: $2">$1</span>'
    );
    // reference markers, no display text → chip icon
    html = html.replace(
      /\[\[xref:([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Tilvísun: $1">&#128247;</span>'
    );
    html = html.replace(
      /\[\[docref:([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Skjaltilvísun: $1">&#128196;</span>'
    );
    // paired-content emphasis/sub/sup
    html = html.replace(/\[\[i:(.+?)\]\]/g, '<em>$1</em>');
    html = html.replace(/\[\[b:(.+?)\]\]/g, '<strong>$1</strong>');
    html = html.replace(/\[\[sub:(.+?)\]\]/g, '<sub>$1</sub>');
    html = html.replace(/\[\[sup:(.+?)\]\]/g, '<sup>$1</sup>');
    // B4 id-anchored markers
    html = html.replace(
      /\[\[term:([^|\]]+)\|([^\]]+)\]\]/g,
      '<span class="preview-term" title="$2">$1</span>'
    );
    html = html.replace(/\[\[term:([^\]]+)\]\]/g, '<span class="preview-term">$1</span>');
    html = html.replace(
      /\[\[fn:([^|\]]+)\|([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Neðanmálsgrein: $2">&#8224;$1</span>'
    );
    html = html.replace(
      /\[\[fn:([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Neðanmálsgrein">&#8224;$1</span>'
    );
    html = html.replace(/\[\[u:([^\]]+)\]\]/g, '<u>$1</u>');
    html = html.replace(/\[\[em:([^|\]]+)\|[^\]]+\]\]/g, '<em>$1</em>');
    // ── Brace family (term/footnote + legacy emphasis from old files) ──
    html = html.replace(/\{\{term\}\}(.+?)\{\{\/term\}\}/g, '<span class="preview-term">$1</span>');
    html = html.replace(
      /\{\{fn\}\}(.+?)\{\{\/fn\}\}/g,
      '<span class="xref-chip" title="Neðanmálsgrein">&#8224;$1</span>'
    );
    html = html.replace(/\{\{i\}\}(.+?)\{\{\/i\}\}/g, '<em>$1</em>');
    html = html.replace(/\{\{b\}\}(.+?)\{\{\/b\}\}/g, '<strong>$1</strong>');

    // 3. [#CNX_...] cross-references (before general bracket matching)
    html = html.replace(
      /\[#([A-Za-z0-9_.-]+)\]/g,
      '<span class="xref-chip" title="Tilvísun: $1">&#128247;</span>'
    );

    // 3b. [doc#target] self-closing document cross-references
    html = html.replace(
      /\[([A-Za-z0-9_.-]+)#([A-Za-z0-9_.-]+)\]/g,
      '<span class="xref-chip" title="Skjal: $1, tilvísun: $2">&#128247;</span>'
    );

    // 4. [text](#anchor) and [text](doc#target) links
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, text, url) {
      if (url.charAt(0) === '#') {
        return '<span class="link-chip" title="Hlekkur: ' + url + '">' + text + ' &#128279;</span>';
      }
      return (
        '<span class="link-chip" title="Skjalhlekkur: ' + url + '">' + text + ' &#128279;</span>'
      );
    });

    // 5. **bold** (before italic to avoid * conflicts)
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    // 6. *italic* (must not match inside **)
    html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');

    // 7. __term__
    html = html.replace(/__(.+?)__/g, '<span class="preview-term">$1</span>');

    // 8. ~subscript~ (not ~~)
    html = html.replace(/(?<!~)~(?!~)(.+?)(?<!~)~(?!~)/g, '<sub>$1</sub>');

    // 9. ^superscript^
    html = html.replace(/\^(.+?)\^/g, '<sup>$1</sup>');

    // 10. ++underline++
    html = html.replace(/\+\+(.+?)\+\+/g, '<u>$1</u>');

    // 11. {=emphasis=} (class-only emphasis, e.g., emphasis-one for ionizable H)
    html = html.replace(/\{=(.+?)=\}/g, '<span style="color:#d32f2f;font-weight:bold">$1</span>');

    // 12. [footnote: text] / [neðanmálsgrein: text]
    html = html.replace(
      /\[(?:footnote|neðanmálsgrein): (.+?)\]/g,
      '<span class="xref-chip" title="Neðanmálsgrein">†$1</span>'
    );

    return html;
  }

  /**
   * Regenerate the marker backdrop for a segment's edit textarea and keep it
   * scroll-synced. Render-only; never mutates textarea.value. (B-4)
   */
  function refreshBackdrop(segmentId) {
    const ta = document.getElementById('textarea-' + cssId(segmentId));
    const bd = document.getElementById('backdrop-' + cssId(segmentId));
    if (!ta || !bd || typeof highlightMarkersInPlace !== 'function') return;
    bd.innerHTML = highlightMarkersInPlace(ta.value);
    bd.scrollTop = ta.scrollTop;
    bd.scrollLeft = ta.scrollLeft;
  }

  function cssId(segmentId) {
    return segmentId.replace(/[^a-zA-Z0-9-]/g, '_');
  }

  // Segments whose Fable comparison is open (it survives a table re-render, which must not re-record it),
  // and those whose recording POST is still in flight (a second click meanwhile does nothing).
  const fableComparisonOpen = new Set();
  const fableComparisonPosting = new Set();
  // The comparison's HTML per segment for this page load, kept with the two texts it was built from.
  const fableComparisonCache = new Map();

  /** Another unit (or none) is on screen: no panel of it is open and no recording of it is awaited. */
  function resetFableComparisons() {
    fableComparisonOpen.clear();
    fableComparisonPosting.clear();
  }

  /**
   * The comparison HTML of a flagged segment, built once per page load (word-diff.js escapes every token).
   * @param {{segmentId: string, is?: string, fableMeaning: {before: string}}} seg
   */
  function fableComparisonDiffHtml(seg) {
    const before = seg.fableMeaning.before;
    const after = seg.is || '';
    const hit = fableComparisonCache.get(seg.segmentId);
    if (hit && hit.before === before && hit.after === after) return hit.html;
    const html = window.wordDiffLib.comparisonHtml(before, after);
    fableComparisonCache.set(seg.segmentId, { before, after, html });
    return html;
  }

  /**
   * Opens or closes a row's read-only comparison. The research event is sent ONCE per opening, never on a
   * re-render and never twice for a double click; a failed send is silent (research capture, not a gate).
   * @param {string} segmentId
   */
  function toggleFableComparison(segmentId) {
    if (fableComparisonPosting.has(segmentId)) return;
    const row = document.getElementById('row-' + cssId(segmentId));
    const panel = row && row.querySelector('[data-fable-comparison]');
    const button = row && row.querySelector('.fable-flag-btn');
    if (!panel) return;
    if (fableComparisonOpen.has(segmentId)) {
      fableComparisonOpen.delete(segmentId);
      panel.hidden = true;
      if (button) button.setAttribute('aria-expanded', 'false');
      return;
    }
    const seg = moduleData && moduleData.segments.find((s) => s.segmentId === segmentId);
    if (!seg || !seg.fableMeaning) return;
    const diff = panel.querySelector('.fable-comparison-diff');
    if (diff) diff.innerHTML = fableComparisonDiffHtml(seg);
    fableComparisonOpen.add(segmentId);
    panel.hidden = false;
    if (button) button.setAttribute('aria-expanded', 'true');
    // §C307 A1: the comparison is reading, so it opens; its event is a write the server refuses from a reader who may
    // not write here (requireBookAccess), so it is not sent.
    if (!unitMayWrite) return;
    fableComparisonPosting.add(segmentId);
    fetch(
      `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/fable-comparison-opened`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // A flag sits on the first copy of a repeated id only (Task 6b), so the occurrence is 0.
        body: JSON.stringify({ segmentId, occurrence: 0 }),
      }
    )
      .catch(() => {})
      .finally(() => fableComparisonPosting.delete(segmentId));
  }
  window.toggleFableComparison = toggleFableComparison;

  // ================================================================
  // WORD-LEVEL INLINE DIFF
  // ================================================================

  /**
   * Tokenize text for diffing. Treats [[MATH:N]] placeholders as single
   * tokens and splits on whitespace boundaries.
   */
  function tokenizeForDiff(text) {
    if (!text) return [];
    const tokens = [];
    const re = /(\[\[MATH:\d+\]\]|\S+|\s+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      tokens.push(m[1]);
    }
    return tokens;
  }

  /**
   * LCS-based word diff. Returns array of {type, text} operations.
   * type: 'equal' | 'delete' | 'insert'
   */
  function computeWordDiff(oldText, newText) {
    const oldTokens = tokenizeForDiff(oldText);
    const newTokens = tokenizeForDiff(newText);

    // Build LCS table
    const m = oldTokens.length;
    const n = newTokens.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (oldTokens[i - 1] === newTokens[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    // Backtrack to produce diff ops
    const ops = [];
    let i = m,
      j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && oldTokens[i - 1] === newTokens[j - 1]) {
        ops.push({ type: 'equal', text: oldTokens[i - 1] });
        i--;
        j--;
      } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
        ops.push({ type: 'insert', text: newTokens[j - 1] });
        j--;
      } else {
        ops.push({ type: 'delete', text: oldTokens[i - 1] });
        i--;
      }
    }
    ops.reverse();
    return ops;
  }

  /**
   * Render word-level inline diff as HTML with <del> and <ins> tags.
   */
  function renderInlineDiff(oldText, newText) {
    const ops = computeWordDiff(oldText, newText);
    return ops
      .map((op) => {
        const escaped = highlightMath(escapeHtml(op.text));
        switch (op.type) {
          case 'delete':
            return `<del class="diff-del">${escaped}</del>`;
          case 'insert':
            return `<ins class="diff-ins">${escaped}</ins>`;
          default:
            return escaped;
        }
      })
      .join('');
  }

  function statusLabel(status) {
    return UI.editStatus[status] || status;
  }

  function categoryLabel(cat) {
    return UI.editCategory[cat] || cat;
  }

  /** The choices of an open row's category list, each with its explanation in the text: a tooltip on one is not shown. */
  function categoryOptionsHtml(selected) {
    const { none, hints } = UI.editCategoryChoice;
    const options = Object.entries(hints).map(
      ([value, hint]) =>
        `<option value="${value}"${value === selected ? ' selected' : ''}>${categoryLabel(value)} — ${hint}</option>`
    );
    return `<option value="">${none}</option>${options.join('')}`;
  }

  // ================================================================
  // PIPELINE CONTROLS
  // ================================================================

  let pipelinePollingTimer = null;
  // The "Vista + Birta" job poll (pollApplyRenderJob); leaveModule stops it (§C153).
  let applyRenderTimer = null;

  function showPipelinePanel() {
    const role = getEffectiveRole();
    // IR-09: not for a role the server's pipeline guard refuses on this book (the unit's answer names them). Read
    // null-safely: the roleVisibilityChanged listener can run after Back, when moduleData is null.
    // §C307 A1: nor where the reader may not write, which the server refuses here too.
    const refused = (moduleData && moduleData.pipelineRefusedFor) || [];
    const shown =
      unitMayWrite && ['head-editor', 'admin'].includes(role) && !refused.includes(role);
    const panel = document.getElementById('pipeline-panel');
    panel.style.display = shown ? 'block' : 'none';
  }

  document.getElementById('btn-inject').addEventListener('click', () => {
    runPipelineAction('inject');
  });

  document.getElementById('btn-render').addEventListener('click', () => {
    runPipelineAction('render');
  });

  document.getElementById('btn-pipeline').addEventListener('click', () => {
    runPipelineAction('run');
  });

  async function runPipelineAction(action) {
    const track = document.getElementById('pipeline-track').value;
    const badge = document.getElementById('pipeline-badge');
    const output = document.getElementById('pipeline-output');
    // The unit this run is started from (§C153). Leaving it resets the panel and stops a poll already running, but an
    // answer still on its way would start a poll or paint the panel after that: every answer below compares first.
    const unit = openUnit();
    // One body for the request and its confirmed retry (§C153): the retry asks for exactly what was confirmed. The
    // check before the dialog already keeps a unit left from being asked; this holds even if that check is loosened.
    const requestBody = {
      book: currentBook,
      chapter: currentChapter,
      moduleId: currentModuleId !== 'all' ? currentModuleId : undefined,
      track,
    };

    showPipelineRunning(action);

    try {
      const data = await fetchJson(`/api/pipeline/${action}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      if (openUnit() !== unit) return; // the unit was left while the request was out
      showPipelineRunning(action); // the editor may have left and come back: leaving reset the panel
      // Start polling for job status
      pollJobStatus(data.jobId);
    } catch (err) {
      // Before the dialog: a unit left is asked nothing and sent no retry. The dialog blocks, so the unit cannot change
      // between here and the retry's request, which reuses requestBody.
      if (openUnit() !== unit) return;
      if (err.data && err.data.requiresConfirmation) {
        if (askConfirm('other', err.data.warning || err.message)) {
          try {
            const data = await fetchJson(`/api/pipeline/${action}`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...requestBody, confirmed: true }),
            });
            if (openUnit() !== unit) return;
            showPipelineRunning(action);
            pollJobStatus(data.jobId);
            return;
          } catch (retryErr) {
            if (openUnit() !== unit) return;
            err = retryErr;
          }
        } else {
          // User declined the confirmation dialog — this is not a failure,
          // just a cancelled action. Reset to a neutral idle state instead
          // of falling through to the red failure badge/'Error:' line below.
          badge.style.display = 'none';
          badge.className = 'pipeline-status-badge';
          badge.textContent = '';
          output.classList.remove('active');
          output.textContent = UI.pipeline.cancelled;
          setPipelineButtonsDisabled(false);
          return;
        }
      }
      showPipelineRunning(action); // the editor may have gone back to its unit, and leaving hid the panel
      badge.textContent = UI.common.error;
      badge.className = 'pipeline-status-badge failed';
      output.textContent += `Error: ${err.message}\n`;
      setPipelineButtonsDisabled(false);
    }
  }

  // The pipeline panel showing a run: its badge, its output and its buttons disabled. Called when a run starts and
  // again when its start is answered (§C153): leaving a unit resets the panel, so an answer landing after the editor
  // has gone back to its unit would otherwise poll unseen, with the buttons enabled. On a unit never left it paints
  // what is already there.
  function showPipelineRunning(action) {
    const badge = document.getElementById('pipeline-badge');
    const output = document.getElementById('pipeline-output');
    setPipelineButtonsDisabled(true);
    badge.textContent = UI.pipeline.running;
    badge.className = 'pipeline-status-badge running';
    badge.style.display = 'inline-block';
    output.textContent = UI.pipeline.starting(action);
    output.classList.add('active');
  }

  function pollJobStatus(jobId) {
    clearInterval(pipelinePollingTimer);
    let pollAttempts = 0;
    const MAX_POLL_ATTEMPTS = 40; // ~60 seconds at 1.5s interval

    const timer = setInterval(async () => {
      pollAttempts++;
      try {
        const { job } = await fetchJson(`/api/pipeline/jobs/${jobId}`, {
          credentials: 'include',
        });
        if (timer !== pipelinePollingTimer) return; // the unit was left while this tick was in flight
        pollAttempts = 0; // Reset on success

        const badge = document.getElementById('pipeline-badge');
        const output = document.getElementById('pipeline-output');

        // Update output
        output.textContent = job.output.join('\n');
        output.scrollTop = output.scrollHeight;

        if (job.status === 'completed') {
          clearInterval(pipelinePollingTimer);
          badge.textContent = UI.pipeline.completed;
          badge.className = 'pipeline-status-badge completed';
          setPipelineButtonsDisabled(false);
        } else if (job.status === 'failed') {
          clearInterval(pipelinePollingTimer);
          badge.textContent = UI.pipeline.failed;
          badge.className = 'pipeline-status-badge failed';
          output.textContent = failedJobText(job);
          setPipelineButtonsDisabled(false);
        } else {
          badge.textContent = job.phase ? UI.pipeline.runningPhase(job.phase) : UI.pipeline.running;
        }
      } catch {
        if (timer !== pipelinePollingTimer) return;
        if (pollAttempts >= MAX_POLL_ATTEMPTS) {
          clearInterval(pipelinePollingTimer);
          const badge = document.getElementById('pipeline-badge');
          badge.textContent = UI.pipeline.connectionLost;
          badge.className = 'pipeline-status-badge failed';
          document.getElementById('pipeline-output').textContent +=
            UI.pipeline.connectionLostDetail;
          setPipelineButtonsDisabled(false);
        }
      }
    }, 1500);
    pipelinePollingTimer = timer;
  }

  // Leaving the unit stops its pipeline poll (§C153). A tick already in flight finds its timer is no longer the live
  // one and paints nothing: an answer on its way used to write its job's output, badge and buttons into the next unit's
  // panel.
  function stopPipelinePoll() {
    clearInterval(pipelinePollingTimer);
    pipelinePollingTimer = null;
  }

  // ...and returns the panel to its page-load state (§C153). Opening another unit happens in-page and nothing else
  // resets the panel, so a run left mid-way kept the next unit's panel "running", its buttons disabled until a reload.
  // A run whose poll was already running when the editor left is not shown again on returning to its unit, the same as
  // after a page reload. One whose start is answered after the return is: runPipelineAction calls showPipelineRunning.
  function resetPipelinePanel() {
    const badge = document.getElementById('pipeline-badge');
    badge.style.display = 'none';
    badge.className = 'pipeline-status-badge';
    badge.textContent = '';
    const output = document.getElementById('pipeline-output');
    output.classList.remove('active');
    output.textContent = '';
    setPipelineButtonsDisabled(false);
  }

  /**
   * A failed job's whole output followed by its error, as the pipeline panel prints it. "Vista + Birta" shows the
   * same text through its "show output" control (§C153, P7), so the two cannot drift apart.
   */
  function failedJobText(job) {
    return `${(job.output || []).join('\n')}\nError: ${job.error || 'Unknown error'}`;
  }

  function setPipelineButtonsDisabled(disabled) {
    document.getElementById('btn-inject').disabled = disabled;
    document.getElementById('btn-render').disabled = disabled;
    document.getElementById('btn-pipeline').disabled = disabled;
  }

  // ================================================================
  // PREVIEW (render translated CNXML to HTML in-process)
  // ================================================================

  function showPreviewPanel() {
    const panel = document.getElementById('preview-panel');
    if (panel) panel.style.display = 'block';
  }

  /**
   * §C307 A6 (c): a failed preview shows this one short line, never the English the server or the browser wrote (it
   * can hold a server path). Only the preview's own 404 carries a line written for the editor. A guard's 401 or 403
   * and the app's own 500 (middleware/errorHandler.js) carry English, and the preview's own 500 says this line.
   */
  const PREVIEW_FAILED = 'Ekki tókst að sýna forskoðun.';
  /** A failure the preview's answer explains; its message is the line to show. */
  class PreviewFailure extends Error {}

  document.getElementById('btn-preview').addEventListener('click', async function () {
    const badge = document.getElementById('preview-badge');
    const track = document.getElementById('preview-track').value;
    const btn = this;

    btn.disabled = true;
    badge.style.display = '';
    badge.textContent = 'Hle\u00f0ur...';
    badge.className = 'pipeline-status-badge';

    try {
      const url = `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/preview?track=${track}`;
      const res = await fetch(url, { credentials: 'include' });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const own = res.status === 404 && typeof err.message === 'string';
        throw new PreviewFailure(own && err.message ? err.message : PREVIEW_FAILED);
      }

      const html = await res.text();

      // Open preview in a new window
      const win = window.open('', 'preview-' + currentModuleId, 'width=900,height=700');
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.document.title = 'Forskoðun: ' + currentModuleId;

      badge.textContent = 'Opna\u00f0';
      badge.className = 'pipeline-status-badge';
      setTimeout(() => {
        badge.style.display = 'none';
      }, 2000);
    } catch (err) {
      // Only a failure thrown above carries an editor's line; anything else (no answer, a blocked window) is the
      // browser's English.
      badge.textContent = err instanceof PreviewFailure ? err.message : PREVIEW_FAILED;
      badge.className = 'pipeline-status-badge failed';
    }

    btn.disabled = false;
  });

  // ================================================================
  // APPLY CONTROLS (Write approved edits to files)
  // ================================================================

  function showApplyPanel() {
    const role = getEffectiveRole();
    // IR-09: the faithful-write hold refuses every role, admins included. On a held book an admin still sees the
    // panel, which shows the hold's text, and no other role does. Null-safe, as showPipelinePanel.
    // §C307 A1: nor where the reader may not write. The version history, whose restore the server refuses there too,
    // opens from this panel and goes with it.
    const applyHeld = (moduleData && moduleData.applyHeld) || null;
    const shown =
      unitMayWrite && ['head-editor', 'admin'].includes(role) && !(applyHeld && role !== 'admin');
    const panel = document.getElementById('apply-panel');
    panel.style.display = shown ? 'block' : 'none';
    if (shown) {
      loadApplyStatus();
    }
  }

  // Re-render panels when admin changes role preview
  window.addEventListener('roleVisibilityChanged', function () {
    if (currentModuleId) {
      showPipelinePanel();
      showApplyPanel();
      showReviewSummary();
      showManageMenu();
    }
    // layout.js also sends this event when nothing changed, and an open unit's figures are then left alone.
    if (openUnit() && getEffectiveRole() !== figuresRole) {
      loadFigures(currentModuleId, { preserve: true });
    }
  });

  async function loadApplyStatus() {
    // Nothing is fetched for a panel nobody sees (schedulePanelRefresh and the apply runs call this too).
    if (document.getElementById('apply-panel').style.display === 'none') return;
    const statusEl = document.getElementById('apply-status');
    const btnApply = document.getElementById('btn-apply');
    const btnApplyRender = document.getElementById('btn-apply-render');
    const badge = document.getElementById('apply-badge');

    // A held book's text is known from the unit's answer, so the panel starts with it rather than "loading".
    statusEl.textContent = (moduleData && moduleData.applyHeld) || UI.apply.loading;
    btnApply.disabled = true;
    btnApplyRender.disabled = true;
    badge.style.display = 'none';
    resetApplyOutput();

    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/apply-status`,
        { credentials: 'include' }
      );

      const {
        held,
        unapplied_count,
        unapplied_acceptances,
        total_approved,
        can_rebuild,
        applied_acceptances,
      } = data;
      if (held) {
        // §C203: the server refuses to write this book's faithful files; say why, and leave
        // both buttons disabled (they were disabled above, before the fetch).
        statusEl.textContent = held;
        return;
      }
      const totalUnapplied = (unapplied_count || 0) + (unapplied_acceptances || 0);

      if (totalUnapplied > 0) {
        statusEl.textContent =
          unapplied_acceptances > 0
            ? UI.apply.unappliedCombined(unapplied_count || 0, unapplied_acceptances)
            : UI.apply.unapplied(unapplied_count);
        btnApply.disabled = false;
        btnApplyRender.disabled = false;
      } else if (can_rebuild) {
        // Edits are marked applied but the faithful file is gone — offer a
        // rebuild (the apply endpoint self-heals by re-applying).
        statusEl.textContent = 'Skrá vantar — hægt að endurbyggja úr samþykktum breytingum';
        btnApply.disabled = false;
        btnApplyRender.disabled = false;
      } else if (total_approved > 0) {
        statusEl.textContent = UI.apply.allApplied(total_approved);
      } else if (applied_acceptances > 0) {
        // item 20b final-review F2: an accept-only publish has
        // total_approved === 0 but applied_acceptances > 0 — without this
        // branch it fell through to noApproved ("Engar samþykktar
        // breytingar"), which is wrong for a module that was just published.
        statusEl.textContent = UI.apply.acceptancesApplied(applied_acceptances);
      } else {
        statusEl.textContent = UI.apply.noApproved;
      }
      // A "Vista + Birta" run keeps both buttons disabled until it ends (§C153). Its start can be answered while a unit
      // opened again is still waiting for this status, and this answer would enable them in the middle of the run.
      if (applyRenderTimer !== null) {
        btnApply.disabled = true;
        btnApplyRender.disabled = true;
      }
    } catch (err) {
      statusEl.textContent = UI.apply.errorLoading;
      console.error('Apply status error:', err);
    }
  }

  async function applyEdits() {
    const pressedAt = performance.now(); // E2: when the editor asked (htmlUtils.js)
    const badge = document.getElementById('apply-badge');
    const btnApply = document.getElementById('btn-apply');
    const btnApplyRender = document.getElementById('btn-apply-render');

    btnApply.disabled = true;
    btnApplyRender.disabled = true;
    badge.style.display = 'inline-block';
    badge.textContent = UI.apply.saving;
    badge.className = 'pipeline-status-badge running';
    resetApplyOutput();
    // The unit this save is sent from (§C153): an answer landing after the editor has opened another unit would alert
    // over it and enable its buttons, or reload its apply status.
    const unit = openUnit();

    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/apply`,
        { method: 'POST', credentials: 'include', pressedAt }
      );
      if (openUnit() !== unit) return; // the unit was left while the request was out
      badge.textContent = UI.apply.saved(data.appliedCount, data.acceptedCount);
      badge.className = 'pipeline-status-badge success';
      // Refresh status
      loadApplyStatus();
    } catch (err) {
      if (openUnit() !== unit) return;
      badge.textContent = UI.pipeline.failed;
      badge.className = 'pipeline-status-badge failed';
      // M3: not for a 401, whose move to sign-in has already started (htmlUtils.js); an alert could only race it.
      if (err.status !== 401) showError(UI.common.errorSaving + err.message);
      btnApply.disabled = false;
      btnApplyRender.disabled = false;
    }
  }

  async function applyAndRender() {
    const pressedAt = performance.now(); // E2: when the editor asked (htmlUtils.js)
    const badge = document.getElementById('apply-badge');
    const btnApply = document.getElementById('btn-apply');
    const btnApplyRender = document.getElementById('btn-apply-render');

    showApplyRenderRunning();
    // The unit this run is started from (§C153): leaving it stops a poll already running, and an answer still on its
    // way would otherwise start one, or alert and enable buttons, on the unit opened next.
    const unit = openUnit();

    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/apply-and-render`,
        { method: 'POST', credentials: 'include', pressedAt }
      );
      if (openUnit() !== unit) return; // the unit was left while the request was out
      showApplyRenderRunning(); // the editor may have left and come back: opening it again hid the badge

      badge.textContent = UI.apply.saveAndRenderProgress(
        data.applied.appliedCount,
        data.applied.acceptedCount
      );

      // Poll the pipeline job
      if (data.jobId) {
        pollApplyRenderJob(data.jobId);
      } else {
        badge.textContent = UI.apply.saveNoRender;
        badge.className = 'pipeline-status-badge success';
        loadApplyStatus();
      }
    } catch (err) {
      if (openUnit() !== unit) return;
      badge.textContent = UI.pipeline.failed;
      badge.className = 'pipeline-status-badge failed';
      // E4 (M3): not for a 401, whose move to sign-in has already started (htmlUtils.js); an alert could only race it.
      if (err.status !== 401) showError(UI.common.errorPrefix + err.message);
      btnApply.disabled = false;
      btnApplyRender.disabled = false;
    }
  }

  // "Vista + Birta" showing a run: its badge, both buttons disabled and no earlier run's output. Called when a run starts
  // and again when its start is answered, as showPipelineRunning is (§C153): opening a unit again hides the badge.
  function showApplyRenderRunning() {
    const badge = document.getElementById('apply-badge');
    document.getElementById('btn-apply').disabled = true;
    document.getElementById('btn-apply-render').disabled = true;
    badge.style.display = 'inline-block';
    badge.textContent = UI.apply.saveAndRender;
    badge.className = 'pipeline-status-badge running';
    resetApplyOutput();
  }

  // Leaving the unit stops its "Vista + Birta" poll (§C153). Opening another unit happens in-page, and a poll left
  // running painted its run's result on that unit's apply panel: the run's output behind the control, and that unit's
  // buttons enabled. A tick already in flight finds its timer is no longer the live one and paints nothing.
  function stopApplyRenderPoll() {
    clearInterval(applyRenderTimer);
    applyRenderTimer = null;
  }

  function pollApplyRenderJob(jobId) {
    const badge = document.getElementById('apply-badge');
    let pollAttempts = 0;
    const MAX_POLL_ATTEMPTS = 40; // ~60 seconds at 1.5s interval

    // At most one poll: a timer that is not the live one returns before it paints, so it would never stop itself.
    stopApplyRenderPoll();
    const timer = setInterval(async () => {
      pollAttempts++;
      try {
        const { job } = await fetchJson(`/api/pipeline/jobs/${jobId}`, {
          credentials: 'include',
        });
        if (timer !== applyRenderTimer) return; // the unit was left while this tick was in flight
        pollAttempts = 0; // Reset on success

        if (job.status === 'completed') {
          stopApplyRenderPoll(); // the run has ended: no poll is live
          badge.textContent = UI.apply.saveAndRenderDone;
          badge.className = 'pipeline-status-badge success';
          loadApplyStatus();
        } else if (job.status === 'failed') {
          stopApplyRenderPoll();
          // Name the phase that actually failed (inject vs render) and surface
          // the real error — the generic "render failed" badge sent past
          // debugging down the wrong path.
          badge.textContent = UI.apply.phaseFailed(job.phase);
          badge.className = 'pipeline-status-badge failed';
          const detail = [job.error]
            .concat((job.output || []).slice(-6))
            .filter(Boolean)
            .join('\n');
          if (detail) {
            badge.title = detail;
            console.error(
              '[apply-and-render] ' + (job.phase || 'pipeline') + ' failed:\n' + detail
            );
          }
          // The title holds only the tail, and only on hover: a thrown FAILED's reason sits above a stack trace and
          // the summary lines (§C153, P7).
          offerApplyOutput(job);
          document.getElementById('btn-apply').disabled = false;
          document.getElementById('btn-apply-render').disabled = false;
        } else {
          badge.textContent = job.phase ? UI.apply.renderPhase(job.phase) : UI.apply.renderRunning;
        }
      } catch {
        if (timer !== applyRenderTimer) return;
        if (pollAttempts >= MAX_POLL_ATTEMPTS) {
          stopApplyRenderPoll();
          badge.textContent = UI.pipeline.connectionLost;
          badge.className = 'pipeline-status-badge failed';
          document.getElementById('btn-apply').disabled = false;
          document.getElementById('btn-apply-render').disabled = false;
        }
      }
    }, 1500);
    applyRenderTimer = timer;
  }

  // §C153 (P7, [USER] 2026-12-06): a failed "Vista + Birta" offers its job's whole output through a visible control
  // beside the badge, the text the pipeline panel prints. Hidden until a run fails; cleared when the badge is.
  function resetApplyOutput() {
    const btn = document.getElementById('btn-apply-output');
    const box = document.getElementById('apply-output');
    btn.style.display = 'none';
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = UI.apply.showOutput;
    box.classList.remove('active');
    box.textContent = '';
  }

  function offerApplyOutput(job) {
    resetApplyOutput();
    document.getElementById('apply-output').textContent = failedJobText(job);
    document.getElementById('btn-apply-output').style.display = '';
  }

  document.getElementById('btn-apply-output').addEventListener('click', () => {
    const btn = document.getElementById('btn-apply-output');
    const box = document.getElementById('apply-output');
    const open = !box.classList.contains('active');
    box.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? UI.apply.hideOutput : UI.apply.showOutput;
  });

  document.getElementById('btn-apply').addEventListener('click', applyEdits);
  document.getElementById('btn-apply-render').addEventListener('click', applyAndRender);

  // ================================================================
  // VERSION HISTORY (revert a module to a previous snapshot)
  // ================================================================

  /** Format a SQLite UTC datetime ("YYYY-MM-DD HH:MM:SS") for display. */
  function vhFormatDate(raw) {
    if (!raw) return '';
    const d = new Date(raw.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? raw : d.toLocaleString('is-IS');
  }

  function closeVersionHistory() {
    document.getElementById('vh-overlay').classList.remove('active');
  }

  async function openVersionHistory() {
    const overlay = document.getElementById('vh-overlay');
    const list = document.getElementById('vh-list');
    list.innerHTML = '<div class="vh-empty">Hleður…</div>';
    overlay.classList.add('active');

    try {
      const data = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/versions`,
        { credentials: 'include' }
      );
      const versions = data.versions || [];
      if (versions.length === 0) {
        list.innerHTML =
          '<div class="vh-empty">Engar eldri útgáfur. Útgáfur verða til þegar samþykktar breytingar eru vistaðar í skrár.</div>';
        return;
      }

      const newest = versions[0].version;
      list.innerHTML = versions
        .map((v) => {
          const who = v.applied_by ? escapeHtml(v.applied_by) : '—';
          const when = escapeHtml(vhFormatDate(v.applied_at));
          const latest = v.version === newest ? ' · nýjasta' : '';
          return (
            '<div class="vh-row">' +
            '<div class="vh-meta">' +
            '<div><span class="vh-sub">' +
            who +
            ' · ' +
            when +
            '</span></div>' +
            '<div><span class="vh-ver">Útgáfa ' +
            v.version +
            '</span> <span class="vh-sub">(' +
            v.segments +
            ' einingar' +
            latest +
            ')</span></div>' +
            '</div>' +
            '<button class="btn btn-secondary btn-sm vh-restore" data-version="' +
            v.version +
            '">Færa í þessa útgáfu</button>' +
            '</div>'
          );
        })
        .join('');

      list.querySelectorAll('.vh-restore').forEach((btn) => {
        btn.addEventListener('click', () =>
          restoreToVersion(parseInt(btn.getAttribute('data-version'), 10))
        );
      });
    } catch (err) {
      list.innerHTML =
        '<div class="vh-empty">Villa við að sækja sögu: ' + escapeHtml(err.message) + '</div>';
    }
  }

  async function restoreToVersion(version) {
    const ok = askConfirm(
      'other',
      'Færa þessa einingu aftur í útgáfu ' +
        version +
        '?\n\nNúverandi efni er fyrst vistað sem ný útgáfa, svo þetta er afturkræft.'
    );
    if (!ok) return;
    const unit = openUnit();

    try {
      const result = await fetchJson(
        `${API_BASE}/${currentBook}/${currentChapter}/${currentModuleId}/restore/${version}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        }
      );
      closeVersionHistory();
      if (saveRetry && saveRetry.showToast) {
        saveRetry.showToast(
          'Fært í útgáfu ' +
            version +
            ' (núverandi efni vistað sem útgáfa ' +
            result.snapshotVersion +
            ')',
          'success'
        );
      }
      if (openUnit() !== unit) return;
      await loadModule(currentModuleId, { force: true });
      loadApplyStatus();
    } catch (err) {
      showError(UI.common.errorPrefix + err.message);
    }
  }

  document.getElementById('btn-history').addEventListener('click', openVersionHistory);
  document.getElementById('vh-close').addEventListener('click', closeVersionHistory);
  document.getElementById('vh-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'vh-overlay') closeVersionHistory();
  });

  // ================================================================
  // TERM HIGHLIGHTING — highlightTermsInHtml lives in term-highlight.js
  // (dual-mode, tag-aware splice guard, unit-tested). Loaded as a global
  // before this file; called at the EN-render site above.
  // ================================================================

  // ================================================================
  // TERM POPUP
  // ================================================================

  const SUBJECT_NAMES = {
    chemistry: 'Efnafræði',
    biology: 'Líffræði',
    physics: 'Eðlisfræði',
    microbiology: 'Örverufræði',
    'organic-chemistry': 'Lífræn efnafræði',
    mathematics: 'Stærðfræði',
    general: 'Almennt',
  };

  function showTermPopup(headwordId, element) {
    closeTermPopup();
    const popup = document.getElementById('term-popup');

    // Find term info from termData
    let termInfo = null;
    if (termData) {
      for (const segId of Object.keys(termData)) {
        const match = termData[segId].matches?.find((m) => m.headwordId === headwordId);
        if (match) {
          termInfo = match;
          break;
        }
      }
    }

    if (!termInfo) {
      closeTermPopup();
      return;
    }

    document.getElementById('term-popup-en').textContent = termInfo.english;

    // Build translations HTML with subject badges
    const translations = termInfo.translations || [];
    const translationsHtml = translations
      .map((tr) => {
        const statusBadge =
          tr.status === 'approved'
            ? '<span class="edit-status approved">✓</span>'
            : '<span class="edit-status pending">…</span>';
        const subjectBadges = (tr.subjects || [])
          .map(
            (s) =>
              `<span class="term-subject-badge${tr.isFallback ? ' other' : ''}">${escapeHtml(SUBJECT_NAMES[s] || s)}</span>`
          )
          .join(' ');
        const primaryMark = tr.isPrimary ? ' ★' : '';
        return `
          <div class="term-popup-row" style="padding: 0.2rem 0;">
            <span class="term-popup-value" style="font-weight: ${tr.isPrimary ? '600' : '400'};">${escapeHtml(tr.icelandic)}${primaryMark}</span>
            ${statusBadge} ${subjectBadges}
          </div>`;
      })
      .join('');

    const fallbackNote = termInfo.isFallback
      ? `<div class="term-popup-fallback-note">${UI.termPopup.fallbackNote}</div>`
      : '';

    document.getElementById('term-popup-body').innerHTML = `
        ${fallbackNote}
        ${translationsHtml}
        <div style="margin-top: 0.5rem; padding-top: 0.4rem; border-top: 1px solid var(--border);">
          <a href="/terminology" target="_blank" style="font-size: var(--text-xs); color: var(--accent);">
            ${UI.termLookup.openGlossary}
          </a>
        </div>
      `;

    // Position near the clicked element
    const rect = element.getBoundingClientRect();
    popup.style.top = rect.bottom + window.scrollY + 4 + 'px';
    popup.style.left = Math.min(rect.left + window.scrollX, window.innerWidth - 380) + 'px';
    popup.classList.add('active');

    // Close on outside click
    setTimeout(() => {
      document.addEventListener('click', closeTermPopupOnOutside);
    }, 0);
  }

  function closeTermPopup() {
    document.getElementById('term-popup').classList.remove('active');
    document.removeEventListener('click', closeTermPopupOnOutside);
  }

  function closeTermPopupOnOutside(e) {
    const popup = document.getElementById('term-popup');
    if (!popup.contains(e.target) && !e.target.classList.contains('term-highlight')) {
      closeTermPopup();
    }
  }

  // ================================================================
  // TERM LOOKUP
  // ================================================================
  /**
   * The lookup box's rows for what GET /terminology/lookup returns (register §C237): the book's glossary
   * answer for each headword. A winner is one row, marked, with its source badge and the winner
   * concept's other terms after it ("einnig"). A tie is one row per tied answer, unmarked: the book's
   * own domain offers them equally and the resolver picks none, as in the term panel.
   *
   * ⚠️ The term rides in `data-term`, never in an inline handler. `escapeHtml` is the right escaping
   * for an attribute value, but inside an inline `onclick="…('…')"` the browser decodes `&#x27;` back to `'`
   * before the script parser runs, so a stored term with a quote could break out of the string.
   * `termLookupClick` reads the attribute instead.
   */
  function termLookupItemsHtml(terms) {
    const badge = (domain) =>
      domain
        ? ` <span class="term-subject-badge">${escapeHtml(SUBJECT_NAMES[domain] || domain)}</span>`
        : '';
    const row = (english, icelandic, rest) => `
              <div class="term-lookup-item" data-term="${escapeHtml(icelandic)}">
                <span class="term-lookup-en">${escapeHtml(english)}</span>
                &#8594; <span class="term-lookup-is">${escapeHtml(icelandic)}</span>${rest}
              </div>`;
    return terms
      .map((t) => {
        if (!t.icelandic) {
          return (t.tied || []).map((x) => row(t.english, x.icelandic, badge(x.domain))).join('');
        }
        const alternatives = t.alternatives || [];
        const others =
          alternatives.length > 0
            ? `<span style="font-size: 0.75em; color: var(--text-muted);"> (einnig: ${alternatives
                .map((a) => escapeHtml(a))
                .join(', ')})</span>`
            : '';
        return row(t.english, t.icelandic, ` &#10003;${badge(t.domain)}${others}`);
      })
      .join('');
  }

  /** One delegated click for the lookup rows: insert the row's term (see termLookupItemsHtml). */
  function termLookupClick(event) {
    const row = event.target.closest('[data-term]');
    if (row) insertTermFromLookup(row.dataset.term);
  }

  const termLookupInput = document.getElementById('term-lookup');
  const termLookupResults = document.getElementById('term-lookup-results');
  termLookupResults.addEventListener('click', termLookupClick);

  termLookupInput.addEventListener('input', () => {
    clearTimeout(termLookupTimer);
    const q = termLookupInput.value.trim();

    if (q.length < 2) {
      termLookupResults.classList.remove('active');
      return;
    }

    termLookupTimer = setTimeout(async () => {
      try {
        const data = await fetchJson(
          `${API_BASE}/terminology/lookup?q=${encodeURIComponent(q)}&bookSlug=${encodeURIComponent(currentBook || '')}`,
          {
            credentials: 'include',
          }
        );

        if (!data.terms || data.terms.length === 0) {
          termLookupResults.innerHTML =
            '<div class="term-lookup-item" style="color: var(--text-muted);">' +
            UI.termLookup.noResults +
            '</div>';
        } else {
          termLookupResults.innerHTML = termLookupItemsHtml(data.terms);
        }
        termLookupResults.classList.add('active');
      } catch {
        termLookupResults.classList.remove('active');
      }
    }, 300);
  });

  let termBlurTimeout = null;
  termLookupInput.addEventListener('blur', () => {
    // Delay to allow click on results
    clearTimeout(termBlurTimeout);
    termBlurTimeout = setTimeout(() => termLookupResults.classList.remove('active'), 200);
  });
  termLookupInput.addEventListener('focusin', () => {
    clearTimeout(termBlurTimeout);
  });

  function insertTermFromLookup(icelandicTerm) {
    // Insert into the last-focused edit textarea (clicking lookup moves focus away: at the click the lookup's own
    // field has it). Design two, IR-17: only while that box's pane is open. A closed pane keeps its box in the page,
    // and a term put there was a change nobody could see; with no open box the term is copied instead.
    const ta = lastFocusedTextarea;
    if (
      ta &&
      ta.id?.startsWith('textarea-') &&
      document.body.contains(ta) &&
      ta.closest('.edit-panel.active')
    ) {
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      // G1.16 ([USER] 2026-11-08): the plain word. The `__term__` wrapper this used to add was probed
      // and does not survive inject and render: in a segment carrying any new-format marker readers get
      // the underscores, and in one without, a <dfn class="term"> key term the editor never asked for
      // (cnxml-inject.js converts `__x__` only when hasApiMarkers is false). Disabled until it survives.
      const insertion = icelandicTerm;
      if (ta._segmentId) {
        addAssist(
          ta._segmentId,
          segmentSaveState.assistItem('term-insert', 'termbase', Date.now(), {
            term: icelandicTerm,
          })
        );
      }
      // IR-17: one Ctrl+Z takes the term out again. The item stays in the record (the protocol, P7).
      replaceStretch(ta, start, end, insertion);
      if (ta._segmentId) refreshBackdrop(ta._segmentId);
      termLookupInput.value = '';
      termLookupResults.classList.remove('active');
      termLookupInput.placeholder = UI.termLookup.inserted;
      setTimeout(() => {
        termLookupInput.placeholder = UI.termLookup.placeholder;
      }, 1500);
      ta.focus();
      return;
    }

    // Fallback: copy to clipboard
    navigator.clipboard
      .writeText(icelandicTerm)
      .then(() => {
        termLookupInput.value = '';
        termLookupResults.classList.remove('active');
        termLookupInput.placeholder = UI.termLookup.copied;
        setTimeout(() => {
          termLookupInput.placeholder = UI.termLookup.placeholder;
        }, 1500);
      })
      .catch(() => {
        termLookupResults.classList.remove('active');
      });
  }

  // ================================================================
  // FORMATTING TOOLBAR
  // ================================================================

  /**
   * Design two, IR-17: put `text` in place of the box's characters from `start` to `end` with the browser's own insert
   * command, so one Ctrl+Z takes it out again (setting `value` empties the box's undo). When the box does not then hold
   * exactly what it should (a browser without the command, or one that did something else), the value is set as before
   * and the input event the command would have sent is sent. The caret ends after the text. For a stretch only: "Nota
   * þessa þýðingu", a restored draft and "Endurstilla" still set the whole value, because hand effort is measured from
   * that text (P4), and so they stay out of Ctrl+Z's reach.
   * @param {HTMLTextAreaElement} ta
   * @param {number} start
   * @param {number} end
   * @param {string} text
   * @returns {boolean} whether the browser's command did it
   */
  function replaceStretch(ta, start, end, text) {
    const expected = ta.value.slice(0, start) + text + ta.value.slice(end);
    if (document.activeElement !== ta) ta.focus();
    ta.setSelectionRange(start, end);
    let done = false;
    try {
      done = document.execCommand('insertText', false, text) === true && ta.value === expected;
    } catch {
      done = false;
    }
    if (!done) {
      ta.value = expected;
      ta.selectionStart = ta.selectionEnd = start + text.length;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return done;
  }

  /**
   * Wrap the current selection in a textarea with prefix/suffix markers.
   * If no selection, inserts both markers and places cursor between them.
   * Fires an input event so live preview and dirty tracking update.
   */
  /**
   * Wrap the selection in a kind of formatting ('bold', 'italic', 'term', 'underline', 'sub', 'sup').
   * §C248: the pair is the dialect the segment already uses (markerIntegrity.wrapFor): bracket markup, unless
   * the segment holds legacy markup and no new-format marker, because inject converts legacy markup only in
   * such a segment and leaves it raw elsewhere. The selection's edge spaces stay outside the pair, so the
   * toolbar never writes `[[b: word]]` (the save gate refuses an added space after the colon).
   */
  function wrapSelection(textareaId, kind, source = 'toolbar') {
    const ta = document.getElementById(textareaId);
    if (!ta) return;
    ta.focus();

    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const text = ta.value;

    // IR-17 (design two, row 9): a second press of the same button takes its code off again, through the same
    // undoable insert. Nothing is recorded for it: the first press's item stays, as it does after Ctrl+Z.
    const off = markerIntegrity.unwrapFor(kind, text, start, end);
    if (off) {
      replaceStretch(ta, off.from, off.to, off.insert);
      ta.selectionStart = off.selStart;
      ta.selectionEnd = off.selEnd;
      refreshBackdrop(ta._segmentId);
      return;
    }

    const { open: prefix, close: suffix } = markerIntegrity.wrapFor(kind, text);
    const { lead, core, trail } = markerIntegrity.edgeSplit(text.slice(start, end));

    const before = text.slice(0, start) + lead;

    // IR-17: through the browser's insert command, so one Ctrl+Z takes the code off again. It sends the input event
    // that live preview and dirty tracking listen for.
    replaceStretch(ta, start, end, lead + prefix + core + suffix + trail);

    // Place cursor: around the wrapped text if there was a selection, between the markers if not
    if (core) {
      ta.selectionStart = before.length + prefix.length;
      ta.selectionEnd = before.length + prefix.length + core.length;
    } else {
      ta.selectionStart = ta.selectionEnd = before.length + prefix.length;
    }

    if (ta._segmentId) {
      addAssist(
        ta._segmentId,
        segmentSaveState.assistItem(
          'markup-wrap',
          source === 'keyboard' ? 'keyboard' : 'toolbar',
          Date.now(),
          { marker: prefix }
        )
      );
    }
    refreshBackdrop(ta._segmentId);
  }

  // ================================================================
  // KEYBOARD SHORTCUTS
  // ================================================================
  /** The open pane a key press is about: the one holding the focus, else the only open one, else none. */
  function paneForKey() {
    const el = document.activeElement;
    const own = el && typeof el.closest === 'function' ? el.closest('.edit-panel.active') : null;
    if (own) return own;
    const open = document.querySelectorAll('.edit-panel.active');
    return open.length === 1 ? open[0] : null;
  }

  document.addEventListener('keydown', (e) => {
    // Escape: revert unsaved changes in focused textarea, or close panel
    if (e.key === 'Escape') {
      // O5: Close term lookup results if visible
      const termResults = document.getElementById('term-lookup-results');
      if (termResults && termResults.classList.contains('active')) {
        termResults.classList.remove('active');
        return;
      }

      // IR-06: the term box closes next, before the pane behind it is touched
      const termPopup = document.getElementById('term-popup');
      if (termPopup && termPopup.classList.contains('active')) {
        closeTermPopup();
        return;
      }

      // IR-06: an open window (the version history, a dialog) is the key's to answer. Escape closes a dialog on
      // its own, so the row behind it is left alone and the default is not prevented.
      if (historyOverlayOpen() || document.querySelector('dialog[open]')) return;

      // §C307 B1: an open menu closes before the pane behind it is touched
      if (openTool) {
        closeTool({ refocus: true });
        return;
      }

      // §C307 B4: so does an open Meira in the pane the key is about
      if (setMoreOpen(paneForKey(), false, { refocus: true })) return;

      // If focused in an edit textarea, revert its content to last saved state
      const focused = document.activeElement;
      if (
        focused &&
        focused.tagName === 'TEXTAREA' &&
        focused.id?.startsWith('textarea-') &&
        focused._segmentId
      ) {
        const segId = focused._segmentId;
        // (a refused save's text waiting in the hold is unsaved text too, though its pane is not dirty)
        if (dirtyEdits.has(segId) || heldDrafts.has(segId)) {
          revertEdit(segId);
          e.preventDefault();
          return;
        }
      }

      // Otherwise close the pane the key was pressed in, or the only open one. Several panes can be open (a
      // re-render leaves a row with unsaved text alone), and the first in the page is not the one meant.
      const activePanel = paneForKey();
      if (activePanel) {
        const textarea = activePanel.querySelector('textarea');
        const segId = textarea?._segmentId;
        // If there are unsaved changes, confirm before discarding
        if (segId && (dirtyEdits.has(segId) || heldDrafts.has(segId))) {
          if (!askConfirm('other', UI.confirm.discardChanges)) return;
        }
        activePanel.classList.remove('active');
        const row = activePanel.closest('tr');
        if (row) row.classList.remove('editing');
        if (segId) {
          // Restore original text when closing
          if (moduleData) {
            const seg = moduleData.segments.find((s) => s.segmentId === segId);
            if (seg && textarea) {
              const latestEdit = moduleData.edits[segId]?.[0];
              textarea.value = baselineTextFor(seg, latestEdit);
            }
          }
          dirtyEdits.delete(segId);
          clearDirtyIndicator(segId);
          rebuildSkippedRow(segId); // as closeEditPanel (ED-03)
          clearPaneState(segId);
          refreshSuggestionView(segId); // as closeEditPanel: the pane's accepts are offered again (G1.23)
          updateSaveStatusBar();
          saveDraft(); // a discarded text leaves the draft now, not at the next tick (PR1 review C12)
        }
        pauseSuggestionButtons(); // the rows below moved up, by a key rather than a click (G1.23 guard)
        // IR-12: the row's Icelandic cell takes the focus, so Enter reopens the same row; nothing scrolls or moves.
        const cell = segId && document.getElementById('is-' + cssId(segId));
        if (cell) cell.focus({ preventScroll: true });
      }
    }

    // Ctrl+S to save the current segment (prevent browser save dialog)
    if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const focused = document.activeElement;
      if (
        focused &&
        focused.tagName === 'TEXTAREA' &&
        focused.id?.startsWith('textarea-') &&
        focused._segmentId
      ) {
        saveEdit(focused._segmentId);
      } else {
        // If not focused on a textarea: the pane holding the focus, or the only open one
        const activePanel = paneForKey();
        if (activePanel) {
          const textarea = activePanel.querySelector('textarea');
          if (textarea?._segmentId) {
            saveEdit(textarea._segmentId);
          }
        }
      }
    }

    // IR-04: a held Ctrl/Cmd+Shift+Enter confirms one row, not one after another.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey && e.repeat) {
      e.preventDefault();
      return;
    }

    // Nor while a dialog (the discussion window, opened modal) covers the table: the highlighted row is behind it,
    // out of sight, as under the version history in the block below. A block of its own, as the one above: the block
    // below is pinned as it stands.
    if (
      e.key === 'Enter' &&
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      document.querySelector('dialog[open]')
    ) {
      e.preventDefault();
      return;
    }

    // Ctrl/Cmd+Shift+Enter: accept-and-advance (Staðfesta, item 20b)
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault();
      // §C262 (ruled 2026-11-28): not while the version history covers the table. The row under the cursor is out
      // of sight there, and an acceptance is a recorded act.
      if (historyOverlayOpen()) return;
      acceptAtCursor();
      return;
    }

    // Ctrl+Enter in an edit box: save, then open the next unhandled row (G1.21, spec §10; saveAndOpenNext).
    // Outside one (s25): move the cursor to the next edit this reader may approve, approving nothing.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      const focused = document.activeElement;
      if (focused && focused.tagName === 'TEXTAREA' && focused.id.startsWith('textarea-')) {
        const panel = focused.closest('.edit-panel');
        if (panel) {
          const saveBtn = panel.querySelector('.btn-primary');
          // A blocked pane's Vista is disabled (setSaveBlocked, R4): the key does nothing there, as a click did.
          const row = panel.closest('tr');
          const segId = (row && row.getAttribute('data-segment-id')) || focused._segmentId;
          if (saveBtn && !saveBtn.disabled && segId) saveAndOpenNext(segId);
        }
      } else if (!focusOwnsKey(focused) && !historyOverlayOpen() && cursorToNextApprovable()) {
        // Only when it moved: otherwise the key does what it did before. A focused button or link owns it
        // (focusOwnsKey), and the open version history does too (historyOverlayOpen, §C262).
        e.preventDefault();
      }
    }

    // IR-12: a plain Enter opens the row whose text has the focus, or the highlighted row when the focus is the page.
    if (
      e.key === 'Enter' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      !e.repeat &&
      !e.isComposing &&
      !historyOverlayOpen() &&
      !document.querySelector('dialog[open]')
    ) {
      const focused = document.activeElement;
      const target = focusOwnsKey(focused) ? null : enterTargetRow(focused);
      if (target) {
        e.preventDefault();
        openEditPanel(target);
        pauseSuggestionButtons(); // a redraw by a key rather than a click (G1.23 guard)
        return;
      }
    }

    // Formatting shortcuts inside textareas
    if (
      (e.ctrlKey || e.metaKey) &&
      document.activeElement?.tagName === 'TEXTAREA' &&
      document.activeElement.id?.startsWith('textarea-')
    ) {
      const taId = document.activeElement.id;
      if (e.key === 'b') {
        e.preventDefault();
        wrapSelection(taId, 'bold', 'keyboard');
      } else if (e.key === 'i') {
        e.preventDefault();
        wrapSelection(taId, 'italic', 'keyboard');
      } else if (e.key === 't') {
        e.preventDefault();
        wrapSelection(taId, 'term', 'keyboard');
      }
    }
  });

  // ================================================================
  // WARN BEFORE LEAVING WITH UNSAVED EDITS
  // ================================================================
  window.addEventListener('beforeunload', function (e) {
    storeUnwritten(); // R2: a left unit's draft that storage refused, if it has room now
    if (dirtyEdits.size > 0 || heldDrafts.size > 0 || unwrittenDrafts.size > 0) {
      if (dirtyEdits.size > 0 || heldDrafts.size > 0) saveDraft(); // last-chance save to localStorage
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Save drafts on auth expiry (before 401 redirect)
  window.addEventListener('auth-expired', function () {
    storeUnwritten();
    // V1 (a): a save still on its way from the open unit, whose text was taken out of its pane meanwhile (Hætta við;
    // Endurstilla, or Escape in the box, which resets it). No box holds it, so the draft would not either. It is put
    // back in its pane as a kept text comes back (restoreDraft), with no code of its own: the pane is dirty again, so
    // every later write of the unit's draft carries it (this one, the timer's, leaving's), and the notice is that of a
    // save that did not go through. An editor who answers "stay" (E2) sees it there; a row not on screen holds it until
    // it is drawn. A pane still dirty holds newer typing and a text already held is kept: both are left as they are.
    let putBack = false;
    for (const s of savesOnTheirWay) {
      if (s.unit !== openUnit() || dirtyEdits.has(s.segmentId) || heldDrafts.has(s.segmentId))
        continue;
      const kept = segmentSaveState.mergeRestoreSources(null, [s])[s.segmentId];
      if (!kept) continue;
      if (!installDraft(s.segmentId, kept, { addRestoreItem: true }))
        heldDrafts.set(s.segmentId, { entry: kept, addRestoreItem: true });
      putBack = true;
    }
    if (putBack) updateSaveStatusBar();
    if (dirtyEdits.size > 0 || heldDrafts.size > 0) saveDraft();
    // E1 (a): a save still on its way from a unit already left. Nothing else keeps its text: that unit's panes are
    // gone, and its answer may arrive after the page has moved on. It goes to that unit's draft as a refused save's
    // does, with no code of its own, so it comes back unasked with the notice of a save that did not go through.
    for (const s of savesOnTheirWay) {
      if (s.unit !== openUnit()) keepLeftText(s.unit, { key: s.key, body: s.body });
    }
  });

  /**
   * §C218: a page restored from the back-forward cache keeps the person it learned and the unit it had open, while
   * someone else may have signed in meanwhile in this same tab. So it asks again who is signed in: someone else, or
   * nobody, and it reloads, which learns it again. Could not ask: it stays as it is. A page that never learned
   * anyone has nothing of anyone's to protect. Returns the ask, for a test to wait on.
   * @param {PageTransitionEvent} event
   */
  function askAgainOnRestore(event) {
    if (!event.persisted || typeof userStorage.userId() !== 'string') return undefined;
    return userStorage.signedInNow().then((now) => {
      if (signedInChanged(now)) window.location.reload();
    });
  }
  window.addEventListener('pageshow', askAgainOnRestore);

  // ================================================================
  // INIT
  // ================================================================

  /**
   * IR-25: is the page's address the one "Yfirlestrar"'s list gives this unit? nameUnitInAddress keeps the view while
   * the unit is the same, so it still says so when the unit is left.
   * @param {string} moduleId
   */
  function isReviewAddressOf(moduleId) {
    const params = new URLSearchParams(window.location.search);
    return params.get('view') === 'reviews' && params.get('module') === moduleId;
  }

  /**
   * A unit has been opened: take away what "Yfirlestrar" put on the page for another purpose. The list always goes. The
   * banner and the filter stay for a unit opened from the list, and for the first unit opened from a chapter card, whose
   * address carries the view and names no unit yet (§C307 B7).
   * @param {string} moduleId the unit now open; its address has not been written yet
   */
  function endReviewMode(moduleId) {
    document.getElementById('review-list')?.remove();
    const banner = document.getElementById('review-mode-banner');
    if (!banner) return;
    const params = new URLSearchParams(window.location.search);
    const fromCard =
      params.get('view') === 'reviews' && params.has('chapter') && !params.has('module');
    if (fromCard || isReviewAddressOf(moduleId)) return;
    banner.remove();
    document.getElementById('filter-status').value = 'all';
  }

  /** IR-25: "Til baka" from a unit opened in "Yfirlestrar": that page again, with the list as it is now. */
  function returnToReviews() {
    history.replaceState(history.state, '', '/editor?view=reviews');
    window.navUtils.highlightActiveNav();
    // No chapter is chosen, as when the page opens. No `change`: it would list the chapter's units.
    unitListRun++;
    chapterSelect.value = '';
    document.getElementById('modules-list').style.display = 'none';
    markMyChapter();
    revealMyChapters();
    renderReviewList();
  }

  /**
   * "Yfirlestrar": the units with edits waiting for a decision, oldest first, each a link that opens the unit
   * filtered to pending edits (interface audit 2026-11-13, ED-08; [USER] 2026-11-14, answer 11). The server holds
   * the list to the books the reader works on (GET review-list).
   */
  async function renderReviewList() {
    const banner = document.getElementById('review-mode-banner');
    if (!banner) return;
    let box = document.getElementById('review-list');
    if (!box) {
      box = document.createElement('div');
      box.id = 'review-list';
      box.className = 'review-list';
      banner.parentNode.insertBefore(box, banner.nextSibling);
    }
    box.textContent = UI.common.loading;
    try {
      const data = await fetchJson(`${API_BASE}/review-list`);
      const rows = data.modules || [];
      if (rows.length === 0) {
        box.innerHTML = '<p class="review-list-empty">' + escapeHtml(UI.reviewList.empty) + '</p>';
        return;
      }
      const L = UI.reviewList;
      const age = (at) => {
        const days = Math.floor(
          (Date.now() - Date.parse(String(at).replace(' ', 'T') + 'Z')) / 86400000
        );
        if (!(days > 0)) return L.today;
        return days === 1 ? L.yesterday : L.daysAgo(days);
      };
      box.innerHTML =
        '<table class="review-list-table"><thead><tr>' +
        `<th>${escapeHtml(L.book)}</th><th>${escapeHtml(L.chapter)}</th><th>${escapeHtml(L.section)}</th>` +
        `<th class="num">${escapeHtml(L.waiting)}</th><th>${escapeHtml(L.oldest)}</th>` +
        '</tr></thead><tbody>' +
        rows
          .map(
            (r) =>
              '<tr>' +
              `<td>${escapeHtml(r.bookLabel)}</td>` +
              `<td>${escapeHtml(Number(r.chapter) === -1 ? 'Viðaukar' : 'Kafli ' + r.chapter)}</td>` +
              `<td><a href="${escapeHtml(r.url)}">${escapeHtml(r.name || r.title || r.moduleId)}</a></td>` +
              `<td class="num">${escapeHtml(String(r.pendingCount))}</td>` +
              `<td>${escapeHtml(age(r.oldestAt))}</td>` +
              '</tr>'
          )
          .join('') +
        '</tbody></table>';
    } catch (err) {
      box.textContent = UI.common.errorPrefix + err.message;
    }
  }

  // Auto-load from URL params: ?book=...&chapter=...&module=...
  // checkAuth() MUST resolve before any module loads, so role-gated
  // panels (pipeline, apply) see the real role, not the default 'viewer'.
  (async function autoLoadFromParams() {
    await checkAuth();
    const myChapters = showMyChapters();

    const params = new URLSearchParams(window.location.search);
    // The cards come before the lists that stand below them, or those would move (revealMyChapters). Not for ever, and
    // a link to a unit does not wait: it leaves the picker.
    if (!params.get('module')) {
      await Promise.race([myChapters, new Promise((r) => setTimeout(r, MY_CHAPTERS_WAIT_MS))]);
    }
    const book = params.get('book');
    let chapter = params.get('chapter');
    // Item 14: status-page deep links and old bookmarks say 'appendices';
    // dropdown option values are canonical '-1'.
    if (chapter === 'appendices') chapter = '-1';
    const module = params.get('module');
    const view = params.get('view');

    // Apply review filter mode
    if (view === 'reviews') {
      const statusFilter = document.getElementById('filter-status');
      if (statusFilter) {
        statusFilter.value = 'pending';
      }
      // Show info banner
      const selectorCard = document.querySelector('.selector-card');
      if (selectorCard && !document.getElementById('review-mode-banner')) {
        const banner = document.createElement('div');
        banner.id = 'review-mode-banner';
        banner.className = 'review-banner';
        banner.textContent = 'Sýnir einingar sem bíða yfirlestrar';
        selectorCard.parentNode.insertBefore(banner, selectorCard.nextSibling);
      }
      // With no unit named, list the units with edits waiting (ED-08); the banner used to stand over the ordinary
      // pickers and filter nothing.
      if (!book) renderReviewList();
    }

    if (!book || !chapter) return;

    // Helper: poll until a condition is true (max 5s)
    function waitFor(conditionFn, interval = 100, timeout = 5000) {
      return new Promise((resolve, reject) => {
        const start = Date.now();
        (function check() {
          if (conditionFn()) return resolve();
          if (Date.now() - start > timeout) return reject(new Error('waitFor timeout'));
          setTimeout(check, interval);
        })();
      });
    }

    // 1. Wait for bookSelector.js to populate the dropdown with our book
    if (window.bookSelector) {
      await window.bookSelector.init();
    }
    await waitFor(() => bookSelect.querySelector('option[value="' + book + '"]'));

    // 2. Set book and trigger chapter loading
    bookSelect.value = book;
    bookSelect.dispatchEvent(new Event('change'));

    // 3. Wait for chapter options to appear
    await waitFor(() => chapterSelect.querySelector('option[value="' + chapter + '"]'));
    chapterSelect.value = chapter;
    chapterSelect.dispatchEvent(new Event('change'));

    // 4. If module specified, wait for module cards then load it. With ?segment=, open that row once it is
    // loaded: Heim's links name the row a reviewer answered (interface audit 2026-11-13, HM-04).
    if (module) {
      await waitFor(() => document.querySelector('.module-card'));
      await loadModule(module);
      const segment = params.get('segment');
      if (segment) jumpToSegment(segment);
    }
  })();

  // ================================================================
  // EXPOSE TO WINDOW (for HTML and other scripts that call these by name)
  // ================================================================
  window.renderMarkdownPreview = renderMarkdownPreview;
  window.loadModule = loadModule;
  window.openEditPanel = openEditPanel;
  window.closeEditPanel = closeEditPanel;
  window.revertEdit = revertEdit;
  window.saveEdit = saveEdit;
  window.wrapSelection = wrapSelection;
  window.closeTermPopup = closeTermPopup;
  window.reviewEdit = reviewEdit;
  window.unapproveEdit = unapproveEdit;
  window.reopenEdit = reopenEdit;
  window.openDiscussion = openDiscussion;
  window.showTermPopup = showTermPopup;
  window.insertTermFromLookup = insertTermFromLookup;
  window.insertRepetition = insertRepetition;
  window.acceptSuggestionGroup = acceptSuggestionGroup;
  window.rejectSuggestionGroup = rejectSuggestionGroup;
  window.refreshSuggestionView = refreshSuggestionView;
  window.propagateSegment = propagateSegment;
  window.acceptSegmentAndAdvance = acceptSegmentAndAdvance;
  window.revokeAcceptance = revokeAcceptance;
})(); // end IIFE
