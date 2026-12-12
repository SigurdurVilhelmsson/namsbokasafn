"""figure register ㉓ - `labelPlacements`: labels [USER] ruled on that are drawn where an entry says, not where
figlayout would put them. Read, checked and laid out here.

STDLIB ONLY, and it imports nothing from this experiment - in particular not `_deps` - so
figure-compose.py (which must stay free of pikepdf / cairo / Pillow) can import it, and compose.py can
too. The anchorexclusions.py pattern: figure-compose.py parses the config once (figconfig.load), takes
THIS figure's entry by EXACT basename (`for_figure`) and hands it to compose.py in
`<out>/label-placements.json` (`write_file` / `read_file`), on every run.

THE TABLE (figure-text.config.json `labelPlacements`; [USER] 2026-12-12, the display-case rulings)
--------------------------------------------------------------------------------------------------
    {"<figure basename>": {"<blocks.json key>": <entry>, ...}, ...}

    <entry> = {"align": "left"|"center"|"right",     required
               "reason": "<over 40 characters, cites the ruling>",   required
               "at": [[along, normal], ...],         optional, one pair per drawn line
               "words": [n, ...],                    optional, the words on each drawn line
               "size": <pt>,                         optional, at most the source's size
               "weight": "bold",                     optional
               "halo": <pt>}                         optional, at most MAX_HALO

figlayout gives a label ONE anchor: every drawn line hangs on one x. A source label whose lines are
placed apart from each other cannot be drawn that way (an axis name that shares a block with the axis's
last tick number; slanted bar names; a unit line centred under a longer title). An entry lays the label
out LINE FOR LINE instead:

  - Drawn line j is the value's line j (split at LF), with its spaces as written - never re-wrapped,
    never shrunk, never displaced. `size` is the only way to a smaller size.
  - Without `at`, line j sits on visual source line j: its baseline, and its own left edge, centre or
    right edge (`align`). The value must then have exactly as many lines as the source.
  - With `at`, line j's `align` point is at[j], in points in the label's own frame: `along` the text
    direction and `normal` to it. For an upright label that is the page's x and y (y UP); for a label
    rotated by r it is x cos r + y sin r and -x sin r + y cos r. One pair per value line.
  - `words` splits the value by COUNT. It is for a label that needs more lines than its source has: a sidecar
    value may not carry that many LFs (figtext.explicit_lines `line-count`), and the entry must not repeat
    the words, which a later ruling may change. The counts must add up to the value's words, and no drawn line
    may hold words from two lines of the value: a new wording that moves a word across an LF is refused.
  - `weight: bold` draws every line in the font of its source line's first BOLD run (a source line that
    opens with a regular symbol otherwise draws the whole line regular).
  - `halo` draws the letters' outline, that wide and in the artwork's black, BEHIND their fill: a light label
    over a picture keeps a dark edge.

Everything is refused, never adjusted (`LabelPlacementError.reason` is a CONTRACT; figure-compose.py
refuses the figure on any of them):
  load_table    config-not-object, table-not-object
  for_figure    entry-not-object, entry-empty, key-empty, label-not-object, unknown-field, bad-align,
                bad-at, bad-words, bad-size, bad-weight, bad-halo, reason-not-string, reason-short
  read_file     unreadable, unparsable, file-not-object, missing-field, bad-field, and for_figure's
  split_words   word-count
  layout        line-count, empty-line, size-over-source, off-page
  compose.py    at-ambiguous (an `at` on a key that more than one block carries), no-bold-run,
                not-laid-out (the block is kept, held or an arc)
"""
import itertools
import json
import math
import os
from pathlib import Path

TABLE = 'labelPlacements'
# The policy tables' reason rule (figure-config-validate.js MIN_REASON): more than this many characters.
MIN_REASON = 40
ALIGNS = ('left', 'center', 'right')
FIELDS = ('align', 'at', 'halo', 'reason', 'size', 'weight', 'words')
MAX_HALO = 3.0
# How far, in points, a drawn line's box may pass the page edge.
PAGE_SLACK = 1.0
# Ink height above and below the baseline in ems: figlayout's ASC / DESC (test_labelplacements.py pins them equal).
ASC, DESC = 0.73, 0.21


class LabelPlacementError(ValueError):
    """A table, entry, hand-off file or label that cannot be used. `reason` is one of the strings in the
    module docstring; `detail` says where and what."""

    def __init__(self, reason, detail=''):
        self.reason = reason
        self.detail = detail
        super().__init__(f'{reason}: {detail}' if detail else reason)


