/**
 * HTML Utilities for Client-Side
 *
 * Shared utilities for HTML manipulation and sanitization.
 * Also installs a global fetch interceptor that redirects to /login on 401.
 * This is the client-side version of server/services/htmlUtils.js
 */

/**
 * Escape HTML special characters to prevent XSS attacks
 * @param {string} text - Text to escape
 * @returns {string} Escaped text safe for HTML insertion
 */
// eslint-disable-next-line no-unused-vars
function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/**
 * Fetch JSON with automatic res.ok check.
 * On success: returns parsed JSON.
 * On error: throws Error with server message or HTTP status. A refusal (403) reads `message` first: it is the
 * server's Icelandic sentence, and `error` beside it is a code. Every other failure reads `error` first, because
 * most 500 answers carry the raw exception as `message`.
 * @param {string} url - URL to fetch
 * @param {RequestInit} [options] - fetch options (method, headers, body, etc.)
 * @returns {Promise<any>} Parsed JSON response
 */
// eslint-disable-next-line no-unused-vars
async function fetchJson(url, options) {
  // Standardize the credentials mode so cookies ride along on same-origin API
  // calls without each caller re-specifying it. Cross-site requests can't read
  // the response anyway (CORS), and the auth cookie is SameSite=Lax, so
  // 'same-origin' is the right default; explicit callers still win.
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  if (!res.ok) {
    // No "Villa:" here: callers add their own prefix ("Villa: ", "Mistókst: "), and a bare
    // display must still read as a sentence. This text shows only when the body is not JSON,
    // such as nginx's own HTML 413 for an upload over its cap.
    let msg = 'Netþjónninn svaraði HTTP ' + res.status;
    let data;
    try {
      data = await res.json();
      msg = (res.status === 403 ? data.message || data.error : data.error || data.message) || msg;
    } catch {
      /* non-JSON error body */
    }
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return res.json();
}

/**
 * Global 401 interceptor.
 *
 * Wraps window.fetch so that any API response with status 401
 * clears the auth cache and redirects to /login. This handles
 * expired sessions gracefully instead of leaving the user on a
 * broken page.
 *
 * Skips redirect if:
 * - Already on the login page
 * - The request is to /api/auth/me (which uses optionalAuth, returns 200)
 * - A redirect is already in progress
 */
/**
 * Wrap an async button action with progress feedback.
 * Disables button, shows spinner, re-enables on completion.
 * @param {HTMLButtonElement} btn - The button that triggered the action
 * @param {Function} asyncFn - Async function to execute
 * @param {Object} [opts] - Options
 * @param {string} [opts.loadingText] - Text while loading (default: 'Í vinnslu...')
 * @param {string} [opts.successText] - Text on success (optional, reverts to original)
 * @param {number} [opts.successDuration] - Ms to show success text (default: 1500)
 */
// eslint-disable-next-line no-unused-vars
function withProgress(btn, asyncFn, opts) {
  opts = opts || {};
  const originalText = btn.textContent;
  const originalDisabled = btn.disabled;
  const loadingText = opts.loadingText || 'Í vinnslu...';

  btn.disabled = true;
  btn.textContent = loadingText;
  btn.classList.add('btn-loading');

  return Promise.resolve(asyncFn())
    .then(function (result) {
      if (opts.successText) {
        btn.textContent = opts.successText;
        setTimeout(function () {
          btn.textContent = originalText;
          btn.disabled = originalDisabled;
          btn.classList.remove('btn-loading');
        }, opts.successDuration || 1500);
      } else {
        btn.textContent = originalText;
        btn.disabled = originalDisabled;
        btn.classList.remove('btn-loading');
      }
      return result;
    })
    .catch(function (err) {
      btn.textContent = originalText;
      btn.disabled = originalDisabled;
      btn.classList.remove('btn-loading');
      throw err;
    });
}

(function installAuthInterceptor() {
  const _originalFetch = window.fetch;
  let _redirecting = false;
  // When the move to sign-in last started (performance.now()). E2 (M3, [USER] 2026-12-19): an editor can stop that
  // move ("stay" at the browser's leave question) and keep working on a page whose sign-in has expired.
  let _movedAt = -Infinity;

  function moveToSignIn() {
    _redirecting = true;
    _movedAt = performance.now();

    // Let editors save drafts before redirect
    try {
      window.dispatchEvent(new Event('auth-expired'));
    } catch {
      /* ignore */
    }

    // Clear stale auth cache so layout.js doesn't use old data
    try {
      sessionStorage.removeItem('authCache');
    } catch {
      /* sessionStorage may be unavailable */
    }

    // Redirect to OAuth with return URL so user comes back to current page
    const returnPath = window.location.pathname + window.location.search;
    window.location.href = '/api/auth/login?redirect=' + encodeURIComponent(returnPath);
  }

  window.fetch = function (input, init) {
    // E2: a request sent by an editor's press carries `pressedAt`, performance.now() at the press. Answered 401 when it
    // was pressed after the move to sign-in started, the editor had stopped that move, so the move starts again and the
    // browser asks again. The press, not the send: a press that waited in a line while the move started (Pass 2's saves
    // and approvals do) was made before it, so it asks nothing more, and two saves answered 401 together ask once. A
    // request a timer sends (activity ticks, job polls, autosave, a replay) carries no press and never asks twice.
    const pressedAt = init && typeof init.pressedAt === 'number' ? init.pressedAt : -Infinity;
    return _originalFetch.apply(this, arguments).then(function (response) {
      if (response.status === 401 && window.location.pathname !== '/login') {
        if (!_redirecting || pressedAt > _movedAt) moveToSignIn();
      }
      return response;
    });
  };
})();
