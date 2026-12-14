// server/__tests__/editorA11yNames.test.js
//
// IA-10 (editor part, §C218 Task 6): the segment editor's three filter selects are named by their visible labels
// (`<label for>`), the publication-track select carries the approved accessible name, and both text boxes of a row
// (`.segment-content`, which scroll past 200px) are keyboard-reachable. A static pin, so the names cannot be dropped
// by a markup change. The behaviour is pinned in E2E (segment-editor.spec.js, "IA-10").
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, '..', rel), 'utf8');

const EDITOR_HTML = read('views/segment-editor.html');
const EDITOR_JS = read('public/js/segment-editor.js');

/**
 * The open tag that starts at `start` (a `<`), up to its closing `>`. Quote-aware: a `>` inside a quoted attribute
 * value does not end the tag (CLAUDE.md: never find the end of an open tag with `[^>]*`).
 * @param {string} text
 * @param {number} start
 * @returns {string}
 */
function openTagAt(text, start) {
  let quote = null;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

/** Every open tag in `text` that contains `needle`, found from the needle back to its tag's `<`. */
function openTagsContaining(text, needle) {
  const tags = [];
  let at = text.indexOf(needle);
  while (at !== -1) {
    tags.push(openTagAt(text, text.lastIndexOf('<', at)));
    at = text.indexOf(needle, at + needle.length);
  }
  return tags;
}

const FILTER_LABELS = {
  'filter-type': 'Sýna:',
  'filter-status': 'Staða:',
  'filter-category': 'Flokkur:',
};

describe('segment editor: accessible names (IA-10)', () => {
  for (const [id, text] of Object.entries(FILTER_LABELS)) {
    it(`#${id} is named by its visible label "${text}"`, () => {
      expect(EDITOR_HTML).toContain(`<label for="${id}">${text}</label>`);
    });

    it(`#${id} exists as a select (control: the label points at a real control)`, () => {
      expect(openTagsContaining(EDITOR_HTML, `id="${id}"`)).toEqual([
        expect.stringMatching(/^<select\b/),
      ]);
    });
  }

  it('#preview-track carries the approved accessible name', () => {
    const [tag] = openTagsContaining(EDITOR_HTML, 'id="preview-track"');
    expect(tag).toContain('aria-label="Útgáfa til forskoðunar"');
  });

  it('#preview-track is one select (control: the tag read above is the right one)', () => {
    expect(openTagsContaining(EDITOR_HTML, 'id="preview-track"')).toEqual([
      expect.stringMatching(/^<select\b/),
    ]);
  });
});

describe('segment editor: a row’s text boxes are keyboard-reachable (IA-10)', () => {
  const contentTags = openTagsContaining(EDITOR_JS, 'class="segment-content"');

  it('the row template has exactly two .segment-content cells (English and Icelandic)', () => {
    expect(contentTags).toHaveLength(2);
  });

  it('every .segment-content cell carries tabindex="0"', () => {
    expect(contentTags.filter((tag) => !/\stabindex="0"/.test(tag))).toEqual([]);
  });
});
