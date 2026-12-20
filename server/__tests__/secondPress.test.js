/**
 * IR-17 (Pass 1 design two, row 9): a second press of the same format button takes its code off again. The rule is
 * markerIntegrity.unwrapFor, tested alone here (design two §7 item 3); what the box does with it is
 * server/e2e/second-press-and-change-view.spec.js.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const M = require('../public/js/marker-integrity');

const KINDS = ['bold', 'italic', 'term', 'underline', 'sub', 'sup'];

/** The box after a press: unwrapFor's answer applied, or null when the press would wrap. */
function secondPress(kind, text, start, end) {
  const r = M.unwrapFor(kind, text, start, end);
  if (!r) return null;
  return {
    text: text.slice(0, r.from) + r.insert + text.slice(r.to),
    start: r.selStart,
    end: r.selEnd,
  };
}

/** The first press, as wrapSelection writes it: the pair wrapFor names, edge spaces outside, the core selected. */
function firstPress(kind, text, start, end) {
  const { open, close } = M.wrapFor(kind, text);
  const { lead, core, trail } = M.edgeSplit(text.slice(start, end));
  const before = text.slice(0, start) + lead;
  return {
    text: before + open + core + close + trail + text.slice(end),
    start: before.length + open.length,
    end: before.length + open.length + core.length,
  };
}

const sel = (text, part) => {
  const i = text.indexOf(part);
  if (i < 0) throw new Error('fixture: no ' + part);
  return [i, i + part.length];
};