def _kind(v):
    return 'null' if v is None else type(v).__name__


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def load_table(config):
    """-> the config's `labelPlacements` object as written (entries NOT parsed - `for_figure` parses only
    the entry it is asked for). An ABSENT table is {}; a table that is present but not an object (null
    included) refuses: a table that cannot be read is never read as empty."""
    if not isinstance(config, dict):
        raise LabelPlacementError('config-not-object', f'the config is {_kind(config)}, not an object')
    if TABLE not in config:
        return {}
    table = config[TABLE]
    if not isinstance(table, dict):
        raise LabelPlacementError('table-not-object', f'{TABLE} must be an object, not {_kind(table)}')
    return table


def _check_label(v, where):
    if not isinstance(v, dict):
        raise LabelPlacementError('label-not-object', f'{where} must be an object, not {_kind(v)}')
    unknown = sorted(set(v) - set(FIELDS))
    if unknown:
        raise LabelPlacementError('unknown-field', f'{where} has unknown field(s): {", ".join(unknown)}')
    if v.get('align') not in ALIGNS:
        raise LabelPlacementError('bad-align', f'{where}.align must be one of {", ".join(ALIGNS)}')
    if 'at' in v:
        at = v['at']
        if not (isinstance(at, list) and at
                and all(isinstance(p, list) and len(p) == 2 and all(_num(c) for c in p) for p in at)):
            raise LabelPlacementError('bad-at', f'{where}.at must be a non-empty list of [along, normal] numbers')
    if 'words' in v and not (isinstance(v['words'], list) and v['words'] and all(
            isinstance(n, int) and not isinstance(n, bool) and n > 0 for n in v['words'])):
        raise LabelPlacementError('bad-words', f'{where}.words must be a non-empty list of counts above 0')
    if 'size' in v and not (_num(v['size']) and v['size'] > 0):
        raise LabelPlacementError('bad-size', f'{where}.size must be a number of points above 0')
    if 'weight' in v and v['weight'] != 'bold':
        raise LabelPlacementError('bad-weight', f'{where}.weight can only be "bold"')
    if 'halo' in v and not (_num(v['halo']) and 0 < v['halo'] <= MAX_HALO):
        raise LabelPlacementError('bad-halo', f'{where}.halo must be a width above 0 and at most {MAX_HALO} pt')
    reason = v.get('reason')
    if not isinstance(reason, str):
        raise LabelPlacementError('reason-not-string', f'{where}.reason must be a string, not {_kind(reason)}')
    if len(reason.strip()) <= MIN_REASON:
        raise LabelPlacementError('reason-short',
                                  f'{where}.reason must be over {MIN_REASON} characters and cite the ruling')


def _check_entry(entry, where):
    if not isinstance(entry, dict):
        raise LabelPlacementError('entry-not-object',
                                  f'{where} must be an object of {{blockKey: entry}}, not {_kind(entry)}')
    for key, v in entry.items():
        if key == '':
            raise LabelPlacementError('key-empty', f'{where}: a block key must be a non-empty string')
        _check_label(v, f'{where}[{key!r}]')
    return dict(entry)


def for_figure(table, basename):
    """-> {blockKey: entry} for the EXACT basename - no case fold, no prefix. {} when the figure has no
    entry. Only this entry is read, so a malformed entry for another figure never breaks this one."""
    if basename not in table:
        return {}
    entry = _check_entry(table[basename], f'{TABLE}.{basename}')
    if not entry:
        raise LabelPlacementError('entry-empty', f'{TABLE}.{basename} must hold at least one label')
    return entry


def write_file(path, basename, config_path, placements):
    """Write the hand-off file `{basename, configPath, placements}` (placements may be {}), atomically."""
    path = Path(path)
    doc = {'basename': basename, 'configPath': str(config_path), 'placements': dict(placements)}
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    os.replace(tmp, path)


def read_file(path):
    """-> {'basename', 'configPath', 'placements': {blockKey: entry}}. Never returns {} for a file it could
    not use."""
    try:
        raw = Path(path).read_bytes()
    except OSError as e:
        raise LabelPlacementError('unreadable', f'{path}: {e.strerror or e}') from None
    try:
        doc = json.loads(raw.decode('utf-8'))
    except ValueError as e:                     # JSONDecodeError and UnicodeDecodeError
        raise LabelPlacementError('unparsable', f'{path}: {e}') from None
    if not isinstance(doc, dict):
        raise LabelPlacementError('file-not-object', f'{path}: {_kind(doc)}, not an object')
    for field in ('basename', 'configPath', 'placements'):
        if field not in doc:
            raise LabelPlacementError('missing-field', f'{path}: no {field!r}')
    if not isinstance(doc['basename'], str) or not doc['basename']:
        raise LabelPlacementError('bad-field', f'{path}: basename must be a non-empty string')
    if not isinstance(doc['configPath'], str):
        raise LabelPlacementError('bad-field', f'{path}: configPath must be a string')
    return {'basename': doc['basename'], 'configPath': doc['configPath'],
            'placements': _check_entry(doc['placements'], f'{path} placements')}


