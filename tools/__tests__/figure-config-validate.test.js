import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  validateFigureConfig,
  buildValidatorCorpus,
  repeatedKeyProblems,
  HELD_SCRIPT_CHARS,
  LP_ALIGNS,
  LP_FIELDS,
  LP_MAX_HALO,
  MS_FACTORS,
  MS_FIELDS,
} from '../lib/figure-config-validate.js';
import { loadFigureTextConfig, FIGURE_TEXT_CONFIG } from '../lib/figure-text-config.js';
import { readMappingOrRefuse, isTranslatedName } from '../lib/translated-figure-refs.js';
import { DEFAULT_SUFFIX } from '../generate-image-mapping.js';
import { makeTmpDir, cleanupFixtures } from './helpers/git-fixture.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const R = 'a reason that says what was ruled and why, long enough (test)';
const S = DEFAULT_SUFFIX;

const baseCfg = () => ({
  editionPrecedence: ['updates-2e', 'first-edition'],
  supersededArtwork: { CNX_Sup: R },
  retiredFigures: { CNX_Ret: R },
  keptCopies: { CNX_Kept: R },
  artworkPins: {
    CNX_Pin: { kind: 'alias', edition: 'updates-2e', file: 'OSX/Figure 14_03_Pin.eps', reason: R },
  },
});
const baseCorpus = () => ({
  suffix: S,
  basenamesByBook: {
    chem: new Set(['CNX_Sup', 'CNX_Ret', 'CNX_Kept', 'CNX_Pin', 'CNX_Other']),
    bio: new Set(['Figure_1']),
  },
  retiredState: { CNX_Ret: { rows: 0, translatedCopies: [] } },
  keptState: { CNX_Kept: { rows: 1, translatedCopies: [`CNX_Kept${S}.svg`] } },
});
const pinOf = (c) => c.artworkPins.CNX_Pin;

describe('validateFigureConfig (§C140 ㊵, spec D11)', () => {
  it('a valid config passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(baseCfg(), baseCorpus())).toEqual([]);
  });

  it('CONTROL: a pin whose file is named like its OWN figure passes', () => {
    const c = baseCfg();
    pinOf(c).file = 'OSX/CNX_Pin.eps';
    expect(validateFigureConfig(c, baseCorpus())).toEqual([]);
  });

  it.each([
    [
      'a table that is not an object',
      (c) => {
        c.retiredFigures = [];
      },
      null,
      /retiredFigures must be an object/,
    ],
    [
      'two keys in one table that fold together',
      (c) => {
        c.supersededArtwork['CNX-Sup'] = R;
      },
      null,
      /fold to the same key/,
    ],
    [
      'a pin on a superseded figure',
      (c) => {
        c.artworkPins = { CNX_Sup: pinOf(c) };
      },
      null,
      /also in supersededArtwork/,
    ],
    [
      'a pin on a retired figure',
      (c) => {
        c.artworkPins = { CNX_Ret: pinOf(c) };
      },
      null,
      /also in retiredFigures/,
    ],
    [
      'a key that is no book’s image',
      (c) => {
        c.supersededArtwork.CNX_Typo = R;
      },
      null,
      /in 0 books/,
    ],
    [
      'a key two books share',
      () => {},
      (k) => {
        k.basenamesByBook.bio.add('CNX_Sup');
      },
      /in 2 books/,
    ],
    [
      'a key that differs from the image only by case',
      (c) => {
        c.supersededArtwork = { cnx_sup: R };
      },
      null,
      /in 0 books/,
    ],
    [
      'a short reason',
      (c) => {
        c.supersededArtwork.CNX_Sup = 'see §C140 ㊵';
      },
      null,
      /over 40 characters/,
    ],
    [
      'a pin without a reason',
      (c) => {
        delete pinOf(c).reason;
      },
      null,
      /artworkPins\.CNX_Pin needs a reason/,
    ],
    [
      'an unknown pin kind',
      (c) => {
        pinOf(c).kind = 'redirect';
      },
      null,
      /kind must be alias or override/,
    ],
    [
      'a pin edition not in editionPrecedence',
      (c) => {
        pinOf(c).edition = 'third';
      },
      null,
      /not in editionPrecedence/,
    ],
    [
      'a pin path with a .. segment',
      (c) => {
        pinOf(c).file = '../x.eps';
      },
      null,
      /relative path inside its tree/,
    ],
    [
      'an absolute pin path',
      (c) => {
        pinOf(c).file = '/abs/x.eps';
      },
      null,
      /relative path inside its tree/,
    ],
    [
      'a pin to our own translated file',
      (c) => {
        pinOf(c).file = `session/CNX_Pin${S}.pdf`;
      },
      null,
      /our own translated files/,
    ],
    [
      'a pin to another figure’s artwork',
      (c) => {
        pinOf(c).file = 'OSX/CNX_Other.eps';
      },
      null,
      /artwork of another figure, CNX_Other/,
    ],
    [
      'two pins naming one file',
      (c) => {
        c.artworkPins.CNX_Other = { ...pinOf(c) };
      },
      null,
      /name the same file/,
    ],
    [
      'a retired figure that still has its row',
      () => {},
      (k) => {
        k.retiredState.CNX_Ret.rows = 1;
      },
      /still has 1 image-mapping row/,
    ],
    [
      'a retired figure that still has its translated copy',
      () => {},
      (k) => {
        k.retiredState.CNX_Ret.translatedCopies = [`CNX_Ret${S}.svg`];
      },
      /still has a translated copy/,
    ],
    // §C140 ㊾ — keptCopies, the inverse of retiredFigures (spec 2026-10-02 D1).
    [
      'a keptCopies table that is not an object',
      (c) => {
        c.keptCopies = [];
      },
      null,
      /keptCopies must be an object/,
    ],
    [
      'a pin on a kept figure',
      (c) => {
        c.artworkPins = { CNX_Kept: pinOf(c) };
      },
      null,
      /artworkPins\.CNX_Kept is also in keptCopies \(CNX_Kept\)/,
    ],
    [
      'a kept figure that is also retired',
      (c) => {
        c.retiredFigures.CNX_Kept = R;
      },
      null,
      /keptCopies\.CNX_Kept is also in retiredFigures \(CNX_Kept\)/,
    ],
    [
      'a kept figure with no image-mapping row',
      () => {},
      (k) => {
        k.keptState.CNX_Kept.rows = 0;
      },
      /keptCopies\.CNX_Kept has no image-mapping row/,
    ],
    [
      'a kept figure with no translated copy',
      () => {},
      (k) => {
        k.keptState.CNX_Kept.translatedCopies = [];
      },
      /keptCopies\.CNX_Kept has no translated copy/,
    ],
    [
      'a kept key that is no book’s image',
      (c) => {
        c.keptCopies.CNX_Typo = R;
      },
      null,
      /keptCopies\.CNX_Typo names an image in 0 books/,
    ],
    [
      'a kept figure with a short reason',
      (c) => {
        c.keptCopies.CNX_Kept = 'kept, see §C140';
      },
      null,
      /keptCopies\.CNX_Kept needs a reason of over 40 characters/,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = baseCfg();
    const k = baseCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });
});

