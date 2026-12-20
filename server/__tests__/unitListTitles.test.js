/**
 * IR-28, the names (interface design three, build note 7): a unit is named in lists as its own heading names it.
 *
 * The heading reads the served text (segmentParser.loadModuleForEditing: the reviewed file, else the Fable file for a
 * book served from it). Lists read the book's data file, which has no Icelandic section title for chemistry, so they
 * showed English. `readListTitle` reads the unit's title the way the heading does, but never from pure MT, and never
 * throws: a missing or damaged file gives null, and the list keeps the data file's title.
 *
 * The values here are made up for a synthetic tree, so no ruled title is pinned (CLAUDE.md, chemistry's rulings are
 * provisional). The corpus check at the end compares the helper with the heading on the real tree, unit by unit.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const segmentParser = require('../services/segmentParser');
const { enrichModules, enrichChapters } = require('../services/bookDataLoader');

/** The one book served from the Fable layer (lib/servedLayer); its data file gives the sections used below. */
const FABLE_BOOK = 'efnafraedi-2e';
const PLAIN_BOOK = 'synthetic-titles-book';

let work;
let realBooksDir;

/** Write a segment file: [[id, text], ...] in the parser's marker form. */
function put(book, layer, chDir, moduleId, suffix, segs) {
  const dir = path.join(work, book, layer, chDir);
  mkdirSync(dir, { recursive: true });
  const body = segs.map(([id, text]) => '<!-- SEG:' + id + ' -->\n' + text).join('\n\n');
  writeFileSync(path.join(dir, moduleId + suffix), body + '\n');
}
const en = (book, ch, m, segs) => put(book, '02-for-mt', ch, m, '-segments.en.md', segs);
const mt = (book, ch, m, segs) => put(book, '02-mt-output', ch, m, '-segments.is.md', segs);
const fable = (book, ch, m, segs) => put(book, '02-mt-fable', ch, m, '-segments.is.md', segs);
const faithful = (book, ch, m, segs) =>
  put(book, '03-faithful-translation', ch, m, '-segments.is.md', segs);