describe('IR-17: the second press takes the code off', () => {
  it('takes off the code just outside the selection, and keeps the word selected', () => {
    const text = 'Hér er [[b:orð]] í texta';
    expect(secondPress('bold', text, ...sel(text, 'orð'))).toEqual({
      text: 'Hér er orð í texta',
      start: 7,
      end: 10,
    });
  });

  it('takes off an empty pair around the caret, as a press with nothing selected leaves it', () => {
    const text = 'ab[[i:]]cd';
    expect(secondPress('italic', text, 6, 6)).toEqual({ text: 'abcd', start: 2, end: 2 });
  });

  it('takes off a selection that is itself one whole coded stretch, edge spaces kept', () => {
    const text = 'Hér er [[b:orð]] í';
    expect(secondPress('bold', text, ...sel(text, '[[b:orð]]'))).toEqual({
      text: 'Hér er orð í',
      start: 7,
      end: 10,
    });
    const spaced = 'Hér er [[b:orð]] í';
    expect(secondPress('bold', spaced, ...sel(spaced, ' [[b:orð]] '))).toEqual({
      text: 'Hér er orð í',
      start: 7,
      end: 10,
    });
  });

  it('keeps a code inside the stretch: the close it takes is its own', () => {
    const text = 'efnið [[b:C[[sub:4]]]] er';
    expect(secondPress('bold', text, ...sel(text, 'C[[sub:4]]'))).toEqual({
      text: 'efnið C[[sub:4]] er',
      start: 6,
      end: 16,
    });
  });

  it('wraps as before when the selection does not balance: the close after it belongs to another code', () => {
    const text = 'efnið [[b:C[[sub:4]]]] er';
    const [s] = sel(text, 'C[[sub:4');
    expect(M.unwrapFor('bold', text, s, s + 'C[[sub:4'.length)).toBeNull();
  });

  describe('a term the source carries, with its id (chemistry, m68674)', () => {
    const real =
      'Teningur með nákvæmlega eins desimetra brúnarlengd hefur rúmmálið einn rúmdesimetri (dm[[sup:3]]). [[term:Lítri (L)|term-00013]] er algengara heiti á rúmdesimetra.';

    it('leaves a whole selected term with an id alone: the button never writes an id', () => {
      expect(M.unwrapFor('term', real, ...sel(real, '[[term:Lítri (L)|term-00013]]'))).toBeNull();
    });

    it('leaves the inside of a term with an id alone', () => {
      expect(M.unwrapFor('term', real, ...sel(real, 'Lítri (L)|term-00013'))).toBeNull();
    });

    it('takes off a bold code around a whole term: the id is inside the term, not part of the bold', () => {
      const text = 'sjá [[b:[[term:Lítri (L)|term-00013]]]] hér';
      expect(secondPress('bold', text, ...sel(text, '[[term:Lítri (L)|term-00013]]'))?.text).toBe(
        'sjá [[term:Lítri (L)|term-00013]] hér'
      );
    });

    it('the control, in the same segment: a code with no id still comes off', () => {
      const [s] = sel(real, '3]]');
      expect(secondPress('sup', real, s, s + 1)?.text).toContain('(dm3).');
    });
  });

  it('wraps as before when the selection runs from one code into the next', () => {
    // "a]] [[b:c" ends balanced, but closes a code it did not open on the way
    const text = 'x [[b:a]] [[b:c]] y';
    const s = text.indexOf('a]]');
    const e = text.lastIndexOf(']]');
    expect(M.unwrapFor('bold', text, s, e)).toBeNull();
  });

  it('wraps as before when another kind of code stands around the selection', () => {
    const text = 'Hér er [[b:orð]] í';
    expect(M.unwrapFor('italic', text, ...sel(text, 'orð'))).toBeNull();
    // [[sub: ends in "b:", and is still not bold's code
    const sub = 'H[[sub:2]]O';
    expect(M.unwrapFor('bold', sub, ...sel(sub, '2'))).toBeNull();
  });

  it('wraps as before when the code does not stand right at the selection', () => {
    const text = 'Hér er [[b:mikið orð]] í';
    expect(M.unwrapFor('bold', text, ...sel(text, 'orð'))).toBeNull();
  });

  describe('a segment that writes the older codes (wrapFor picks them)', () => {
    it('takes off a bold pair of asterisks', () => {
      const text = 'Hér __er__ **orð** í';
      expect(secondPress('bold', text, ...sel(text, 'orð'))).toEqual({
        text: 'Hér __er__ orð í',
        start: 11,
        end: 14,
      });
    });

    it("does not read a bold pair's inner asterisks as italic", () => {
      const text = 'Hér __er__ **orð** í';
      expect(M.unwrapFor('italic', text, ...sel(text, 'orð'))).toBeNull();
    });

    it('italic does not take off a run whose inside starts with its marker', () => {
      const text = 'Hér __a__ **orð* í';
      expect(M.unwrapFor('italic', text, ...sel(text, '*orð'))).toBeNull();
    });

    it('italic does not take a selected empty bold pair for its own', () => {
      const text = 'Hér __er__ **';
      expect(M.unwrapFor('italic', text, ...sel(text, '**'))).toBeNull();
    });

    it('takes off an empty italic pair around the caret, and bold does not', () => {
      const text = '__a__ og **';
      expect(secondPress('italic', text, 10, 10)).toEqual({ text: '__a__ og ', start: 9, end: 9 });
      expect(M.unwrapFor('bold', text, 10, 10)).toBeNull();
    });
  });

  describe('every kind, in both kinds of segment: a second press gives back the box as it was', () => {
    const cases = [
      ['bracket', 'Hér er [[i:eitt]] og orðið hér.', 'orðið'],
      ['bracket, nothing selected', 'Hér er [[i:eitt]] og |hér.', ''],
      ['older codes', 'Hér er __eitt__ og orðið hér.', 'orðið'],
      ['older codes, nothing selected', 'Hér er __eitt__ og |hér.', ''],
    ];
    for (const kind of KINDS) {
      for (const [label, raw, part] of cases) {
        it(kind + ', ' + label, () => {
          const caret = raw.indexOf('|');
          const text = raw.replace('|', '');
          const [s, e] = part ? sel(text, part) : [caret, caret];
          const once = firstPress(kind, text, s, e);
          expect(once.text).not.toBe(text); // the control: the first press wrote a code
          expect(secondPress(kind, once.text, once.start, once.end)).toEqual({
            text,
            start: s,
            end: e,
          });
        });
      }
    }
  });
});
