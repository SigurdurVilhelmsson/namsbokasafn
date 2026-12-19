/**
 * Assignments Page
 *
 * Chapter-centric assignment management: shows all chapters for a book,
 * lets admins assign/unassign editors via dropdown selects.
 *
 * All state is encapsulated in this IIFE.
 * Relies on globally available fetchJson() and escapeHtml() from htmlUtils.js.
 */
(function () {
  'use strict';

  // ================================================================
  // STATE
  // ================================================================

  let currentBook = '';
  let currentEditors = [];
  // The assign gate's message per refusal reason (G1.13 spec §6.5), from the server.
  let refusalMessages = {};
  // The value of the dropdown's "choose one" line, shown (disabled) while a chapter holds several assignees.
  const CHOOSE_ONE = '__choose';
  // Choices made in a box and not yet saved with that row's "Vista" (IR-22), by chapter: the line chosen and who held
  // the chapter when it was chosen. A redraw puts a choice back only while the same people hold the chapter and the
  // line can still be chosen; a row's own save, refusal or "Hætta við" ends it, and a change of book drops them all.
  let unsaved = {};

  // ================================================================
  // TOAST
  // ================================================================

  /**
   * Show a toast notification that auto-dismisses after 3 seconds.
   * @param {string} message
   * @param {'success'|'error'} [type='success']
   */
  function showToast(message, type) {
    type = type || 'success';

    // Remove any existing toast
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'toast toast-' + type + ' show';
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(function () {
      toast.classList.remove('show');
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 300);
    }, 3000);
  }

  // ================================================================
  // STATS
  // ================================================================

  /**
   * Render the three stat cards from the merged chapter list.
   * @param {Array<{assignees: object[]}>} chapters
   */
  function renderStats(chapters) {
    const assigned = chapters.filter(function (ch) {
      return ch.assignees.length > 0;
    }).length;
    const unassigned = chapters.length - assigned;

    // Count distinct editors assigned to at least one chapter
    const editorIds = {};
    chapters.forEach(function (ch) {
      ch.assignees.forEach(function (a) {
        editorIds[a.user_id] = true;
      });
    });
    const editorCount = Object.keys(editorIds).length;

    document.getElementById('stat-assigned').textContent = assigned;
    document.getElementById('stat-unassigned').textContent = unassigned;
    document.getElementById('stat-editors').textContent = editorCount;
  }

  // ================================================================
  // TABLE
  // ================================================================

  /**
   * Build and render the assignments table.
   * @param {Array<object>} chapters - Merged chapter+assignment objects
   * @param {string} book - Current book slug
   */
  function renderTable(chapters, book) {
    const tbody = document.getElementById('assignments-tbody');
    const editors = currentEditors;

    const rows = chapters.map(function (ch) {
      // A chapter has one assignee ([USER] 2026-11-14). `several` is a chapter that still holds more than one
      // row from before that rule: the row names them all and shows no choice as made, and the next choice
      // (an editor, or "— Óúthlutað —") settles it on the server.
      const assignees = ch.assignees;
      const isAssigned = assignees.length > 0;
      const several = assignees.length > 1;
      const only = assignees.length === 1 ? assignees[0] : null;
      // What the box shows when nothing unsaved is chosen, and who holds the chapter, for a redraw to compare.
      const savedValue = several ? CHOOSE_ONE : only ? String(only.user_id) : '';
      const holders = assignees
        .map(function (a) {
          return a.user_id;
        })
        .sort()
        .join(',');
      const rowClass = isAssigned ? '' : ' class="row-unassigned"';

      const title = ch.titleIs || ch.title || chapterLabel.full(ch.chapter);

      // Build editor dropdown
      let options = several
        ? '<option value="' + CHOOSE_ONE + '" disabled selected>— Veldu einn —</option>'
        : '';
      options += '<option value="">— Óúthlutað —</option>';
      let onlyIsListed = false;
      editors.forEach(function (ed) {
        const selected = only && only.user_id === ed.id ? ' selected' : '';
        if (selected) onlyIsListed = true;
        // An editor the assign gate refuses cannot be chosen, and the option says why. The chapter's
        // present holder stays choosable, so the row goes on showing who holds it.
        const refused = ed.refusal && !selected;
        options +=
          '<option value="' +
          escapeHtml(String(ed.id)) +
          '"' +
          selected +
          (refused ? ' disabled' : '') +
          '>' +
          escapeHtml(ed.name || 'Notandi ' + ed.id) +
          (refused ? ' — ' + escapeHtml(refusalMessages[ed.refusal] || ed.refusal) : '') +
          '</option>';
      });
      // The assignee is no longer on the list (deactivated, or without book access): still shown, so the row
      // goes on saying who holds the chapter instead of reading "— Óúthlutað —".
      if (only && !onlyIsListed) {
        options +=
          '<option value="' +
          escapeHtml(String(only.user_id)) +
          '" selected>' +
          escapeHtml(only.user_name || 'Notandi ' + only.user_id) +
          '</option>';
      }

      const severalNote = several
        ? '<div class="assign-several" role="note">' +
          // Read and approved by [USER] on 2026-11-14, as is "— Veldu einn —" above.
          'Fleiri en einn yfirlesari er skráður á kaflann: ' +
          escapeHtml(
            assignees
              .map(function (a) {
                return a.user_name || 'Notandi ' + a.user_id;
              })
              .join(', ')
          ) +
          '. Veldu einn; hinir falla út.' +
          '</div>'
        : '';

      const select =
        '<select class="assign-select"' +
        ' data-book="' +
        escapeHtml(book) +
        '"' +
        ' data-chapter="' +
        escapeHtml(String(ch.chapter)) +
        '"' +
        ' data-saved="' +
        escapeHtml(savedValue) +
        '"' +
        ' data-holders="' +
        escapeHtml(holders) +
        '"' +
        ' onchange="window._assignmentsPage.handleAssignChange(this)">' +
        options +
        '</select>';

      // "Vista" and "Hætta við" keep their space while hidden (`visibility`), so nothing moves when they appear,
      // and a hidden button takes no Tab stop.
      const actions =
        '<span class="assign-actions">' +
        '<button type="button" class="btn btn-primary btn-sm"' +
        ' onclick="window._assignmentsPage.saveRow(this)">Vista</button>' +
        '<button type="button" class="btn btn-secondary btn-sm"' +
        ' onclick="window._assignmentsPage.cancelRow(this)">Hætta við</button>' +
        '</span>';

      const editorLink =
        '<a href="/editor?book=' +
        encodeURIComponent(book) +
        '&chapter=' +
        encodeURIComponent(ch.chapter) +
        '" class="link-accent">Opna &rarr;</a>';

      return (
        '<tr' +
        rowClass +
        '>' +
        '<td>' +
        escapeHtml(chapterLabel.compact(ch.chapter)) +
        '</td>' +
        '<td>' +
        escapeHtml(title) +
        '</td>' +
        '<td>' +
        '<div class="assign-cell">' +
        select +
        actions +
        '</div>' +
        severalNote +
        '</td>' +
        '<td class="col-progress">' +
        '<div class="progress-mini">' +
        '<div class="progress-mini-fill" style="width:' +
        (ch.progress.percentComplete || 0) +
        '%"></div>' +
        '</div>' +
        '<span class="progress-mini-label">' +
        (ch.progress.percentComplete || 0) +
        '%</span>' +
        '</td>' +
        '<td>' +
        editorLink +
        '</td>' +
        '</tr>'
      );
    });

    tbody.innerHTML = rows.join('');
  }

  /**
   * Under the table: each listed editor's licence-clause status, read-only (spec §6.4), and why the
   * assign gate refuses them, if it does (spec §6.5).
   * @param {Array<{id: number, name: string, licenceSignedOn: string|null, refusal: string|null}>} editors
   */
  function renderEditorStatus(editors) {
    let list = document.getElementById('assign-editor-status');
    if (!list) {
      list = document.createElement('ul');
      list.id = 'assign-editor-status';
      list.className = 'assign-hint';
      document.getElementById('assignments-content').appendChild(list);
    }
    list.innerHTML = editors
      .map(function (ed) {
        const licence = ed.licenceSignedOn
          ? 'leyfisákvæði undirritað ' + ed.licenceSignedOn
          : 'ekkert leyfisákvæði skráð';
        const refusal = ed.refusal
          ? '; ekki hægt að úthluta: ' + (refusalMessages[ed.refusal] || ed.refusal)
          : '';
        return (
          '<li>' + escapeHtml((ed.name || 'Notandi ' + ed.id) + ': ' + licence + refusal) + '</li>'
        );
      })
      .join('');
  }

  // ================================================================
  // ASSIGNMENT HANDLER
  // ================================================================

  /** The box of a chapter's row, or null when the table no longer has that chapter. */
  function boxFor(chapter) {
    return document.querySelector(
      'select.assign-select[data-chapter="' + CSS.escape(String(chapter)) + '"]'
    );
  }

  /** Show a row's "Vista" and "Hætta við" while its box differs from what is saved, and hide them otherwise. */
  function showActions(selectEl) {
    const actions = selectEl.closest('tr').querySelector('.assign-actions');
    actions.classList.toggle('is-shown', selectEl.value !== selectEl.dataset.saved);
  }

  /**
   * A change in a chapter's box saves nothing (IR-22): it shows the row's "Vista" and "Hætta við", or hides them
   * when the saved line is chosen again.
   * @param {HTMLSelectElement} selectEl
   */
  function handleAssignChange(selectEl) {
    const chapter = selectEl.dataset.chapter;
    if (selectEl.value === selectEl.dataset.saved) {
      delete unsaved[chapter];
    } else {
      unsaved[chapter] = { value: selectEl.value, holders: selectEl.dataset.holders };
    }
    showActions(selectEl);
  }

  /** "Hætta við": the saved choice back in the box, the buttons hidden, the focus left in the box. */
  function cancelRow(button) {
    const selectEl = button.closest('tr').querySelector('select.assign-select');
    selectEl.value = selectEl.dataset.saved;
    delete unsaved[selectEl.dataset.chapter];
    showActions(selectEl);
    selectEl.focus();
  }

  /** The message after a save: whom a replacement took the chapter from, as Stjórnandi's user dialog says it. */
  function savedMessage(replaced) {
    if (replaced.length === 0) return 'Úthlutun uppfærð';
    return (
      'Úthlutun uppfærð. ' +
      (replaced.length === 1 ? 'Fyrri yfirlesari: ' : 'Fyrri yfirlesarar: ') +
      replaced
        .map(function (u) {
          return u.name || 'Notandi ' + u.id;
        })
        .join(', ')
    );
  }

  /**
   * "Vista": POSTs the chosen editor, or DELETEs for "— Óúthlutað —", then reloads the table and returns the focus
   * to the same row's box.
   * @param {HTMLButtonElement} button
   */
  function saveRow(button) {
    const selectEl = button.closest('tr').querySelector('select.assign-select');
    const book = selectEl.dataset.book;
    const chapter = selectEl.dataset.chapter;
    const userId = selectEl.value;
    delete unsaved[chapter];
    button
      .closest('.assign-actions')
      .querySelectorAll('button')
      .forEach(function (b) {
        b.disabled = true;
      });

    const url =
      '/api/admin/assignments/' + encodeURIComponent(book) + '/' + encodeURIComponent(chapter);
    const request = userId
      ? fetchJson(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ userId: parseInt(userId, 10) }),
        })
      : fetchJson(url, { method: 'DELETE', credentials: 'same-origin' });

    request
      .then(function (data) {
        // Only a POST replaces anyone; the DELETE's answer names nobody.
        showToast(savedMessage((userId && data && data.replaced) || []));
      })
      .catch(function (err) {
        // A refused assign (409 ASSIGNMENT_REFUSED) carries the reason in Icelandic as `message`.
        showToast((err.data && err.data.message) || err.message || 'Villa við vistun', 'error');
      })
      .then(function () {
        // Reload either way, so the table shows what the server holds.
        return loadAssignments(currentBook);
      })
      .then(function () {
        const box = book === currentBook ? boxFor(chapter) : null;
        if (box) box.focus();
      });
  }

  /** After a redraw: put back each unsaved choice whose chapter has the same holders and whose line can be chosen. */
  function restoreUnsaved() {
    Object.keys(unsaved).forEach(function (chapter) {
      const choice = unsaved[chapter];
      const selectEl = boxFor(chapter);
      const line =
        selectEl &&
        Array.prototype.find.call(selectEl.options, function (o) {
          return o.value === choice.value;
        });
      if (!line || line.disabled || selectEl.dataset.holders !== choice.holders) {
        delete unsaved[chapter];
        return;
      }
      selectEl.value = choice.value;
      showActions(selectEl);
    });
  }

  // ================================================================
  // SUGGESTION VIEW SWITCH (G1.23; admin only, study book only)
  // ================================================================

  function suggestionViewUrl(book) {
    return '/api/admin/books/' + encodeURIComponent(book) + '/suggestion-view';
  }

  /** Show the state the server holds: label, checkbox and the kill-switch note as a hover title. */
  function showSuggestionView(enabled) {
    const wrap = document.getElementById('suggestion-view-wrap');
    const toggle = document.getElementById('suggestion-view-toggle');
    const label = document.getElementById('suggestion-view-label');
    if (!wrap || !toggle || !label) return;
    toggle.checked = !!enabled;
    label.textContent =
      UI.suggestions.viewLabel + ': ' + (enabled ? UI.suggestions.on : UI.suggestions.off);
    wrap.title = UI.suggestions.killSwitchNote;
    wrap.style.display = 'inline-flex';
  }

  /** Load the switch for a book; a non-study book (400) or a non-admin (403) leaves it hidden. */
  function loadSuggestionView(book) {
    const wrap = document.getElementById('suggestion-view-wrap');
    if (wrap) wrap.style.display = 'none';
    fetchJson(suggestionViewUrl(book), { credentials: 'same-origin' })
      .then(function (data) {
        if (book === currentBook) showSuggestionView(data.enabled);
      })
      .catch(function () {
        /* hidden: not a study book, or not an admin */
      });
  }

  /**
   * Switch the view on or off. The browser cannot know whether a switch-on is the first, so it
   * sends without confirmBook and, on CONFIRM_REQUIRED, asks for the book's slug and resends once.
   */
  function postSuggestionView(book, enabled, confirmBook) {
    const body = { enabled: enabled };
    if (confirmBook) body.confirmBook = confirmBook;
    return fetchJson(suggestionViewUrl(book), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
  }

  function onSuggestionViewToggle(toggle) {
    const book = currentBook;
    const enabled = toggle.checked;
    // Whatever happens, end by showing what the server holds.
    const settle = function () {
      return fetchJson(suggestionViewUrl(book), { credentials: 'same-origin' })
        .then(function (data) {
          if (book === currentBook) showSuggestionView(data.enabled);
        })
        .catch(function () {
          toggle.checked = !enabled;
        });
    };
    if (!enabled && !confirm(UI.suggestions.confirmOff)) {
      toggle.checked = true;
      return settle();
    }
    let resent = false;
    postSuggestionView(book, enabled)
      .catch(function (err) {
        if (enabled && err.data && err.data.code === 'CONFIRM_REQUIRED') {
          const typed = prompt(UI.suggestions.confirmFirstOn + '\n\n' + book);
          if (!typed) return null;
          resent = true;
          return postSuggestionView(book, true, typed.trim());
        }
        throw err;
      })
      .catch(function (err) {
        if (err.data && err.data.code === 'CLOSED_BEFORE_SWITCH_ON') {
          alert(UI.suggestions.closedBeforeSwitchOn);
        } else if (resent && err.data && err.data.code === 'CONFIRM_REQUIRED') {
          showToast(UI.suggestions.confirmMismatch, 'error');
        } else {
          showToast(err.message || 'Villa', 'error');
        }
      })
      .then(settle);
  }

  // ================================================================
  // DATA LOADING
  // ================================================================

  /**
   * Fetch assignments and chapter list in parallel, merge, and render. An answer, or an error, for a book that is no
   * longer the chosen one is dropped (IR-22).
   * @param {string} book - Book slug
   * @returns {Promise<void>} settles once the table is drawn, or the answer dropped
   */
  function loadAssignments(book) {
    if (!book) return Promise.resolve();
    currentBook = book;

    const loadingEl = document.getElementById('assignments-loading');
    const contentEl = document.getElementById('assignments-content');
    loadingEl.style.display = '';
    contentEl.style.display = 'none';

    return Promise.all([
      fetchJson('/api/admin/assignments/' + encodeURIComponent(book), {
        credentials: 'same-origin',
      }),
      fetchJson('/api/segment-editor/' + encodeURIComponent(book) + '/chapters', {
        credentials: 'same-origin',
      }),
    ])
      .then(function (results) {
        if (book !== currentBook) return;
        const adminData = results[0];
        const chapterList = results[1];

        const assignments = adminData.assignments || [];
        currentEditors = adminData.editors || [];
        refusalMessages = adminData.refusalMessages || {};
        const chapterProgress = adminData.chapterProgress || {};

        // Reflect the per-book enforcement toggle
        const enforceWrap = document.getElementById('enforce-toggle-wrap');
        const enforceToggle = document.getElementById('enforce-assignments-toggle');
        if (enforceWrap && enforceToggle) {
          // A study book is always enforced: shown on and disabled, with the reason (spec §6.2).
          const locked = !!adminData.enforcementLocked;
          enforceToggle.checked = locked || !!adminData.enforceAssignments;
          enforceToggle.disabled = locked;
          const lockNote = document.getElementById('enforce-locked-note');
          if (lockNote) lockNote.style.display = locked ? 'inline' : 'none';
          enforceWrap.style.display = 'inline-flex';
        }

        loadSuggestionView(book);

        // Every assignment row of a chapter, in the server's order. One is the rule; a chapter with more keeps
        // them all here so the row can name them (keeping only the last one is how a second assignee stayed
        // hidden: interface audit 2026-11-13, AS-01).
        const assigneesByChapter = {};
        assignments.forEach(function (a) {
          (assigneesByChapter[a.chapter] = assigneesByChapter[a.chapter] || []).push(a);
        });

        // Merge: attach the assignees and progress to each chapter
        const chapters = ((chapterList && chapterList.chapters) || []).map(function (ch) {
          const chProgress = chapterProgress[ch.chapter] || { percentComplete: 0 };
          return Object.assign({}, ch, {
            assignees: assigneesByChapter[ch.chapter] || [],
            progress: chProgress,
          });
        });

        // The list of editors is held to the users with a book-access row: say so, and where to add one.
        const editorsHint = document.getElementById('assign-editors-hint');
        if (editorsHint) editorsHint.hidden = !adminData.editorsLimited;

        renderStats(chapters);
        renderTable(chapters, book);
        restoreUnsaved();
        renderEditorStatus(currentEditors);

        loadingEl.style.display = 'none';
        contentEl.style.display = '';
      })
      .catch(function (err) {
        if (book !== currentBook) return;
        loadingEl.textContent = 'Villa: ' + (err.message || 'Gat ekki sótt gögn');
      });
  }

  // ================================================================
  // INIT
  // ================================================================

  document.addEventListener('DOMContentLoaded', function () {
    const bookSelect = document.getElementById('book-select');

    // Handle URL param ?book=
    const urlParams = new URLSearchParams(window.location.search);
    const urlBook = urlParams.get('book');
    if (urlBook) {
      bookSelect.dataset.default = urlBook;
    }

    // Listen for book changes (including auto-selection from bookSelector.js)
    bookSelect.addEventListener('change', function () {
      // A choice not saved belongs to the book it was made in (IR-22).
      unsaved = {};
      if (bookSelect.value) {
        loadAssignments(bookSelect.value);
      }
    });

    // Per-book enforcement toggle (admin only — backend returns 403 otherwise)
    const enforceToggle = document.getElementById('enforce-assignments-toggle');
    if (enforceToggle) {
      enforceToggle.addEventListener('change', function () {
        const enabled = enforceToggle.checked;
        fetchJson('/api/admin/assignments/' + encodeURIComponent(currentBook) + '/enforcement', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ enabled: enabled }),
        })
          .then(function () {
            showToast(enabled ? 'Kaflaúthlutun þvinguð' : 'Þvingun afturkölluð');
          })
          .catch(function (err) {
            showToast(err.message || 'Villa — aðeins stjórnandi getur breytt þessu', 'error');
            enforceToggle.checked = !enabled; // revert on failure
          });
      });
    }

    // Per-book suggestion view switch (admin only; shown for the study book only)
    const suggestionToggle = document.getElementById('suggestion-view-toggle');
    if (suggestionToggle) {
      suggestionToggle.addEventListener('change', function () {
        onSuggestionViewToggle(suggestionToggle);
      });
    }
  });

  // ================================================================
  // PUBLIC API (for inline event handlers)
  // ================================================================

  window._assignmentsPage = {
    handleAssignChange: handleAssignChange,
    saveRow: saveRow,
    cancelRow: cancelRow,
  };
})();
