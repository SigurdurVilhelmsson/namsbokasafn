/**
 * §C307 B2: the row's type label is Icelandic, and quiet by being absent where it says nothing (a plain paragraph).
 * Anchored on the corpus: every segment type the extractor has written into chemistry's 02-for-mt has an entry, so a
 * type added later cannot reach an editor as a raw English code without this going red.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parseSegments } = require('../services/segmentParser');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const strings = fs.readFileSync(path.join(ROOT, 'server', 'public', 'js', 'ui-strings.js'), 'utf8');
const UI = new Function(`${strings}; return UI;`)();
const FOR_MT = path.join(ROOT, 'books', 'efnafraedi-2e', '02-for-mt');

/** The segment types the committed English segment files hold. */
function corpusTypes() {
  const types = new Set();
  for (const dir of fs.readdirSync(FOR_MT, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const name of fs.readdirSync(path.join(FOR_MT, dir.name))) {
      if (!name.endsWith('-segments.en.md')) continue;
      const text = fs.readFileSync(path.join(FOR_MT, dir.name, name), 'utf8');
      for (const seg of parseSegments(text)) types.add(seg.segmentType);
    }
  }
  return types;
}

describe('the segment type labels', () => {
  const types = corpusTypes();

  it('reads a corpus that holds the common types (control)', () => {
    expect([...types]).toEqual(
      expect.arrayContaining(['para', 'title', 'entry', 'problem', 'alt'])
    );
  });

  it('has an entry for every type in the corpus', () => {
    const missing = [...types].filter((t) => !Object.hasOwn(UI.segmentTypes, t));
    expect(missing).toEqual([]);
  });

  it('labels every type except the plain paragraph', () => {
    const unlabelled = [...types].filter((t) => !UI.segmentTypes[t]);
    expect(unlabelled).toEqual(['para']);
  });

  it('never shows a type code as its label', () => {
    const raw = Object.entries(UI.segmentTypes).filter(([type, label]) => label === type);
    expect(raw).toEqual([]);
  });
});
