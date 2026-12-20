/**
 * Localization Editor — Pass 2 localization
 *
 * All state and functions are encapsulated in this IIFE.
 * Only functions needed by HTML onclick handlers are exposed on window.
 */
/* eslint-disable no-var */
(function () {
  'use strict';

  // ================================================================
  // VIEW SWITCHING
  // ================================================================

  function switchView(viewName) {
    // Toggle tab active state
    document.querySelectorAll('.view-tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.view === viewName);
    });

    // Toggle panel visibility
    document.querySelectorAll('.view-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === 'view-' + viewName);
    });
  }

  // ================================================================
  // SHARED — Modal helper
  // ================================================================

  function closeModal(id) {
    document.getElementById(id).style.display = 'none';
  }

  // ================================================================
  //
  //   EDITOR VIEW — All JS from localization-editor.html
  //
  // ================================================================

  let edCurrentBook = '';
  let edCurrentChapter = 0;
  let edCurrentModuleId = '';
  let edModuleData = null;
  let _edUserRole = 'viewer'; // set by onUserReady(); drives the review-tier panel
  let edLastModified = null; // file mtime for conflict detection

  // Track unsaved changes: { segmentId: { content, category } }
  let edPendingChanges = {};
  // §C210: an explicit category choice per segment (even "none"), set by the row picker.
  let edSelectedCategories = {};
  let edDraftTimer = null;
  var edLastServerSaveTime = null;
  var edAutoSaveTimer = null;
  // §C218 (D16): the unit on the screen, from the moment it opens until it is left or loaded again; null while the unit
  // list shows. A save that waits holds the one it was asked for, and is not sent once that is no longer the open one.
  //   url      its address: every request about it goes to one below this
  //   stops    counts the conflicts: a save that was waiting when one came is not sent
  //   waiting  the segments whose own button was pressed and whose save waits for its turn
  //   sending  the segments of the save on its way, or to be tried again
  //   bulk, autosave  one "Vista allt" and one autosave at a time
  //   wake     ends the wait before the next try of a failed save
  /** @type {{url: string, moduleId: string, stops: number, waiting: Set<string>, sending: string[], bulk: boolean, autosave: boolean, wake: () => void}|null} */
  let edUnit = null;
  // The newest open of a unit, while it is under way. "Til baka" and a newer one end it.
  /** @type {object|null} */
  let edOpening = null;
  // Each unit's line (edInTurn), by its address: the end of what was last asked for.
  /** @type {Map<string, Promise<void>>} */
  const edLines = new Map();
  // The edits that wait for review and whose approval or rejection was asked for and is not done (edReviewPending).
  /** @type {Set<string>} */
  const edJudging = new Set();
  // §C218 (D16): by segment, the text of a save whose outcome the page does not know: on its way, or with no answer (it
  // may have been written all the same). Until a later save of the segment lands, the server holds that text or the one
  // before it, so a row counts as saved only when its text equals both (edTrackText). null: more than one such text.
  let edUnsettledTexts = {};
  const ED_RETRY_MS = [1000, 2000, 4000]; // a failed save is tried again after each of these
  const ED_NOT_SAVED = 'Vista mistókst. Vinsamlegast reyndu aftur.';
  const ED_CONFLICT_QUESTION =
    'Einingin hefur veri\u00F0 breytt af \u00F6\u00F0rum notanda.\nEndurhla\u00F0a til a\u00F0 sj\u00E1 n\u00FDjustu \u00FAtg\u00E1fu?\n\n(\u00D3vista\u00F0ar breytingar \u00FE\u00EDnar ver\u00F0a geymdar sem dr\u00F6g.)';
  var ED_AUTOSAVE_MS = 60000;

  const ED_API_BASE = '/api/localization-editor';

  // Track latest category per segment from edit history (5B)
  let edSegmentCategories = {};

  // ----------------------------------------------------------------
  // GUIDELINES PANEL (5C)
  // ----------------------------------------------------------------

  function edToggleGuidelines() {
    var panel = document.getElementById('guidelines-panel');
    var isCollapsed = panel.classList.contains('collapsed');
    panel.classList.toggle('collapsed', !isCollapsed);
    try {
      localStorage.setItem('loc-guidelines-collapsed', isCollapsed ? 'false' : 'true');
    } catch {
      /* localStorage may be unavailable */
    }
  }

  function edRestoreGuidelinesState() {
    try {
      var collapsed = localStorage.getItem('loc-guidelines-collapsed');
      var panel = document.getElementById('guidelines-panel');
      if (collapsed === 'false') {
        panel.classList.remove('collapsed');
      } else {
        panel.classList.add('collapsed');
      }
    } catch {
      /* localStorage may be unavailable */
    }
  }

  edRestoreGuidelinesState();

  // ----------------------------------------------------------------
  // SAVE STATUS BAR
  // ----------------------------------------------------------------

  function edUpdateSaveStatusBar() {
    var bar = document.getElementById('save-status-bar');
    if (!bar) return;
    var count = Object.keys(edPendingChanges).length;
    bar.classList.remove('has-unsaved', 'all-saved', 'saving');
    if (count > 0) {
      bar.classList.add('has-unsaved');
      document.getElementById('save-status-text').textContent = UI.save.unsaved(count);
    } else {
      bar.classList.add('all-saved');
      document.getElementById('save-status-text').textContent = UI.save.allSaved;
    }
    document.getElementById('save-status-time').textContent = edLastServerSaveTime
      ? UI.save.lastSaved +
        new Date(edLastServerSaveTime).toLocaleTimeString('is-IS', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  }

  // ----------------------------------------------------------------
  // SERVER AUTOSAVE (every 60s when dirty)
  // ----------------------------------------------------------------

  async function edAutoSave() {
    var unit = edUnit;
    if (!unit || unit.autosave) return;
    var saveableKeys = edSendable(Object.keys(edPendingChanges));
    if (saveableKeys.length === 0) return;

    unit.autosave = true;
    try {
      await edSave({
        path: 'save-all',
        autosave: true,
        keys: function () {
          return Object.keys(edPendingChanges);
        },
        show: edShowAutosave,
        conflictQuestion: UI.confirm.conflictReload,
      });
    } finally {
      unit.autosave = false;
    }
  }

  /**
   * SR-OOS-2 FIX2: of these segments, those whose text passes the shared rules. The server refuses a whole batch for one
   * text that breaks them, so a single transiently broken segment would block every other one. Such a segment is left
   * out: it stays an unsaved change, in the draft and in the status line's count, and "Vista allt" explains it when it
   * is pressed.
   * @param {string[]} segmentIds
   */
  function edSendable(segmentIds) {
    return segmentIds.filter(function (segmentId) {
      var seg = edFindSegment(segmentId);
      return !edValidateSegmentEdit(seg.en, seg.faithful, edTextNow(seg)).blocked;
    });
  }

  /** What the status line says of an autosave (edSave's `show`). */
  function edShowAutosave(state) {
    var bar = document.getElementById('save-status-bar');
    if (state === 'sending') {
      bar.classList.remove('has-unsaved', 'all-saved');
      bar.classList.add('saving');
      document.getElementById('save-status-text').textContent = UI.save.autoSaving;
    } else if (state === 'conflict') {
      bar.classList.remove('saving');
      bar.classList.add('has-unsaved');
      document.getElementById('save-status-text').textContent = UI.save.conflict;
    }
    // 'failed', 'unsent' and 'landed': edSave has the line count the unsaved changes again
  }

  // ----------------------------------------------------------------
  // DRAFT PERSISTENCE (localStorage)
  // ----------------------------------------------------------------

  /** This tab's draft of the open unit. */
  function edDraftKey() {
    return edDraftPrefix() + tabGuard.tabId;
  }

  /**
   * The signed-in person's drafts of the open unit, every tab's (§C218: a draft is offered only to the person who
   * typed it). userStorage.scope throws until the id is known; edLoadModule waits for it before a unit opens.
   */
  function edDraftPrefix() {
    return (
      userStorage.scope('loc-draft:') +
      edCurrentBook +
      '/' +
      edCurrentChapter +
      '/' +
      edCurrentModuleId +
      ':'
    );
  }

  function edSaveDraft() {
    if (!edCurrentModuleId) return;
    var keys = Object.keys(edPendingChanges);
    if (keys.length === 0) {
      localStorage.removeItem(edDraftKey());
      return;
    }
    try {
      localStorage.setItem(
        edDraftKey(),
        JSON.stringify({
          ts: Date.now(),
          changes: edPendingChanges,
        })
      );
    } catch {
      if (typeof saveRetry !== 'undefined')
        saveRetry.showToast(UI.common.localStorageFull, 'error');
    }
  }

  function edClearDraft() {
    if (edCurrentModuleId) tabGuard.clearDraftsByPrefix(edDraftPrefix());
  }

  function edStartDraftTimer() {
    if (edDraftTimer) clearInterval(edDraftTimer);
    edDraftTimer = setInterval(edSaveDraft, 5000);
    if (edAutoSaveTimer) clearInterval(edAutoSaveTimer);
    edAutoSaveTimer = setInterval(edAutoSave, ED_AUTOSAVE_MS);
  }

  function edRestoreDraft() {
    var found = tabGuard.findNewestDraft(edDraftPrefix());
    if (!found) return;
    try {
      var draft = found.data;
      // Discard drafts older than 7 days
      if (Date.now() - draft.ts > 7 * 24 * 60 * 60 * 1000) {
        tabGuard.clearDraftsByPrefix(edDraftPrefix());
        return;
      }
      var count = Object.keys(draft.changes).length;
      if (count === 0) return;
      if (!confirm(UI.confirm.draftRecovery(count))) {
        tabGuard.clearDraftsByPrefix(edDraftPrefix());
        return;
      }
      // Into the unsaved changes, not the textareas: a row the filter hides has none, and its text was lost here.
      var restored = [];
      for (var segId in draft.changes) {
        var seg = edFindSegment(segId);
        if (!seg) continue;
        var change = draft.changes[segId];
        if (change.category) edSelectedCategories[segId] = change.category;
        edTrackText(seg, change.content);
        restored.push(seg);
      }
      edRenderSegments(); // the filter may show a row, or hide it, for its unsaved change
      restored.forEach(edShowIndicator);
      edRenderStats();
      edUpdateProgress();
      // Clean up all tab-specific drafts for this module after restore; what was restored is this tab's own from now on
      tabGuard.clearDraftsByPrefix(edDraftPrefix());
      edSaveDraft();
    } catch {
      tabGuard.clearDraftsByPrefix(edDraftPrefix());
    }
  }

  // ----------------------------------------------------------------
  // MODULE SELECTOR
  // ----------------------------------------------------------------

  const edBookSelect = document.getElementById('ed-book-select');
  const edChapterSelect = document.getElementById('ed-chapter-select');

  /**
   * Fill the editor tab's book list with the books the user localizes (booksHeld).
   *
   * bookSelector.js fills every `.book-select` with all registered books as the page loads, picks one (the stored
   * choice, else the first) and fires `change`, which loads that book's chapters: all before the page knows who is
   * signed in. So this list does not carry that class. It is filled here, once the user is known, through the same
   * populate step, so the stored choice and the first-book rule work as on the other pages, among the books held.
   */
  async function edLoadBooks() {
    var listed = await window.bookSelector.fetchBooks();
    var held = booksHeld(listed);
    // Someone who holds none of the listed books has nothing to choose: the list says so where "Veldu bók..."
    // would stand, as the review tab's does. For an admin `held` is everything listed, so this is never about
    // them; and an empty `listed` (which is also what a failed request looks like) is not about what anyone holds.
    if (listed.length > 0 && held.length === 0) {
      edBookSelect.dataset.placeholder = UI.localization.noBooksHeld;
    }
    window.bookSelector.populate(edBookSelect, held);
  }

  edBookSelect.addEventListener('change', async function () {
    edCurrentBook = edBookSelect.value;
    edChapterSelect.disabled = !edCurrentBook;
    edChapterSelect.innerHTML = '<option value="">' + UI.common.loadingChapter + '</option>';
    document.getElementById('modules-list').style.display = 'none';

    if (edCurrentBook) {
      try {
        var data = await fetchJson(ED_API_BASE + '/' + edCurrentBook + '/chapters', {
          credentials: 'include',
        });
        for (var j = 0; j < data.chapters.length; j++) {
          var ch = data.chapters[j];
          var num = ch.chapter != null ? ch.chapter : ch;
          var label = ch.titleIs || ch.title;
          var base = chapterLabel.full(num);
          var opt = document.createElement('option');
          opt.value = num;
          opt.textContent = label ? (num === -1 ? label : base + ' — ' + label) : base;
          edChapterSelect.appendChild(opt);
        }
      } catch (err) {
        console.error('Failed to load chapters:', err);
      }
      // Restore placeholder if no chapters loaded
      if (edChapterSelect.options.length <= 1) {
        edChapterSelect.innerHTML = '<option value="">' + UI.common.selectChapter + '</option>';
      }
    } else {
      edChapterSelect.innerHTML = '<option value="">' + UI.common.selectChapter + '</option>';
    }
  });

  edChapterSelect.addEventListener('change', async function () {
    edCurrentChapter = parseInt(edChapterSelect.value, 10);
    if (!edCurrentChapter) return;

    var container = document.getElementById('modules-container');
    container.innerHTML =
      '<div class="placeholder-text"><span class="spinner"></span><span>' +
      UI.common.loading +
      '</span></div>';
    document.getElementById('modules-list').style.display = 'block';

    try {
      var data = await fetchJson(ED_API_BASE + '/' + edCurrentBook + '/' + edCurrentChapter, {
        credentials: 'include',
      });

      if (!data.modules || data.modules.length === 0) {
        container.innerHTML = '<p class="placeholder-text">' + UI.common.noModulesFound + '</p>';
        document.getElementById('loc-progress-card').classList.remove('visible');
        return;
      }

      // 5A: Compute and show chapter-level localization progress
      var totalModules = data.modules.filter(function (m) {
        return m.hasFaithful;
      }).length;
      var localizedModules = data.modules.filter(function (m) {
        return m.hasLocalized;
      }).length;
      var progressCard = document.getElementById('loc-progress-card');
      if (totalModules > 0) {
        var pct = Math.round((localizedModules / totalModules) * 100);
        document.getElementById('loc-progress-count').textContent =
          localizedModules +
          '/' +
          totalModules +
          ' hlutir sta\u00F0f\u00E6r\u00F0ir (' +
          pct +
          '%)';
        document.getElementById('loc-progress-fill').style.width = pct + '%';
        progressCard.classList.add('visible');
      } else {
        progressCard.classList.remove('visible');
      }

      container.innerHTML = data.modules
        .map(function (m) {
          var clickable = m.hasFaithful;
          return (
            '<div class="module-item ' +
            (clickable ? 'clickable' : 'disabled') +
            '"' +
            (clickable
              ? ' onclick="edLoadModule(\'' +
                m.moduleId +
                '\')" title="Smelltu til a\u00F0 sta\u00F0f\u00E6ra"'
              : ' title="\u00DEarf Pass 1 fyrst"') +
            '>' +
            '<strong>' +
            escapeHtml(m.titleIs || m.title || m.moduleId) +
            '</strong>' +
            (m.title
              ? '<span style="font-size:var(--text-sm);color:var(--text-secondary);margin-left:0.5rem">' +
                escapeHtml(m.moduleId) +
                (m.section ? ' §' + escapeHtml(m.section) : '') +
                '</span>'
              : '') +
            '<div style="display:flex;gap:0.5rem">' +
            (m.hasFaithful
              ? '<span class="status-badge status-approved">Pass 1</span>'
              : '<span class="status-badge status-pending">Vantar Pass 1</span>') +
            (m.hasLocalized
              ? '<span class="status-badge status-approved">Sta\u00F0f\u00E6rt</span>'
              : '') +
            '</div>' +
            '</div>'
          );
        })
        .join('');
    } catch (err) {
      container.innerHTML =
        '<p class="placeholder-text error-text">Villa: ' + escapeHtml(err.message) + '</p>';
    }
  });

  // ----------------------------------------------------------------
  // LOAD MODULE
  // ----------------------------------------------------------------

  /**
   * §C218: whether `now`, a fresh answer to "who is signed in" (userStorage.signedInNow()), says this page is no
   * longer its person's: someone else is signed in, or nobody is. `undefined` (the page could not ask) is not a change.
   * @param {string|null|undefined} now
   */
  function signedInChanged(now) {
    return now === null || (typeof now === 'string' && now !== userStorage.userId());
  }

  /**
   * §C218: whether the person this page learned is still the one signed in; another may have signed in since, in another
   * tab of the same browser. If not, the page is loaded again, which learns it anew. That does not stop this script, so
   * the caller returns at once, and what waits in the line ends: it would be sent as theirs. Could not ask (ruling R12c):
   * an error, for the caller's own alert.
   */
  async function edStillSignedIn() {
    var now = await userStorage.signedInNow();
    if (now === undefined) throw new Error(UI.pipeline.connectionLost);
    if (!signedInChanged(now)) return true;
    if (edUnit) edUnit.stops++;
    edNothingWaits();
    window.location.reload();
    return false;
  }

  /** What waits in the line will not be sent, or will be refused. So only unsaved text holds the page back (beforeunload). */
  function edNothingWaits() {
    edJudging.clear();
    if (edUnit) {
      edUnit.waiting.clear();
      edUnit.sending = [];
    }
  }

  /**
   * §C218 (D16): run `job` once everything asked of this unit before it has ended. Its saves, its opening, a version
   * restore and an approval all stand in this one line, so none of them meets another half done: the file's time that a
   * save carries is the one the save before it gave. Another unit has a line of its own.
   * @param {string} url - the unit's address
   * @param {() => Promise<void>} job - must not wait for another job of the same unit
   */
  function edInTurn(url, job) {
    var turn = (edLines.get(url) || Promise.resolve()).then(job);
    var end = turn.catch(function () {}); // the caller has the failure; the next job runs all the same
    edLines.set(url, end);
    end.then(function () {
      if (edLines.get(url) === end) edLines.delete(url);
    });
    return turn;
  }

  /** Open a unit, once the last save of it has ended: the page must not show a text older than what is to be written. */
  function edLoadModule(moduleId) {
    var url = ED_API_BASE + '/' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId;
    var opening = edBeginOpening();
    return edInTurn(url, function () {
      return edOpen(moduleId, url, opening);
    });
  }

  /**
   * Load the open unit again from inside its own turn: after a conflict, a version restore or an approval. The saves
   * that wait are not sent, because they were asked for in the unit as it was; their texts are unsaved changes, which
   * the reload keeps. Should it fail, they are sent with the file time from before. The server then refuses them, or
   * holds them for review if the page had no file time.
   */
  function edReload() {
    return edOpen(edUnit.moduleId, edUnit.url, edBeginOpening());
  }

  /** Whether the page shows this unit, also when it has loaded it again since `unit` was taken. */
  function edShowsUnit(unit) {
    return edUnit !== null && edUnit.url === unit.url;
  }

  /** Show that a unit is being loaded. From now on this is the only open that will show one. */
  function edBeginOpening() {
    var container = document.getElementById('modules-container');
    if (container) {
      container.innerHTML =
        '<div class="placeholder-text"><span class="spinner"></span><span>' +
        UI.common.loadingModule +
        '</span></div>';
    }
    edOpening = {};
    return edOpening;
  }

  /**
   * Fetch a unit and put it on the screen. Until all of it has arrived, a unit that is open stays as it is: its rows, its
   * unsaved changes and its timers. So text typed meanwhile is kept, and a load that fails, or that "Til baka" ends,
   * loses nothing (§C218, D16: the unsaved changes used to be emptied before the fetch).
   * @param {object} opening - from edBeginOpening
   */
  async function edOpen(moduleId, url, opening) {
    try {
      // §C218: every draft key is the signed-in person's, so nothing opens until the page knows who that is. A page
      // that cannot learn it goes to sign-in and opens nothing.
      if ((await userStorage.ready()) === null) {
        window.location.href =
          '/api/auth/login?redirect=' +
          encodeURIComponent(window.location.pathname + window.location.search);
        return;
      }
      if (!(await edStillSignedIn())) return; // this open fetches, restores and writes nothing

      var data = await fetchJson(url, { credentials: 'include' });
      var categories = await edFetchCategories(url);
      if (edOpening !== opening) return;

      // Nothing from here on waits: the unit on the screen is replaced in one step. One that is loaded again first
      // stores its unsaved text as this tab's draft, which the restore below offers.
      if (edUnit && edUnit.url === url && Object.keys(edPendingChanges).length > 0) edSaveDraft();
      edCurrentModuleId = moduleId;
      edModuleData = data;
      edLastModified = data.lastModified || null; // the file's version, for conflict detection
      edSegmentCategories = categories;
      edPendingChanges = {};
      edSelectedCategories = {};
      edUnsettledTexts = {};
      edUnit = {
        url: url,
        moduleId: moduleId,
        stops: 0,
        waiting: new Set(),
        sending: [],
        bulk: false,
        autosave: false,
        wake: function () {},
      };
      edResetBulk();

      // Claim module for cross-tab conflict detection
      tabGuard.claim('loc:' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId);

      document.getElementById('module-selector').style.display = 'none';
      document.getElementById('editor-container').style.display = 'block';

      edRenderModule();
      edRestoreDraft();
      edStartDraftTimer();

      // Show save status bar and update it
      document.getElementById('save-status-bar').style.display = 'flex';
      edUpdateSaveStatusBar();

      // Version history (restore) is a head-editor-only affordance
      document.getElementById('ed-btn-history').hidden = !edIsHeadEditor();
    } catch (err) {
      if (edOpening === opening) alert(UI.common.errorLoading + err.message);
    }
  }

  /** 5B: the latest category of each segment of a unit, from its edit history. */
  async function edFetchCategories(url) {
    var categories = {};
    try {
      var histData = await fetchJson(url + '/history?limit=200', { credentials: 'include' });
      // History is ordered by created_at DESC; first occurrence per segment is the latest
      (histData.history || []).forEach(function (entry) {
        if (entry.category && !categories[entry.segment_id]) {
          categories[entry.segment_id] = entry.category;
        }
      });
    } catch {
      // Non-critical — continue without category badges
    }
    return categories;
  }

  // ----------------------------------------------------------------
  // RENDER MODULE
  // ----------------------------------------------------------------

  function edRenderModule() {
    document.getElementById('module-title').textContent =
      edModuleData.moduleId + ' \u2014 ' + edModuleData.title;
    document.getElementById('module-meta').textContent =
      chapterLabel.full(edModuleData.chapter) +
      ' \u00B7 ' +
      edModuleData.segmentCount +
      ' b\u00FAtar \u00B7 ' +
      edModuleData.faithfulCount +
      ' \u00FE\u00FDddar (Pass 1) \u00B7 ' +
      edModuleData.localizedCount +
      ' sta\u00F0f\u00E6r\u00F0ar';

    edRenderStats();
    edRenderSegments();
    edUpdateProgress();
    edLoadReviewState();
  }

  // ================================================================
  // REVIEW TIER (Pass 2): banner + head-editor approve/reject panel
  // ================================================================

  function edIsHeadEditor() {
    return _edUserRole === 'head-editor' || _edUserRole === 'admin';
  }

  /**
   * Load the localization review state for the current module: toggle the
   * "changes go to review" banner, and (for head-editors) render the pending
   * edits with approve/reject controls.
   */
  async function edLoadReviewState() {
    var banner = document.getElementById('loc-review-banner');
    var panel = document.getElementById('loc-pending-panel');
    if (!banner || !panel || !edCurrentModuleId) return;

    try {
      var data = await fetchJson(
        ED_API_BASE +
          '/' +
          edCurrentBook +
          '/' +
          edCurrentChapter +
          '/' +
          edCurrentModuleId +
          '/pending-edits',
        { credentials: 'include' }
      );

      edShowReviewState(data);
    } catch {
      // Non-fatal — the editor still works without the review panel
      banner.style.display = 'none';
      panel.style.display = 'none';
    }
  }

  /** The edits of a pending-edits answer that wait for review. */
  function edPendingOf(data) {
    return (data.edits || []).filter(function (e) {
      return e.status === 'pending';
    });
  }

  /** Draw the banner and the panel from a pending-edits answer. */
  function edShowReviewState(data) {
    var enforced = !!data.enforceLocalizationReview;
    document.getElementById('loc-review-banner').style.display = enforced ? 'block' : 'none';

    // Head-editors get the approve/reject panel when there is work to review
    var pending = edPendingOf(data);
    var panel = document.getElementById('loc-pending-panel');
    if (enforced && edIsHeadEditor() && pending.length > 0) {
      panel.style.display = 'block';
      edRenderPendingList(pending);
    } else {
      panel.style.display = 'none';
    }
  }

  function edRenderPendingList(pending) {
    var list = document.getElementById('loc-pending-list');
    list.innerHTML = pending
      .map(function (e) {
        return (
          '<div class="loc-pending-row">' +
          '<div class="loc-pending-text">' +
          '<div class="seg-id">' +
          escapeHtml(e.segment_id) +
          ' · ' +
          escapeHtml(e.editor_username) +
          '</div>' +
          '<div><span class="seg-from">' +
          escapeHtml(e.original_content || '') +
          '</span></div>' +
          '<div>' +
          escapeHtml(e.edited_content || '') +
          '</div>' +
          '</div>' +
          '<div class="loc-pending-actions">' +
          '<button class="btn btn-secondary btn-sm loc-approve">Samþykkja</button>' +
          '<button class="btn btn-secondary btn-sm loc-reject">Hafna</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    list.querySelectorAll('.loc-pending-row').forEach(function (row, i) {
      row.dataset.editId = pending[i].id;
      row.querySelector('.loc-approve').addEventListener('click', function () {
        edReviewPending(pending[i], 'approve');
      });
      row.querySelector('.loc-reject').addEventListener('click', function () {
        edReviewPending(pending[i], 'reject');
      });
    });
    edShowJudging();
  }

  /** An edit's buttons are off from the press until its answer, also in a list that is drawn again meanwhile. */
  function edShowJudging() {
    document.querySelectorAll('#loc-pending-list .loc-pending-row').forEach(function (row) {
      edSetDisabled(row.querySelectorAll('button'), edJudging.has(row.dataset.editId));
    });
  }

  /**
   * Approve or reject a held edit, in the unit's line. A save of the same segment puts its text into the same edit, so
   * one that went before it there, or was sent since the list was drawn, may have changed what the edit holds. The
   * person judged the text that the list showed: if it is no longer that one, the list is drawn again and nothing is
   * sent. Nor if the unit has no such edit: the list is of the unit that was open before. An edit that no longer waits
   * was settled by someone else: the server is asked all the same, and its refusal tells the person.
   * @param {{id: number, edited_content: string}} edit - as the list shows it
   * @param {'approve'|'reject'} action
   */
  async function edReviewPending(edit, action) {
    if (action === 'reject' && !window.confirm('Hafna þessari staðfærslu?')) return;
    var pressedAt = performance.now(); // E2: when the editor asked, though it waits in the line (htmlUtils.js)
    var unit = edUnit;
    var id = String(edit.id);
    var done = false;
    edJudging.add(id);
    edShowJudging();
    await edInTurn(unit.url, async function () {
      try {
        // E2: both requests of the press carry its time (htmlUtils.js); this one goes first.
        var data = await fetchJson(unit.url + '/pending-edits', {
          credentials: 'include',
          pressedAt: pressedAt,
        });
        var now = (data.edits || []).find(function (e) {
          return e.id === edit.id;
        });
        var waits = now !== undefined && now.status === 'pending';
        if (!waits || now.edited_content !== edit.edited_content) {
          if (edShowsUnit(unit)) edShowReviewState(data);
          if (!now || waits) return;
        }
        if (!(await edStillSignedIn())) return; // it has waited since the press
        await fetchJson(ED_API_BASE + '/loc-edit/' + edit.id + '/' + action, {
          method: 'POST',
          credentials: 'include',
          pressedAt: pressedAt,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        done = true;
        edJudging.delete(id); // closing the tab now drops nothing
        // Approve writes to 04-localized-content/, so reload the module to reflect it
        if (edShowsUnit(unit)) await edReload();
      } catch (err) {
        // M3: not for a 401, whose move to sign-in has already started (htmlUtils.js); the edit still waits on the
        // server, so nothing is lost, and an alert could only race that move.
        if (err.status !== 401) alert(UI.common.errorPrefix + err.message);
      } finally {
        edJudging.delete(id);
        if (!done) edShowJudging(); // once it is done there is nothing more to press, also if the reload failed
      }
    });
  }

  /** @param {Iterable<HTMLButtonElement>} buttons */
  function edSetDisabled(buttons, disabled) {
    for (const button of buttons) button.disabled = disabled;
  }

  function edRenderStats() {
    var bar = document.getElementById('stats-bar');
    var total = edModuleData.segmentCount;
    var localized = edModuleData.localizedCount;
    var remaining = total - localized;
    var modified = Object.keys(edPendingChanges).length;

    bar.innerHTML =
      '<div class="stat-item"><strong>' +
      total +
      '</strong> b\u00FAtar</div>' +
      '<div class="stat-item localized"><strong>' +
      localized +
      '</strong> sta\u00F0f\u00E6r\u00F0ar</div>' +
      '<div class="stat-item remaining"><strong>' +
      remaining +
      '</strong> eftir</div>' +
      (modified > 0
        ? '<div class="stat-item saved"><strong>' +
          modified +
          '</strong> \u00F3vista\u00F0ar breytingar</div>'
        : '');
  }

  function edUpdateProgress() {
    var total = edModuleData.segmentCount || 1;
    var localized = edModuleData.localizedCount + Object.keys(edPendingChanges).length;
    var pct = Math.min(100, Math.round((localized / total) * 100));
    document.getElementById('progress-fill').style.width = pct + '%';
  }

  function edRenderSegments() {
    var tbody = document.getElementById('segments-body');
    var filterType = document.getElementById('filter-type').value;
    var filterCat = document.getElementById('filter-category').value;

    var segments = edModuleData.segments.slice();

    // Apply filters
    if (filterType === 'modified') {
      segments = segments.filter(function (s) {
        return edPendingChanges[s.segmentId];
      });
    } else if (filterType === 'localized') {
      segments = segments.filter(function (s) {
        return s.hasLocalized || edPendingChanges[s.segmentId];
      });
    } else if (filterType === 'remaining') {
      segments = segments.filter(function (s) {
        return !s.hasLocalized && !edPendingChanges[s.segmentId];
      });
    } else if (filterType !== 'all') {
      segments = segments.filter(function (s) {
        return s.segmentType === filterType;
      });
    }

    if (filterCat !== 'all') {
      // §C210: match the category the row shows — a saved segment keeps matching.
      segments = segments.filter(function (s) {
        return edShownCategory(s.segmentId) === filterCat;
      });
    }

    tbody.innerHTML = segments
      .map(function (seg) {
        return edRenderSegmentRow(seg);
      })
      .join('');

    // Attach event listeners for textareas
    segments.forEach(function (seg) {
      var ta = document.getElementById('ta-' + edCssId(seg.segmentId));
      if (ta) {
        ta.addEventListener('input', function () {
          edOnSegmentEdit(seg.segmentId);
        });
        ta.addEventListener('blur', function () {
          edOnSegmentBlur(seg.segmentId);
        });
      }
    });
  }

  function edRenderSegmentRow(seg) {
    var pending = edPendingChanges[seg.segmentId];
    var isDifferent = seg.hasLocalized && seg.localized !== seg.faithful;
    var rowClass = 'segment-row';
    if (pending) rowClass += ' modified';
    else if (seg.hasLocalized) rowClass += ' saved';

    var enHtml = edHighlightMath(escapeHtml(seg.en));
    var faithfulHtml = edRenderMarkdownPreview(seg.faithful);

    var currentContent = pending
      ? pending.content
      : seg.hasLocalized
        ? seg.localized
        : seg.faithful;

    // SVG for copy button
    var copySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
    // SVG for save button
    var checkSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    // SVG for history button
    var historySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>';

    return (
      '<tr class="' +
      rowClass +
      '" id="row-' +
      edCssId(seg.segmentId) +
      '">' +
      '<td class="col-type">' +
      '<span class="segment-type-badge ' +
      seg.segmentType +
      '">' +
      escapeHtml(seg.segmentType) +
      '</span>' +
      (isDifferent
        ? '<span class="diff-indicator different" title="Breytt fr\u00E1 tr\u00FAri \u00FE\u00FD\u00F0ingu"></span>'
        : '') +
      '</td>' +
      '<td class="col-en">' +
      '<div class="segment-content">' +
      (enHtml || '<em style="color:var(--text-muted)">\u2014</em>') +
      '</div>' +
      '</td>' +
      '<td class="col-faithful">' +
      '<div class="segment-content">' +
      (faithfulHtml || '<em style="color:var(--text-muted)">\u2014</em>') +
      '</div>' +
      '<button class="btn-copy-faithful" onclick="edCopyFaithful(\'' +
      seg.segmentId +
      '\')" title="Afrita tr\u00FAa \u00FE\u00FD\u00F0ingu">' +
      copySvg +
      ' Afrita' +
      '</button>' +
      '</td>' +
      '<td class="col-localized">' +
      '<textarea class="localized-textarea' +
      (pending ? ' modified' : '') +
      '" ' +
      'id="ta-' +
      edCssId(seg.segmentId) +
      // The parser drops one line break right after the tag: this one, so that the text keeps its own.
      '">\n' +
      escapeHtml(currentContent) +
      '</textarea>' +
      '<span class="save-indicator" id="ind-' +
      edCssId(seg.segmentId) +
      '">' +
      (edUnit.waiting.has(seg.segmentId)
        ? UI.save.saving
        : seg.hasLocalized && !pending
          ? 'Vista\u00F0'
          : '') +
      '</span>' +
      edRenderCategoryBadge(seg.segmentId) +
      edRenderCategoryPicker(seg.segmentId) +
      '</td>' +
      '<td class="col-actions" style="position:relative">' +
      '<button class="btn-save-seg" onclick="edSaveSingleSegment(\'' +
      seg.segmentId +
      '\')" title="Vista b\u00FAt">' +
      checkSvg +
      '</button>' +
      '<button class="btn-history-seg" onclick="edShowHistory(\'' +
      seg.segmentId +
      '\', this)" title="Breytingasaga">' +
      historySvg +
      '</button>' +
      '<div id="hist-' +
      edCssId(seg.segmentId) +
      '"></div>' +
      '</td>' +
      '</tr>'
    );
  }

  // ----------------------------------------------------------------
  // EDIT TRACKING
  // ----------------------------------------------------------------

  function edOnSegmentEdit(segmentId) {
    var ta = document.getElementById('ta-' + edCssId(segmentId));
    if (!ta) return;

    var seg = edFindSegment(segmentId);
    if (!seg) return;

    edTrackText(seg, ta.value);

    edRenderStats();
    edUpdateProgress();
    edUpdateSaveStatusBar();
  }

  /** The open unit's segment with this id, if it has one. */
  function edFindSegment(segmentId) {
    return edModuleData.segments.find(function (s) {
      return s.segmentId === segmentId;
    });
  }

  /** The text a row holds now. A row the filter hides has no box: its unsaved change, or with none the saved text. */
  function edTextNow(seg) {
    var ta = document.getElementById('ta-' + edCssId(seg.segmentId));
    if (ta) return ta.value;
    var pending = edPendingChanges[seg.segmentId];
    return pending ? pending.content : edSavedText(seg);
  }

  /** The text the server holds for a segment, as far as the page knows; the faithful one before any localized save. */
  function edSavedText(seg) {
    return seg.hasLocalized ? seg.localized : seg.faithful;
  }

  /**
   * Record `newContent` as the segment's text, and mark the row: no unsaved change when it is the saved text and no save
   * whose outcome is unknown carries another one (edUnsettledTexts), otherwise one.
   * @param {boolean} [categoryUnsaved] - the category is to be sent, whatever the text is
   */
  function edTrackText(seg, newContent, categoryUnsaved) {
    var segmentId = seg.segmentId;
    var ta = document.getElementById('ta-' + edCssId(segmentId));
    var sent = edUnsettledTexts[segmentId];

    if (
      newContent !== edSavedText(seg) ||
      (sent !== undefined && newContent !== sent) ||
      categoryUnsaved
    ) {
      edPendingChanges[segmentId] = {
        content: newContent,
        category: edShownCategory(segmentId),
      };
      if (ta) ta.classList.add('modified');
      var row = document.getElementById('row-' + edCssId(segmentId));
      if (row) row.className = 'segment-row modified';
    } else {
      delete edPendingChanges[segmentId];
      if (ta) ta.classList.remove('modified');
      var row = document.getElementById('row-' + edCssId(segmentId));
      if (row) row.className = seg.hasLocalized ? 'segment-row saved' : 'segment-row';
    }

    var ind = document.getElementById('ind-' + edCssId(segmentId));
    if (ind) ind.textContent = edIndicatorText(seg);
  }

  /** What a row's indicator says: that its save waits, that its text is unsaved, or that it is saved. */
  function edIndicatorText(seg) {
    if (edUnit.waiting.has(seg.segmentId)) return UI.save.saving;
    if (edPendingChanges[seg.segmentId]) return 'Breytt';
    return seg.hasLocalized ? 'Vista\u00F0' : '';
  }

  /** Draw a row's indicator afresh, over whatever a save of it last said. */
  function edShowIndicator(seg) {
    var ind = document.getElementById('ind-' + edCssId(seg.segmentId));
    if (!ind) return;
    ind.textContent = edIndicatorText(seg);
    if (edUnit.waiting.has(seg.segmentId)) ind.className = 'save-indicator saving';
    else if (edPendingChanges[seg.segmentId]) ind.className = 'save-indicator';
    else ind.className = 'save-indicator' + (seg.hasLocalized ? ' saved' : '');
  }

  function edOnSegmentBlur(_segmentId) {
    // Auto-save on blur could be added here if desired
  }

  // ----------------------------------------------------------------
  // SAVE ACTIONS
  // ----------------------------------------------------------------

  /**
   * Validate a segment edit before saving (localization editor). Rules live
   * in the shared segment-validation.js module (also enforced server-side,
   * SR-OOS-2); this wrapper maps codes to this pane's shorter wording.
   * Note: the shared rules add the ~/^ warnings this pane previously lacked
   * (advisory only).
   */
  function edValidateSegmentEdit(enText, originalIs, editedIs) {
    // A dropped [[sub:/[[sup: only warns in this pane (§C248, 2026-11-22): a unit conversion can rightly remove one.
    var result = segmentValidation.validateStructure(enText, originalIs, editedIs, {
      localization: true,
    });
    var pairNames = {
      '**': UI.validation.pairNames.bold,
      __: UI.validation.pairNames.term,
      '++': UI.validation.pairNames.underline,
    };
    var blockMsg = {
      'math-missing': function (p) {
        return UI.validation.mathMissingShort(p.marker);
      },
      'br-removed': function () {
        return UI.validation.brRemovedShort;
      },
      'xref-missing': function (p) {
        return UI.validation.xrefMissingShort(p.ref);
      },
      'link-removed': function (p) {
        return UI.validation.linkRemoved(p.link);
      },
      'docref-missing': function (p) {
        return UI.validation.docRefMissingShort(p.ref);
      },
      'media-missing': function (p) {
        return UI.validation.mediaMissingShort(p.marker);
      },
      'space-removed': function (p) {
        return UI.validation.spaceRemoved(p.from, p.to);
      },
      'seg-marker-injected': function (p) {
        return UI.validation.segMarkerInjected(p.marker);
      },
      // G1.11 + §C248 (marker-integrity.js)
      'marker-spaced': function (p) {
        return UI.validation.markerSpaced(p.type);
      },
      'marker-unbalanced': function (p) {
        return UI.validation.markerUnbalanced(p.open, p.close);
      },
      'marker-empty': function (p) {
        return UI.validation.markerEmpty(p.type);
      },
      'marker-dropped': function (p) {
        return p.marker
          ? UI.validation.markerDroppedExact(p.marker)
          : UI.validation.markerDropped(p.type, p.from, p.to);
      },
    };
    var warnMsg = {
      'unmatched-pair': function (p) {
        return UI.validation.unmatchedPair(pairNames[p.marker], p.count);
      },
      'unmatched-emphasis': function (p) {
        return UI.validation.unmatchedEmphasis(p.open, p.close);
      },
      'unmatched-subscript': function (p) {
        return UI.validation.unmatchedSubscript(p.count);
      },
      'unmatched-superscript': function (p) {
        return UI.validation.unmatchedSuperscript(p.count);
      },
      'segment-cleared': function () {
        return UI.validation.segmentCleared;
      },
      // G1.11 + §C248 (marker-integrity.js)
      'formatting-dropped': function (p) {
        return UI.validation.formattingDropped(p.type, p.from, p.to);
      },
      'marker-unknown': function (p) {
        return UI.validation.markerUnknown(p.type);
      },
      'marker-lb-rb': function (p) {
        return UI.validation.markerLbRb(p.lb, p.rb);
      },
      'legacy-wrap': function (p) {
        return p.direction === 'flip'
          ? UI.validation.legacyWrapFlip
          : UI.validation.legacyWrapAdded(p.marker);
      },
    };
    return {
      blocked: result.blocked
        ? result.blocked.map(function (v) {
            return blockMsg[v.code](v.params);
          })
        : null,
      warnings: result.warnings
        ? result.warnings.map(function (v) {
            return warnMsg[v.code](v.params);
          })
        : null,
    };
  }

  /**
   * One save of the open unit, from its place in the unit's line to its end (§C218, D16; [USER] chose this on 2026-12-12:
   * docs/superpowers/specs/2026-12-12-pass2-one-save-at-a-time-design.md).
   *
   * It waits as a list of segments, never as a request. What it sends is put together when its turn comes, and afresh for
   * each try after a failure, with the texts, the categories and the file time of that moment. So no older text can
   * land after a newer one. It ends when the unit is left, and when a conflict comes before its turn.
   *
   * @param {object} save
   * @param {'save'|'save-all'} save.path - one segment, or a batch
   * @param {boolean} [save.autosave] - the server then writes no version of the unit, and the page opens no alert
   * @param {() => string[]} save.keys - the segments to send, asked when its turn comes
   * @param {(state: 'sending'|'failed'|'conflict'|'unsent'|'landed', detail?: any) => void} save.show - tell the person;
   *   'unsent': nothing was left to send, or it may not be sent any more. Called only while the unit is open.
   * @param {string} save.conflictQuestion
   * @param {number} [save.pressedAt] - performance.now() at the editor's press; none for the autosave (E2, htmlUtils.js)
   */
  function edSave(save) {
    var unit = edUnit;
    var stops = unit.stops;
    return edInTurn(unit.url, async function () {
      if (edUnit !== unit) return;
      unit.sending = unit.stops === stops ? edSendable(save.keys()) : [];
      var outcome = await edTrySave(unit, save);
      for (var n = 0; outcome === 'failed' && n < ED_RETRY_MS.length; n++) {
        if (n === 0) saveRetry.showToast('Vista mistókst — reyni aftur...', 'error');
        await edPause(unit, ED_RETRY_MS[n]);
        if (edUnit !== unit) return;
        // Someone else may have signed in since: what this person typed is not sent as theirs. Could not ask: a try that
        // failed, as in the retry queue (saveRetry.js, ruling R5).
        var now = await userStorage.signedInNow();
        if (edUnit !== unit) return;
        if (signedInChanged(now)) {
          unit.stops++; // nor what waits behind it
          saveRetry.showToast(ED_NOT_SAVED, 'error', true);
          break;
        }
        if (now === undefined) continue;
        outcome = await edTrySave(unit, save);
        if (outcome === 'landed') saveRetry.showToast('Vista tókst eftir endurtilraun', 'success');
      }
      unit.sending = [];
      if (outcome === 'failed' && n === ED_RETRY_MS.length) {
        saveRetry.showToast(
          'Vista mistókst eftir ' + ED_RETRY_MS.length + ' tilraunir. Vinsamlegast reyndu aftur.',
          'error',
          true
        );
      }
    });
  }

  /** Wait before the next try of a failed save. Leaving the unit ends the wait at once: the unit can be opened again. */
  function edPause(unit, ms) {
    return new Promise(function (resolve) {
      var timer = setTimeout(function edTryAgain() {
        resolve();
      }, ms);
      unit.wake = function () {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /**
   * Send the save's segments (unit.sending) as they are now, and record the answer.
   * @returns {Promise<'landed'|'failed'|'over'>} 'failed': it may be tried again. 'over': nothing more is to be done.
   */
  async function edTrySave(unit, save) {
    // Checked each time: a text typed since the press, or since the last try, was not checked then.
    var items = edSegmentsPayload(edSendable(unit.sending));
    if (items.length === 0) {
      save.show('unsent');
      edUpdateSaveStatusBar();
      return 'over';
    }
    var body = save.path === 'save' ? Object.assign({}, items[0]) : { segments: items };
    // I15-R5: mark machine autosaves so the server skips the version snapshot
    // (explicit saves and approvals still snapshot).
    if (save.autosave) body.autosave = true;
    if (edLastModified != null) body.lastModified = edLastModified;

    var unsettledBefore = items.map(function (item) {
      return edUnsettledTexts[item.segmentId];
    });
    items.forEach(function (item, i) {
      var before = unsettledBefore[i];
      edUnsettledTexts[item.segmentId] =
        before === undefined || before === item.content ? item.content : null;
    });
    save.show('sending', items.length);

    var result;
    try {
      result = await fetchJson(unit.url + '/' + save.path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        pressedAt: save.pressedAt, // E2 (htmlUtils.js): none for the autosave
        body: JSON.stringify(body),
      });
    } catch (err) {
      return edNotSaved(unit, save, items, unsettledBefore, err);
    }

    if (edUnit !== unit) return 'over'; // its rows and its draft are gone
    if (result.lastModified != null) edLastModified = result.lastModified; // none when the save is held for review
    edRecordLanded(items, result.pending);
    // After a batch that left nothing unsaved, every tab's draft of the unit goes; after one row's save, this tab's.
    if (save.path === 'save-all' && Object.keys(edPendingChanges).length === 0) edClearDraft();
    else edSaveDraft();
    edShowLanded();
    save.show('landed', result);
    return 'landed';
  }

  /** A save was refused, or its answer never came. Same return as edTrySave. */
  async function edNotSaved(unit, save, items, unsettledBefore, err) {
    var mayHaveLanded = !err.status || saveRetry.isRetryable(err);
    var said = err.message;
    if (err.status) {
      said = (err.data && (err.data.message || err.data.error)) || 'Villa ' + err.status;
    }

    if (edUnit !== unit) {
      // The unit was left meanwhile. A question or an indicator would be about the one open now, so a message names it.
      if (err.status === 409) saveRetry.showToast(unit.moduleId + ': ' + said, 'error', true);
      else if (mayHaveLanded) {
        saveRetry.showToast(unit.moduleId + ': ' + ED_NOT_SAVED, 'error', true);
      } else if (!save.autosave) alert(UI.common.errorSaving + said);
      return 'over';
    }

    if (!mayHaveLanded) edForgetRefused(items, unsettledBefore);
    if (err.status === 409) {
      unit.stops++;
      unit.sending = []; // it has ended: leaving while the unit is loaded again drops nothing
      // No autosave until the unit is loaded again: it would be refused too, and ask the same question.
      clearInterval(edAutoSaveTimer);
      edAutoSaveTimer = null;
      edUpdateSaveStatusBar();
      save.show('conflict');
      if (confirm(save.conflictQuestion)) {
        edSaveDraft();
        await edReload();
      }
      return 'over';
    }
    edUpdateSaveStatusBar();
    save.show('failed');
    if (saveRetry.isRetryable(err)) return 'failed';
    // M3: not for a 401, whose move to sign-in has already started (htmlUtils.js) after 'auth-expired' kept the
    // unit's text as a draft; an alert could only race that move. (Left meanwhile, above, nothing keeps it.)
    if (!save.autosave && err.status !== 401) alert(UI.common.errorSaving + said);
    return 'over';
  }

  /** The server refused the save that carried `items`: those texts did not land, so the page knows again what it knew. */
  function edForgetRefused(items, unsettledBefore) {
    items.forEach(function (item, i) {
      if (unsettledBefore[i] === undefined) delete edUnsettledTexts[item.segmentId];
      else edUnsettledTexts[item.segmentId] = unsettledBefore[i];
      // A text that was changed meanwhile may be the saved one, put back.
      var seg = edFindSegment(item.segmentId);
      if (edTextNow(seg) !== item.content) edTrackText(seg, edTextNow(seg));
    });
    edRenderStats();
    edUpdateProgress();
  }

  /**
   * A save of the open unit landed: what it carried is now what the server holds. Text typed since it was sent was not
   * in it, so that segment stays an unsaved change, which the status line counts, the draft holds and the next save
   * sends.
   * @param {Array<{segmentId: string, content: string, category?: string}>} items - as they were sent
   * @param {boolean} held - the review tier is on: the edits wait for a head editor. Their category is not saved yet,
   *   so the rows show none; and a held edit takes a new category without a new text, so one picked since is unsaved.
   */
  function edRecordLanded(items, held) {
    items.forEach(function (item) {
      var seg = edFindSegment(item.segmentId);
      var textNow = edTextNow(seg);
      var categoryChanged = edShownCategory(item.segmentId) !== (item.category || '');
      seg.localized = item.content;
      seg.hasLocalized = true;
      delete edUnsettledTexts[item.segmentId]; // whatever was sent before it is written over
      edTrackText(seg, textNow, held && categoryChanged);
      edShowIndicator(seg);
      if (!held) edRecordSavedCategory(item);
    });
  }

  /** After a save landed: the counts, the progress bar and the status line. */
  function edShowLanded() {
    edModuleData.localizedCount = edModuleData.segments.filter(function (s) {
      return s.hasLocalized;
    }).length;
    edLastServerSaveTime = Date.now();
    edRenderStats();
    edUpdateProgress();
    edUpdateSaveStatusBar();
    // "Vista allt" said it had failed, and now nothing is unsaved.
    var globalInd = document.getElementById('global-save-indicator');
    if (
      globalInd.textContent === UI.save.errorIndicator &&
      Object.keys(edPendingChanges).length === 0
    ) {
      globalInd.textContent = '';
    }
  }

  async function edSaveSingleSegment(segmentId) {
    var pressedAt = performance.now(); // E2: when the editor asked, though the save may wait in the line (htmlUtils.js)
    var unit = edUnit;
    var seg = edFindSegment(segmentId);

    // Validate before saving
    var validation = edValidateSegmentEdit(seg.en, seg.faithful, edTextNow(seg));
    if (validation.blocked) {
      alert(UI.confirm.validationBlocked + validation.blocked.join('\n'));
      return;
    }
    if (validation.warnings) {
      if (
        !confirm(
          UI.confirm.validationWarnings +
            validation.warnings.join('\n') +
            UI.confirm.validationContinue
        )
      ) {
        return;
      }
    }

    if (unit.waiting.has(segmentId)) return; // the save that waits will take the text of its turn
    // A text that is not changed can be saved as it is: it becomes the localized one. A press while a save of the
    // segment is on its way asks for that only if something was typed since.
    var asItIs = !edPendingChanges[segmentId] && unit.sending.indexOf(segmentId) === -1;
    unit.waiting.add(segmentId);
    edShowIndicator(seg);

    await edSave({
      path: 'save',
      pressedAt: pressedAt,
      keys: function () {
        return asItIs || edPendingChanges[segmentId] ? [segmentId] : [];
      },
      show: function (state) {
        unit.waiting.delete(segmentId);
        edShowIndicator(seg);
        var said = {
          sending: [UI.save.saving, 'saving'],
          failed: [UI.save.errorIndicator, 'error'],
          conflict: [UI.save.conflict, 'error'],
        }[state];
        // Refused, and the row holds the saved text again: nothing of it is unsaved.
        if (state === 'failed' && !asItIs && !edPendingChanges[segmentId]) return;
        var ind = document.getElementById('ind-' + edCssId(segmentId));
        if (!said || !ind) return;
        ind.textContent = said[0];
        ind.className = 'save-indicator ' + said[1];
      },
      conflictQuestion: ED_CONFLICT_QUESTION,
    });
  }

  async function edSaveAllSegments() {
    var pressedAt = performance.now(); // E2: when the editor asked, though the save may wait in the line (htmlUtils.js)
    var unit = edUnit;
    if (unit.bulk) return;
    var keys = Object.keys(edPendingChanges);
    if (keys.length === 0) {
      alert(UI.alert.noUnsavedChanges);
      return;
    }

    // Validate all pending segments before bulk save
    var allBlocked = [];
    keys.forEach(function (segmentId) {
      var seg = edFindSegment(segmentId);
      var v = edValidateSegmentEdit(seg.en, seg.faithful, edTextNow(seg));
      if (v.blocked) allBlocked.push(segmentId + ': ' + v.blocked.join(', '));
    });
    if (allBlocked.length > 0) {
      alert(UI.confirm.bulkValidationBlocked + allBlocked.join('\n'));
      return;
    }

    unit.bulk = true;
    var saveAllBtn = document.getElementById('btn-save-all');
    saveAllBtn.disabled = true;
    saveAllBtn.classList.add('btn-loading');
    edShowBulk('sending', keys.length);
    try {
      await edSave({
        path: 'save-all',
        pressedAt: pressedAt,
        keys: function () {
          return Object.keys(edPendingChanges);
        },
        show: edShowBulk,
        conflictQuestion: ED_CONFLICT_QUESTION,
      });
    } finally {
      unit.bulk = false;
      if (edUnit === unit) edReleaseBulkButton(); // another unit's button is its own
    }
  }

  /** Draw the rows again, and leave the person in the box they type in: a save can land while they do. */
  function edDrawRowsAgain() {
    var at = document.activeElement;
    var place = /^ta-/.test(at.id) && {
      selection: [at.selectionStart, at.selectionEnd, at.selectionDirection],
      scrollTop: at.scrollTop,
    };
    edRenderSegments();
    var ta = place && document.getElementById(at.id);
    if (!ta) return; // in no box, or the filter hides its row now
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(...place.selection);
    ta.scrollTop = place.scrollTop;
  }

  /** What stands beside "Vista allt" (edSave's `show`). */
  function edShowBulk(state, detail) {
    var globalInd = document.getElementById('global-save-indicator');
    globalInd.className = 'save-indicator';
    if (state === 'sending') {
      globalInd.textContent = UI.localization.savingBulk(detail);
      globalInd.classList.add('saving');
    } else if (state === 'failed' || state === 'conflict') {
      globalInd.textContent = state === 'failed' ? UI.save.errorIndicator : UI.save.conflict;
      globalInd.classList.add('error');
    } else if (state === 'unsent') {
      globalInd.textContent = '';
    } else {
      var saved = detail.pending
        ? 'Sent í yfirlestur (' + detail.submittedSegments + ')'
        : UI.localization.savedBulk(detail.savedSegments);
      globalInd.textContent = saved;
      globalInd.classList.add('saved');
      setTimeout(function edClearSaid() {
        if (globalInd.textContent === saved) globalInd.textContent = '';
      }, 3000);

      edDrawRowsAgain();
      edLoadReviewState();

      // Reset autosave timer to avoid redundant save right after manual save
      if (edAutoSaveTimer) clearInterval(edAutoSaveTimer);
      edAutoSaveTimer = setInterval(edAutoSave, ED_AUTOSAVE_MS);
    }
  }

  function edReleaseBulkButton() {
    var saveAllBtn = document.getElementById('btn-save-all');
    saveAllBtn.disabled = false;
    saveAllBtn.classList.remove('btn-loading');
  }

  /** The "Vista allt" of a unit that was left, or was loaded again, says nothing in the next one. */
  function edResetBulk() {
    edReleaseBulkButton();
    document.getElementById('global-save-indicator').textContent = '';
  }

  function edCopyFaithful(segmentId) {
    var seg = edModuleData.segments.find(function (s) {
      return s.segmentId === segmentId;
    });
    if (!seg) return;

    var ta = document.getElementById('ta-' + edCssId(segmentId));
    if (ta) {
      ta.value = seg.faithful;
      edOnSegmentEdit(segmentId);
    }
  }

  // ----------------------------------------------------------------
  // BACK BUTTON
  // ----------------------------------------------------------------

  /**
   * Whether leaving now would drop something. That is an unsaved change, or the save of a row as it is
   * (edSaveSingleSegment), which holds none: it ends with the unit like any other.
   */
  function edLeavingDropsWork() {
    return (
      Object.keys(edPendingChanges).length > 0 ||
      (edUnit !== null && (edUnit.waiting.size > 0 || edUnit.sending.length > 0))
    );
  }

  document.getElementById('btn-back').addEventListener('click', function () {
    if (edLeavingDropsWork()) {
      if (!confirm(UI.confirm.leaveUnsaved)) return;
    }
    edClearDraft();
    if (edDraftTimer) clearInterval(edDraftTimer);
    if (edAutoSaveTimer) clearInterval(edAutoSaveTimer);
    tabGuard.release();
    document.getElementById('editor-container').style.display = 'none';
    document.getElementById('module-selector').style.display = 'block';
    document.getElementById('save-status-bar').style.display = 'none';
    edModuleData = null;
    edPendingChanges = {};
    edSelectedCategories = {};
    edLastServerSaveTime = null;
    // Its saves end here, the one waiting to be tried again too: the question above was about them.
    var left = edUnit;
    edUnit = null;
    edOpening = null; // and a reload of it that is under way
    left.wake();
    edCloseVersionHistory(); // its versions; left open, the list would restore whatever unit is opened next
  });

  // ----------------------------------------------------------------
  // SAVE ALL BUTTON
  // ----------------------------------------------------------------

  document.getElementById('btn-save-all').addEventListener('click', edSaveAllSegments);

  // ================================================================
  // VERSION HISTORY (revert a module to a previous localized snapshot)
  // ================================================================

  /** Format a SQLite UTC datetime ("YYYY-MM-DD HH:MM:SS") for display. */
  function edVhFormatDate(raw) {
    if (!raw) return '';
    const d = new Date(raw.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? raw : d.toLocaleString('is-IS');
  }

  function edCloseVersionHistory() {
    document.getElementById('ed-vh-overlay').classList.remove('active');
  }

  async function edOpenVersionHistory() {
    const overlay = document.getElementById('ed-vh-overlay');
    const list = document.getElementById('ed-vh-list');
    list.innerHTML = '<div class="vh-empty">Hleður…</div>';
    overlay.classList.add('active');

    try {
      const data = await fetchJson(
        `${ED_API_BASE}/${edCurrentBook}/${edCurrentChapter}/${edCurrentModuleId}/versions`,
        { credentials: 'include' }
      );
      const versions = data.versions || [];
      if (versions.length === 0) {
        list.innerHTML =
          '<div class="vh-empty">Engar eldri útgáfur. Útgáfur verða til þegar staðfærsla er vistuð.</div>';
        return;
      }

      const newest = versions[0].version;
      list.innerHTML = versions
        .map((v) => {
          const who = v.applied_by ? escapeHtml(v.applied_by) : '—';
          const when = escapeHtml(edVhFormatDate(v.applied_at));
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
          edRestoreToVersion(parseInt(btn.getAttribute('data-version'), 10), btn)
        );
      });
    } catch (err) {
      list.innerHTML =
        '<div class="vh-empty">Villa við að sækja sögu: ' + escapeHtml(err.message) + '</div>';
    }
  }

  async function edRestoreToVersion(version, button) {
    const ok = window.confirm(
      'Færa þessa einingu aftur í útgáfu ' +
        version +
        '?\n\nNúverandi efni er fyrst vistað sem ný útgáfa, svo þetta er afturkræft.'
    );
    if (!ok) return;

    const unit = edUnit;
    const unsaved = Object.entries(edPendingChanges).map(([id, change]) => [id, change.content]);
    edSetDisabled([button], true); // asked for: it may have to wait
    await edInTurn(unit.url, async function () {
      try {
        if (!(await edStillSignedIn())) return; // it has waited since the press
        const result = await fetchJson(`${unit.url}/restore/${version}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        });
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
        // The unit was left meanwhile: what is open now is another one, with unsaved text of its own.
        if (!edShowsUnit(unit)) return;
        edCloseVersionHistory();
        // A pre-restore draft is stale by definition — the restore snapshot preserves that content (final-review F3).
        // So what was unsaved when the person agreed goes; what was typed since is kept, as by any reload. This comes
        // before the drafts are cleared, because the draft timer ticks during the reload and would write it back. The
        // file's new time is left to the reload: should it fail, the rows still hold the old texts, and a save of one
        // must be refused, not written over the restored version. A page that knew of no file has no time to be refused
        // for, so it gets one that no file has.
        for (const [segmentId, content] of unsaved) {
          if (edPendingChanges[segmentId]?.content === content) delete edPendingChanges[segmentId];
        }
        edClearDraft();
        if (edLastModified === null) edLastModified = 0;
        await edReload();
      } catch (err) {
        edSetDisabled([button], false);
        alert(UI.common.errorPrefix + err.message);
      }
    });
  }

  document.getElementById('ed-btn-history').addEventListener('click', edOpenVersionHistory);
  document.getElementById('ed-vh-close').addEventListener('click', edCloseVersionHistory);
  document.getElementById('ed-vh-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'ed-vh-overlay') edCloseVersionHistory();
  });

  // ----------------------------------------------------------------
  // FILTERS
  // ----------------------------------------------------------------

  document.getElementById('filter-type').addEventListener('change', edRenderSegments);
  (function edBuildCategoryFilter() {
    var sel = document.getElementById('filter-category');
    var html = '<option value="all">' + escapeHtml(UI.localization.allCategories) + '</option>';
    Object.keys(UI.localizationCategory).forEach(function (key) {
      html +=
        '<option value="' + key + '">' + escapeHtml(UI.localizationCategory[key]) + '</option>';
    });
    sel.innerHTML = html;
  })();
  document.getElementById('filter-category').addEventListener('change', edRenderSegments);

  // ----------------------------------------------------------------
  // WARN BEFORE LEAVING WITH UNSAVED CHANGES
  // ----------------------------------------------------------------

  window.addEventListener('beforeunload', function (e) {
    if (edAutoSaveTimer) {
      clearInterval(edAutoSaveTimer);
      edAutoSaveTimer = null;
    }
    if (edDraftTimer) {
      clearInterval(edDraftTimer);
      edDraftTimer = null;
    }
    // Closing the tab also drops an approval or a rejection that waits in the line. "Til baka" does not.
    if (edLeavingDropsWork() || edJudging.size > 0) {
      edSaveDraft(); // last-chance save to localStorage
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Save drafts on auth expiry (before 401 redirect)
  window.addEventListener('auth-expired', function () {
    if (Object.keys(edPendingChanges).length > 0) edSaveDraft();
    edNothingWaits();
  });

  /**
   * §C218: a page restored from the back-forward cache keeps the person it learned and the unit it had open, while
   * someone else may have signed in meanwhile in this same tab. So it asks again who is signed in: someone else, or
   * nobody, and it reloads, which learns it again. Could not ask: it stays as it is. A page that never learned anyone
   * has nothing of anyone's to protect. Returns the ask, for a test to wait on.
   * @param {PageTransitionEvent} event
   */
  function askAgainOnRestore(event) {
    if (!event.persisted || typeof userStorage.userId() !== 'string') return undefined;
    return userStorage.signedInNow().then(function (now) {
      if (signedInChanged(now)) window.location.reload();
    });
  }
  window.addEventListener('pageshow', askAgainOnRestore);

  // ----------------------------------------------------------------
  // KEYBOARD SHORTCUTS
  // ----------------------------------------------------------------
  document.addEventListener('keydown', function (e) {
    // Escape key: go back to module list (with unsaved-changes guard)
    if (e.key === 'Escape' && edModuleData) {
      if (Object.keys(edPendingChanges).length > 0) {
        if (!confirm(UI.confirm.leaveUnsaved)) return;
      }
      document.getElementById('btn-back').click();
    }
  });

  // ----------------------------------------------------------------
  // EDITOR HELPERS
  // ----------------------------------------------------------------

  function edHighlightMath(html) {
    return html.replace(/\[\[MATH:(\d+)\]\]/g, '<span class="math-placeholder">[[MATH:$1]]</span>');
  }

  /**
   * Render markdown preview from raw segment text (localization editor).
   */
  function edRenderMarkdownPreview(text) {
    if (!text) return '';
    var html = escapeHtml(text);
    html = html.replace(/\[\[MATH:(\d+)\]\]/g, '<span class="math-placeholder">[[MATH:$1]]</span>');
    html = html.replace(
      /\[\[MEDIA:(\d+)\]\]/g,
      '<span class="math-placeholder" title="Mynd/mi\u00F0ill">[[MEDIA:$1]]</span>'
    );
    html = html.replace(
      /\[\[SPACE(?::(\d+))?\]\]/g,
      '<span class="preview-br" title="Bil">\u00B7</span>'
    );
    html = html.replace(/\[\[BR\]\]/g, '<span class="preview-br">[BR]</span><br>');
    html = html.replace(
      /\[#([A-Za-z0-9_.-]+)\]/g,
      '<span class="xref-chip" title="Tilv\u00EDsun: $1">&#128247;</span>'
    );
    html = html.replace(
      /\[([A-Za-z0-9_.-]+)#([A-Za-z0-9_.-]+)\]/g,
      '<span class="xref-chip" title="Skjal: $1, tilv\u00EDsun: $2">&#128247;</span>'
    );
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, text, url) {
      if (url.charAt(0) === '#') {
        return '<span class="link-chip" title="Hlekkur: ' + url + '">' + text + ' &#128279;</span>';
      }
      return (
        '<span class="link-chip" title="Skjalhlekkur: ' + url + '">' + text + ' &#128279;</span>'
      );
    });
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
    html = html.replace(/__(.+?)__/g, '<span class="preview-term">$1</span>');
    html = html.replace(/(?<!~)~(?!~)(.+?)(?<!~)~(?!~)/g, '<sub>$1</sub>');
    html = html.replace(/\^(.+?)\^/g, '<sup>$1</sup>');
    html = html.replace(/\+\+(.+?)\+\+/g, '<u>$1</u>');
    // B4 id-anchored markers
    html = html.replace(/\[\[term:([^|\]]+)\|[^\]]+\]\]/g, '<span class="preview-term">$1</span>');
    html = html.replace(/\[\[term:([^\]]+)\]\]/g, '<span class="preview-term">$1</span>');
    html = html.replace(
      /\[\[fn:([^|\]]+)\|[^\]]+\]\]/g,
      '<span class="xref-chip" title="Neðanmálsgrein">†$1</span>'
    );
    html = html.replace(
      /\[\[fn:([^\]]+)\]\]/g,
      '<span class="xref-chip" title="Neðanmálsgrein">†$1</span>'
    );
    html = html.replace(/\[\[u:([^\]]+)\]\]/g, '<u>$1</u>');
    html = html.replace(
      /\[\[em:([^|\]]+)\|[^\]]+\]\]/g,
      '<span style="color:#d32f2f;font-weight:bold">$1</span>'
    );
    html = html.replace(/\{=(.+?)=\}/g, '<span style="color:#d32f2f;font-weight:bold">$1</span>');
    html = html.replace(
      /\[(?:footnote|ne\u00F0anm\u00E1lsgrein): (.+?)\]/g,
      '<span class="xref-chip" title="Ne\u00F0anm\u00E1lsgrein">\u2020$1</span>'
    );
    return html;
  }

  function edCssId(segmentId) {
    return segmentId.replace(/[^a-zA-Z0-9-]/g, '_');
  }

  // 5B: Category badge labels (Icelandic)
  var edCategoryLabels = UI.localizationCategory;

  /**
   * §C210: the category a segment's picker shows — and so the one a save sends.
   * An explicit choice wins (even "none"), then the pending change's, then the
   * segment's latest saved category.
   */
  function edShownCategory(segmentId) {
    if (Object.prototype.hasOwnProperty.call(edSelectedCategories, segmentId)) {
      return edSelectedCategories[segmentId];
    }
    var pending = edPendingChanges[segmentId];
    if (pending && pending.category) return pending.category;
    return edSegmentCategories[segmentId] || '';
  }

  /** §C210: one category picker per row; options from UI.localizationCategory. */
  function edRenderCategoryPicker(segmentId) {
    var shown = edShownCategory(segmentId);
    var opts = '<option value="">' + escapeHtml(UI.localization.categoryPlaceholder) + '</option>';
    Object.keys(UI.localizationCategory).forEach(function (key) {
      opts +=
        '<option value="' +
        key +
        '"' +
        (key === shown ? ' selected' : '') +
        '>' +
        escapeHtml(UI.localizationCategory[key]) +
        '</option>';
    });
    return (
      '<select class="loc-category-select" id="cat-' +
      edCssId(segmentId) +
      '" title="' +
      escapeHtml(UI.localization.categoryTitle) +
      '" onchange="edOnCategoryChange(\'' +
      segmentId +
      '\', this.value)">' +
      opts +
      '</select>'
    );
  }

  function edOnCategoryChange(segmentId, value) {
    edSelectedCategories[segmentId] = value;
    if (edPendingChanges[segmentId]) {
      edPendingChanges[segmentId].category = value;
      edSaveDraft();
    }
  }

  /**
   * §C210: after a save, record the category it carried as saved and redraw the row's badge. A choice made since it was
   * sent stays for the next save.
   * @param {{segmentId: string, category?: string}} item - as it was sent
   */
  function edRecordSavedCategory(item) {
    var segmentId = item.segmentId;
    var category = item.category || '';
    if (edSelectedCategories[segmentId] === category) delete edSelectedCategories[segmentId];
    if (!category) return;
    edSegmentCategories[segmentId] = category;
    var row = document.getElementById('row-' + edCssId(segmentId));
    var ind = document.getElementById('ind-' + edCssId(segmentId));
    if (!row || !ind) return;
    var old = row.querySelector('.seg-category-badge');
    if (old) old.remove();
    ind.insertAdjacentHTML('afterend', edRenderCategoryBadge(segmentId));
  }

  /** §C210: what a save sends of these segments: the text each row holds now, and the category it shows. */
  function edSegmentsPayload(segmentIds) {
    return segmentIds.map(function (segmentId) {
      var item = { segmentId: segmentId, content: edTextNow(edFindSegment(segmentId)) };
      var category = edShownCategory(segmentId);
      if (category) item.category = category;
      return item;
    });
  }

  /**
   * Render a small category badge for a segment if it has been localized with a category.
   * Uses edSegmentCategories lookup (populated from edit history on module load).
   */
  function edRenderCategoryBadge(segmentId) {
    var category = edSegmentCategories[segmentId];
    if (!category) return '';
    var label = edCategoryLabels[category] || category;
    return (
      '<span class="seg-category-badge ' +
      escapeHtml(category) +
      '">' +
      escapeHtml(label) +
      '</span>'
    );
  }

  // ----------------------------------------------------------------
  // SEGMENT HISTORY POPOVER
  // ----------------------------------------------------------------

  var edOpenPopover = null;

  function edClosePopover() {
    if (edOpenPopover) {
      edOpenPopover.remove();
      edOpenPopover = null;
    }
  }

  // Close popover on outside click
  document.addEventListener('click', function (e) {
    if (
      edOpenPopover &&
      !edOpenPopover.contains(e.target) &&
      !e.target.closest('.btn-history-seg')
    ) {
      edClosePopover();
    }
  });

  async function edShowHistory(segmentId, _btn) {
    // Toggle off if already showing for this segment
    var container = document.getElementById('hist-' + edCssId(segmentId));
    if (edOpenPopover && edOpenPopover.parentElement === container) {
      edClosePopover();
      return;
    }
    edClosePopover();

    var popover = document.createElement('div');
    popover.className = 'history-popover';
    popover.innerHTML =
      '<div class="history-popover-header"><span>' +
      UI.history.title +
      '</span></div>' +
      '<div style="text-align:center;padding:var(--spacing-sm);color:var(--text-muted)"><span class="spinner"></span> Hle\u00F0ur...</div>';
    container.appendChild(popover);
    edOpenPopover = popover;

    try {
      var data = await fetchJson(
        ED_API_BASE +
          '/' +
          edCurrentBook +
          '/' +
          edCurrentChapter +
          '/' +
          edCurrentModuleId +
          '/' +
          encodeURIComponent(segmentId) +
          '/history',
        { credentials: 'include' }
      );

      if (!data.history || data.history.length === 0) {
        popover.innerHTML =
          '<div class="history-popover-header"><span>Breytingasaga</span>' +
          '<button class="btn-close" onclick="edClosePopover()" style="font-size:1rem">&times;</button></div>' +
          '<div style="text-align:center;padding:var(--spacing-sm);color:var(--text-muted)">' +
          UI.history.empty +
          '</div>';
        return;
      }

      var html =
        '<div class="history-popover-header"><span>Breytingasaga (' +
        data.history.length +
        ')</span>' +
        '<button class="btn-close" onclick="edClosePopover()" style="font-size:1rem">&times;</button></div>';

      for (var i = 0; i < data.history.length; i++) {
        var entry = data.history[i];
        var dateStr = new Date(entry.created_at + 'Z').toLocaleString('is-IS', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        var prevTrunc = (entry.previous_content || '').substring(0, 60);
        var newTrunc = (entry.new_content || '').substring(0, 60);
        var catBadge = entry.category
          ? '<span class="category-badge ' +
            escapeHtml(entry.category) +
            '">' +
            escapeHtml(UI.localizationCategory[entry.category] || entry.category) +
            '</span>'
          : '';

        html +=
          '<div class="history-entry">' +
          '<div class="history-meta">' +
          '<span>' +
          escapeHtml(entry.editor_username) +
          '</span>' +
          '<span>' +
          escapeHtml(dateStr) +
          '</span>' +
          '</div>' +
          '<div class="history-diff">' +
          '<span class="history-prev" title="' +
          escapeHtml(entry.previous_content) +
          '">' +
          escapeHtml(prevTrunc) +
          '</span>' +
          '<span class="history-arrow">\u2192</span>' +
          '<span class="history-new" title="' +
          escapeHtml(entry.new_content) +
          '">' +
          escapeHtml(newTrunc) +
          '</span>' +
          '<button class="btn-history-restore" data-restore-idx="' +
          i +
          '" title="Setja \u00FEessa \u00FAtg\u00E1fu \u00ED textareitinn">Endurheimta</button>' +
          '</div>' +
          catBadge +
          '</div>';
      }
      popover.innerHTML = html;

      // Attach restore button handlers
      var historyEntries = data.history;
      popover.querySelectorAll('.btn-history-restore').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var idx = parseInt(btn.getAttribute('data-restore-idx'));
          var content = historyEntries[idx].new_content || '';
          var ta = document.getElementById('ta-' + edCssId(segmentId));
          if (ta) {
            ta.value = content;
            edOnSegmentEdit(segmentId);
            edClosePopover();
          }
        });
      });
    } catch (err) {
      popover.innerHTML =
        '<div class="history-popover-header"><span>Breytingasaga</span>' +
        '<button class="btn-close" onclick="edClosePopover()" style="font-size:1rem">&times;</button></div>' +
        '<div style="text-align:center;padding:var(--spacing-sm);color:var(--error)">Villa: ' +
        escapeHtml(err.message) +
        '</div>';
    }
  }

  // ================================================================
  //
  //   REVIEW VIEW — All JS from localization-review.html
  //
  // ================================================================

  let _currentUser = null; // set by onUserReady(); booksHeld() reads its role and books
  let rvCurrentSectionId = null;
  let rvCurrentSuggestions = [];
  let rvCurrentFilter = 'all';
  let rvEditingSuggestionId = null;

  // ----------------------------------------------------------------
  // REVIEW: Event Listeners
  // ----------------------------------------------------------------

  function rvSetupEventListeners() {
    document.getElementById('rv-book-select').addEventListener('change', async function (e) {
      var bookSlug = e.target.value;
      if (bookSlug) {
        await rvLoadChapters(bookSlug);
      } else {
        rvResetSelectors(['rv-chapter-select', 'rv-section-select']);
      }
    });

    document.getElementById('rv-chapter-select').addEventListener('change', async function (e) {
      var chapterNum = e.target.value;
      var bookSlug = document.getElementById('rv-book-select').value;
      if (bookSlug && chapterNum) {
        await rvLoadSections(bookSlug, chapterNum);
      } else {
        rvResetSelectors(['rv-section-select']);
      }
    });

    document.getElementById('rv-section-select').addEventListener('change', function () {
      var sectionId = document.getElementById('rv-section-select').value;
      document.getElementById('rv-load-btn').disabled = !sectionId;
    });
  }

  // ----------------------------------------------------------------
  // REVIEW: Load books / chapters / sections
  // ----------------------------------------------------------------

  /**
   * The books this user localizes: every book for an admin, the books they hold for anyone else. Both tabs' book
   * lists (rvLoadBooks, edLoadBooks) come from addresses that answer with every registered book. In the review
   * tab the section list's route refuses a book the user does not hold, so offering one led only to "Villa". In
   * the editor tab such a book can be read, and every save in it is refused. The server decides; this keeps the
   * lists honest.
   */
  function booksHeld(books) {
    if (isAdmin()) return books;
    var held = (_currentUser && _currentUser.books) || [];
    return books.filter(function (book) {
      return held.indexOf(book.slug) !== -1;
    });
  }

  function isAdmin() {
    return !!_currentUser && _currentUser.role === 'admin';
  }

  async function rvLoadBooks() {
    try {
      var data = await fetchJson('/api/admin/books');
      var select = document.getElementById('rv-book-select');
      var books = booksHeld(data.books);

      // Someone who holds none of the listed books has nothing to choose. The list says so itself, where
      // "Veldu bók..." would stand. An admin is offered every book, so an empty list is not about what they
      // hold, and it keeps its prompt.
      if (books.length === 0 && !isAdmin()) {
        var line = document.createElement('option');
        line.value = '';
        line.textContent = UI.localization.noBooksHeld;
        select.replaceChildren(line);
        return;
      }

      books.forEach(function (book) {
        select.innerHTML +=
          '<option value="' + escapeHtml(book.slug) + '">' + escapeHtml(book.titleIs) + '</option>';
      });
    } catch (err) {
      console.error('Failed to load books:', err);
    }
  }

  async function rvLoadChapters(bookSlug) {
    var select = document.getElementById('rv-chapter-select');
    select.innerHTML = '<option value="">' + UI.common.loading + '</option>';
    select.disabled = true;
    rvResetSelectors(['rv-section-select']);

    try {
      var data = await fetchJson('/api/books/' + bookSlug);

      select.innerHTML = '<option value="">' + UI.common.selectChapter + '</option>';
      data.chapters.forEach(function (ch) {
        select.innerHTML +=
          '<option value="' +
          ch.chapter +
          '">' +
          chapterLabel.full(ch.chapter) +
          ': ' +
          escapeHtml(ch.titleIs || ch.title) +
          '</option>';
      });
      select.disabled = false;
    } catch {
      select.innerHTML = '<option value="">' + UI.common.error + '</option>';
    }
  }

  async function rvLoadSections(bookSlug, chapterNum) {
    var select = document.getElementById('rv-section-select');
    select.innerHTML = '<option value="">' + UI.common.loading + '</option>';
    select.disabled = true;

    try {
      var data = await fetchJson('/api/sections/' + bookSlug + '/' + chapterNum);

      select.innerHTML = '<option value="">' + UI.common.selectOption + '...</option>';
      data.sections.forEach(function (sec) {
        var status =
          sec.status === 'localization_in_progress'
            ? ' (\u00ED vinnslu)'
            : sec.status === 'faithful_approved'
              ? ' (tilb\u00FAinn)'
              : '';
        select.innerHTML +=
          '<option value="' + sec.id + '">' + escapeHtml(sec.sectionNum) + status + '</option>';
      });
      select.disabled = false;
    } catch {
      select.innerHTML = '<option value="">' + UI.common.error + '</option>';
    }
  }

  function rvResetSelectors(ids) {
    ids.forEach(function (id) {
      var el = document.getElementById(id);
      el.innerHTML = '<option value="">' + UI.common.selectOption + '</option>';
      el.disabled = true;
    });
    document.getElementById('rv-load-btn').disabled = true;
  }

  // ----------------------------------------------------------------
  // REVIEW: Load section
  // ----------------------------------------------------------------

  async function rvLoadSection() {
    var sectionId = document.getElementById('rv-section-select').value;
    if (!sectionId) return;
    await rvLoadSectionById(parseInt(sectionId, 10));
  }

  // Track the current section's metadata for module-based API calls
  var rvCurrentSectionMeta = null;

  async function rvLoadSectionById(sectionId) {
    rvCurrentSectionId = sectionId;

    // Update URL
    var url = new URL(window.location);
    url.searchParams.set('sectionId', sectionId);
    window.history.pushState({}, '', url);

    // Hide selector, show interface
    document.getElementById('rv-section-selector').style.display = 'none';
    document.getElementById('rv-review-interface').style.display = 'block';

    try {
      // Step 1: Get section metadata (book, chapter, moduleId) from sections API
      var section = await fetchJson('/api/sections/' + sectionId);

      rvCurrentSectionMeta = {
        bookSlug: section.bookSlug,
        chapterNum: section.chapterNum,
        moduleId: section.moduleId,
        sectionNum: section.sectionNum,
        titleEn: section.titleEn,
        status: section.status,
      };

      document.getElementById('rv-section-title').textContent =
        section.sectionNum + ' - ' + (section.titleEn || 'Hluti');
      document.getElementById('rv-section-status').textContent = rvFormatStatus(section.status);

      // Step 2: Load content via localization-editor API (module-based)
      await rvLoadPanelContent(rvCurrentSectionMeta);
      await rvLoadSuggestions();

      // Step 3: Load edit history via localization-editor history endpoint
      if (rvCurrentSectionMeta.moduleId) {
        try {
          var historyData = await fetchJson(
            '/api/localization-editor/' +
              rvCurrentSectionMeta.bookSlug +
              '/' +
              rvCurrentSectionMeta.chapterNum +
              '/' +
              rvCurrentSectionMeta.moduleId +
              '/history'
          );
          if (historyData.history && historyData.history.length > 0) {
            rvRenderLogEntries(historyData.history);
          }
        } catch (histErr) {
          console.warn('Could not load history:', histErr.message);
        }
      }
    } catch (err) {
      console.error('Failed to load section:', err);
      alert(UI.common.errorPrefix + err.message);
    }
  }

  async function rvLoadPanelContent(sectionMeta) {
    var faithfulEl = document.getElementById('rv-faithful-content');

    try {
      // Use the localization-editor endpoint to load EN + faithful IS + localized IS
      var data = await fetchJson(
        '/api/localization-editor/' +
          sectionMeta.bookSlug +
          '/' +
          sectionMeta.chapterNum +
          '/' +
          sectionMeta.moduleId
      );

      if (data.segments && data.segments.length > 0) {
        // Build a preview from the faithful IS segments
        var faithfulHtml = data.segments
          .map(function (seg) {
            var text = seg.faithful || seg.mt || '';
            return '<p>' + escapeHtml(text) + '</p>';
          })
          .join('');
        faithfulEl.innerHTML =
          faithfulHtml ||
          '<p class="placeholder-text">Tr\u00FA \u00FE\u00FD\u00F0ing ekki tilt\u00E6k.</p>';
      } else {
        faithfulEl.innerHTML =
          '<p class="placeholder-text">Tr\u00FA \u00FE\u00FD\u00F0ing ekki tilt\u00E6k.</p>';
      }
    } catch {
      faithfulEl.innerHTML =
        '<p class="placeholder-text">Villa vi\u00F0 a\u00F0 hla\u00F0a \u00FE\u00FD\u00F0ingu.</p>';
    }

    var localizedEl = document.getElementById('rv-localized-content');
    localizedEl.innerHTML = faithfulEl.innerHTML;
  }

  // ----------------------------------------------------------------
  // REVIEW: Suggestions
  // ----------------------------------------------------------------

  async function rvLoadSuggestions() {
    try {
      var data = await fetchJson('/api/suggestions/' + rvCurrentSectionId);

      rvCurrentSuggestions = data.suggestions || [];
      rvUpdateStats(data.stats);
      rvRenderSuggestions();
    } catch (err) {
      console.error('Failed to load suggestions:', err);
      document.getElementById('rv-suggestions-list').innerHTML =
        '<p class="placeholder-text error-text">Villa vi\u00F0 a\u00F0 hla\u00F0a till\u00F6gum.</p>';
    }
  }

  function rvUpdateStats(stats) {
    document.getElementById('rv-stat-total').textContent = stats?.total || 0;
    document.getElementById('rv-stat-pending').textContent = stats?.byStatus?.pending || 0;
    document.getElementById('rv-stat-accepted').textContent =
      (stats?.byStatus?.accepted || 0) + (stats?.byStatus?.modified || 0);
    document.getElementById('rv-stat-rejected').textContent = stats?.byStatus?.rejected || 0;
  }

  function rvRenderSuggestions() {
    var list = document.getElementById('rv-suggestions-list');

    var filtered =
      rvCurrentFilter === 'all'
        ? rvCurrentSuggestions
        : rvCurrentSuggestions.filter(function (s) {
            if (rvCurrentFilter === 'accepted') {
              return s.status === 'accepted' || s.status === 'modified';
            }
            return s.status === rvCurrentFilter;
          });

    if (filtered.length === 0) {
      list.innerHTML = '<p class="placeholder-text">' + UI.alert.noPendingSuggestions + '</p>';
      return;
    }

    // Arrow SVG
    var arrowSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>';
    var checkSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    var editSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>';
    var xSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

    list.innerHTML = filtered
      .map(function (s) {
        var actionsHtml;
        if (s.status === 'pending') {
          actionsHtml =
            '<button class="btn btn-sm btn-success" onclick="rvAcceptSuggestion(' +
            s.id +
            ')">' +
            checkSvg +
            ' Sam\u00FEykkja</button>' +
            '<button class="btn btn-sm btn-secondary" onclick="rvEditSuggestion(' +
            s.id +
            ')">' +
            editSvg +
            ' Breyta</button>' +
            '<button class="btn btn-sm btn-secondary" onclick="rvRejectSuggestion(' +
            s.id +
            ')">' +
            xSvg +
            ' Hafna</button>';
        } else {
          actionsHtml =
            '<span class="status-label status-' +
            s.status +
            '">' +
            rvFormatSuggestionStatus(s.status) +
            '</span>';
        }

        return (
          '<div class="suggestion-item suggestion-' +
          s.status +
          '" data-id="' +
          s.id +
          '">' +
          '<div class="suggestion-type">' +
          '<span class="type-badge type-' +
          s.type +
          '">' +
          rvFormatType(s.type) +
          '</span>' +
          '<span class="line-number">L\u00EDna ' +
          s.lineNumber +
          '</span>' +
          '</div>' +
          '<div class="suggestion-content">' +
          '<div class="original"><label>Upprunalegt:</label><span>' +
          escapeHtml(s.originalText) +
          '</span></div>' +
          '<div class="suggestion-arrow">' +
          arrowSvg +
          '</div>' +
          '<div class="suggested"><label>Till\u00F6ga:</label><span>' +
          escapeHtml(s.reviewerModifiedText || s.suggestedText) +
          '</span>' +
          (s.status === 'modified' ? '<em>(breytt)</em>' : '') +
          '</div>' +
          '</div>' +
          '<div class="suggestion-context">' +
          escapeHtml(s.context || '') +
          '</div>' +
          '<div class="suggestion-actions">' +
          actionsHtml +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function rvFilterSuggestions(filter) {
    rvCurrentFilter = filter;

    document.querySelectorAll('.filter-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });

    rvRenderSuggestions();
  }

  async function rvScanForSuggestions() {
    var btn = event.target.closest('button');
    btn.disabled = true;
    var originalHtml = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> ' + UI.localization.scanning;

    try {
      var data = await fetchJson('/api/suggestions/scan/' + rvCurrentSectionId, { method: 'POST' });

      if (data.success) {
        await rvLoadSuggestions();
        alert(UI.alert.scanned(data.suggestionsCount));
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }

  async function rvAcceptSuggestion(id) {
    try {
      var data = await fetchJson('/api/suggestions/' + id + '/accept', { method: 'POST' });

      if (data.success) {
        await rvLoadSuggestions();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  async function rvRejectSuggestion(id) {
    try {
      var data = await fetchJson('/api/suggestions/' + id + '/reject', { method: 'POST' });

      if (data.success) {
        await rvLoadSuggestions();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  function rvEditSuggestion(id) {
    rvEditingSuggestionId = id;
    var suggestion = rvCurrentSuggestions.find(function (s) {
      return s.id === id;
    });

    document.getElementById('edit-original').value = suggestion.originalText;
    document.getElementById('edit-suggested').value = suggestion.suggestedText;
    document.getElementById('edit-modified').value =
      suggestion.reviewerModifiedText || suggestion.suggestedText;

    document.getElementById('edit-modal').style.display = 'flex';
  }

  async function rvSaveModifiedSuggestion() {
    var modifiedText = document.getElementById('edit-modified').value.trim();

    if (!modifiedText) {
      alert(UI.alert.modificationRequired);
      return;
    }

    try {
      var data = await fetchJson('/api/suggestions/' + rvEditingSuggestionId + '/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modifiedText: modifiedText }),
      });

      if (data.success) {
        closeModal('edit-modal');
        await rvLoadSuggestions();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  async function rvAcceptAllPending() {
    var pendingIds = rvCurrentSuggestions
      .filter(function (s) {
        return s.status === 'pending';
      })
      .map(function (s) {
        return s.id;
      });

    if (pendingIds.length === 0) {
      alert(UI.alert.noPendingSuggestions);
      return;
    }

    if (!confirm(UI.confirm.acceptSuggestions(pendingIds.length))) return;

    try {
      var data = await fetchJson('/api/suggestions/' + rvCurrentSectionId + '/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: pendingIds, action: 'accept' }),
      });

      if (data.success) {
        await rvLoadSuggestions();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  async function rvRejectAllPending() {
    var pendingIds = rvCurrentSuggestions
      .filter(function (s) {
        return s.status === 'pending';
      })
      .map(function (s) {
        return s.id;
      });

    if (pendingIds.length === 0) {
      alert(UI.alert.noPendingSuggestions);
      return;
    }

    if (!confirm(UI.confirm.rejectSuggestions(pendingIds.length))) return;

    try {
      var data = await fetchJson('/api/suggestions/' + rvCurrentSectionId + '/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: pendingIds, action: 'reject' }),
      });

      if (data.success) {
        await rvLoadSuggestions();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  async function rvSyncToLog() {
    var accepted = rvCurrentSuggestions.filter(function (s) {
      return s.status === 'accepted' || s.status === 'modified';
    });

    if (accepted.length === 0) {
      alert(UI.alert.noAcceptedSuggestions);
      return;
    }

    try {
      var data = await fetchJson('/api/suggestions/' + rvCurrentSectionId + '/sync-log', {
        method: 'POST',
      });

      if (data.success) {
        alert(UI.alert.syncedEntries(data.entriesCreated));
        await rvReloadHistory();
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  // ----------------------------------------------------------------
  // REVIEW: Log entries
  // ----------------------------------------------------------------

  function rvRenderLogEntries(entries) {
    var list = document.getElementById('rv-log-list');
    var arrowSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>';

    if (!entries || entries.length === 0) {
      list.innerHTML = '<p class="placeholder-text">' + UI.history.noEntries + '</p>';
      return;
    }

    list.innerHTML = entries
      .map(function (e) {
        return (
          '<div class="log-entry">' +
          '<div class="log-type"><span class="type-badge type-' +
          e.type +
          '">' +
          rvFormatLogType(e.type) +
          '</span></div>' +
          '<div class="log-content">' +
          '<span class="log-original">' +
          escapeHtml(e.original) +
          '</span>' +
          arrowSvg +
          '<span class="log-changed">' +
          escapeHtml(e.changedTo) +
          '</span>' +
          '</div>' +
          '<div class="log-reason">' +
          escapeHtml(e.reason) +
          '</div>' +
          (e.location ? '<div class="log-location">' + escapeHtml(e.location) + '</div>' : '') +
          '</div>'
        );
      })
      .join('');
  }

  async function rvReloadHistory() {
    if (!rvCurrentSectionMeta || !rvCurrentSectionMeta.moduleId) return;
    try {
      var historyData = await fetchJson(
        '/api/localization-editor/' +
          rvCurrentSectionMeta.bookSlug +
          '/' +
          rvCurrentSectionMeta.chapterNum +
          '/' +
          rvCurrentSectionMeta.moduleId +
          '/history'
      );
      if (historyData.history) {
        rvRenderLogEntries(historyData.history);
      }
    } catch (err) {
      console.warn('Could not reload history:', err.message);
    }
  }

  function rvAddManualLogEntry() {
    document.getElementById('log-type').value = 'other';
    document.getElementById('log-original').value = '';
    document.getElementById('log-changed').value = '';
    document.getElementById('log-reason').value = '';
    document.getElementById('log-location').value = '';
    document.getElementById('log-modal').style.display = 'flex';
  }

  async function rvSaveLogEntry() {
    var entry = {
      type: document.getElementById('log-type').value,
      original: document.getElementById('log-original').value.trim(),
      changedTo: document.getElementById('log-changed').value.trim(),
      reason: document.getElementById('log-reason').value.trim(),
      location: document.getElementById('log-location').value.trim() || undefined,
    };

    if (!entry.original || !entry.changedTo || !entry.reason) {
      alert(UI.alert.modificationRequired);
      return;
    }

    try {
      if (!rvCurrentSectionMeta || !rvCurrentSectionMeta.moduleId) {
        alert(UI.alert.missingModuleId);
        return;
      }
      var logUrl =
        '/api/localization-editor/' +
        rvCurrentSectionMeta.bookSlug +
        '/' +
        rvCurrentSectionMeta.chapterNum +
        '/' +
        rvCurrentSectionMeta.moduleId +
        '/log';

      var data = await fetchJson(logUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      });

      if (data.success) {
        closeModal('log-modal');
        await rvReloadHistory();
      } else {
        alert(UI.common.errorPrefix + data.message);
      }
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
  }

  // ----------------------------------------------------------------
  // REVIEW: Show selector / navigation
  // ----------------------------------------------------------------

  function rvShowSelector() {
    document.getElementById('rv-review-interface').style.display = 'none';
    document.getElementById('rv-section-selector').style.display = 'block';

    var url = new URL(window.location);
    url.searchParams.delete('sectionId');
    window.history.pushState({}, '', url);

    rvCurrentSectionId = null;
  }

  // ----------------------------------------------------------------
  // REVIEW: Formatting utilities
  // ----------------------------------------------------------------

  function rvFormatStatus(status) {
    return UI.reviewStatus[status] || status;
  }

  function rvFormatType(type) {
    return UI.suggestionType[type] || type;
  }

  function rvFormatSuggestionStatus(status) {
    return UI.suggestionStatus[status] || status;
  }

  function rvFormatLogType(type) {
    return UI.logType[type] || type;
  }

  function rvFormatMarkdownPreview(md) {
    return md
      .replace(/^### (.*$)/gim, '<h3>$1</h3>')
      .replace(/^## (.*$)/gim, '<h2>$1</h2>')
      .replace(/^# (.*$)/gim, '<h1>$1</h1>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
  }

  // ================================================================
  // INITIALIZATION
  // ================================================================

  async function initPage() {
    // Wait for auth before any data loading (prevents race on deep-link URLs)
    await new Promise(function (resolve) {
      if (window.currentUser) {
        onUserReady(window.currentUser);
        resolve();
      } else {
        window.addEventListener('userLoaded', function (e) {
          onUserReady(e.detail);
          resolve();
        });
      }
    });

    // Both tabs' book lists hold the books the user localizes, so they are filled now that the user is known
    await Promise.all([edLoadBooks(), rvLoadBooks()]);

    // Initialize review view event listeners
    rvSetupEventListeners();

    // Check URL params for review deep-link
    var params = new URLSearchParams(window.location.search);
    var sectionId = params.get('sectionId');
    if (sectionId) {
      switchView('review');
      await rvLoadSectionById(parseInt(sectionId, 10));
    }
  }

  function onUserReady(user) {
    _edUserRole = user?.role || 'viewer';
    _currentUser = user;
  }

  initPage();

  // ================================================================
  // EXPOSE TO WINDOW (for HTML onclick handlers)
  // ================================================================
  window.edLoadModule = edLoadModule;
  window.edClosePopover = edClosePopover;
  window.switchView = switchView;
  window.closeModal = closeModal;
  window.edToggleGuidelines = edToggleGuidelines;
  window.rvLoadSection = rvLoadSection;
  window.rvShowSelector = rvShowSelector;
  window.rvScanForSuggestions = rvScanForSuggestions;
  window.rvSyncToLog = rvSyncToLog;
  window.rvAcceptAllPending = rvAcceptAllPending;
  window.rvRejectAllPending = rvRejectAllPending;
  window.rvFilterSuggestions = rvFilterSuggestions;
  window.rvAddManualLogEntry = rvAddManualLogEntry;
  window.rvSaveModifiedSuggestion = rvSaveModifiedSuggestion;
  window.rvSaveLogEntry = rvSaveLogEntry;
  window.edSaveSingleSegment = edSaveSingleSegment;
  window.edOnCategoryChange = edOnCategoryChange;
  window.edCopyFaithful = edCopyFaithful;
  window.edShowHistory = edShowHistory;
  window.rvAcceptSuggestion = rvAcceptSuggestion;
  window.rvRejectSuggestion = rvRejectSuggestion;
  window.rvEditSuggestion = rvEditSuggestion;
  window.rvFormatMarkdownPreview = rvFormatMarkdownPreview;
})(); // end IIFE
