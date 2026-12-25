/**
 * Every native dialog in the segment editor goes through ActivityTicks.modal (§7.3, §12).
 * The pin counts code lines only (comments excluded) and allows the two native calls
 * inside the helpers' own bodies. The behaviour tests run the helpers in a vm.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

const file = join(dirname(fileURLToPath(import.meta.url)), '../public/js/segment-editor.js');
const src = readFileSync(file, 'utf8');
// §C307 A2 (W3 (a)): the page's errors are shown in the page (showError), so only the decisions stay native.
const HELPERS = ['askConfirm', 'askPrompt'];
/**
 * A native dialog call: bare, or through a global (window, globalThis, self, top, parent) in dot or bracket form,
 * called directly or by .call/.apply. Any other object's property (UI.confirm.x) and any longer name (askConfirm,
 * confirmed) is not one: nothing word-like or a dot may precede the match.
 */
const NATIVE =
  /(?<![\w.$])(?:(?:window|globalThis|self|top|parent)\s*(?:\.\s*(?:confirm|prompt|alert)|\[\s*(['"`])(?:confirm|prompt|alert)\1\s*\])|(?:confirm|prompt|alert))\s*(?:\(|\.\s*(?:call|apply)\s*\()/;

/** Code lines (1-based numbers) with comments blanked. */
function codeLines(text) {
  let inBlock = false;
  return text.split('\n').map((line) => {
    let l = line;
    if (inBlock) {
      const end = l.indexOf('*/');
      if (end < 0) return '';
      inBlock = false;
      l = l.slice(end + 2);
    }
    l = l.replace(/\/\*.*?\*\//g, '');
    const start = l.indexOf('/*');
    if (start >= 0) {
      inBlock = true;
      l = l.slice(0, start);
    }
    return l.replace(/(^|\s)\/\/.*$/, '$1');
  });
}

/** Line index ranges [from, to] of each helper's body, by brace matching. */
function helperRanges(lines) {
  return HELPERS.map((name) => {
    const from = lines.findIndex((l) => l.includes('function ' + name + '('));
    if (from < 0) return [-1, -1];
    let depth = 0;
    for (let i = from; i < lines.length; i++) {
      for (const ch of lines[i]) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
      if (i >= from && depth === 0 && lines[i].includes('}')) return [from, i];
    }
    return [from, from];
  });
}

function strayNativeSites(text) {
  const lines = codeLines(text);
  const ranges = helperRanges(lines);
  const stray = [];
  lines.forEach((l, i) => {
    if (!NATIVE.test(l)) return;
    if (ranges.some(([a, b]) => i >= a && i <= b)) return;
    stray.push(i + 1);
  });
  return stray;
}

describe('segment-editor.js native dialogs', () => {
  it('has no confirm or prompt outside the two helpers', () => {
    expect(strayNativeSites(src)).toEqual([]);
  });

  it('defines the two helpers', () => {
    for (const name of HELPERS) expect(src).toContain('function ' + name + '(');
  });

  it('pin control: the two helpers each hold exactly one native call', () => {
    const lines = codeLines(src);
    const counts = helperRanges(lines).map(
      ([a, b]) => lines.slice(a, b + 1).filter((l) => NATIVE.test(l)).length
    );
    expect(counts).toEqual([1, 1]);
  });

  // W3 (a): the 28 error alerts moved into the page. No alert stays, in any form the pin knows, helpers included.
  it('has no native alert at all, and no showAlert', () => {
    const ALERT =
      /(?<![\w.$])(?:(?:window|globalThis|self|top|parent)\s*(?:\.\s*alert|\[\s*(['"`])alert\1\s*\])|alert)\s*(?:\(|\.\s*(?:call|apply)\s*\()/;
    const sites = codeLines(src)
      .map((l, i) => (ALERT.test(l) ? i + 1 : 0))
      .filter(Boolean);
    expect(sites).toEqual([]);
    expect(src).not.toContain('showAlert');
  });

  it('an error is a lasting error notice, through saveRetry, and opens no dialog', () => {
    const a = src.indexOf('function showError(');
    expect(a).toBeGreaterThan(-1);
    const shown = [];
    const notice = { classList: { add: (name) => shown.push(['class', name]) } };
    const ctx = vm.createContext({
      saveRetry: {
        showToast: (...args) => {
          shown.push(args);
          return notice;
        },
      },
      window: { alert: () => shown.push(['native']) },
      document: { getElementById: () => null },
    });
    vm.runInContext(
      src.slice(a, src.indexOf('\n  }', a) + 4) + '\nthis.showError = showError;',
      ctx
    );
    // The notice comes back, so an open that failed can take its own down later (§C307 A2). A first one does not flash.
    expect(ctx.showError('Villa: x')).toBe(notice);
    expect(shown).toEqual([['Villa: x', 'error', true]]);
  });

  // IR-18 counts a repeat on the notice already up (data-shown), which nobody sees or hears; an alert answered each
  // failure. So a repeat is drawn again: the error notice with the same text goes first, and only that one. The new one
  // flashes, because it looks like the one it replaced (§C307 A2).
  it('a repeated error replaces the same-text error notice, before the new one is shown and flashes', () => {
    const a = src.indexOf('function showError(');
    const log = [];
    const box = (text) => ({
      firstChild: { nodeValue: text },
      remove: () => log.push(['removed', text]),
    });
    const frame = {
      querySelectorAll: (sel) => (sel === '.toast-error' ? [box('Villa: x'), box('Villa: y')] : []),
    };
    const ctx = vm.createContext({
      saveRetry: {
        showToast: (...args) => {
          log.push(['shown', ...args]);
          return { classList: { add: (name) => log.push(['class', name]) } };
        },
      },
      document: { getElementById: (id) => (id === 'toast-container' ? frame : null) },
    });
    vm.runInContext(
      src.slice(a, src.indexOf('\n  }', a) + 4) + '\nthis.showError = showError;',
      ctx
    );
    ctx.showError('Villa: x');
    expect(log).toEqual([
      ['removed', 'Villa: x'],
      ['shown', 'Villa: x', 'error', true],
      ['class', 'toast-again'],
    ]);
  });

  it('pin control: the pin sees a raw call', () => {
    expect(strayNativeSites('function f() {\n  if (confirm("x")) alert("y");\n}')).toEqual([2]);
  });

  it.each([
    'globalThis.confirm("x")',
    'self.alert("y")',
    'top.prompt("t")',
    'parent.alert("p")',
    'window.confirm.call(window, "z")',
    'alert.apply(null, ["a"])',
    'window[\'prompt\']("w")',
    'window["confirm"]("v")',
  ])('pin control: the pin sees a native call written as %s', (form) => {
    expect(strayNativeSites(`function f() {\n  ${form};\n}`)).toEqual([2]);
  });

  it.each([
    'if (!askConfirm("other", UI.confirm.discardChanges)) return;',
    'showToast(UI.alert.doneUnsaved);',
    'const ok = askConfirm("other", m);',
    'const confirmed = isConfirmed(x);',
  ])('pin control: the pin does not fire on %s', (line) => {
    expect(strayNativeSites(`function f() {\n  ${line}\n}`)).toEqual([]);
  });
});

/** The helpers' source, run in a vm against a fake window. */
function load(win) {
  const a = src.indexOf('function viaModal(');
  const z = src.indexOf('// ====', src.indexOf('function askPrompt('));
  const ctx = vm.createContext({ window: win });
  vm.runInContext(src.slice(a, z) + '\nthis.api = { askConfirm, askPrompt };', ctx);
  return ctx.api;
}

describe('segment-editor.js dialog helpers', () => {
  const calls = [];
  const natives = {
    confirm: (m) => (calls.push(['confirm', m]), true),
    prompt: (m) => (calls.push(['prompt', m]), 'typed'),
    alert: (m) => (calls.push(['alert', m]), undefined),
  };

  it('askConfirm returns what modal returns and passes its purpose', () => {
    const seen = [];
    const api = load({
      ...natives,
      ActivityTicks: { modal: (p, fn) => (seen.push([p, fn()]), 'from-modal') },
    });
    expect(api.askConfirm('propagation', 'm?')).toBe('from-modal');
    expect(seen).toEqual([['propagation', true]]);
  });

  it('askPrompt returns what modal returns and passes its purpose', () => {
    let purpose;
    const api = load({
      ...natives,
      ActivityTicks: { modal: (p) => ((purpose = p), null) },
    });
    expect(api.askPrompt('review-note', 'm?')).toBeNull();
    expect(purpose).toBe('review-note');
  });

  it('without ActivityTicks each helper calls the native function directly', () => {
    calls.length = 0;
    const api = load({ ...natives });
    expect(api.askConfirm('other', 'a')).toBe(true);
    expect(api.askPrompt('other', 'b')).toBe('typed');
    expect(calls).toEqual([
      ['confirm', 'a'],
      ['prompt', 'b'],
    ]);
  });

  it('a cancelled native prompt stays null', () => {
    const api = load({ prompt: () => null });
    expect(api.askPrompt('other', 'x')).toBeNull();
  });
});

/**
 * The purposes the page passes (§7.6): the server reads a modal record's purpose to set its mode, and
 * `propagation` is the only purpose with a mode of its own, so a propagation confirm sent as `other` would leave
 * that mode silently empty. Pinned per call site, by the function that holds it, and as the whole set of
 * purposes the file uses.
 */
describe('segment-editor.js dialog purposes', () => {
  /** The text from `function name(` to the next top-level `function next(` (as editorSessionIdBodies.test.js). */
  const fnBody = (text, name, next) => {
    const start = text.search(new RegExp(`(?:async )?function ${name}\\(`));
    const end = text.search(new RegExp(`(?:async )?function ${next}\\(`));
    return start >= 0 && end > start ? text.slice(start, end) : '';
  };
  const CALL = /\b(askConfirm|askPrompt)\(\s*/g;

  /** Every askConfirm/askPrompt call's first argument: the literal purpose, or null when it is not a literal. */
  function purposes(text) {
    const code = codeLines(text).join('\n');
    const out = [];
    for (const m of code.matchAll(CALL)) {
      const rest = code.slice(m.index + m[0].length);
      if (/^purpose\b/.test(rest)) continue; // the helper's own definition: function askConfirm(purpose, …)
      const lit = /^'([^']*)'/.exec(rest);
      out.push(lit ? lit[1] : null);
    }
    return out;
  }

  /** The problems with the purposes in `text`; [] when the propagation and review-note sites are right. */
  function purposeProblems(text) {
    const problems = [];
    const propagate = fnBody(text, 'propagateSegment', 'reviewEdit');
    if (!/askConfirm\(\s*'propagation',\s*UI\.segmentEditor\.propagateConfirm\(/.test(propagate)) {
      problems.push('propagateSegment confirm');
    }
    const review = fnBody(text, 'reviewEdit', 'findEditById');
    if (!/askPrompt\(\s*'review-note',/.test(review)) problems.push('reviewEdit prompt');
    const set = [...new Set(purposes(text))].sort();
    if (JSON.stringify(set) !== JSON.stringify(['other', 'propagation', 'review-note'])) {
      problems.push(`purpose set ${JSON.stringify(set)}`);
    }
    return problems;
  }

  it('the propagation confirm passes propagation, the review prompt review-note, and no other purpose is used', () => {
    expect(purposeProblems(src)).toEqual([]);
    expect(purposes(src).length).toBeGreaterThan(10); // control: the census reads the call sites
  });

  it('control: a propagation confirm sent as other is named, and so is a non-literal purpose', () => {
    const site = "askConfirm('propagation', UI.segmentEditor.propagateConfirm(";
    expect(src.split(site)).toHaveLength(2); // the anchor exists once
    expect(
      purposeProblems(src.replace(site, "askConfirm('other', UI.segmentEditor.propagateConfirm("))
    ).toEqual(['propagateSegment confirm', 'purpose set ["other","review-note"]']);
    const prompt = "askPrompt('review-note',";
    expect(src.split(prompt)).toHaveLength(2);
    expect(purposeProblems(src.replace(prompt, 'askPrompt(kind,'))).toEqual([
      'reviewEdit prompt',
      'purpose set [null,"other","propagation"]',
    ]);
  });
});
