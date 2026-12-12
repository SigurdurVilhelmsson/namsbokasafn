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
  var edSaveInFlight = false; // a bulk save ("Vista allt" or the autosave): one at a time
  // §C218 (D16): the segments whose save has been sent and not yet answered, by its own button or in a bulk save. No
  // second save of such a segment is sent: if the first then failed, its retry would land after the second and put
  // the older text back. Kept when the unit is left or loaded again, because the save goes on.
  const edSegmentsInFlight = new Set();
  // §C218 (D16): the text of each segment's last save whose outcome the page does not know: on its way, or failed and
  // so perhaps in the retry queue, from where it can still land. Until it lands or is refused, the server holds that
  // text or the one before it, so a row counts as saved only when its text equals both (edTrackText). Emptied when a
  // unit opens.
  let edUnsettledTexts = {};
  // §C218 (D16): by the retry queue's key, the pending changes the last save under it was taken from. A replay is
  // recorded on the rows only while they are still the same ones (edOnReplayed).
  const edSentFrom = new Map();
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
    if (edSaveInFlight) return;
    if (!edModuleData) return; // P5: guard against null after navigating away
    var keys = edSendableKeys();
    if (keys.length === 0) return;

    // SR-OOS-2 FIX2: autosave used to post every pending change UNVALIDATED,
    // so a single transiently-broken segment would draw the new whole-batch
    // 400 and silently block ALL pending persistence every 60s (the catch
    // below only handled 409). Validate each pending change here and EXCLUDE
    // blocked ones from the batch — they stay in edPendingChanges/localStorage
    // and stay counted as unsaved in the status bar; manual "Vista allt"
    // already explains them via its own gate. No alert here — autosave stays
    // unobtrusive. A pending change whose segment can't be found (module data
    // changed underneath us) can't be validated, so it's let through as before.
    var saveableKeys = keys.filter(function (segmentId) {
      var seg = edModuleData.segments.find(function (s) {
        return s.segmentId === segmentId;
      });
      if (!seg) return true;
      var v = edValidateSegmentEdit(seg.en, seg.faithful, edPendingChanges[segmentId].content);
      return !v.blocked;
    });
    if (saveableKeys.length === 0) return;

    edSaveInFlight = true;
    var bar = document.getElementById('save-status-bar');
    if (bar) {
      bar.classList.remove('has-unsaved', 'all-saved');
      bar.classList.add('saving');
      document.getElementById('save-status-text').textContent = UI.save.autoSaving;
    }

    var segments = edSegmentsPayload(saveableKeys);
    var sentFrom = edPendingChanges;
    var moduleId = edCurrentModuleId;
    var retryKey = 'loc-auto:' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId;
    edMarkSent(retryKey, segments);

    var saveUrl = edUnitUrl() + '/save-all';
    // I15-R5: mark machine autosaves so the server skips the version snapshot
    // (explicit saves and approvals still snapshot).
    var saveBody = { segments: segments, autosave: true };
    if (edLastModified != null) saveBody.lastModified = edLastModified;
    var saveOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(saveBody),
    };

    try {
      var result = await saveRetry.attempt(retryKey, saveUrl, saveOptions);
      if (edIsOpenUnit(saveUrl)) edLearnFileTime(result.lastModified);
      if (edPendingChanges !== sentFrom) return; // the unit was left or loaded again (edSaveSingleSegment)

      // Blocked segments (excluded from the batch above) stay pending, so they keep counting as unsaved and manual
      // "Vista allt" can still explain them.
      edRecordLanded(segments, result.pending);
      if (Object.keys(edPendingChanges).length === 0) {
        edClearDraft();
      } else {
        edSaveDraft();
      }
      edShowLanded();
    } catch (err) {
      if (err.status === 409 && edPendingChanges !== sentFrom) {
        edTellLateConflict(saveUrl, moduleId, err);
        return;
      }
      if (err.status) edForgetRefused(segments);
      if (err.status === 409) {
        // Conflict — stop autosave and prompt user to reload (matches manual save behavior)
        if (edAutoSaveTimer) {
          clearInterval(edAutoSaveTimer);
          edAutoSaveTimer = null;
        }
        if (bar) {
          bar.classList.remove('saving');
          bar.classList.add('has-unsaved');
          document.getElementById('save-status-text').textContent = UI.save.conflict;
        }
        if (confirm(UI.confirm.conflictReload)) {
          edSaveDraft();
          edLoadModule(edCurrentModuleId);
        }
      } else {
        // Other error — revert to unsaved count
        edUpdateSaveStatusBar();
      }
    } finally {
      edRelease(segments);
      edSaveInFlight = false;
    }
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
      // Apply drafts to textareas
      for (var segId in draft.changes) {
        var ta = document.getElementById('ta-' + edCssId(segId));
        if (ta) {
          ta.value = draft.changes[segId].content;
          edOnSegmentEdit(segId);
        }
      }
      // Clean up all tab-specific drafts for this module after restore
      tabGuard.clearDraftsByPrefix(edDraftPrefix());
      edUpdateSaveStatusBar();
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

  async function edLoadModule(moduleId) {
    // Show loading spinner while fetching module data
    var container = document.getElementById('modules-container');
    if (container) {
      container.innerHTML =
        '<div class="placeholder-text"><span class="spinner"></span><span>' +
        UI.common.loadingModule +
        '</span></div>';
    }

    try {
      // §C218: every draft key is the signed-in person's, so nothing opens until the page knows who that is. A page
      // that cannot learn it goes to sign-in and opens nothing.
      if ((await userStorage.ready()) === null) {
        window.location.href =
          '/api/auth/login?redirect=' +
          encodeURIComponent(window.location.pathname + window.location.search);
        return;
      }
      // §C218: that id is the one this page learned, and someone else may have signed in since (another tab of the
      // same browser). So ask who is signed in now. Someone else, or nobody: reload, which learns it again; this open
      // fetches, restores and writes nothing, and reload() does not stop this script, so it returns at once. Could
      // not ask (ruling R12c): open nothing. The error takes this function's own failure path, the catch below: one
      // alert. These questions come before the open empties the pending changes, so a reload of an open pane (after a
      // conflict or a review action) that cannot ask leaves the pane as it was, and the running draft timer keeps
      // storing its text. With the questions after the emptying, the timer removed this tab's draft (measured,
      // 2026-12-12).
      var now = await userStorage.signedInNow();
      if (signedInChanged(now)) {
        window.location.reload();
        return;
      }
      if (now === undefined) throw new Error(UI.pipeline.connectionLost);
      // PRE-LOC-1 + LOSS-F2: the open goes ahead and empties the pending changes below. Stop the draft timer first: a
      // tick during the fetches would find nothing pending and remove this tab's draft, the one a conflict reload has
      // just promised to keep. And a reload of the unit that is open stores its pending text as this tab's draft first
      // (text typed while the questions above waited lives only in memory), so the restore below offers it.
      // edStartDraftTimer starts the timer again once the unit is on screen.
      if (edDraftTimer) {
        clearInterval(edDraftTimer);
        edDraftTimer = null;
      }
      if (edCurrentModuleId === moduleId && Object.keys(edPendingChanges).length > 0) edSaveDraft();
      edCurrentModuleId = moduleId;
      edPendingChanges = {};
      edSelectedCategories = {};
      edUnsettledTexts = {};

      edModuleData = await fetchJson(
        ED_API_BASE + '/' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId,
        {
          credentials: 'include',
        }
      );

      // Track file version for conflict detection
      edLastModified = edModuleData.lastModified || null;

      // 5B: Load edit history to get latest category per segment
      edSegmentCategories = {};
      try {
        var histData = await fetchJson(
          ED_API_BASE +
            '/' +
            edCurrentBook +
            '/' +
            edCurrentChapter +
            '/' +
            moduleId +
            '/history?limit=200',
          { credentials: 'include' }
        );
        if (histData.history && histData.history.length > 0) {
          // History is ordered by created_at DESC; first occurrence per segment is the latest
          for (var hi = 0; hi < histData.history.length; hi++) {
            var entry = histData.history[hi];
            if (entry.category && !edSegmentCategories[entry.segment_id]) {
              edSegmentCategories[entry.segment_id] = entry.category;
            }
          }
        }
      } catch {
        // Non-critical — continue without category badges
      }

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
      alert(UI.common.errorLoading + err.message);
    }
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

      var enforced = !!data.enforceLocalizationReview;
      banner.style.display = enforced ? 'block' : 'none';

      var pending = (data.edits || []).filter(function (e) {
        return e.status === 'pending';
      });

      // Head-editors get the approve/reject panel when there is work to review
      if (enforced && edIsHeadEditor() && pending.length > 0) {
        panel.style.display = 'block';
        edRenderPendingList(pending);
      } else {
        panel.style.display = 'none';
      }
    } catch {
      // Non-fatal — the editor still works without the review panel
      banner.style.display = 'none';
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
          '<button class="btn btn-secondary btn-sm loc-approve" data-id="' +
          e.id +
          '">Samþykkja</button>' +
          '<button class="btn btn-secondary btn-sm loc-reject" data-id="' +
          e.id +
          '">Hafna</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    list.querySelectorAll('.loc-approve').forEach(function (btn) {
      btn.addEventListener('click', function () {
        edReviewPending(btn.getAttribute('data-id'), 'approve');
      });
    });
    list.querySelectorAll('.loc-reject').forEach(function (btn) {
      btn.addEventListener('click', function () {
        edReviewPending(btn.getAttribute('data-id'), 'reject');
      });
    });
  }

  async function edReviewPending(editId, action) {
    if (action === 'reject' && !window.confirm('Hafna þessari staðfærslu?')) return;
    try {
      await fetchJson(ED_API_BASE + '/loc-edit/' + editId + '/' + action, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      // Approve writes to 04-localized-content/, so reload the module to reflect it
      await edLoadModule(edCurrentModuleId);
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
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
      (seg.hasLocalized && !pending ? 'Vista\u00F0' : '') +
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

    var seg = edModuleData.segments.find(function (s) {
      return s.segmentId === segmentId;
    });
    if (!seg) return;

    edTrackText(seg, ta.value);

    edRenderStats();
    edUpdateProgress();
    edUpdateSaveStatusBar();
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

  /** What a row's indicator says when no save of it is on its way. */
  function edIndicatorText(seg) {
    if (edPendingChanges[seg.segmentId]) return 'Breytt';
    return seg.hasLocalized ? 'Vista\u00F0' : '';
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

  /** The unsaved segments a bulk save may send now: those no save is carrying (edSegmentsInFlight). */
  function edSendableKeys() {
    return Object.keys(edPendingChanges).filter(function (segmentId) {
      return !edSegmentsInFlight.has(segmentId);
    });
  }

  /** The open unit's address: every save of it is sent to one below this. */
  function edUnitUrl() {
    return ED_API_BASE + '/' + edCurrentBook + '/' + edCurrentChapter + '/' + edCurrentModuleId;
  }

  /** @param {string} saveUrl - where a save was sent, perhaps before another unit was opened */
  function edIsOpenUnit(saveUrl) {
    return edModuleData !== null && saveUrl.indexOf(edUnitUrl() + '/') === 0;
  }

  /**
   * A save of the open unit landed and gave its file this time, so the next save must carry it: with the one before, it
   * would be refused as another person's change. Answers can come out of order, so the time only moves forward.
   * @param {number|null|undefined} lastModified - none when the save was held for review: the file is as it was
   */
  function edLearnFileTime(lastModified) {
    if (lastModified == null) return;
    if (edLastModified === null || lastModified > edLastModified) edLastModified = lastModified;
  }

  /**
   * A save that carries `items` is being sent.
   * @param {string} retryKey - its key in the retry queue, should it fail
   * @param {Array<{segmentId: string, content: string}>} items
   */
  function edMarkSent(retryKey, items) {
    edSentFrom.set(retryKey, edPendingChanges);
    items.forEach(function (item) {
      edSegmentsInFlight.add(item.segmentId);
      edUnsettledTexts[item.segmentId] = item.content;
    });
  }

  /** The save that carried `items` has been answered, or has failed: their next save may be sent. */
  function edRelease(items) {
    items.forEach(function (item) {
      edSegmentsInFlight.delete(item.segmentId);
      // A press held back meanwhile left the row saying that it is being saved.
      var ind = document.getElementById('ind-' + edCssId(item.segmentId));
      var seg = edFindSegment(item.segmentId);
      if (!ind || !seg || !ind.classList.contains('saving')) return;
      ind.textContent = edIndicatorText(seg);
      ind.className = 'save-indicator';
    });
  }

  /** The server refused the save that carried `items`: those texts will not land. */
  function edForgetRefused(items) {
    items.forEach(function (item) {
      if (edUnsettledTexts[item.segmentId] === item.content) {
        delete edUnsettledTexts[item.segmentId];
      }
    });
  }

  /** The open unit's segment with this id, if it has one. */
  function edFindSegment(segmentId) {
    if (!edModuleData) return undefined;
    return edModuleData.segments.find(function (s) {
      return s.segmentId === segmentId;
    });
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
      var segmentId = item.segmentId;
      var seg = edFindSegment(segmentId);
      if (!seg) {
        delete edPendingChanges[segmentId];
        return;
      }
      // A row the filter hides has no box: its text is the pending change, or with none the text saved before this save.
      var ta = document.getElementById('ta-' + edCssId(segmentId));
      var pending = edPendingChanges[segmentId];
      var textNow = ta ? ta.value : pending ? pending.content : edSavedText(seg);
      var categoryChanged = edShownCategory(segmentId) !== (item.category || '');
      seg.localized = item.content;
      seg.hasLocalized = true;
      if (edUnsettledTexts[segmentId] === item.content) delete edUnsettledTexts[segmentId];
      edTrackText(seg, textNow, held && categoryChanged);
      var ind = document.getElementById('ind-' + edCssId(segmentId));
      if (ind) ind.className = 'save-indicator' + (edPendingChanges[segmentId] ? '' : ' saved');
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
  }

  /**
   * The retry queue sent a failed save of Pass 2 again, and it landed. The save itself was answered as failed, so this
   * is where the page learns of it. When the unit has been opened again since it was sent, or another page sent it,
   * the rows are not the ones it was taken from, and only its file time is of use.
   * @param {{key: string, url: string, body: string}} item - as it was queued
   * @param {{lastModified?: number, pending?: boolean}|null} result - null when the answer was not readable
   */
  function edOnReplayed(item, result) {
    if (!edIsOpenUnit(item.url)) return;
    edLearnFileTime(result && result.lastModified);
    if (edSentFrom.get(item.key) !== edPendingChanges) return;
    var sent = JSON.parse(item.body);
    edRecordLanded(sent.segments || [sent], !!(result && result.pending));
    edSaveDraft();
    edShowLanded();
    // "Vista allt" said it had failed.
    var globalInd = document.getElementById('global-save-indicator');
    if (globalInd.textContent === UI.save.errorIndicator) globalInd.textContent = '';
  }
  ['loc:', 'loc-all:', 'loc-auto:'].forEach(function (prefix) {
    saveRetry.setKeyPolicy(prefix, { onReplayed: edOnReplayed });
  });

  /**
   * A save was refused as a conflict after its unit was left or loaded again. The question a conflict asks is about the
   * open unit, so it is not asked: a message names the unit that was left. A unit loaded again shows the newest text
   * already, so then there is nothing to say.
   */
  function edTellLateConflict(saveUrl, moduleId, err) {
    if (!edIsOpenUnit(saveUrl)) saveRetry.showToast(moduleId + ': ' + err.message, 'error', true);
  }

  async function edSaveSingleSegment(segmentId) {
    var ta = document.getElementById('ta-' + edCssId(segmentId));
    var ind = document.getElementById('ind-' + edCssId(segmentId));
    if (!ta) return;

    // Not sent while another save carries this segment. The text stays an unsaved change, for the next press or save,
    // and the row says that the segment is being saved until that save is answered (edRelease).
    if (edSegmentsInFlight.has(segmentId)) {
      ind.textContent = UI.save.saving;
      ind.className = 'save-indicator saving';
      return;
    }

    var content = ta.value;

    // Validate before saving
    var seg = edModuleData.segments.find(function (s) {
      return s.segmentId === segmentId;
    });
    if (seg) {
      var validation = edValidateSegmentEdit(seg.en, seg.faithful, content);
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
    }

    ind.textContent = UI.save.saving;
    ind.className = 'save-indicator saving';

    var saveUrl = edUnitUrl() + '/save';
    var category = edShownCategory(segmentId);
    var saveBody = { segmentId: segmentId, content: content };
    if (category) saveBody.category = category;
    if (edLastModified != null) saveBody.lastModified = edLastModified;
    var saveOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(saveBody),
    };

    var sentFrom = edPendingChanges;
    var moduleId = edCurrentModuleId;
    var retryKey =
      'loc:' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId + ':' + segmentId;
    edMarkSent(retryKey, [saveBody]);
    try {
      var result = await saveRetry.attempt(retryKey, saveUrl, saveOptions);

      // Update conflict tracking with new mtime
      if (edIsOpenUnit(saveUrl)) edLearnFileTime(result.lastModified);

      // The unit was left, or is being loaded again, since the save was sent (both empty the pending changes): its
      // rows and its draft are no longer the ones this save was taken from.
      if (edPendingChanges !== sentFrom) return;

      edRecordLanded([saveBody], result.pending);
      edSaveDraft(); // update draft (or clear if empty)
      edShowLanded();
    } catch (err) {
      if (err.status === 409 && edPendingChanges !== sentFrom) {
        edTellLateConflict(saveUrl, moduleId, err);
        return;
      }
      if (err.status) edForgetRefused([saveBody]);
      if (err.status === 409) {
        ind.textContent = UI.save.conflict;
        ind.className = 'save-indicator error';
        if (
          confirm(
            'Einingin hefur veri\u00F0 breytt af \u00F6\u00F0rum notanda.\nEndurhla\u00F0a til a\u00F0 sj\u00E1 n\u00FDjustu \u00FAtg\u00E1fu?\n\n(\u00D3vista\u00F0ar breytingar \u00FE\u00EDnar ver\u00F0a geymdar sem dr\u00F6g.)'
          )
        ) {
          edSaveDraft();
          edLoadModule(edCurrentModuleId);
        }
        return;
      }
      ind.textContent = UI.save.errorIndicator;
      ind.className = 'save-indicator error';
      if (!saveRetry.isRetryable(err)) {
        alert(UI.common.errorSaving + err.message);
      }
    } finally {
      edRelease([saveBody]);
    }
  }

  async function edSaveAllSegments() {
    if (edSaveInFlight) return;
    var keys = edSendableKeys();
    if (keys.length === 0) {
      // Every unsaved segment is being saved already: nothing to send, and "no unsaved changes" would be wrong.
      if (Object.keys(edPendingChanges).length === 0) alert(UI.alert.noUnsavedChanges);
      return;
    }

    // Validate all pending segments before bulk save
    var allBlocked = [];
    for (var k = 0; k < keys.length; k++) {
      var segId = keys[k];
      var seg = edModuleData.segments.find(function (s) {
        return s.segmentId === segId;
      });
      if (seg) {
        var v = edValidateSegmentEdit(seg.en, seg.faithful, edPendingChanges[segId].content);
        if (v.blocked) {
          allBlocked.push(segId + ': ' + v.blocked.join(', '));
        }
      }
    }
    if (allBlocked.length > 0) {
      alert(UI.confirm.bulkValidationBlocked + allBlocked.join('\n'));
      return;
    }

    edSaveInFlight = true;
    var saveAllBtn = document.getElementById('btn-save-all');
    saveAllBtn.disabled = true;
    saveAllBtn.classList.add('btn-loading');
    var globalInd = document.getElementById('global-save-indicator');
    globalInd.textContent = UI.localization.savingBulk(keys.length);
    globalInd.className = 'save-indicator saving';

    var segments = edSegmentsPayload(keys);
    var sentFrom = edPendingChanges;
    var moduleId = edCurrentModuleId;
    var retryKey = 'loc-all:' + edCurrentBook + '/' + edCurrentChapter + '/' + moduleId;
    edMarkSent(retryKey, segments);

    var saveUrl = edUnitUrl() + '/save-all';
    var saveBody = { segments: segments };
    if (edLastModified != null) saveBody.lastModified = edLastModified;
    var saveOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(saveBody),
    };

    try {
      var result = await saveRetry.attempt(retryKey, saveUrl, saveOptions);

      // Update conflict tracking with new mtime
      if (edIsOpenUnit(saveUrl)) edLearnFileTime(result.lastModified);
      if (edPendingChanges !== sentFrom) {
        globalInd.textContent = ''; // the unit was left or loaded again (edSaveSingleSegment)
        return;
      }

      edRecordLanded(segments, result.pending);
      if (Object.keys(edPendingChanges).length === 0) edClearDraft();
      else edSaveDraft();

      if (result.pending) {
        globalInd.textContent = 'Sent í yfirlestur (' + result.submittedSegments + ')';
      } else {
        globalInd.textContent = UI.localization.savedBulk(result.savedSegments);
      }
      globalInd.className = 'save-indicator saved';
      setTimeout(function () {
        globalInd.textContent = '';
      }, 3000);

      edRenderSegments();
      edShowLanded();
      edLoadReviewState();

      // Reset autosave timer to avoid redundant save right after manual save
      if (edAutoSaveTimer) clearInterval(edAutoSaveTimer);
      edAutoSaveTimer = setInterval(edAutoSave, ED_AUTOSAVE_MS);
    } catch (err) {
      var left = edPendingChanges !== sentFrom;
      if (err.status === 409 && left) {
        globalInd.textContent = '';
        edTellLateConflict(saveUrl, moduleId, err);
        return;
      }
      if (err.status) edForgetRefused(segments);
      if (err.status === 409) {
        if (edAutoSaveTimer) {
          clearInterval(edAutoSaveTimer);
          edAutoSaveTimer = null;
        }
        globalInd.textContent = UI.save.conflict;
        globalInd.className = 'save-indicator error';
        if (
          confirm(
            'Einingin hefur veri\u00F0 breytt af \u00F6\u00F0rum notanda.\nEndurhla\u00F0a til a\u00F0 sj\u00E1 n\u00FDjustu \u00FAtg\u00E1fu?\n\n(\u00D3vista\u00F0ar breytingar \u00FE\u00EDnar ver\u00F0a geymdar sem dr\u00F6g.)'
          )
        ) {
          edSaveDraft();
          edLoadModule(edCurrentModuleId);
        }
        return;
      }
      globalInd.textContent = left ? '' : UI.save.errorIndicator;
      globalInd.className = 'save-indicator error';
      if (!saveRetry.isRetryable(err)) {
        alert(UI.common.errorSaving + err.message);
      }
    } finally {
      edRelease(segments);
      edSaveInFlight = false;
      saveAllBtn.disabled = false;
      saveAllBtn.classList.remove('btn-loading');
    }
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

  document.getElementById('btn-back').addEventListener('click', function () {
    if (Object.keys(edPendingChanges).length > 0) {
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
          edRestoreToVersion(parseInt(btn.getAttribute('data-version'), 10))
        );
      });
    } catch (err) {
      list.innerHTML =
        '<div class="vh-empty">Villa við að sækja sögu: ' + escapeHtml(err.message) + '</div>';
    }
  }

  async function edRestoreToVersion(version) {
    const ok = window.confirm(
      'Færa þessa einingu aftur í útgáfu ' +
        version +
        '?\n\nNúverandi efni er fyrst vistað sem ný útgáfa, svo þetta er afturkræft.'
    );
    if (!ok) return;

    try {
      const result = await fetchJson(
        `${ED_API_BASE}/${edCurrentBook}/${edCurrentChapter}/${edCurrentModuleId}/restore/${version}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        }
      );
      edCloseVersionHistory();
      if (result.lastModified != null) edLastModified = result.lastModified;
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
      // A pre-restore draft is stale by definition — the restore snapshot preserves that content (final-review F3).
      // edLoadModule asks who is signed in before it empties the pending changes (§C218), and the draft timer can
      // write them back in that time; so they are emptied here, before the drafts are cleared.
      edPendingChanges = {};
      edClearDraft();
      await edLoadModule(edCurrentModuleId);
    } catch (err) {
      alert(UI.common.errorPrefix + err.message);
    }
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
    if (Object.keys(edPendingChanges).length > 0) {
      edSaveDraft(); // last-chance save to localStorage
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Save drafts on auth expiry (before 401 redirect)
  window.addEventListener('auth-expired', function () {
    if (Object.keys(edPendingChanges).length > 0) edSaveDraft();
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

  /** §C210: the segments payload "Vista allt" and the autosave both send. */
  function edSegmentsPayload(keys) {
    return keys.map(function (segmentId) {
      var item = { segmentId: segmentId, content: edPendingChanges[segmentId].content };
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