beforeAll(() => {
  realBooksDir = segmentParser.BOOKS_DIR;
  work = mkdtempSync(path.join(tmpdir(), 'list-titles-'));
  segmentParser._setTestBooksDir(work);

  // 9.1: English, MT and Fable. The list must show the Fable title.
  en(FABLE_BOOK, 'ch09', 'm68750', [
    ['m68750:title:auto-1', 'Gas Pressure'],
    ['m68750:para:p1', 'Body.'],
  ]);
  mt(FABLE_BOOK, 'ch09', 'm68750', [
    ['m68750:title:auto-1', 'MT-TITILL-A'],
    ['m68750:para:p1', 'x'],
  ]);
  fable(FABLE_BOOK, 'ch09', 'm68750', [
    ['m68750:title:auto-1', 'FABLE-TITILL-A'],
    ['m68750:para:p1', 'y'],
  ]);
  // The heading opens a Fable unit only with its tags file; an empty one is valid (no changes).
  writeFileSync(path.join(work, FABLE_BOOK, '02-mt-fable', 'ch09', 'm68750-tags.jsonl'), '');
  // 9.2: a reviewed file as well. The reviewed title wins, as in the heading.
  en(FABLE_BOOK, 'ch09', 'm68751', [
    ['m68751:title:auto-1', 'Ideal Gas Law'],
    ['m68751:para:p1', 'Body.'],
  ]);
  mt(FABLE_BOOK, 'ch09', 'm68751', [['m68751:title:auto-1', 'MT-TITILL-B']]);
  fable(FABLE_BOOK, 'ch09', 'm68751', [['m68751:title:auto-1', 'FABLE-TITILL-B']]);
  faithful(FABLE_BOOK, 'ch09', 'm68751', [['m68751:title:auto-1', 'RITSTYRT-TITILL-B']]);
  // 9.3: MT only. Pure MT is never a list title.
  en(FABLE_BOOK, 'ch09', 'm68752', [
    ['m68752:title:auto-1', 'Stoichiometry'],
    ['m68752:para:p1', 'Body.'],
  ]);
  mt(FABLE_BOOK, 'ch09', 'm68752', [['m68752:title:auto-1', 'MT-TITILL-C']]);
  // 9.4: a damaged Fable file (no markers at all).
  en(FABLE_BOOK, 'ch09', 'm68754', [
    ['m68754:title:auto-1', 'Effusion'],
    ['m68754:para:p1', 'Body.'],
  ]);
  mkdirSync(path.join(work, FABLE_BOOK, '02-mt-fable', 'ch09'), { recursive: true });
  writeFileSync(
    path.join(work, FABLE_BOOK, '02-mt-fable', 'ch09', 'm68754-segments.is.md'),
    'not a segment file'
  );
  // 9.6: an English "file" that cannot be read (a directory in its place).
  mkdirSync(path.join(work, FABLE_BOOK, '02-for-mt', 'ch09', 'm68759-segments.en.md'), {
    recursive: true,
  });
  fable(FABLE_BOOK, 'ch09', 'm68759', [['m68759:title:auto-1', 'FABLE-TITILL-F']]);
  // 9.5: a Fable file but no English file.
  fable(FABLE_BOOK, 'ch09', 'm68758', [['m68758:title:auto-1', 'FABLE-TITILL-E']]);
  // The chapter's own title, in its metadata unit.
  en(FABLE_BOOK, 'ch09', 'chapter-metadata', [['chapter:title:ch09', 'Gases']]);
  fable(FABLE_BOOK, 'ch09', 'chapter-metadata', [['chapter:title:ch09', 'FABLE-KAFLI-9']]);

  // A book not served from the Fable layer: a Fable file there is never read.
  en(PLAIN_BOOK, 'ch01', 'mA', [
    ['mA:title:auto-1', 'Plain A'],
    ['mA:para:p1', 'Body.'],
  ]);
  mt(PLAIN_BOOK, 'ch01', 'mA', [['mA:title:auto-1', 'MT-TITILL-PA']]);
  fable(PLAIN_BOOK, 'ch01', 'mA', [['mA:title:auto-1', 'FABLE-TITILL-PA']]);
  en(PLAIN_BOOK, 'ch01', 'mB', [
    ['mB:title:auto-1', 'Plain B'],
    ['mB:para:p1', 'Body.'],
  ]);
  mt(PLAIN_BOOK, 'ch01', 'mB', [['mB:title:auto-1', 'MT-TITILL-PB']]);
  faithful(PLAIN_BOOK, 'ch01', 'mB', [['mB:title:auto-1', 'RITSTYRT-TITILL-PB']]);
});

afterAll(() => {
  segmentParser._setTestBooksDir(realBooksDir);
  rmSync(work, { recursive: true, force: true });
});

describe('readListTitle reads a unit title as the heading does, never from pure MT', () => {
  it('reads the Fable title of a book served from it [no such function]', () => {
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68750')).toBe('FABLE-TITILL-A');
  });

  it('prefers the reviewed file to the Fable file', () => {
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68751')).toBe('RITSTYRT-TITILL-B');
  });

  it('gives null, not the MT title, when the unit has only MT', () => {
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68752')).toBeNull();
  });

  it('gives null, and does not throw, for a damaged Fable file, a missing or unreadable English file or a missing unit', () => {
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68754')).toBeNull();
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68758')).toBeNull();
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm99999')).toBeNull();
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'm68759')).toBeNull();
    expect(segmentParser.readListTitle(FABLE_BOOK, 'x', 'm68750')).toBeNull();
  });

  it('never reads a Fable file for a book not served from it, nor its MT', () => {
    expect(segmentParser.readListTitle(PLAIN_BOOK, 1, 'mA')).toBeNull();
    expect(segmentParser.readListTitle(PLAIN_BOOK, 1, 'mB')).toBe('RITSTYRT-TITILL-PB');
  });

  it('reads the chapter title from the chapter metadata unit', () => {
    expect(segmentParser.readListTitle(FABLE_BOOK, 9, 'chapter-metadata')).toBe('FABLE-KAFLI-9');
  });

  it('equals the heading the unit itself shows', () => {
    for (const m of ['m68750', 'm68751']) {
      expect(segmentParser.readListTitle(FABLE_BOOK, 9, m)).toBe(
        segmentParser.loadModuleForEditing(FABLE_BOOK, 9, m).titleIs
      );
    }
  });
});