describe('validateFigureConfig — the rest of each rule (§C140 ㊵, spec D11)', () => {
  // The suffix in its other case: a pin to that is as much one of OUR files as the exact name.
  const otherCase = S === S.toLowerCase() ? S.toUpperCase() : S.toLowerCase();

  it('PRECONDITION: the suffix has a letter, so its other case is a different string', () => {
    expect(otherCase).not.toBe(S);
  });

  it.each([
    [
      'a retiredFigures table that is null',
      (c) => {
        c.retiredFigures = null;
      },
      null,
      /retiredFigures must be an object/,
    ],
    [
      'a supersededArtwork table that is null',
      (c) => {
        c.supersededArtwork = null;
      },
      null,
      /supersededArtwork must be an object/,
    ],
    [
      'an artworkPins table that is null',
      (c) => {
        c.artworkPins = null;
      },
      null,
      /artworkPins must be an object/,
    ],
    [
      'a pin that is not an object',
      (c) => {
        c.artworkPins.CNX_Pin = 'x';
      },
      null,
      /artworkPins\.CNX_Pin must be an object/,
    ],
    [
      'a pin with no file',
      (c) => {
        delete pinOf(c).file;
      },
      null,
      /artworkPins\.CNX_Pin\.file must be a non-empty string/,
    ],
    [
      'a pin with an empty file',
      (c) => {
        pinOf(c).file = '';
      },
      null,
      /artworkPins\.CNX_Pin\.file must be a non-empty string/,
    ],
    [
      'a pin file of only spaces',
      (c) => {
        pinOf(c).file = '   ';
      },
      null,
      /artworkPins\.CNX_Pin\.file must be a non-empty string/,
    ],
    [
      'a Windows drive path',
      (c) => {
        pinOf(c).file = 'C:/x.eps';
      },
      null,
      /relative path inside its tree/,
    ],
    [
      'a pin path with a backslash',
      (c) => {
        pinOf(c).file = 'a\\b.eps';
      },
      null,
      /relative path inside its tree/,
    ],
    [
      'a pin path that is a bare dot',
      (c) => {
        pinOf(c).file = '.';
      },
      null,
      /relative path inside its tree/,
    ],
    [
      'a pin to our own translated file, in the suffix’s other case',
      (c) => {
        pinOf(c).file = `session/CNX_Pin${otherCase}.pdf`;
      },
      null,
      /our own translated files/,
    ],
    [
      'a pin whose file only FOLDS onto another figure’s basename',
      (c) => {
        pinOf(c).file = 'OSX/cnx-other.eps';
      },
      null,
      /artwork of another figure, CNX_Other/,
    ],
    [
      'a pin to a figure in another book',
      (c) => {
        pinOf(c).file = 'OSX/Figure_1.eps';
      },
      null,
      /artwork of another figure, Figure_1/,
    ],
    [
      'a pin whose key only FOLDS onto a superseded key',
      (c) => {
        c.artworkPins = { 'cnx-sup': pinOf(c) };
      },
      null,
      /also in supersededArtwork/,
    ],
    [
      'a pin whose key only FOLDS onto a retired key',
      (c) => {
        c.artworkPins = { 'cnx-ret': pinOf(c) };
      },
      null,
      /also in retiredFigures/,
    ],
    [
      'two retiredFigures keys that fold together',
      (c) => {
        c.retiredFigures['CNX-Ret'] = R;
      },
      null,
      /retiredFigures: CNX_Ret and CNX-Ret fold to the same key/,
    ],
    [
      'two artworkPins keys that fold together',
      (c) => {
        c.artworkPins['CNX-Pin'] = { ...pinOf(c), file: 'OSX/A_second_file.eps' };
      },
      null,
      /artworkPins: CNX_Pin and CNX-Pin fold to the same key/,
    ],
    [
      'a reason of exactly 40 characters',
      (c) => {
        c.supersededArtwork.CNX_Sup = 'x'.repeat(40);
      },
      null,
      /over 40 characters/,
    ],
    [
      'a reason that is long only because of its spaces',
      (c) => {
        c.supersededArtwork.CNX_Sup = `short${' '.repeat(60)}`;
      },
      null,
      /over 40 characters/,
    ],
    [
      'a retired figure with a short reason',
      (c) => {
        c.retiredFigures.CNX_Ret = 'short';
      },
      null,
      /retiredFigures\.CNX_Ret needs a reason of over 40 characters/,
    ],
    [
      'two pins naming one file by an unnormalised path',
      (c) => {
        c.artworkPins.CNX_Other = { ...pinOf(c), file: 'OSX/./Figure 14_03_Pin.eps' };
      },
      null,
      /name the same file/,
    ],
    [
      'a pin key that is no book’s image',
      (c) => {
        c.artworkPins.CNX_Typo = { ...pinOf(c), file: 'OSX/A_second_file.eps' };
      },
      null,
      /artworkPins\.CNX_Typo names an image in 0 books/,
    ],
    [
      'a retired figure that is no book’s image, and so has no state',
      (c) => {
        c.retiredFigures.CNX_Gone = R;
      },
      null,
      /retiredFigures\.CNX_Gone names an image in 0 books/,
    ],
    [
      'a keptCopies table that is null',
      (c) => {
        c.keptCopies = null;
      },
      null,
      /keptCopies must be an object/,
    ],
    [
      'a pin whose key only FOLDS onto a kept key',
      (c) => {
        c.artworkPins = { 'cnx-kept': pinOf(c) };
      },
      null,
      /artworkPins\.cnx-kept is also in keptCopies \(CNX_Kept\)/,
    ],
    [
      'a kept key that only FOLDS onto a retired key',
      (c) => {
        c.retiredFigures['cnx-kept'] = R;
      },
      null,
      /keptCopies\.CNX_Kept is also in retiredFigures \(cnx-kept\)/,
    ],
    [
      'two keptCopies keys that fold together',
      (c) => {
        c.keptCopies['CNX-Kept'] = R;
      },
      null,
      /keptCopies: CNX_Kept and CNX-Kept fold to the same key/,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = baseCfg();
    const k = baseCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'a reason of 41 characters',
      (c) => {
        c.supersededArtwork.CNX_Sup = 'x'.repeat(41);
      },
    ],
    [
      'the same file under ANOTHER edition, which is a different file',
      (c) => {
        c.artworkPins.CNX_Other = { ...pinOf(c), edition: 'first-edition' };
      },
    ],
    [
      'a config with none of the four tables (an absent table is an empty one)',
      (c) => {
        delete c.supersededArtwork;
        delete c.retiredFigures;
        delete c.keptCopies;
        delete c.artworkPins;
      },
    ],
    // §C140 ㊾ — ALLOWED, as retired + superseded is (BlastFurn, Ques11ans): superseded is about the
    // SOURCE drawing, kept about the translated COPY. sources.py checks kept first, so the run
    // prints `REFUSED — kept` and the chapter autorun's halt on `REFUSED — superseded` stays quiet.
    [
      'a kept figure that is also superseded',
      (c) => {
        c.supersededArtwork.CNX_Kept = R;
      },
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg) => {
    const c = baseCfg();
    mutateCfg(c);
    expect(validateFigureConfig(c, baseCorpus())).toEqual([]);
  });

  // R5: the tables are global and sources.py matches a key after the FOLD, so a key exact in one
  // book that folds onto a differently spelt image in another would be applied to BOTH books' figures
  // at run time — while an exact-match owner rule passed it. Measured: 11 such groups, physics
  // against biology, 0 in chemistry. The rule therefore counts fold owners too.
  const twoBooks = (bio) => ({
    suffix: S,
    basenamesByBook: {
      'edlisfraedi-2e': new Set(['Figure 26_01_02']),
      'liffraedi-2e': new Set([bio]),
    },
    retiredState: { 'Figure 26_01_02': { rows: 0, translatedCopies: [] } },
  });
  const retiredOnly = { editionPrecedence: [], retiredFigures: { 'Figure 26_01_02': R } };

  it('refuses a key exact in one book that FOLDS onto a different spelling in another', () => {
    expect(validateFigureConfig(retiredOnly, twoBooks('Figure_26_01_02')).join('\n')).toMatch(
      /retiredFigures\.Figure 26_01_02 names an image in 1 books' source \(edlisfraedi-2e\); it folds onto a differently spelt image in liffraedi-2e/
    );
  });

  it('CONTROL: the same key passes when the other book holds only a look-alike that does NOT fold', () => {
    expect(validateFigureConfig(retiredOnly, twoBooks('Figure_26_01_03'))).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// §C140 ㊾ D5(a) — heldBlockValues: {basename: {blockKey: value}}, [USER]'s wording for labels the
// MT is never sent (design docs/superpowers/specs/2026-10-03-c140-step2-part5-heldblockvalues-
// design.md, D-g). Its values are OBJECTS, not reason strings, so it stays out of TABLES and the
// generic reason rule (Review Focus 5); it shares only the type, fold and exactly-one-book loops.
// CNX_Other is chem's image in no other table, so baseCfg()/baseCorpus() stay exactly as Part 1
// left them: every case here ADDS the table and its state. Values are ASCII sentinels (QZX, QZQ).
const heldCfg = () => ({
  ...baseCfg(),
  heldBlockValues: { CNX_Other: { No: 'QZX', 'C|H or R': 'C\nQZX R' } },
});
const heldCorpus = () => ({
  ...baseCorpus(),
  heldState: {
    CNX_Other: {
      rows: 1,
      translatedCopies: [`CNX_Other${S}.svg`],
      svgRows: 1,
      sidecarKeys: null,
    },
  },
});
const heldOf = (c) => c.heldBlockValues.CNX_Other;

describe('validateFigureConfig — heldBlockValues (§C140 ㊾ D5(a))', () => {
  it('a valid held table passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(heldCfg(), heldCorpus())).toEqual([]);
  });

  it.each([
    [
      'a heldBlockValues table that is not an object',
      (c) => {
        c.heldBlockValues = [];
      },
      null,
      /heldBlockValues must be an object/,
    ],
    [
      'a heldBlockValues table that is null',
      (c) => {
        c.heldBlockValues = null;
      },
      null,
      /heldBlockValues must be an object/,
    ],
    [
      'two held figures that fold together',
      (c) => {
        c.heldBlockValues['CNX-Other'] = { No: 'QZX' };
      },
      null,
      /heldBlockValues: CNX_Other and CNX-Other fold to the same key/,
    ],
    [
      'a held figure that is no book’s image',
      (c) => {
        c.heldBlockValues.CNX_Typo = { No: 'QZX' };
      },
      null,
      /heldBlockValues\.CNX_Typo names an image in 0 books/,
    ],
    [
      'a held figure two books share',
      () => {},
      (k) => {
        k.basenamesByBook.bio.add('CNX_Other');
      },
      /heldBlockValues\.CNX_Other names an image in 2 books/,
    ],
    [
      'a held entry that is a string, not an object of values',
      (c) => {
        c.heldBlockValues.CNX_Other = 'QZX';
      },
      null,
      'heldBlockValues.CNX_Other must be a non-empty object of {blockKey: value}',
    ],
    [
      'a held entry that is an array',
      (c) => {
        c.heldBlockValues.CNX_Other = ['QZX'];
      },
      null,
      'heldBlockValues.CNX_Other must be a non-empty object of {blockKey: value}',
    ],
    [
      'a held entry with no values',
      (c) => {
        c.heldBlockValues.CNX_Other = {};
      },
      null,
      'heldBlockValues.CNX_Other must be a non-empty object of {blockKey: value}',
    ],
    [
      'an empty block key',
      (c) => {
        heldOf(c)[''] = 'QZX';
      },
      null,
      'heldBlockValues.CNX_Other: a block key must be a non-empty string',
    ],
    [
      'a value that is not a string',
      (c) => {
        heldOf(c).No = 5;
      },
      null,
      'heldBlockValues.CNX_Other[No] must be a non-empty string',
    ],
    [
      'an empty value',
      (c) => {
        heldOf(c).No = '';
      },
      null,
      'heldBlockValues.CNX_Other[No] must be a non-empty string',
    ],
    [
      "a value holding '|', the KEY's line notation",
      (c) => {
        heldOf(c).No = 'QZX|QZQ';
      },
      null,
      "heldBlockValues.CNX_Other[No] contains '|' — a value's lines are separated by a newline; '|' is the KEY's notation",
    ],
    [
      'a value with an empty line',
      (c) => {
        heldOf(c)['C|H or R'] = 'C\n';
      },
      null,
      'heldBlockValues.CNX_Other[C|H or R] has an empty line, or a line with leading or trailing whitespace',
    ],
    [
      'a value line with leading whitespace',
      (c) => {
        heldOf(c).No = ' QZX';
      },
      null,
      'heldBlockValues.CNX_Other[No] has an empty line, or a line with leading or trailing whitespace',
    ],
    [
      'a value line with trailing whitespace',
      (c) => {
        heldOf(c)['C|H or R'] = 'C \nQZX R';
      },
      null,
      'heldBlockValues.CNX_Other[C|H or R] has an empty line, or a line with leading or trailing whitespace',
    ],
    [
      'a value with more lines than its key has source lines',
      (c) => {
        heldOf(c).No = 'QZX\nQZQ';
      },
      null,
      'heldBlockValues.CNX_Other[No] has 2 lines but its key has 1 source lines',
    ],
    // §C140 '6', M2 (spec docs/superpowers/specs/2026-10-05-c140-composer-formatting-class-design.md D-b,
    // ruling R-17): a key segment of only U+0020 is the next row's indent space, which the composer folds
    // into its neighbour, so it is no line a value can fill. FoodLabel's keys and [USER]'s ruled bullets
    // (R-15g2 / the value sheet), quoted verbatim. Red before M2: CI passed both, and compose refused them.
    [
      "V2 a two-line bullet on a key whose 2nd segment is only a space (compose refuses it 'line-count')",
      (c) => {
        heldOf(c)['(cid:127) 5% or less| '] = '• 5% eða\nminna';
      },
      null,
      'heldBlockValues.CNX_Other[(cid:127) 5% or less| ] has 2 lines but its key has 1 source lines',
    ],
    [
      "V3 a value equal to the key's INK segments (compose refuses it 'no-change')",
      (c) => {
        heldOf(c)['(cid:127) 5% or less| '] = '(cid:127) 5% or less';
      },
      null,
      'heldBlockValues.CNX_Other[(cid:127) 5% or less| ] equals its key — it draws nothing new',
    ],
    [
      'V5 four lines on a 3-segment key with no blank segment',
      (c) => {
        heldOf(c)['4+|To|4–'] = 'QZA\nQZB\nQZC\nQZD';
      },
      null,
      'heldBlockValues.CNX_Other[4+|To|4–] has 4 lines but its key has 3 source lines',
    ],
    // A skeptic's finding (2026-10-03): U+200B, U+00AD and U+034F are in the pinned faces' cmap, so
    // compose's no-glyph check passes them and the label would be ERASED. heldvalues.py's
    // `invisible-line` is the second implementation. Escapes, never the characters (they are invisible).
    [
      'a value line of only a zero width space (U+200B)',
      (c) => {
        heldOf(c).No = '\u200b';
      },
      null,
      'heldBlockValues.CNX_Other[No] has a line with no visible character — only format, combining or control characters, which draw nothing',
    ],
    [
      'an inner value line of only a soft hyphen (U+00AD)',
      (c) => {
        heldOf(c)['C|H or R'] = 'C\n\u00ad';
      },
      null,
      'heldBlockValues.CNX_Other[C|H or R] has a line with no visible character',
    ],
    [
      'a value line of only a combining grapheme joiner (U+034F)',
      (c) => {
        heldOf(c).No = '\u034f';
      },
      null,
      'heldBlockValues.CNX_Other[No] has a line with no visible character',
    ],
    [
      'a superscript parenthesis, outside the 24 script characters',
      (c) => {
        heldOf(c).No = 'QZX⁽';
      },
      null,
      'heldBlockValues.CNX_Other[No] uses ⁽ (U+207D), which is not a sub/superscript a held value can draw',
    ],
    [
      'a subscript letter, from the top of the U+2070–U+209F block',
      (c) => {
        heldOf(c).No = 'Qₐ';
      },
      null,
      'heldBlockValues.CNX_Other[No] uses ₐ (U+2090), which is not a sub/superscript a held value can draw',
    ],
    [
      'a value equal to its key, line for line',
      (c) => {
        heldOf(c)['C|H or R'] = 'C\nH or R';
      },
      null,
      'heldBlockValues.CNX_Other[C|H or R] equals its key — it draws nothing new',
    ],
    [
      "a key holding the value sheet's Markdown escape '\\|'",
      (c) => {
        delete heldOf(c)['C|H or R'];
        heldOf(c)['C\\|H or R'] = 'C\nQZX R';
      },
      null,
      "heldBlockValues.CNX_Other: the key C\\|H or R holds '\\|', a Markdown escape — copy the bare '|'",
    ],
    [
      'a held figure that is also superseded',
      (c) => {
        c.supersededArtwork.CNX_Other = R;
      },
      null,
      'heldBlockValues.CNX_Other is also in supersededArtwork (CNX_Other) — that figure is never composed, so its values are never drawn',
    ],
    [
      'a held figure that is also retired',
      (c) => {
        c.retiredFigures.CNX_Other = R;
      },
      null,
      'heldBlockValues.CNX_Other is also in retiredFigures (CNX_Other) — that figure is never composed',
    ],
    [
      'a held figure that is also kept',
      (c) => {
        c.keptCopies.CNX_Other = R;
      },
      null,
      'heldBlockValues.CNX_Other is also in keptCopies (CNX_Other) — that figure is never composed',
    ],
    [
      'a held figure that only FOLDS onto a superseded key',
      (c) => {
        c.supersededArtwork['cnx-other'] = R;
      },
      null,
      'heldBlockValues.CNX_Other is also in supersededArtwork (cnx-other)',
    ],
    [
      'a held figure with no image-mapping row naming an .svg',
      () => {},
      (k) => {
        k.heldState.CNX_Other.svgRows = 0;
      },
      'heldBlockValues.CNX_Other has no image-mapping row naming an .svg — no run recomposes it',
    ],
    [
      'a held figure with no translated copy',
      () => {},
      (k) => {
        k.heldState.CNX_Other.translatedCopies = [];
      },
      "heldBlockValues.CNX_Other has no translated copy at the top of its book's media/",
    ],
    [
      'a held key that is a bought block in the figure’s sidecar',
      () => {},
      (k) => {
        k.heldState.CNX_Other.sidecarKeys = ['k9', 'No'];
      },
      'heldBlockValues.CNX_Other[No] is a bought block in figure-text/CNX_Other.is.json — edit its value there (figure review), not here',
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = heldCfg();
    const k = heldCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'an absent heldBlockValues table (an absent table is an empty one)',
      (c) => {
        delete c.heldBlockValues;
      },
      () => {},
    ],
    [
      'an empty heldBlockValues table',
      (c) => {
        c.heldBlockValues = {};
      },
      () => {},
    ],
    // A pinned figure IS composed (the pin chooses its artwork), so its values are drawn.
    [
      'a held figure that is also pinned',
      (c) => {
        c.heldBlockValues = { CNX_Pin: { No: 'QZX' } };
      },
      (k) => {
        k.heldState = { CNX_Pin: k.heldState.CNX_Other };
      },
    ],
    [
      'a 3-line value on a 3-line key',
      (c) => {
        heldOf(c)['4+|To|4-'] = '4+\nQZQ\n4-';
      },
      () => {},
    ],
    // buffer's shape: two FT.lines that are ONE visual line. The CI bound is an upper bound only;
    // compose.py refuses `line-count` against the visual lines it measures.
    [
      'a 1-line value on a 2-line key',
      (c) => {
        heldOf(c)['[CH3CO2H] is 11% of [CH3CO2|-]'] = 'QZX';
      },
      () => {},
    ],
    [
      'a value using all 24 script characters, an en dash and spaces',
      (c) => {
        heldOf(c).No = 'QZX – ₀₁₂₃₄₅₆₇₈₉₊₋⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻';
      },
      () => {},
    ],
    [
      'a sidecar whose bought blocks are other keys',
      () => {},
      (k) => {
        k.heldState.CNX_Other.sidecarKeys = ['k0', 'k1'];
      },
    ],
    [
      'a format character INSIDE a visible line (U+200B between letters)',
      (c) => {
        heldOf(c).No = 'QZ\u200bX';
      },
      () => {},
    ],
    // §C140 '6', M2 (R-17). All four pass before and after the validator change, so all four are CONTROLS:
    // V1 passed CI before M2 too (what M2 changes for it is that COMPOSE now draws it, test_compose_blank_
    // lines.py E4), and V4 is a key with no blank segment. 🔴 The blank predicate has TWO implementations: this file's validator (`/^ +$/`) and
    // experiments/figure-text-translation/figtext.py's `is_blank_line` (`set(t) == {' '}`). The mirrors pin
    // the same two edges test_figtext_blank_lines.py pins: U+00A0 is NOT blank (T3b), and a key whose every
    // segment is blank keeps its segment count (T4b).
    [
      "V1 [USER]'s ruled one-line bullets on keys whose 2nd segment is only a space",
      (c) => {
        heldOf(c)['(cid:127) 5% or less| '] = '• 5% eða minna';
        heldOf(c)['(cid:127) 20% or| '] = '• 20% eða';
      },
      () => {},
    ],
    [
      'V4 a 3-line value on a 3-segment key with no blank segment',
      (c) => {
        heldOf(c)['4+|To|4–'] = '4+\ntil\n4–';
      },
      () => {},
    ],
    [
      'mirror of figtext T3b: a key segment of only U+00A0 IS a line (2 lines on QZ|U+00A0)',
      (c) => {
        heldOf(c)['QZ|\u00a0'] = 'QZX\nQZQ';
      },
      () => {},
    ],
    [
      "mirror of figtext T4b: a key whose every segment is blank keeps its count (1 line on ' ')",
      (c) => {
        heldOf(c)[' '] = 'QZX';
      },
      () => {},
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg, mutateCorpus) => {
    const c = heldCfg();
    const k = heldCorpus();
    mutateCfg(c);
    mutateCorpus(k);
    expect(validateFigureConfig(c, k)).toEqual([]);
  });

  // Part 1's fixtures carry no heldState, and a config with no table must still pass them.
  it('CONTROL: a corpus with no heldState at all, as Part 1 builds it, passes an empty table', () => {
    expect(validateFigureConfig({ ...baseCfg(), heldBlockValues: {} }, baseCorpus())).toEqual([]);
  });

  // 🔴 A SECOND IMPLEMENTATION of experiments/figure-text-translation/heldvalues.py's
  // HELD_SCRIPT_CHARS. Both tests pin the same literal (the normkey / test_sources precedent), and
  // this one pins it code point by code point too, so a look-alike glyph cannot pass.
  it('HELD_SCRIPT_CHARS is the 24-character literal heldvalues.py pins, in its order', () => {
    expect(HELD_SCRIPT_CHARS).toBe('₀₁₂₃₄₅₆₇₈₉₊₋⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻');
    expect([...HELD_SCRIPT_CHARS].map((ch) => ch.codePointAt(0))).toEqual([
      0x2080, 0x2081, 0x2082, 0x2083, 0x2084, 0x2085, 0x2086, 0x2087, 0x2088, 0x2089, 0x208a,
      0x208b, 0x2070, 0x00b9, 0x00b2, 0x00b3, 0x2074, 0x2075, 0x2076, 0x2077, 0x2078, 0x2079,
      0x207a, 0x207b,
    ]);
  });
});

// §C140 '6' R-20 — anchorExclusions: {basename: {blockKey: reason}}, the block keys M1 must leave alone.
// Like heldBlockValues it shares only the type, fold and exactly-one-book loops; its own rules are the
// entry's shape, a key that can reach M1 ('|'), the Markdown escape, the key being a block key of the
// figure's committed sidecar (the INVERSE of held's bought-key rule) and the reason. CNX_Other is chem's
// image in no other table, so every case ADDS the table and its state to Part 1's baseline.
const ANCHOR_KEY = 'Small contact area,|weakest attraction';
const anchorCfg = () => ({
  ...baseCfg(),
  anchorExclusions: { CNX_Other: { [ANCHOR_KEY]: R } },
});
const anchorCorpus = () => ({
  ...baseCorpus(),
  anchorState: {
    CNX_Other: { sidecarKeys: [ANCHOR_KEY, 'Large contact area,|strong attraction'] },
  },
});
const anchorOf = (c) => c.anchorExclusions.CNX_Other;

describe("validateFigureConfig — anchorExclusions (§C140 '6', R-20)", () => {
  it('a valid anchorExclusions table passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(anchorCfg(), anchorCorpus())).toEqual([]);
  });

  it.each([
    [
      'an anchorExclusions table that is not an object',
      (c) => {
        c.anchorExclusions = [];
      },
      null,
      /anchorExclusions must be an object/,
    ],
    [
      'an entry that is a string, not an object',
      (c) => {
        c.anchorExclusions.CNX_Other = R;
      },
      null,
      /anchorExclusions\.CNX_Other must be a non-empty object of \{blockKey: reason\}/,
    ],
    [
      'an empty entry',
      (c) => {
        c.anchorExclusions.CNX_Other = {};
      },
      null,
      /anchorExclusions\.CNX_Other must be a non-empty object/,
    ],
    [
      "a key that is not in the figure's committed sidecar",
      (c) => {
        anchorOf(c)['Less surface area,|less attraction'] = R;
      },
      null,
      /anchorExclusions\.CNX_Other\[Less surface area,\|less attraction\] is not a block key of figure-text\/CNX_Other\.is\.json/,
    ],
    [
      'a figure with no committed sidecar',
      () => {},
      (k) => {
        k.anchorState.CNX_Other.sidecarKeys = null;
      },
      /anchorExclusions\.CNX_Other has no committed sidecar/,
    ],
    [
      "a key without '|' (a one-line label never reaches M1)",
      (c) => {
        anchorOf(c)['Hvarfefni'] = R;
      },
      (k) => {
        k.anchorState.CNX_Other.sidecarKeys.push('Hvarfefni');
      },
      /anchorExclusions\.CNX_Other\[Hvarfefni\] has no '\|'/,
    ],
    [
      "a key holding the Markdown escape '\\|'",
      (c) => {
        delete anchorOf(c)[ANCHOR_KEY];
        anchorOf(c)['Small contact area,\\|weakest attraction'] = R;
      },
      null,
      /holds '\\\|', a Markdown escape/,
    ],
    [
      'a reason of 40 characters or fewer',
      (c) => {
        anchorOf(c)[ANCHOR_KEY] = 'R-20';
      },
      null,
      /anchorExclusions\.CNX_Other\[Small contact area,\|weakest attraction\] needs a reason of over 40 characters/,
    ],
    [
      // G21 F3 #64: the boundary itself ('R-20' above is 4 characters); 41 passes in the CONTROLs below.
      'a reason of exactly 40 characters',
      (c) => {
        anchorOf(c)[ANCHOR_KEY] = 'x'.repeat(40);
      },
      null,
      /anchorExclusions\.CNX_Other\[Small contact area,\|weakest attraction\] needs a reason of over 40 characters/,
    ],
    [
      'a reason that is not a string',
      (c) => {
        anchorOf(c)[ANCHOR_KEY] = { reason: R };
      },
      null,
      /needs a reason of over 40 characters/,
    ],
    [
      'a basename that is also in keptCopies',
      (c) => {
        c.anchorExclusions = { CNX_Kept: { [ANCHOR_KEY]: R } };
      },
      null,
      /anchorExclusions\.CNX_Kept is also in keptCopies \(CNX_Kept\)/,
    ],
    [
      'a basename that is also in retiredFigures',
      (c) => {
        c.anchorExclusions = { CNX_Ret: { [ANCHOR_KEY]: R } };
      },
      null,
      /anchorExclusions\.CNX_Ret is also in retiredFigures/,
    ],
    [
      "a basename that is in two books' source",
      () => {},
      (k) => {
        k.basenamesByBook.bio.add('CNX_Other');
      },
      /anchorExclusions\.CNX_Other names an image in 2 books' source/,
    ],
    [
      'a basename that is in no book',
      (c) => {
        c.anchorExclusions = { CNX_Nowhere: { [ANCHOR_KEY]: R } };
      },
      null,
      /anchorExclusions\.CNX_Nowhere names an image in 0 books' source/,
    ],
    [
      'two basenames that fold to the same key',
      (c) => {
        c.anchorExclusions.cnx_other = { [ANCHOR_KEY]: R };
      },
      null,
      /anchorExclusions: CNX_Other and cnx_other fold to the same key/,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = anchorCfg();
    const k = anchorCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'an absent anchorExclusions table (an absent table is an empty one)',
      (c) => {
        delete c.anchorExclusions;
      },
    ],
    [
      'an empty anchorExclusions table',
      (c) => {
        c.anchorExclusions = {};
      },
    ],
    [
      'a figure that is also pinned (a pinned figure IS composed)',
      (c) => {
        c.anchorExclusions = { CNX_Pin: { [ANCHOR_KEY]: R } };
      },
    ],
    [
      'a reason of exactly 41 characters (G21 F3 #64: the floor is OVER 40)',
      (c) => {
        c.anchorExclusions = { CNX_Pin: { [ANCHOR_KEY]: 'x'.repeat(41) } };
      },
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg) => {
    const c = anchorCfg();
    const k = anchorCorpus();
    k.anchorState = { CNX_Pin: k.anchorState.CNX_Other };
    mutateCfg(c);
    expect(validateFigureConfig(c, k)).toEqual([]);
  });

  // Part 1's and the held fixtures carry no anchorState: the sidecar rule is skipped, the others are not.
  it('CONTROL: a corpus with no anchorState at all passes a valid entry and still refuses a short reason', () => {
    expect(validateFigureConfig(anchorCfg(), baseCorpus())).toEqual([]);
    const c = anchorCfg();
    anchorOf(c)[ANCHOR_KEY] = 'R-20';
    expect(validateFigureConfig(c, baseCorpus()).join('\n')).toMatch(/needs a reason of over 40/);
  });
});

// §C140 '6' R-15a — artworkEdits: {basename: [op, ...]}, [USER]'s operator-level edits to the STAGED
// artwork PDF, applied by figure-prepare.py (artworkedits.py). A SECOND implementation of
// artworkedits.py's `for_figure` shape check (change both or neither; AE-10 pins both to one literal).
// The corpus rules mirror heldBlockValues' (an edit is drawn only by a recompose): no overlap with
// retiredFigures, keptCopies or supersededArtwork; an `.svg` mapping row and a translated copy; an
// artworkPins overlap is allowed; NO bought-key rule. CNX_Other is chem's image in no other table, so
// every case ADDS the table and its state to Part 1's baseline. Selectors are matched at prepare time,
// never here.
const AE_PATH = { paint: 'fill', colour: ['k', 0.2, 0.04, 0.4, 0], bbox: [120, 50, 200, 70] };
const AE_SHAFT = {
  paint: 'stroke',
  colour: ['K', 0.5, 0.1, 1, 0.4],
  bbox: [220, 120, 226.652, 120],
};
const AE_LINE = { text: 'Bravo', origin: [30, 80] };
const AE_FORM = { name: '/Fm4', bbox: [272.7, 82.5, 324.6, 93.6] };
const aeOps = () => [
  { op: 'move-paths', dx: -15, select: [AE_PATH], note: 'a free-text note' },
  { op: 'move-edge', edge: 'left', to: 110, select: [AE_PATH] },
  { op: 'move-line-end', edge: 'left', dx: -6, select: [AE_SHAFT] },
  { op: 'move-text', dx: 5, select: [AE_LINE] },
];
const aeCfg = () => ({ ...baseCfg(), artworkEdits: { CNX_Other: aeOps() } });
const aeCorpus = () => ({
  ...baseCorpus(),
  editState: { CNX_Other: { rows: 1, translatedCopies: [`CNX_Other${S}.svg`], svgRows: 1 } },
});
const aeOf = (c, i) => c.artworkEdits.CNX_Other[i];

describe("validateFigureConfig — artworkEdits (§C140 '6', R-15a)", () => {
  it('a valid four-op entry passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(aeCfg(), aeCorpus())).toEqual([]);
  });

  it.each([
    [
      'an artworkEdits table that is not an object',
      (c) => {
        c.artworkEdits = [];
      },
      null,
      /artworkEdits must be an object/,
    ],
    [
      'an entry that is not a list',
      (c) => {
        c.artworkEdits.CNX_Other = aeOf(c, 0);
      },
      null,
      /artworkEdits\.CNX_Other must be a non-empty list of ops/,
    ],
    [
      'an empty entry',
      (c) => {
        c.artworkEdits.CNX_Other = [];
      },
      null,
      /artworkEdits\.CNX_Other must be a non-empty list of ops/,
    ],
    [
      'an unknown op',
      (c) => {
        aeOf(c, 0).op = 'move-all';
      },
      null,
      /artworkEdits\.CNX_Other\[0\] must be an object whose op is one of move-paths, move-edge, move-text, move-line-end/,
    ],
    [
      // G21 #58: Object.hasOwn coerces ['move-paths'] to the key 'move-paths'; Python's for_figure refuses
      // it `unknown-op` (test_artworkedits.py AE-6j2). The two implementations must agree.
      'an op that is an array holding a valid op name',
      (c) => {
        aeOf(c, 0).op = ['move-paths'];
      },
      null,
      /artworkEdits\.CNX_Other\[0\] must be an object whose op is one of move-paths, move-edge, move-text, move-line-end/,
    ],
    [
      'an unknown field',
      (c) => {
        aeOf(c, 0).colour = 'red';
      },
      null,
      /artworkEdits\.CNX_Other\[0\] has unknown field\(s\) colour/,
    ],
    [
      'move-line-end with `to` (it takes dx only)',
      (c) => {
        aeOf(c, 2).to = 214;
      },
      null,
      /artworkEdits\.CNX_Other\[2\] has unknown field\(s\) to/,
    ],
    [
      'a missing field',
      (c) => {
        delete aeOf(c, 0).dx;
      },
      null,
      /artworkEdits\.CNX_Other\[0\] lacks dx/,
    ],
    [
      'move-line-end without an edge',
      (c) => {
        delete aeOf(c, 2).edge;
      },
      null,
      /artworkEdits\.CNX_Other\[2\] lacks edge/,
    ],
    // PR-B step 2b: move-text takes dx, dy or both - at least one, each a number (test_artworkedits.py
    // AE-14q..v, the same cases).
    [
      'move-text with neither dx nor dy',
      (c) => {
        delete aeOf(c, 3).dx;
      },
      null,
      /artworkEdits\.CNX_Other\[3\] needs dx or dy \(or both\)/,
    ],
    [
      'a move-text dy that is a string',
      (c) => {
        aeOf(c, 3).dy = '6';
      },
      null,
      /artworkEdits\.CNX_Other\[3\]\.dy must be a number/,
    ],
    [
      'a move-text dy that is a boolean',
      (c) => {
        delete aeOf(c, 3).dx;
        aeOf(c, 3).dy = true;
      },
      null,
      /artworkEdits\.CNX_Other\[3\]\.dy must be a number/,
    ],
    [
      'a move-text dx that is null beside a good dy',
      (c) => {
        aeOf(c, 3).dx = null;
        aeOf(c, 3).dy = 2;
      },
      null,
      /artworkEdits\.CNX_Other\[3\]\.dx must be a number/,
    ],
    [
      'dy on move-paths (move-text only)',
      (c) => {
        aeOf(c, 0).dy = 2;
      },
      null,
      /artworkEdits\.CNX_Other\[0\] has unknown field\(s\) dy/,
    ],
    [
      'dy on move-line-end (move-text only)',
      (c) => {
        aeOf(c, 2).dy = 2;
      },
      null,
      /artworkEdits\.CNX_Other\[2\] has unknown field\(s\) dy/,
    ],
    [
      'a note that is not a string',
      (c) => {
        aeOf(c, 0).note = 5;
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.note must be a string/,
    ],
    [
      'move-edge with a bad edge',
      (c) => {
        aeOf(c, 1).edge = 'top';
      },
      null,
      /artworkEdits\.CNX_Other\[1\]\.edge must be left or right/,
    ],
    [
      'move-line-end with a bad edge',
      (c) => {
        aeOf(c, 2).edge = 'start';
      },
      null,
      /artworkEdits\.CNX_Other\[2\]\.edge must be left or right/,
    ],
    [
      'move-edge with both to and dx',
      (c) => {
        aeOf(c, 1).dx = 1;
      },
      null,
      /artworkEdits\.CNX_Other\[1\] needs exactly one of to \/ dx/,
    ],
    [
      'move-edge with neither to nor dx',
      (c) => {
        delete aeOf(c, 1).to;
      },
      null,
      /artworkEdits\.CNX_Other\[1\] needs exactly one of to \/ dx/,
    ],
    [
      // G21 F3 #65: the move-edge branch has its OWN numeric check (op.to ?? op.dx); the two cases below
      // reach it, where the move-paths / move-line-end cases further down reach the other branch.
      'a move-edge whose to is a string',
      (c) => {
        aeOf(c, 1).to = '110';
      },
      null,
      /artworkEdits\.CNX_Other\[1\]\.to\/dx must be a number/,
    ],
    [
      'a move-edge whose dx is a boolean',
      (c) => {
        delete aeOf(c, 1).to;
        aeOf(c, 1).dx = true;
      },
      null,
      /artworkEdits\.CNX_Other\[1\]\.to\/dx must be a number/,
    ],
    [
      'a dx that is not a number',
      (c) => {
        aeOf(c, 0).dx = '-15';
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.dx must be a number/,
    ],
    [
      'a move-line-end dx that is not a number',
      (c) => {
        aeOf(c, 2).dx = true;
      },
      null,
      /artworkEdits\.CNX_Other\[2\]\.dx must be a number/,
    ],
    [
      'an empty select',
      (c) => {
        aeOf(c, 0).select = [];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select must be a non-empty list/,
    ],
    [
      'a path selector with the wrong field set',
      (c) => {
        aeOf(c, 0).select = [{ ...AE_PATH, text: 'x' }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\] must have exactly bbox, colour, paint/,
    ],
    [
      'a path selector whose paint is not fill or stroke',
      (c) => {
        aeOf(c, 0).select = [{ ...AE_PATH, paint: 'fill+stroke' }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\]\.paint must be fill or stroke/,
    ],
    [
      'a path selector whose colour has no operator',
      (c) => {
        aeOf(c, 0).select = [{ ...AE_PATH, colour: [0.2, 0.04, 0.4, 0] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\]\.colour must be \[operator, numbers\.\.\.\]/,
    ],
    [
      'a path selector whose bbox has x0 > x1',
      (c) => {
        aeOf(c, 0).select = [{ ...AE_PATH, bbox: [200, 50, 120, 70] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\]\.bbox must be \[x0, y0, x1, y1\] with x0<=x1, y0<=y1/,
    ],
    [
      'a text selector with an empty text',
      (c) => {
        aeOf(c, 3).select = [{ ...AE_LINE, text: '' }];
      },
      null,
      /artworkEdits\.CNX_Other\[3\]\.select\[0\]\.text must be a non-empty string/,
    ],
    [
      'a text selector whose origin is not [x, y]',
      (c) => {
        aeOf(c, 3).select = [{ ...AE_LINE, origin: [30] }];
      },
      null,
      /artworkEdits\.CNX_Other\[3\]\.select\[0\]\.origin must be \[x, y\]/,
    ],
    // figure register ㉓ — drop-form selects a form by name and box; outline-text a one-glyph line. Neither has a dx.
    [
      'a drop-form that carries a dx',
      (c) => {
        c.artworkEdits.CNX_Other = [{ op: 'drop-form', dx: 1, select: [AE_FORM] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\] has unknown field\(s\) dx/,
    ],
    [
      'a drop-form whose form name has no slash',
      (c) => {
        c.artworkEdits.CNX_Other = [{ op: 'drop-form', select: [{ ...AE_FORM, name: 'Fm4' }] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\]\.name must be a form name such as \/Fm4/,
    ],
    [
      'a drop-form whose bbox has y0 > y1',
      (c) => {
        c.artworkEdits.CNX_Other = [
          { op: 'drop-form', select: [{ ...AE_FORM, bbox: [0, 9, 10, 1] }] },
        ];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\]\.bbox must be \[x0, y0, x1, y1\]/,
    ],
    [
      'a drop-form that selects a path',
      (c) => {
        c.artworkEdits.CNX_Other = [{ op: 'drop-form', select: [AE_PATH] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\] must have exactly bbox, name/,
    ],
    [
      'an outline-text that selects a form',
      (c) => {
        c.artworkEdits.CNX_Other = [{ op: 'outline-text', select: [AE_FORM] }];
      },
      null,
      /artworkEdits\.CNX_Other\[0\]\.select\[0\] must have exactly origin, text/,
    ],
    [
      'a basename that is in no book',
      (c) => {
        c.artworkEdits = { CNX_Nowhere: aeOps() };
      },
      null,
      /artworkEdits\.CNX_Nowhere names an image in 0 books' source/,
    ],
    [
      "a basename that is in two books' source",
      () => {},
      (k) => {
        k.basenamesByBook.bio.add('CNX_Other');
      },
      /artworkEdits\.CNX_Other names an image in 2 books' source/,
    ],
    [
      'two basenames that fold to the same key',
      (c) => {
        c.artworkEdits.cnx_other = aeOps();
      },
      null,
      /artworkEdits: CNX_Other and cnx_other fold to the same key/,
    ],
    [
      'a basename that is also in keptCopies',
      (c) => {
        c.artworkEdits = { CNX_Kept: aeOps() };
      },
      null,
      /artworkEdits\.CNX_Kept is also in keptCopies \(CNX_Kept\) — that figure is never composed/,
    ],
    [
      'a basename that is also in retiredFigures',
      (c) => {
        c.artworkEdits = { CNX_Ret: aeOps() };
      },
      null,
      /artworkEdits\.CNX_Ret is also in retiredFigures/,
    ],
    [
      'a basename that is also in supersededArtwork',
      (c) => {
        c.artworkEdits = { CNX_Sup: aeOps() };
      },
      null,
      /artworkEdits\.CNX_Sup is also in supersededArtwork/,
    ],
    [
      'a figure with no image-mapping row naming an .svg',
      () => {},
      (k) => {
        k.editState.CNX_Other.svgRows = 0;
      },
      /artworkEdits\.CNX_Other has no image-mapping row naming an \.svg/,
    ],
    [
      'a figure with no translated copy',
      () => {},
      (k) => {
        k.editState.CNX_Other.translatedCopies = [];
      },
      /artworkEdits\.CNX_Other has no translated copy at the top of its book's media\//,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = aeCfg();
    const k = aeCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'an absent artworkEdits table (an absent table is an empty one)',
      (c) => {
        delete c.artworkEdits;
      },
    ],
    [
      'an empty artworkEdits table',
      (c) => {
        c.artworkEdits = {};
      },
    ],
    [
      'a figure that is also pinned (a pinned figure IS composed; its selectors match the pinned artwork)',
      (c) => {
        c.artworkEdits = { CNX_Pin: aeOps() };
      },
    ],
    [
      // G21 F3 #57: x0 == x1 is a vertical line, a valid selector (Python's _check_bbox agrees:
      // test_artworkedits.py AE-6n2). Only x0 > x1 is refused.
      'a move-paths selector for a vertical line (x0 == x1)',
      (c) => {
        c.artworkEdits = { CNX_Pin: aeOps() };
        c.artworkEdits.CNX_Pin[0].select = [{ ...AE_SHAFT, bbox: [5, 0, 5, 10] }];
      },
    ],
    [
      'a move-text with dy only (PR-B step 2b)',
      (c) => {
        c.artworkEdits = { CNX_Pin: aeOps() };
        c.artworkEdits.CNX_Pin[3] = { op: 'move-text', dy: 8, select: [AE_LINE] };
      },
    ],
    [
      'a move-text with dx and dy in one op (PR-B step 2b)',
      (c) => {
        c.artworkEdits = { CNX_Pin: aeOps() };
        c.artworkEdits.CNX_Pin[3].dy = 8;
      },
    ],
    [
      'a drop-form and an outline-text (figure register ㉓)',
      (c) => {
        c.artworkEdits = {
          CNX_Pin: [
            { op: 'drop-form', select: [AE_FORM], note: 'a shadow' },
            { op: 'outline-text', select: [AE_LINE] },
          ],
        };
      },
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg) => {
    const c = aeCfg();
    const k = aeCorpus();
    k.editState = { CNX_Pin: k.editState.CNX_Other };
    mutateCfg(c);
    expect(validateFigureConfig(c, k)).toEqual([]);
  });

  // Part 1's and the held fixtures carry no editState: the corpus rules are skipped, the shape rules are not.
  it('CONTROL: a corpus with no editState at all passes a valid entry and still refuses a bad edge', () => {
    expect(validateFigureConfig(aeCfg(), baseCorpus())).toEqual([]);
    const c = aeCfg();
    aeOf(c, 1).edge = 'top';
    expect(validateFigureConfig(c, baseCorpus()).join('\n')).toMatch(/edge must be left or right/);
  });

  // 🔴 THE SAME LITERAL AS experiments/figure-text-translation/test_artworkedits.py (AE-10): the op
  // table {op: [required, optional]} and the selector field sets. Change both or neither. Imported
  // lazily so that, before the table existed, only THIS case was red rather than the whole file.
  it('AE-10: AE_OPS and AE_SELECT_FIELDS are the literal artworkedits.py OPS is pinned to', async () => {
    const mod = await import('../lib/figure-config-validate.js');
    const sorted = (a) => [...a].sort();
    const ops = Object.fromEntries(
      Object.entries(mod.AE_OPS ?? {}).map(([k, [req, opt]]) => [k, [sorted(req), sorted(opt)]])
    );
    expect(ops).toEqual({
      'move-edge': [
        ['edge', 'op', 'select'],
        ['dx', 'note', 'to'],
      ],
      'move-line-end': [['dx', 'edge', 'op', 'select'], ['note']],
      'drop-form': [['op', 'select'], ['note']],
      'outline-text': [['op', 'select'], ['note']],
      'move-paths': [['dx', 'op', 'select'], ['note']],
      'move-text': [
        ['op', 'select'],
        ['dx', 'dy', 'note'],
      ],
    });
    expect({
      path: sorted(mod.AE_SELECT_FIELDS?.path ?? []),
      line: sorted(mod.AE_SELECT_FIELDS?.line ?? []),
      form: sorted(mod.AE_SELECT_FIELDS?.form ?? []),
    }).toEqual({
      path: ['bbox', 'colour', 'paint'],
      line: ['origin', 'text'],
      form: ['bbox', 'name'],
    });
  });
});

// §C140 '6' R-5c2 — sourceAlignedBoxes: {basename: reason}. Keyed like artworkEdits (type, fold, exactly one
// book), the policy tables' reason rule, and artworkEdits' corpus rules (never composed; an .svg row and a
// translated copy). Whether the figure HAS a box is figure-compose.py's verify, at compose time.
const sbCfg = () => ({ ...baseCfg(), sourceAlignedBoxes: { CNX_Other: R } });
const sbCorpus = () => ({
  ...baseCorpus(),
  boxState: { CNX_Other: { rows: 1, translatedCopies: [`CNX_Other${S}.svg`], svgRows: 1 } },
});

describe("validateFigureConfig — sourceAlignedBoxes (§C140 '6', R-5c2)", () => {
  it('a valid entry passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(sbCfg(), sbCorpus())).toEqual([]);
  });

  it.each([
    [
      'a table that is not an object',
      (c) => {
        c.sourceAlignedBoxes = [];
      },
      null,
      /sourceAlignedBoxes must be an object/,
    ],
    [
      'a null table',
      (c) => {
        c.sourceAlignedBoxes = null;
      },
      null,
      /sourceAlignedBoxes must be an object/,
    ],
    [
      'an entry that is not a reason string',
      (c) => {
        c.sourceAlignedBoxes.CNX_Other = true;
      },
      null,
      /sourceAlignedBoxes\.CNX_Other needs a reason of over 40 characters/,
    ],
    [
      'a reason of 40 characters or fewer',
      (c) => {
        c.sourceAlignedBoxes.CNX_Other = 'x'.repeat(40);
      },
      null,
      /sourceAlignedBoxes\.CNX_Other needs a reason of over 40 characters/,
    ],
    [
      "a basename that is no book's image",
      (c) => {
        c.sourceAlignedBoxes = { CNX_Nowhere: R };
      },
      null,
      /sourceAlignedBoxes\.CNX_Nowhere names an image in 0 books/,
    ],
    [
      'two keys that fold together',
      (c) => {
        c.sourceAlignedBoxes = { CNX_Other: R, cnx_other: R };
      },
      null,
      /sourceAlignedBoxes: CNX_Other and cnx_other fold to the same key/,
    ],
    [
      'a basename that is also in retiredFigures',
      (c) => {
        c.sourceAlignedBoxes = { CNX_Ret: R };
      },
      null,
      /sourceAlignedBoxes\.CNX_Ret is also in retiredFigures/,
    ],
    [
      'a basename that is also in keptCopies',
      (c) => {
        c.sourceAlignedBoxes = { CNX_Kept: R };
      },
      null,
      /sourceAlignedBoxes\.CNX_Kept is also in keptCopies/,
    ],
    [
      'a basename that is also in supersededArtwork',
      (c) => {
        c.sourceAlignedBoxes = { CNX_Sup: R };
      },
      null,
      /sourceAlignedBoxes\.CNX_Sup is also in supersededArtwork/,
    ],
    [
      'a figure with no image-mapping row naming an .svg',
      () => {},
      (k) => {
        k.boxState.CNX_Other.svgRows = 0;
      },
      /sourceAlignedBoxes\.CNX_Other has no image-mapping row naming an \.svg/,
    ],
    [
      'a figure with no translated copy',
      () => {},
      (k) => {
        k.boxState.CNX_Other.translatedCopies = [];
      },
      /sourceAlignedBoxes\.CNX_Other has no translated copy at the top of its book's media\//,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = sbCfg();
    const k = sbCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'an absent table (an absent table is an empty one)',
      (c) => {
        delete c.sourceAlignedBoxes;
      },
    ],
    [
      'an empty table',
      (c) => {
        c.sourceAlignedBoxes = {};
      },
    ],
    [
      'a reason of exactly 41 characters (over, not at)',
      (c) => {
        c.sourceAlignedBoxes.CNX_Other = 'x'.repeat(41);
      },
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg) => {
    const c = sbCfg();
    mutateCfg(c);
    expect(validateFigureConfig(c, sbCorpus())).toEqual([]);
  });

  // Fixtures that predate the table carry no boxState: the corpus rules are skipped, the reason rule is not.
  it('CONTROL: a corpus with no boxState passes a valid entry and still refuses a short reason', () => {
    expect(validateFigureConfig(sbCfg(), baseCorpus())).toEqual([]);
    const c = sbCfg();
    c.sourceAlignedBoxes.CNX_Other = 'short';
    expect(validateFigureConfig(c, baseCorpus()).join('\n')).toMatch(/needs a reason of over 40/);
  });
});

// figure register ㉓ — labelPlacements: {basename: {blockKey: {align, reason, ...}}}. Keyed like maskSupersample (type,
// fold, exactly one book), its corpus rules, anchorExclusions' sidecar rule, and the entry's shape. The
// counts against the value, the source size and the page edge are compose time's.
const LP_KEY = 'Gold foil';
const lpCfg = () => ({
  ...baseCfg(),
  labelPlacements: { CNX_Other: { [LP_KEY]: { align: 'left', reason: R } } },
});
const lpCorpus = () => ({
  ...baseCorpus(),
  placeState: {
    CNX_Other: {
      rows: 1,
      translatedCopies: [`CNX_Other${S}.svg`],
      svgRows: 1,
      sidecarKeys: [LP_KEY, 'Magnet'],
    },
  },
});
const lpOf = (c) => c.labelPlacements.CNX_Other[LP_KEY];
const LP_AT =
  /labelPlacements\.CNX_Other\[Gold foil\]\.at must be a non-empty list of \[along, normal\]/;
const LP_WORDS =
  /labelPlacements\.CNX_Other\[Gold foil\]\.words must be a non-empty list of counts/;
const LP_SIZE = /labelPlacements\.CNX_Other\[Gold foil\]\.size must be a number of points above 0/;
const LP_HALO =
  /labelPlacements\.CNX_Other\[Gold foil\]\.halo must be a width above 0 and at most 3 pt/;
const LP_REASON = /labelPlacements\.CNX_Other\[Gold foil\] needs a reason of over 40 characters/;

describe('validateFigureConfig — labelPlacements (figure register ㉓)', () => {
  it('a valid entry passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(lpCfg(), lpCorpus())).toEqual([]);
  });

  it.each([
    [
      'a table that is not an object',
      (c) => (c.labelPlacements = []),
      /labelPlacements must be an object/,
    ],
    ['a null table', (c) => (c.labelPlacements = null), /labelPlacements must be an object/],
    [
      'an empty entry',
      (c) => (c.labelPlacements.CNX_Other = {}),
      /labelPlacements\.CNX_Other must be a non-empty object of \{blockKey: entry\}/,
    ],
    [
      'an empty block key',
      (c) => (c.labelPlacements.CNX_Other = { '': lpOf(c) }),
      /labelPlacements\.CNX_Other: a block key must be a non-empty string/,
    ],
    [
      'a label entry that is a string',
      (c) => (c.labelPlacements.CNX_Other[LP_KEY] = R),
      /labelPlacements\.CNX_Other\[Gold foil\] must be an object \{align, reason/,
    ],
    [
      'an unknown field',
      (c) => (lpOf(c).dx = 1),
      /labelPlacements\.CNX_Other\[Gold foil\] has unknown field\(s\): dx/,
    ],
    [
      'no align',
      (c) => delete lpOf(c).align,
      /labelPlacements\.CNX_Other\[Gold foil\]\.align must be one of left, center, right/,
    ],
    ['an empty at', (c) => (lpOf(c).at = []), LP_AT],
    ['an at that is one bare pair', (c) => (lpOf(c).at = [1, 2]), LP_AT],
    ['an at pair of three numbers', (c) => (lpOf(c).at = [[1, 2, 3]]), LP_AT],
    ['a words count of 0', (c) => (lpOf(c).words = [2, 0]), LP_WORDS],
    ['a words count of 1.5', (c) => (lpOf(c).words = [1.5]), LP_WORDS],
    ['a size of 0', (c) => (lpOf(c).size = 0), LP_SIZE],
    [
      'a weight other than bold',
      (c) => (lpOf(c).weight = 'regular'),
      /labelPlacements\.CNX_Other\[Gold foil\]\.weight can only be "bold"/,
    ],
    ['a halo of 0', (c) => (lpOf(c).halo = 0), LP_HALO],
    ['a halo over the limit', (c) => (lpOf(c).halo = 3.01), LP_HALO],
    ['no reason', (c) => delete lpOf(c).reason, LP_REASON],
    ['a reason of 40 characters', (c) => (lpOf(c).reason = 'x'.repeat(40)), LP_REASON],
    [
      'a basename that is in no book',
      (c) => (c.labelPlacements = { CNX_Nowhere: c.labelPlacements.CNX_Other }),
      /labelPlacements\.CNX_Nowhere names an image in 0 books/,
    ],
    [
      'two basenames that fold to the same key',
      (c) => (c.labelPlacements.cnx_other = c.labelPlacements.CNX_Other),
      /labelPlacements: CNX_Other and cnx_other fold to the same key/,
    ],
    [
      'a retired figure',
      (c) => (c.labelPlacements = { CNX_Ret: c.labelPlacements.CNX_Other }),
      /labelPlacements\.CNX_Ret is also in retiredFigures/,
    ],
    [
      'a kept figure',
      (c) => (c.labelPlacements = { CNX_Kept: c.labelPlacements.CNX_Other }),
      /labelPlacements\.CNX_Kept is also in keptCopies/,
    ],
    [
      'a superseded figure',
      (c) => (c.labelPlacements = { CNX_Sup: c.labelPlacements.CNX_Other }),
      /labelPlacements\.CNX_Sup is also in supersededArtwork/,
    ],
  ])('refuses %s', (_label, mutate, pattern) => {
    const c = lpCfg();
    mutate(c);
    expect(validateFigureConfig(c, lpCorpus()).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'a figure with no image-mapping row naming an .svg',
      (s) => (s.svgRows = 0),
      /labelPlacements\.CNX_Other has no image-mapping row naming an \.svg/,
    ],
    [
      'a figure with no translated copy',
      (s) => (s.translatedCopies = []),
      /labelPlacements\.CNX_Other has no translated copy at the top of its book's media\//,
    ],
    [
      'a figure with no sidecar',
      (s) => (s.sidecarKeys = null),
      /labelPlacements\.CNX_Other has no committed sidecar figure-text\/CNX_Other\.is\.json/,
    ],
    [
      'a key the sidecar does not carry',
      (s) => (s.sidecarKeys = ['Magnet']),
      /labelPlacements\.CNX_Other\[Gold foil\] is not a block key of figure-text\/CNX_Other\.is\.json/,
    ],
  ])('refuses %s', (_label, mutate, pattern) => {
    const k = lpCorpus();
    mutate(k.placeState.CNX_Other);
    expect(validateFigureConfig(lpCfg(), k).join('\n')).toMatch(pattern);
  });

  it.each([
    ['an absent table', (c) => delete c.labelPlacements],
    ['an empty table', (c) => (c.labelPlacements = {})],
    [
      'every optional field at once',
      (c) =>
        Object.assign(lpOf(c), {
          align: 'center',
          at: [[-1.5, 2]],
          words: [2],
          size: 7.2,
          weight: 'bold',
          halo: 3,
        }),
    ],
  ])('CONTROL: %s passes', (_label, mutate) => {
    const c = lpCfg();
    mutate(c);
    expect(validateFigureConfig(c, lpCorpus())).toEqual([]);
  });

  it('CONTROL: a corpus with no placeState passes a valid entry and still refuses a bad align', () => {
    expect(validateFigureConfig(lpCfg(), baseCorpus())).toEqual([]);
    const c = lpCfg();
    lpOf(c).align = 'justify';
    expect(validateFigureConfig(c, baseCorpus()).join('\n')).toMatch(/align must be one of/);
  });

  // 🔴 THE SAME LITERALS AS experiments/figure-text-translation/test_labelplacements.py. Change both or neither.
  it('LP-1: LP_FIELDS, LP_ALIGNS and LP_MAX_HALO are the literals labelplacements.py is pinned to', () => {
    expect({ fields: LP_FIELDS, aligns: LP_ALIGNS, halo: LP_MAX_HALO }).toEqual({
      fields: ['align', 'at', 'halo', 'reason', 'size', 'weight', 'words'],
      aligns: ['left', 'center', 'right'],
      halo: 3,
    });
  });
});

// §C140 B3 — maskSupersample: {basename: {factor, reason}}. Keyed like sourceAlignedBoxes (type, fold, exactly
// one book), its corpus rules (never composed; an .svg row and a translated copy), and the value's shape:
// exactly {factor, reason}, factor 2, 3 or 4, a reason over 40 characters. Whether the figure HAS a soft
// mask pdftocairo generates is masksupersample.py's, at prepare time.
const msCfg = () => ({ ...baseCfg(), maskSupersample: { CNX_Other: { factor: 4, reason: R } } });
const msCorpus = () => ({
  ...baseCorpus(),
  maskState: { CNX_Other: { rows: 1, translatedCopies: [`CNX_Other${S}.svg`], svgRows: 1 } },
});
const MS_FACTOR_RE = /maskSupersample\.CNX_Other\.factor must be an integer, one of 2, 3, 4/;

describe('validateFigureConfig — maskSupersample (§C140 B3)', () => {
  it('a valid entry passes — the baseline every failing case below differs from by one change', () => {
    expect(validateFigureConfig(msCfg(), msCorpus())).toEqual([]);
  });

  it.each([
    [
      'a table that is not an object',
      (c) => {
        c.maskSupersample = [];
      },
      null,
      /maskSupersample must be an object/,
    ],
    [
      'a null table',
      (c) => {
        c.maskSupersample = null;
      },
      null,
      /maskSupersample must be an object/,
    ],
    [
      'an entry that is a bare reason string',
      (c) => {
        c.maskSupersample.CNX_Other = R;
      },
      null,
      /maskSupersample\.CNX_Other must be an object \{factor, reason\}/,
    ],
    [
      'an entry that is an array',
      (c) => {
        c.maskSupersample.CNX_Other = [4, R];
      },
      null,
      /maskSupersample\.CNX_Other must be an object \{factor, reason\}/,
    ],
    [
      'an unknown field',
      (c) => {
        c.maskSupersample.CNX_Other.note = 'x';
      },
      null,
      /maskSupersample\.CNX_Other has unknown field\(s\): note/,
    ],
    [
      'no factor',
      (c) => {
        delete c.maskSupersample.CNX_Other.factor;
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'factor 1 (the conversion as it stands)',
      (c) => {
        c.maskSupersample.CNX_Other.factor = 1;
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'factor 5 (above the closed set)',
      (c) => {
        c.maskSupersample.CNX_Other.factor = 5;
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'a fractional factor',
      (c) => {
        c.maskSupersample.CNX_Other.factor = 2.5;
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'a factor written as a string',
      (c) => {
        c.maskSupersample.CNX_Other.factor = '4';
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'a factor that is a boolean',
      (c) => {
        c.maskSupersample.CNX_Other.factor = true;
      },
      null,
      MS_FACTOR_RE,
    ],
    [
      'no reason',
      (c) => {
        delete c.maskSupersample.CNX_Other.reason;
      },
      null,
      /maskSupersample\.CNX_Other needs a reason of over 40 characters/,
    ],
    [
      'a reason of 40 characters or fewer',
      (c) => {
        c.maskSupersample.CNX_Other.reason = 'x'.repeat(40);
      },
      null,
      /maskSupersample\.CNX_Other needs a reason of over 40 characters/,
    ],
    [
      'a reason that is not a string',
      (c) => {
        c.maskSupersample.CNX_Other.reason = 4;
      },
      null,
      /maskSupersample\.CNX_Other needs a reason of over 40 characters/,
    ],
    [
      "a basename that is no book's image",
      (c) => {
        c.maskSupersample = { CNX_Nowhere: { factor: 4, reason: R } };
      },
      null,
      /maskSupersample\.CNX_Nowhere names an image in 0 books/,
    ],
    [
      'two keys that fold together',
      (c) => {
        c.maskSupersample = {
          CNX_Other: { factor: 4, reason: R },
          cnx_other: { factor: 4, reason: R },
        };
      },
      null,
      /maskSupersample: CNX_Other and cnx_other fold to the same key/,
    ],
    [
      'a basename that is also in retiredFigures',
      (c) => {
        c.maskSupersample = { CNX_Ret: { factor: 4, reason: R } };
      },
      null,
      /maskSupersample\.CNX_Ret is also in retiredFigures/,
    ],
    [
      'a basename that is also in keptCopies',
      (c) => {
        c.maskSupersample = { CNX_Kept: { factor: 4, reason: R } };
      },
      null,
      /maskSupersample\.CNX_Kept is also in keptCopies/,
    ],
    [
      'a basename that is also in supersededArtwork',
      (c) => {
        c.maskSupersample = { CNX_Sup: { factor: 4, reason: R } };
      },
      null,
      /maskSupersample\.CNX_Sup is also in supersededArtwork/,
    ],
    [
      'a figure with no image-mapping row naming an .svg',
      () => {},
      (k) => {
        k.maskState.CNX_Other.svgRows = 0;
      },
      /maskSupersample\.CNX_Other has no image-mapping row naming an \.svg/,
    ],
    [
      'a figure with no translated copy',
      () => {},
      (k) => {
        k.maskState.CNX_Other.translatedCopies = [];
      },
      /maskSupersample\.CNX_Other has no translated copy at the top of its book's media\//,
    ],
  ])('refuses %s', (_label, mutateCfg, mutateCorpus, pattern) => {
    const c = msCfg();
    const k = msCorpus();
    mutateCfg(c);
    if (mutateCorpus) mutateCorpus(k);
    expect(validateFigureConfig(c, k).join('\n')).toMatch(pattern);
  });

  it.each([
    [
      'an absent table (an absent table is an empty one)',
      (c) => {
        delete c.maskSupersample;
      },
    ],
    [
      'an empty table',
      (c) => {
        c.maskSupersample = {};
      },
    ],
    [
      'factor 2',
      (c) => {
        c.maskSupersample.CNX_Other.factor = 2;
      },
    ],
    [
      'factor 3',
      (c) => {
        c.maskSupersample.CNX_Other.factor = 3;
      },
    ],
    [
      // JSON cannot tell 4 from 4.0, so the Python twin accepts an integral float to agree with this.
      'a factor written 4.0 in the JSON text',
      (c) => {
        c.maskSupersample.CNX_Other = JSON.parse(`{"factor": 4.0, "reason": ${JSON.stringify(R)}}`);
      },
    ],
    [
      'a reason of exactly 41 characters (over, not at)',
      (c) => {
        c.maskSupersample.CNX_Other.reason = 'x'.repeat(41);
      },
    ],
  ])('CONTROL: %s passes', (_label, mutateCfg) => {
    const c = msCfg();
    mutateCfg(c);
    expect(validateFigureConfig(c, msCorpus())).toEqual([]);
  });

  // Fixtures that predate the table carry no maskState: the corpus rules are skipped, the shape rules are not.
  it('CONTROL: a corpus with no maskState passes a valid entry and still refuses a bad factor', () => {
    expect(validateFigureConfig(msCfg(), baseCorpus())).toEqual([]);
    const c = msCfg();
    c.maskSupersample.CNX_Other.factor = 8;
    expect(validateFigureConfig(c, baseCorpus()).join('\n')).toMatch(MS_FACTOR_RE);
  });

  // 🔴 THE SAME LITERAL AS experiments/figure-text-translation/test_masksupersample.py: the factors an
  // entry may carry and its fields. Change both or neither.
  it('MS-1: MS_FACTORS and MS_FIELDS are the literal masksupersample.py FACTORS and FIELDS are pinned to', () => {
    expect(MS_FACTORS).toEqual([2, 3, 4]);
    expect([...MS_FIELDS].sort()).toEqual(['factor', 'reason']);
  });
});

// §C140 ㊾ D5(a), a skeptic's finding (2026-10-03). JSON.parse keeps only the LAST of two equal keys,
// so `validateFigureConfig`, which reads the PARSED object, cannot see a figure's heldBlockValues entry
// written twice, or a block key repeated inside one: the first value vanishes with no error and its
// label ships in English. `repeatedKeyProblems` reads the RAW text. figure-compose.py refuses the same
// thing at compose time (test_figure_compose.py F12); this is the CI half.
const REPEAT_TAIL =
  ' — JSON keeps only the last of a repeated key, so the earlier one is dropped silently; merge them into one';

describe('repeatedKeyProblems — a key JSON.parse would collapse (§C140 ㊾ D5(a))', () => {
  it.each([
    [
      'a figure’s heldBlockValues entry written twice',
      '{"heldBlockValues": {"CNX_Other": {"No": "QZX"}, "CNX_Other": {"C|H or R": "C\\nQZX R"}}}',
      ['heldBlockValues repeats the key CNX_Other'],
    ],
    [
      'a block key repeated inside an entry',
      '{"heldBlockValues": {"CNX_Other": {"No": "QZX", "No": "QZQ"}}}',
      ['heldBlockValues.CNX_Other repeats the key No'],
    ],
    [
      'one key spelt twice — a JSON escape decodes to the same key',
      '{"heldBlockValues": {"CNX_Other": {"No": "QZX", "N\\u006f": "QZQ"}}}',
      ['heldBlockValues.CNX_Other repeats the key No'],
    ],
    [
      'a key repeated at the root',
      '{"locale": "is", "locale": "is"}',
      ['the config repeats the key locale'],
    ],
    [
      'a key repeated in an object inside an array',
      '{"editionPrecedence": [{"a": 1}, {"b": 2, "b": 3}]}',
      ['editionPrecedence[1] repeats the key b'],
    ],
    [
      'a key written three times (named once) and a repeat in a second object',
      '{"t": {"k": 1, "k": 2, "k": 3}, "u": {"x": 1, "x": 2}}',
      ['t repeats the key k', 'u repeats the key x'],
    ],
  ])('names %s', (_label, text, named) => {
    expect(repeatedKeyProblems(text)).toEqual(named.map((p) => p + REPEAT_TAIL));
  });

  it.each([
    ['the same key in two DIFFERENT objects', '{"a": {"k": 1}, "b": {"k": 2}, "k": 3}'],
    ['two keys that differ only in case', '{"No": 1, "no": 2}'],
    [
      'string VALUES holding braces, brackets, quotes, backslashes and key-shaped text',
      '{"a": "x\\", \\"a\\": {\\\\", "b": {"a": "}, \\"b\\": ["}}',
    ],
    [
      'empty objects and arrays, nesting and every scalar',
      '{"a": {}, "b": [], "c": [1, true, null, -2.5e3, "s", [{}]], "d": {"e": {"f": false}}}',
    ],
  ])('CONTROL: %s repeats nothing', (_label, text) => {
    expect(repeatedKeyProblems(text)).toEqual([]);
  });

  it('CONTROL: what it names really collapses — JSON.parse keeps only the last, and the validator passes that', () => {
    const text =
      '{"heldBlockValues": {"CNX_Other": {"No": "QZX"}, "CNX_Other": {"C|H or R": "C\\nQZX R"}}}';
    expect(JSON.parse(text).heldBlockValues).toEqual({ CNX_Other: { 'C|H or R': 'C\nQZX R' } });
    expect(validateFigureConfig(JSON.parse(text), heldCorpus())).toEqual([]);
  });

  it('refuses text that is not valid JSON, instead of scanning it', () => {
    expect(() => repeatedKeyProblems('{"a": 1,')).toThrow(SyntaxError);
  });
});

describe('buildValidatorCorpus on a throwaway books/ tree (§C140 ㊵, spec D11)', () => {
  // These cases run the retiredState branch on a tree built to fail, with a control: a fail-open
  // there would let a half-done retire pass. (The committed config held no retired entry until the
  // retire run of 2026-10-02, so until then the real tree never reached this branch at all.)
  const row = (n) => ({ originalImage: n, outputName: `${n}${S}.svg`, extension: '.svg' });
  const cnxmlOf = (names) =>
    `<document><content>${names
      .map((n) => `<figure id="f-${n}"><media><image src="../../media/${n}.jpg"/></media></figure>`)
      .join('')}</content></document>`;
  const retiredCfg = (...names) => ({
    retiredFigures: Object.fromEntries(names.map((n) => [n, R])),
  });

  /**
   * `books/<slug>/` for each entry: a source CNXML naming `images`, and — only when `media` is
   * given — a media/ directory holding `mapping` (rows, or raw text) and `files` at its top level.
   * Built with fs in test code, never a shell redirect: the project's source-tree guard refuses those.
   * @returns {string} the repo root; cleanupFixtures() removes it
   */
  const makeRepo = (books) => {
    const root = makeTmpDir('figcfg-');
    fs.mkdirSync(path.join(root, 'books'));
    fs.writeFileSync(path.join(root, 'books', 'notes.txt'), 'a plain file, not a book');
    for (const [slug, { images, media }] of Object.entries(books)) {
      const bookDir = path.join(root, 'books', slug);
      fs.mkdirSync(path.join(bookDir, '01-source', 'ch01'), { recursive: true });
      fs.writeFileSync(path.join(bookDir, '01-source', 'ch01', 'm1.cnxml'), cnxmlOf(images));
      if (!media) continue;
      fs.mkdirSync(path.join(bookDir, 'media'));
      const { mapping, files = [] } = media;
      fs.writeFileSync(
        path.join(bookDir, 'media', 'image-mapping.json'),
        typeof mapping === 'string' ? mapping : JSON.stringify(mapping)
      );
      for (const f of files) fs.writeFileSync(path.join(bookDir, 'media', f), '<svg/>');
    }
    return root;
  };

  let cfg;
  let corpus;
  beforeAll(() => {
    // b1: CNX_Row has only its mapping row, CNX_Copy only its top-level copy, CNX_Clean neither;
    //     CNX_Other has both and is NOT retired, so a count that leaks across figures shows.
    // b2: CNX_Shared is also in b1 (two owners); CNX_NoMedia's book has no media directory at all.
    // CNX_Absent is in no book. books/ also holds a plain file, which is not a book.
    const root = makeRepo({
      b1: {
        images: ['CNX_Row', 'CNX_Copy', 'CNX_Clean', 'CNX_Other', 'CNX_Shared'],
        media: {
          mapping: [row('CNX_Row'), row('CNX_Other')],
          files: [`CNX_Copy${S}.svg`, `CNX_Other${S}.svg`],
        },
      },
      b2: { images: ['CNX_Shared', 'CNX_NoMedia'] },
    });
    cfg = retiredCfg('CNX_Row', 'CNX_Copy', 'CNX_Clean', 'CNX_NoMedia', 'CNX_Shared', 'CNX_Absent');
    corpus = buildValidatorCorpus(root, cfg);
  });
  afterAll(cleanupFixtures);

  it('reports a retired figure that still has its mapping row', () => {
    expect(corpus.retiredState.CNX_Row).toEqual({ rows: 1, translatedCopies: [] });
  });

  it('reports a retired figure that still has its top-level translated copy', () => {
    expect(corpus.retiredState.CNX_Copy).toEqual({
      rows: 0,
      translatedCopies: [`CNX_Copy${S}.svg`],
    });
  });

  it('CONTROL: a retired figure with neither a row nor a copy reports nothing', () => {
    expect(corpus.retiredState.CNX_Clean).toEqual({ rows: 0, translatedCopies: [] });
  });

  it('a retired figure in a book with no media directory reports nothing, and does not throw', () => {
    expect(corpus.retiredState.CNX_NoMedia).toEqual({ rows: 0, translatedCopies: [] });
  });

  it('gives no state to a retired key that no book or two books name — the exactly-one-book rule names it', () => {
    expect(Object.keys(corpus.retiredState).sort()).toEqual([
      'CNX_Clean',
      'CNX_Copy',
      'CNX_NoMedia',
      'CNX_Row',
    ]);
  });

  it('carries the suffix the validator compares pins against', () => {
    expect(corpus.suffix).toBe(S);
  });

  it('indexes each book directory, in order, and skips a plain file', () => {
    expect(Object.keys(corpus.basenamesByBook)).toEqual(['b1', 'b2']);
  });

  it('feeds the validator, which names exactly the half-retired and the unresolvable figures', () => {
    const named = validateFigureConfig(cfg, corpus).map((p) => p.split(' ')[0]);
    expect(named.sort()).toEqual([
      'retiredFigures.CNX_Absent',
      'retiredFigures.CNX_Copy',
      'retiredFigures.CNX_Row',
      'retiredFigures.CNX_Shared',
    ]);
  });

  it('refuses a mapping it cannot parse instead of reading it as no rows', () => {
    const root = makeRepo({ b1: { images: ['CNX_Row'], media: { mapping: '{not json' } } });
    expect(() => buildValidatorCorpus(root, retiredCfg('CNX_Row'))).toThrow(/not valid JSON/);
  });

  // §C140 ㊾ — a kept figure is measured exactly as a retired one is, and must come out the other
  // way round: WITH its row and its copy. The tree holds each half alone, both, and neither, plus a
  // key no book names, so a rule that checked only one half, or only one figure, would show.
  it('reports each kept figure’s rows and copies, and the validator names each half-kept one', () => {
    const root = makeRepo({
      b1: {
        images: ['CNX_Kept', 'CNX_NoRow', 'CNX_NoCopy', 'CNX_Neither'],
        media: {
          mapping: [row('CNX_Kept'), row('CNX_NoCopy')],
          files: [`CNX_Kept${S}.svg`, `CNX_NoRow${S}.svg`],
        },
      },
    });
    const keptCfg = {
      keptCopies: Object.fromEntries(
        ['CNX_Kept', 'CNX_NoRow', 'CNX_NoCopy', 'CNX_Neither', 'CNX_Absent'].map((n) => [n, R])
      ),
    };
    const k = buildValidatorCorpus(root, keptCfg);
    expect(k.keptState).toEqual({
      CNX_Kept: { rows: 1, translatedCopies: [`CNX_Kept${S}.svg`] },
      CNX_NoRow: { rows: 0, translatedCopies: [`CNX_NoRow${S}.svg`] },
      CNX_NoCopy: { rows: 1, translatedCopies: [] },
      CNX_Neither: { rows: 0, translatedCopies: [] },
    });
    const named = validateFigureConfig(keptCfg, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'keptCopies.CNX_Absent names an image',
      'keptCopies.CNX_Neither has no image-mapping',
      'keptCopies.CNX_Neither has no translated',
      'keptCopies.CNX_NoCopy has no translated',
      'keptCopies.CNX_NoRow has no image-mapping',
    ]);
  });

  // §C140 ㊾ D5(a) — heldState is Part 1's copyState, plus the two facts only a held figure needs:
  // how many of its mapping rows name an `.svg` (what a recompose and the sidecar publish both
  // need; a `.png` copy still counts as a translated copy) and its sidecar's bought keys, read
  // STRICTLY — absent is null, anything unreadable throws, never the lenient readSidecar.
  const heldTree = () => {
    const root = makeRepo({
      b1: {
        images: ['CNX_Svg', 'CNX_Png', 'CNX_Bare'],
        media: {
          mapping: [
            row('CNX_Svg'),
            { originalImage: 'CNX_Png', outputName: `CNX_Png${S}.png`, extension: '.png' },
          ],
          files: [`CNX_Svg${S}.svg`, `CNX_Png${S}.png`],
        },
      },
    });
    fs.mkdirSync(path.join(root, 'books', 'b1', 'figure-text'));
    return root;
  };
  const writeSidecarRaw = (root, basename, text) =>
    fs.writeFileSync(path.join(root, 'books', 'b1', 'figure-text', `${basename}.is.json`), text);
  const heldTreeCfg = {
    heldBlockValues: {
      CNX_Svg: { No: 'QZX', 'C|H or R': 'C\nQZX R' },
      CNX_Png: { No: 'QZX' },
      CNX_Bare: { No: 'QZX' },
      CNX_Absent: { No: 'QZX' },
    },
  };

  it('reports each held figure’s .svg rows and bought keys, and the validator names each gap', () => {
    const root = heldTree();
    writeSidecarRaw(
      root,
      'CNX_Svg',
      JSON.stringify({ version: 1, basename: 'CNX_Svg', blocks: { No: 'IS No', k1: 'IS k1' } })
    );
    const k = buildValidatorCorpus(root, heldTreeCfg);
    expect(k.heldState).toEqual({
      CNX_Svg: {
        rows: 1,
        translatedCopies: [`CNX_Svg${S}.svg`],
        svgRows: 1,
        sidecarKeys: ['No', 'k1'],
      },
      CNX_Png: { rows: 1, translatedCopies: [`CNX_Png${S}.png`], svgRows: 0, sidecarKeys: null },
      CNX_Bare: { rows: 0, translatedCopies: [], svgRows: 0, sidecarKeys: null },
    });
    const named = validateFigureConfig(heldTreeCfg, k).map((p) =>
      p.split(' ').slice(0, 4).join(' ')
    );
    expect(named.sort()).toEqual([
      'heldBlockValues.CNX_Absent names an image',
      'heldBlockValues.CNX_Bare has no image-mapping',
      'heldBlockValues.CNX_Bare has no translated',
      'heldBlockValues.CNX_Png has no image-mapping',
      'heldBlockValues.CNX_Svg[No] is a bought',
    ]);
  });

  it('refuses a held figure’s sidecar it cannot parse instead of reading it as no bought keys', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', '{not json');
    expect(() => buildValidatorCorpus(root, heldTreeCfg)).toThrow(
      /CNX_Svg\.is\.json.*not valid JSON/
    );
  });

  // Only ENOENT means "nothing bought". A path that exists and cannot be read is not absent.
  it('refuses a held figure’s sidecar path it cannot read, instead of reading it as absent', () => {
    const root = heldTree();
    fs.mkdirSync(path.join(root, 'books', 'b1', 'figure-text', 'CNX_Svg.is.json'));
    expect(() => buildValidatorCorpus(root, heldTreeCfg)).toThrow(
      /CNX_Svg\.is\.json cannot be read \(EISDIR\)/
    );
  });

  it('refuses a held figure’s sidecar that carries no blocks object', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', JSON.stringify({ version: 1, basename: 'CNX_Svg' }));
    expect(() => buildValidatorCorpus(root, heldTreeCfg)).toThrow(/CNX_Svg\.is\.json.*blocks/);
  });

  // §C140 '6' R-20 — anchorState is each excluded figure's sidecar block keys, read STRICTLY (absent is
  // null, anything unreadable throws), and the validator names a key the sidecar does not carry.
  it('reports each excluded figure’s sidecar keys, and the validator names a key the sidecar lacks', () => {
    const root = heldTree();
    const k1 = 'Small|one';
    writeSidecarRaw(
      root,
      'CNX_Svg',
      JSON.stringify({ version: 1, basename: 'CNX_Svg', blocks: { [k1]: 'IS', 'Big|two': 'IS' } })
    );
    const cfgA = {
      anchorExclusions: {
        CNX_Svg: { [k1]: R, 'Gone|three': R },
        CNX_Bare: { [k1]: R },
        CNX_Absent: { [k1]: R },
      },
    };
    const k = buildValidatorCorpus(root, cfgA);
    expect(k.anchorState).toEqual({
      CNX_Svg: { sidecarKeys: [k1, 'Big|two'] },
      CNX_Bare: { sidecarKeys: null },
    });
    const named = validateFigureConfig(cfgA, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'anchorExclusions.CNX_Absent names an image',
      'anchorExclusions.CNX_Bare has no committed',
      'anchorExclusions.CNX_Svg[Gone|three] is not a',
    ]);
  });

  it('refuses an excluded figure’s sidecar it cannot parse instead of reading it as no keys', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', '{not json');
    expect(() =>
      buildValidatorCorpus(root, { anchorExclusions: { CNX_Svg: { 'a|b': R } } })
    ).toThrow(/CNX_Svg\.is\.json.*not valid JSON/);
  });

  // §C140 '6' R-15a — editState is heldState WITHOUT the sidecar: an edited figure is measured by
  // copyState plus its `.svg` rows, and its sidecar is never read (an edit is not a label, so a bought
  // sidecar is fine - FoodLabel's is the point). The unparsable sidecar planted here would throw if it were.
  it('reports each edited figure’s .svg rows and copies, reads no sidecar, and the validator names each gap', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', '{not json');
    const op = [{ op: 'move-paths', dx: 1, select: [AE_PATH] }];
    const cfgE = {
      artworkEdits: { CNX_Svg: op, CNX_Png: op, CNX_Bare: op, CNX_Absent: op },
    };
    const k = buildValidatorCorpus(root, cfgE);
    expect(k.editState).toEqual({
      CNX_Svg: { rows: 1, translatedCopies: [`CNX_Svg${S}.svg`], svgRows: 1 },
      CNX_Png: { rows: 1, translatedCopies: [`CNX_Png${S}.png`], svgRows: 0 },
      CNX_Bare: { rows: 0, translatedCopies: [], svgRows: 0 },
    });
    const named = validateFigureConfig(cfgE, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'artworkEdits.CNX_Absent names an image',
      'artworkEdits.CNX_Bare has no image-mapping',
      'artworkEdits.CNX_Bare has no translated',
      'artworkEdits.CNX_Png has no image-mapping',
    ]);
  });

  // §C140 '6' R-5c2 — boxState is editState's measurement (copyState plus the .svg rows), read for this table's keys; no
  // sidecar is read. The unparsable sidecar planted here would throw if it were.
  it('reports each figure’s .svg rows and copies, reads no sidecar, and the validator names each gap', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', '{not json');
    const cfgB = { sourceAlignedBoxes: { CNX_Svg: R, CNX_Png: R, CNX_Bare: R, CNX_Absent: R } };
    const k = buildValidatorCorpus(root, cfgB);
    expect(k.boxState).toEqual({
      CNX_Svg: { rows: 1, translatedCopies: [`CNX_Svg${S}.svg`], svgRows: 1 },
      CNX_Png: { rows: 1, translatedCopies: [`CNX_Png${S}.png`], svgRows: 0 },
      CNX_Bare: { rows: 0, translatedCopies: [], svgRows: 0 },
    });
    const named = validateFigureConfig(cfgB, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'sourceAlignedBoxes.CNX_Absent names an image',
      'sourceAlignedBoxes.CNX_Bare has no image-mapping',
      'sourceAlignedBoxes.CNX_Bare has no translated',
      'sourceAlignedBoxes.CNX_Png has no image-mapping',
    ]);
  });

  // §C140 B3 — maskState is boxState's measurement (copyState plus the .svg rows), read for this table's keys;
  // no sidecar is read. The unparsable sidecar planted here would throw if it were.
  it('maskState: reports each figure’s .svg rows and copies, reads no sidecar, and the validator names each gap', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', '{not json');
    const v = { factor: 4, reason: R };
    const cfgM = { maskSupersample: { CNX_Svg: v, CNX_Png: v, CNX_Bare: v, CNX_Absent: v } };
    const k = buildValidatorCorpus(root, cfgM);
    expect(k.maskState).toEqual({
      CNX_Svg: { rows: 1, translatedCopies: [`CNX_Svg${S}.svg`], svgRows: 1 },
      CNX_Png: { rows: 1, translatedCopies: [`CNX_Png${S}.png`], svgRows: 0 },
      CNX_Bare: { rows: 0, translatedCopies: [], svgRows: 0 },
    });
    const named = validateFigureConfig(cfgM, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'maskSupersample.CNX_Absent names an image',
      'maskSupersample.CNX_Bare has no image-mapping',
      'maskSupersample.CNX_Bare has no translated',
      'maskSupersample.CNX_Png has no image-mapping',
    ]);
  });

  // figure register ㉓ — placeState is maskState's measurement plus the sidecar's block keys, read for this table's keys.
  it('placeState: reports rows, copies and sidecar keys, and the validator names each gap', () => {
    const root = heldTree();
    writeSidecarRaw(root, 'CNX_Svg', JSON.stringify({ blocks: { 'Gold foil': 'Gullþynna' } }));
    const v = { 'Gold foil': { align: 'left', reason: R } };
    const cfgP = { labelPlacements: { CNX_Svg: v, CNX_Bare: v, CNX_Absent: v } };
    const k = buildValidatorCorpus(root, cfgP);
    expect(k.placeState).toEqual({
      CNX_Svg: {
        rows: 1,
        translatedCopies: [`CNX_Svg${S}.svg`],
        svgRows: 1,
        sidecarKeys: ['Gold foil'],
      },
      CNX_Bare: { rows: 0, translatedCopies: [], svgRows: 0, sidecarKeys: null },
    });
    const named = validateFigureConfig(cfgP, k).map((p) => p.split(' ').slice(0, 4).join(' '));
    expect(named.sort()).toEqual([
      'labelPlacements.CNX_Absent names an image',
      'labelPlacements.CNX_Bare has no committed',
      'labelPlacements.CNX_Bare has no image-mapping',
      'labelPlacements.CNX_Bare has no translated',
    ]);
  });
});

describe('the committed figure config (§C140 ㊵)', () => {
  let cfg;
  let corpus;
  beforeAll(() => {
    cfg = loadFigureTextConfig();
    corpus = buildValidatorCorpus(REPO_ROOT, cfg);
  }, 180_000);

  it('passes every rule', () => {
    expect(validateFigureConfig(cfg, corpus)).toEqual([]);
  });

  // §C140 ㊾ D5(a) — JSON.parse collapses a repeated key, so "passes every rule" cannot see one.
  it('repeats no key at any depth (read from the RAW text: the parsed config cannot show a repeat)', () => {
    expect(repeatedKeyProblems(fs.readFileSync(FIGURE_TEXT_CONFIG, 'utf-8'))).toEqual([]);
  });

  it('NON-VACUITY: the same scan names a root key planted twice into a copy of the committed text', () => {
    const raw = fs.readFileSync(FIGURE_TEXT_CONFIG, 'utf-8');
    expect(raw.startsWith('{\n') && raw.includes('"heldBlockValues"')).toBe(true);
    expect(repeatedKeyProblems(raw.replace('{\n', '{\n "heldBlockValues": {},\n'))).toEqual([
      'the config repeats the key heldBlockValues' + REPEAT_TAIL,
    ]);
  });

  it('NON-VACUITY: the corpus holds chemistry, and the superseded entries are real', () => {
    expect(corpus.basenamesByBook['efnafraedi-2e'].size).toBeGreaterThan(1000);
    expect(Object.keys(cfg.supersededArtwork).length).toBeGreaterThan(0);
  });

  // `buildValidatorCorpus` skips a key that is not exactly one book's basename, so a green "passes
  // every rule" alone cannot show the retired-state rule looked at each retired figure on the real
  // tree. Every key must have been examined, and each examination must have found the figure gone.
  it('NON-VACUITY: every retired key was examined on the real tree, and found retired', () => {
    const keys = Object.keys(cfg.retiredFigures).sort();
    expect(keys.length).toBeGreaterThan(0);
    expect(Object.keys(corpus.retiredState).sort()).toEqual(keys);
    for (const k of keys) {
      expect(corpus.retiredState[k], k).toEqual({ rows: 0, translatedCopies: [] });
    }
  });

  // §C140 ㊾ — the retired test above, the other way round: every kept key was examined on the real
  // tree, and each was found WITH its row and its copy. The first kept figures were recorded in
  // PR-B's restore commit (§C140 ㊾), so an empty table now fails here, as the retired test's does.
  it('every kept key was examined on the real tree, and found with its row and its copy', () => {
    const keys = Object.keys(cfg.keptCopies ?? {}).sort();
    expect(keys.length).toBeGreaterThan(0);
    expect(Object.keys(corpus.keptState).sort()).toEqual(keys);
    for (const k of keys) {
      expect(corpus.keptState[k].rows, k).toBeGreaterThan(0);
      expect(corpus.keptState[k].translatedCopies.length, k).toBeGreaterThan(0);
    }
  });

  // §C140 ㊾ D5(a) — every held figure was examined on the real tree, and each was found with an
  // `.svg` row and a translated copy, and none of its keys is a bought block. [USER]'s first values
  // were recorded in PR-B's heldBlockValues commit (§C140 ㊾), so an empty table now fails here, as
  // the retired test's does.
  it('every anchorExclusions figure was examined on the real tree, and each key is in its sidecar', () => {
    const keys = Object.keys(cfg.anchorExclusions ?? {}).sort();
    expect(Object.keys(corpus.anchorState).sort()).toEqual(keys);
    for (const k of keys) {
      const bought = new Set(corpus.anchorState[k].sidecarKeys ?? []);
      for (const key of Object.keys(cfg.anchorExclusions[k]))
        expect(bought.has(key), key).toBe(true);
    }
  });

  it('every held figure was examined on the real tree, with an .svg row, a copy and no bought key', () => {
    const keys = Object.keys(cfg.heldBlockValues ?? {}).sort();
    expect(keys.length).toBeGreaterThan(0);
    expect(Object.keys(corpus.heldState).sort()).toEqual(keys);
    for (const k of keys) {
      expect(corpus.heldState[k].svgRows, k).toBeGreaterThan(0);
      expect(corpus.heldState[k].translatedCopies.length, k).toBeGreaterThan(0);
      const bought = new Set(corpus.heldState[k].sidecarKeys ?? []);
      expect(
        Object.keys(cfg.heldBlockValues[k]).filter((b) => bought.has(b)),
        k
      ).toEqual([]);
    }
  });

  it("chemistry's mapping rows and its top-level translated copies match one-to-one", () => {
    const bookDir = path.join(REPO_ROOT, 'books', 'efnafraedi-2e');
    const rows = readMappingOrRefuse(path.join(bookDir, 'media', 'image-mapping.json'));
    const files = fs
      .readdirSync(path.join(bookDir, 'media'), { withFileTypes: true })
      .filter((e) => e.isFile() && isTranslatedName(e.name, S))
      .map((e) => e.name)
      .sort();
    expect(rows.length).toBeGreaterThan(600);
    expect(rows.map((r) => r.outputName).sort()).toEqual(files);
  });
});
