/**
 * tabGuard.js — Cross-tab editing conflict detection via BroadcastChannel.
 *
 * Usage:
 *   tabGuard.claim('loc:chemistry/3/m68667')  — claim a module for editing
 *   tabGuard.release()                        — release the current claim
 *   tabGuard.tabId                            — unique ID for this tab
 *
 * When another tab claims the same module, both tabs see a warning banner.
 * Draft keys should include tabGuard.tabId to prevent localStorage collisions.
 */
(function () {
  'use strict';

  const TAB_ID = Math.random().toString(36).slice(2, 10);
  let channel = null;
  let currentKey = null;
  let warningEl = null;

  try {
    channel = new BroadcastChannel('editor-tab-guard');
  } catch {
    // BroadcastChannel not supported — no cross-tab detection
  }

  function createWarningBanner() {
    if (warningEl) return warningEl;
    warningEl = document.createElement('div');
    warningEl.id = 'tab-guard-warning';
    warningEl.style.cssText =
      'display:none;background:#b45309;color:#fff;padding:10px 16px;text-align:center;' +
      'font-size:14px;position:sticky;top:0;z-index:9999;line-height:1.4;';
    warningEl.innerHTML =
      '<strong>Aðvörun:</strong> Þessi eining er opin í öðrum flipa. ' +
      'Breytingar gætu skrifað yfir hvort annað. ' +
      '<button id="tab-guard-dismiss" style="margin-left:8px;background:rgba(255,255,255,0.2);' +
      'border:1px solid rgba(255,255,255,0.4);color:#fff;padding:2px 10px;border-radius:4px;' +
      'cursor:pointer;font-size:13px;">Hunsa</button>';
    document.body.insertBefore(warningEl, document.body.firstChild);
    document.getElementById('tab-guard-dismiss').addEventListener('click', function () {
      warningEl.style.display = 'none';
    });
    return warningEl;
  }

  function showWarning() {
    createWarningBanner().style.display = 'block';
  }

  function hideWarning() {
    if (warningEl) warningEl.style.display = 'none';
  }

  if (channel) {
    channel.onmessage = function (e) {
      const msg = e.data;
      if (msg.tabId === TAB_ID) return; // ignore own messages

      if (msg.type === 'claim' && msg.key === currentKey) {
        // Another tab is claiming our module — warn both
        channel.postMessage({ type: 'ack', key: currentKey, tabId: TAB_ID });
        showWarning();
      }

      if (msg.type === 'ack' && msg.key === currentKey) {
        // Another tab acknowledged our claim — show warning
        showWarning();
      }

      if (msg.type === 'release' && msg.key === currentKey) {
        // Other tab released — we're the only one now
        hideWarning();
      }
    };
  }

  window.addEventListener('beforeunload', function () {
    if (channel && currentKey) {
      channel.postMessage({ type: 'release', key: currentKey, tabId: TAB_ID });
    }
  });

  /**
   * Find the most recent draft matching a key prefix across all tab-specific keys.
   * @param {string} prefix - the signed-in person's scoped prefix (§C218), e.g.
   *   'loc-draft:u=<id>:chemistry/3/m68667:', from userStorage.scope('loc-draft:') + the unit
   * @returns {{ key: string, data: object }|null}
   */
  function findNewestDraft(prefix) {
    let best = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k));
        if (parsed && parsed.ts && (!best || parsed.ts > best.data.ts)) {
          best = { key: k, data: parsed };
        }
      } catch {
        // skip corrupt entries
      }
    }
    return best;
  }

  /**
   * Remove all drafts matching a key prefix (cleanup after restore or discard).
   * @param {string} prefix - the signed-in person's scoped prefix (§C218), e.g.
   *   'loc-draft:u=<id>:chemistry/3/m68667:', so only that person's drafts are removed
   */
  function clearDraftsByPrefix(prefix) {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) toRemove.push(k);
    }
    for (let j = 0; j < toRemove.length; j++) {
      localStorage.removeItem(toRemove[j]);
    }
  }

  // ⚠️ EVERY draft namespace must be listed here. One that is missing is never
  // swept: its drafts accumulate in the editor's browser forever and nothing
  // fails anywhere, which is why the figure entry is pinned by a test that
  // asserts the CONSEQUENCE (a stale key is actually removed) rather than that
  // this array contains a matching literal.
  const DRAFT_PREFIXES = ['loc-draft:', 'seg-draft:', 'fig-draft:'];
  const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

  // Queued and parked saves: one array per person (`<ns>:u=<id>:`) plus the bare
  // legacy key an older browser may still hold. Item age lives in a field.
  const RETRY_NAMESPACES = [
    { ns: 'saveRetryQueue', ageField: 'createdAt' },
    { ns: 'saveRetryParked', ageField: 'parkedAt' },
  ];

  function retryAgeField(k) {
    for (let r = 0; r < RETRY_NAMESPACES.length; r++) {
      const ns = RETRY_NAMESPACES[r].ns;
      if (k === ns || k.startsWith(ns + ':')) return RETRY_NAMESPACES[r].ageField;
    }
    return null;
  }

  /**
   * Remove all draft keys older than 7 days across all editors, and trim every
   * person's queued/parked saves to the items within the same window.
   * Called once on page load to prevent localStorage bloat.
   */
  function cleanupStaleDrafts() {
    const now = Date.now();
    const toRemove = [];
    const toTrim = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const ageField = retryAgeField(k);
      if (ageField) {
        try {
          const arr = JSON.parse(localStorage.getItem(k));
          if (!Array.isArray(arr)) {
            toRemove.push(k);
            continue;
          }
          const kept = arr.filter(function (item) {
            const t = item && item[ageField];
            return typeof t === 'number' && now - t <= DRAFT_MAX_AGE_MS;
          });
          if (kept.length === 0) toRemove.push(k);
          else if (kept.length !== arr.length) toTrim.push([k, kept]);
        } catch {
          toRemove.push(k); // corrupt
        }
        continue;
      }
      let isDraft = false;
      for (let p = 0; p < DRAFT_PREFIXES.length; p++) {
        if (k.startsWith(DRAFT_PREFIXES[p])) {
          isDraft = true;
          break;
        }
      }
      if (!isDraft) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k));
        if (parsed && parsed.ts && now - parsed.ts > DRAFT_MAX_AGE_MS) {
          toRemove.push(k);
        }
      } catch {
        // Corrupt entry — remove it
        toRemove.push(k);
      }
    }
    for (let j = 0; j < toRemove.length; j++) {
      localStorage.removeItem(toRemove[j]);
    }
    for (let t = 0; t < toTrim.length; t++) {
      localStorage.setItem(toTrim[t][0], JSON.stringify(toTrim[t][1]));
    }
  }

  // Run cleanup on page load. Guarded (W4): it runs before window.tabGuard is assigned below, and both editors read
  // tabGuard.tabId for every draft key, so a storage that throws here costs this sweep, never the page's tabGuard.
  try {
    cleanupStaleDrafts();
  } catch {
    // the next page load sweeps again
  }

  window.tabGuard = {
    tabId: TAB_ID,

    /**
     * Claim a module for editing. If another tab has it, both get warned.
     * @param {string} key - unique key like 'seg:chemistry/3/m68667'
     */
    claim: function (key) {
      currentKey = key;
      if (channel) {
        channel.postMessage({ type: 'claim', key: key, tabId: TAB_ID });
      }
    },

    /**
     * Release the current claim.
     */
    release: function () {
      if (channel && currentKey) {
        channel.postMessage({ type: 'release', key: currentKey, tabId: TAB_ID });
      }
      currentKey = null;
      hideWarning();
    },

    findNewestDraft: findNewestDraft,
    clearDraftsByPrefix: clearDraftsByPrefix,
    cleanupStaleDrafts: cleanupStaleDrafts,
  };
})();