def split_lines(raw, fmt, joint=None):
    """A value and its per-character styles -> [[(char, style), ...], ...], one list per LF-separated line.
    A position styled `joint` (figscripts.JOINT, the MT wire's own joint space) is left out, as the normal
    route leaves it out. Every other space stays as written."""
    out = [[]]
    for c, st in zip(raw, fmt):
        if c == '\n':
            out.append([])
        elif joint is None or st is not joint:
            out[-1].append((c, st))
    return out


def split_words(lines, counts):
    """split_lines' lines -> the same characters on len(counts) lines of counts[i] words each, one space
    between words. Raises `word-count` when the counts do not add up to the value's words, or put words from
    two lines of the value on one line."""
    flat = [cs for k, line in enumerate(lines) for cs in ([(' ', None)] if k else []) + line]
    words = [[]]
    for c, st in flat:
        if c.isspace():
            words.append([])
        else:
            words[-1].append((c, st))
    words = [w for w in words if w]
    if sum(counts) != len(words):
        raise LabelPlacementError('word-count', f'`words` places {sum(counts)} word(s), and the value has {len(words)}')
    drawn = set(itertools.accumulate(counts))
    crossed = [n for n in itertools.accumulate(len(''.join(c for c, _ in ln).split()) for ln in lines) if n not in drawn]
    if crossed:
        raise LabelPlacementError('word-count', f'a line of the value ends after word {crossed[0]}, inside a drawn line of `words`')
    out, i = [], 0
    for n in counts:
        out.append([cs for k, w in enumerate(words[i:i + n]) for cs in ([(' ', None)] if k else []) + w])
        i += n
    return out


def layout(entry, lines, width, cues, rot, page):
    """-> {'lines', 'size', 'align', 'x0', 'widths', 'baselines'}: where each line is drawn, in the label's
    own frame. `width(chars, size, j)` is compose.py's one width function; `cues` holds the source's `starts`,
    `ends` and `projs` per visual line and `sz0`; `page` is (width, height) in points. Pure."""
    at, align = entry.get('at'), entry['align']
    n_src, want = len(cues['projs']), len(at) if at else len(cues['projs'])
    if len(lines) != want:
        raise LabelPlacementError('line-count', f'the value has {len(lines)} line(s), and '
                                  + (f'`at` places {want}' if at else f'the source has {n_src}'))
    for j, line in enumerate(lines):
        if not ''.join(c for c, _ in line).strip():
            raise LabelPlacementError('empty-line', f'value line {j} draws nothing')
    size = entry.get('size', cues['sz0'])
    if size > cues['sz0']:
        raise LabelPlacementError('size-over-source', f'{size} pt is over the source\'s {cues["sz0"]} pt')
    if at:
        points = [(float(a), float(p)) for a, p in at]
    else:
        edge = {'left': lambda j: cues['starts'][j], 'right': lambda j: cues['ends'][j],
                'center': lambda j: (cues['starts'][j] + cues['ends'][j]) / 2}[align]
        points = [(edge(j), cues['projs'][j]) for j in range(n_src)]
    widths = [width(line, size, j) for j, line in enumerate(lines)]
    shift = {'left': 0.0, 'center': 0.5, 'right': 1.0}[align]
    x0 = [a - shift * w for (a, _), w in zip(points, widths)]
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    for j, (a0, w, (_, p)) in enumerate(zip(x0, widths, points)):
        for a in (a0, a0 + w):
            for q in (p - DESC * size, p + ASC * size):
                x, y = a * c - q * s, a * s + q * c
                if not (-PAGE_SLACK <= x <= page[0] + PAGE_SLACK and -PAGE_SLACK <= y <= page[1] + PAGE_SLACK):
                    raise LabelPlacementError(
                        'off-page', f'line {j} reaches ({x:.1f}, {y:.1f}) on a page of {page[0]:g} x {page[1]:g} pt')
    return {'lines': lines, 'size': size, 'align': align, 'x0': x0, 'widths': widths,
            'baselines': [p for _, p in points]}