describe('enrichModules names the units of a chapter as their headings do', () => {
  const listed = (ids) => ids.map((moduleId) => ({ moduleId }));

  it('fills titleIs from the served title, keeping the data file section [data file: null]', () => {
    const mods = listed(['m68751', 'm68750', 'm68752']);
    enrichModules(FABLE_BOOK, mods, 9);
    const by = Object.fromEntries(mods.map((m) => [m.moduleId, m]));
    expect(by.m68750.titleIs).toBe('FABLE-TITILL-A');
    expect(by.m68750.section).toBe('9.1');
    expect(by.m68751.titleIs).toBe('RITSTYRT-TITILL-B');
    expect(mods.map((m) => m.moduleId)).toEqual(['m68750', 'm68751', 'm68752']);
  });

  it('keeps the data file title where nothing is served (control)', () => {
    const mods = listed(['m68752']);
    enrichModules(FABLE_BOOK, mods, 9);
    expect(mods[0].titleIs).toBeNull();
    expect(mods[0].title).toBe(
      require('../data/chemistry-2e.json')
        .chapters.find((c) => c.chapter === 9)
        .modules.find((m) => m.id === 'm68752').title
    );
  });

  it('reads each row its own chapter when given a function, as the review list does', () => {
    const mods = [{ moduleId: 'm68750', chapter: 9 }];
    enrichModules(FABLE_BOOK, mods, (m) => m.chapter);
    expect(mods[0].titleIs).toBe('FABLE-TITILL-A');
  });

  it('reads no title without a chapter, as before', () => {
    const mods = listed(['m68750']);
    enrichModules(FABLE_BOOK, mods);
    expect(mods[0].titleIs).toBeNull();
  });

  it('names units of a book with no data file too', () => {
    const mods = listed(['mB', 'mA']);
    enrichModules(PLAIN_BOOK, mods, 1);
    const by = Object.fromEntries(mods.map((m) => [m.moduleId, m]));
    expect(by.mB.titleIs).toBe('RITSTYRT-TITILL-PB');
    expect(by.mA.titleIs).toBeUndefined();
  });
});

describe('enrichChapters names a chapter as its metadata unit does', () => {
  it('takes the served chapter title [data file title]', () => {
    const [ch9] = enrichChapters(FABLE_BOOK, [9]);
    expect(ch9.titleIs).toBe('FABLE-KAFLI-9');
    expect(ch9.title).toBe('Gases');
  });

  it('keeps the data file title where nothing is served, and the appendices their name (control)', () => {
    const [ch8, apx] = enrichChapters(FABLE_BOOK, [8, -1]);
    expect(ch8.titleIs).toBe(
      require('../data/chemistry-2e.json').chapters.find((c) => c.chapter === 8).titleIs
    );
    expect(apx.titleIs).toBe('Viðaukar');
  });
});

describe('on the real chemistry tree, every list title equals its unit heading', () => {
  it('compares the helper with loadModuleForEditing unit by unit', () => {
    segmentParser._setTestBooksDir(realBooksDir);
    try {
      const forMt = path.join(realBooksDir, FABLE_BOOK, '02-for-mt');
      let compared = 0;
      let named = 0;
      for (const chDir of readdirSync(forMt).filter((d) => /^ch\d\d$|^appendices$/.test(d))) {
        const chapter = chDir === 'appendices' ? -1 : Number(chDir.slice(2));
        if (chapter === 0) continue;
        for (const f of readdirSync(path.join(forMt, chDir)).filter((x) =>
          x.endsWith('-segments.en.md')
        )) {
          const moduleId = f.replace('-segments.en.md', '');
          let heading;
          try {
            heading = segmentParser.loadModuleForEditing(FABLE_BOOK, chapter, moduleId).titleIs;
          } catch {
            heading = null;
          }
          expect(
            segmentParser.readListTitle(FABLE_BOOK, chapter, moduleId),
            chDir + '/' + moduleId
          ).toBe(heading);
          compared++;
          if (heading) named++;
        }
      }
      expect(compared).toBeGreaterThan(150);
      expect(named).toBeGreaterThan(150);
      expect(existsSync(forMt)).toBe(true);
    } finally {
      segmentParser._setTestBooksDir(work);
    }
  });
});
