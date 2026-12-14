#!/usr/bin/env python3
"""figure register ㉓ - `labelPlacements`: named labels of named figures drawn LINE FOR LINE where an entry says, instead
of where figlayout would put them.

    FIGTEXT_PYLIBS=./pylibs python3 -B -u test_labelplacements.py

Ruling: [USER] 2026-12-12, the display cases ruled "fix" whose drawing the ordinary layout cannot produce
(docs/plans/2026-07-21-post-item17-followup-campaign.md). Plain checks, like the siblings - no pytest here.

WHAT IS PINNED
--------------
* U   labelplacements.py (stdlib): the table, an entry's shape (every refusal by its `reason`), and the hand-off
      file, which is never read as {} when it cannot be used. U9 pins ASC / DESC equal to figlayout's, and the
      literals the JS validator's twin is pinned to (tools/__tests__/figure-config-validate.test.js, LP-1).
* S   split_lines / split_words: spaces as written, the joint space left out, the counts must add up.
* L   layout, by VALUE: each alignment without `at`, `at` on an upright and a rotated label, the line count, an
      empty line, a size over the source's, the page edge.
* V   figure-compose.py verify()'s contract and its pre-flight: an entry that was not drawn refuses the figure.
* E   end to end on the committed fixture, re-planted with two labels in OPEN space: the entry draws each line at
      its `at`, centred; no file and an empty file are byte-identical (E2); every configured label that cannot be
      drawn is named in placementErrors and refuses the figure.
"""
import importlib.util
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent          # never process.cwd() - repo rule
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / 'pylibs'))
os.environ.setdefault('FIGTEXT_PYLIBS', str(HERE / 'pylibs'))
os.environ['SOURCE_DATE_EPOCH'] = '1700000000'
os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
sys.dont_write_bytecode = True

import cairo                                                  # noqa: E402

import figlayout as FLY                                       # noqa: E402
import figtext as FT                                          # noqa: E402
import labelplacements as LP                                  # noqa: E402
from blockkey import block_key, block_lines, block_english    # noqa: E402

fails = []


def check(label, ok, detail=''):
    print(('  PASS  ' if ok else '  FAIL  ') + label + (': ' + detail if detail else ''), flush=True)
    if not ok:
        fails.append(label)


def finish():
    print(f"\n{'ALL PASS' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
    sys.exit(1 if fails else 0)


def raises(fn):
    """-> (reason or the exception's type name, message), or (None, '') when nothing was raised."""
    try:
        fn()
    except Exception as exc:                                  # noqa: BLE001 - the reason is the assertion
        return getattr(exc, 'reason', type(exc).__name__), str(exc)
    return None, ''


BASENAME = 'CNX_Fixture_Placed'
REASON = 'a display case ruled fix ([USER] 2026-12-12), planted by this test file'
OK = {'align': 'left', 'reason': REASON}


def one(**kw):
    """The table with one label whose entry is OK plus `kw` (a None value removes the field)."""
    v = {k: x for k, x in {**OK, **kw}.items() if x is not None}
    return {BASENAME: {'Gold foil': v}}


# ── U. the table, the entry, the hand-off file ─────────────────────────────────────────────────
check('U1 an absent table is {} and a figure with no entry is {}',
      LP.load_table({}) == {} and LP.for_figure({'CNX_Other': 1}, BASENAME) == {})
check('U1 an EXACT basename only: a case twin reads nothing', LP.for_figure(one(), BASENAME.lower()) == {})
check('U1 CONTROL the exact basename reads its entry', LP.for_figure(one(), BASENAME) == {'Gold foil': OK})
for label, fn, want in [
    ('a null table', lambda: LP.load_table({LP.TABLE: None}), 'table-not-object'),
    ('a list table', lambda: LP.load_table({LP.TABLE: []}), 'table-not-object'),
    ('a config that is not an object', lambda: LP.load_table(None), 'config-not-object'),
    ('a figure entry that is a list', lambda: LP.for_figure({BASENAME: []}, BASENAME), 'entry-not-object'),
    ('a figure entry with no label', lambda: LP.for_figure({BASENAME: {}}, BASENAME), 'entry-empty'),
    ('an empty block key', lambda: LP.for_figure({BASENAME: {'': OK}}, BASENAME), 'key-empty'),
    ('a label entry that is a string', lambda: LP.for_figure({BASENAME: {'a': REASON}}, BASENAME), 'label-not-object'),
]:
    r, m = raises(fn)
    check(f'U2 {label} is refused `{want}`', r == want, m)
for label, kw, want in [
    ('an unknown field', {'dx': 1}, 'unknown-field'),
    ('no align', {'align': None}, 'bad-align'),
    ('an unknown align', {'align': 'justify'}, 'bad-align'),
    ('an empty at', {'at': []}, 'bad-at'),
    ('an at that is one bare pair', {'at': [1, 2]}, 'bad-at'),
    ('an at pair of three numbers', {'at': [[1, 2, 3]]}, 'bad-at'),
    ('an at pair holding a bool', {'at': [[True, 2]]}, 'bad-at'),
    ('a words count of 0', {'words': [1, 0]}, 'bad-words'),
    ('a words count of true', {'words': [True]}, 'bad-words'),
    ('a size of 0', {'size': 0}, 'bad-size'),
    ('a weight other than bold', {'weight': 'regular'}, 'bad-weight'),
    ('a halo of 0', {'halo': 0}, 'bad-halo'),
    ('a halo over the limit', {'halo': LP.MAX_HALO + 0.01}, 'bad-halo'),
    ('no reason', {'reason': None}, 'reason-not-string'),
    ('a reason of exactly MIN_REASON characters', {'reason': 'x' * LP.MIN_REASON}, 'reason-short'),
]:
    r, m = raises(lambda kw=kw: LP.for_figure(one(**kw), BASENAME))
    check(f'U3 {label} is refused `{want}`, naming the label', r == want and 'Gold foil' in m, m)
FULL = dict(align='center', at=[[-1.5, 2]], words=[2], size=7.2, weight='bold', halo=LP.MAX_HALO,
            reason='x' * (LP.MIN_REASON + 1))
check('U4 CONTROL every optional field at its limit is accepted',
      raises(lambda: LP.for_figure(one(**FULL), BASENAME)) == (None, ''))
with tempfile.TemporaryDirectory() as td:
    p = Path(td) / 'label-placements.json'
    LP.write_file(p, BASENAME, '/cfg.json', {'Gold foil': OK})
    check('U5 write/read round trip', LP.read_file(p) == {'basename': BASENAME, 'configPath': '/cfg.json',
                                                          'placements': {'Gold foil': OK}})
    check('U5 the write leaves no .tmp behind', not (Path(td) / 'label-placements.json.tmp').exists())
    LP.write_file(p, BASENAME, '/cfg.json', {})
    check('U5 write/read round trip, no placements', LP.read_file(p)['placements'] == {})
    r, m = raises(lambda: LP.read_file(Path(td) / 'absent.json'))
    check('U6 a missing hand-off file is refused, never read as {}', r == 'unreadable', m)
    for label, text, want in [
        ('an unparsable file', '{', 'unparsable'),
        ('a file that is not an object', '[]', 'file-not-object'),
        ('a file with no placements field', json.dumps({'basename': BASENAME, 'configPath': '/c'}), 'missing-field'),
        ('an empty basename', json.dumps({'basename': '', 'configPath': '/c', 'placements': {}}), 'bad-field'),
        ('a configPath that is not a string', json.dumps({'basename': 'b', 'configPath': 1, 'placements': {}}),
         'bad-field'),
        ('a malformed placement', json.dumps({'basename': 'b', 'configPath': '/c', 'placements': {'a': 1}}),
         'label-not-object'),
    ]:
        p.write_text(text, encoding='utf-8')
        r, m = raises(lambda: LP.read_file(p))
        check(f'U6 {label} is refused `{want}`', r == want, m)
# 🔴 THE SAME LITERALS AS tools/__tests__/figure-config-validate.test.js (LP-1). Change both or neither.
check('U9 FIELDS, ALIGNS, MAX_HALO and MIN_REASON are the literals the JS validator is pinned to',
      (sorted(LP.FIELDS), list(LP.ALIGNS), LP.MAX_HALO, LP.MIN_REASON)
      == (['align', 'at', 'halo', 'reason', 'size', 'weight', 'words'], ['left', 'center', 'right'], 3.0, 40))
check("U9 ASC and DESC are figlayout's", (LP.ASC, LP.DESC) == (FLY.ASC, FLY.DESC), f'{(FLY.ASC, FLY.DESC)}')

# ── S. splitting the value ─────────────────────────────────────────────────────────────────────
JOINT = object()


def text_of(lines):
    return [''.join(c for c, _ in ln) for ln in lines]


s = 'Hver  stór\nsteinn x'
check('S1 split_lines splits at LF and keeps every space as written',
      text_of(LP.split_lines(s, [None] * len(s))) == ['Hver  stór', 'steinn x'])
check('S1 a position styled JOINT is left out, and only under its own marker',
      (text_of(LP.split_lines('a b', [None, JOINT, None], JOINT)),
       text_of(LP.split_lines('a b', [None, JOINT, None]))) == (['ab'], ['a b']))
lines = LP.split_lines(s, [None] * len(s))
check('S2 split_words by count: a line of the value may be split further, one space between words',
      text_of(LP.split_words(lines, [1, 1, 2])) == ['Hver', 'stór', 'steinn x'])
r, m = raises(lambda: LP.split_words(lines, [1, 2, 1]))
check('S2 counts that add up but put words from two lines of the value on one are refused `word-count`',
      r == 'word-count', m)
for counts in ([1, 2], [1, 2, 2]):
    r, m = raises(lambda c=counts: LP.split_words(lines, c))
    check(f'S2 counts {counts} that do not add up are refused `word-count`', r == 'word-count', m)
check('S3 the styles travel with their characters',
      LP.split_words([[('a', 'sub'), (' ', None), ('b', None)]], [2]) == [[('a', 'sub'), (' ', None), ('b', None)]])

# ── L. layout, by value ────────────────────────────────────────────────────────────────────────


def w05(chars, size, _j):
    return 0.5 * size * len(chars)                            # every character half an em


CUES = dict(starts=[10.0, 20.0], ends=[50.0, 40.0], projs=[100.0, 90.0], sz0=8.0)
TWO = [[(c, None) for c in 'abcd'], [(c, None) for c in 'ef']]   # widths 16 and 8 at 8 pt
for align, want in (('left', [10.0, 20.0]), ('center', [22.0, 26.0]), ('right', [34.0, 32.0])):
    got = LP.layout(dict(OK, align=align), TWO, w05, CUES, 0.0, (300, 200))
    check(f"L1 {align}: line j sits on source line j's own edge and baseline",
          (got['x0'], got['baselines'], got['size'], got['widths']) == (want, [100.0, 90.0], 8.0, [16.0, 8.0]),
          repr(got['x0']))
got = LP.layout(dict(OK, align='center', at=[[60, 55]], size=6), TWO[:1], w05, CUES, 0.0, (300, 200))
check('L2 with `at`, the align point is the pair, at the entry\'s size', (got['x0'], got['baselines'], got['size'])
      == ([54.0], [55.0], 6), repr(got))
for label, entry, ln, want in [
    ('one line fewer than the source', OK, TWO[:1], 'line-count'),
    ('one line more than `at` places', dict(OK, at=[[60, 55]]), TWO, 'line-count'),
    ('a blank line', OK, [TWO[0], [(' ', None)]], 'empty-line'),
    ('a size over the source', dict(OK, size=8.01), TWO, 'size-over-source'),
]:
    r, m = raises(lambda: LP.layout(entry, ln, w05, CUES, 0.0, (300, 200)))
    check(f'L3 {label} is refused `{want}`', r == want, m)
# The page edge. 16 pt wide, 0.73 * 8 = 5.84 up and 1.68 down; PAGE_SLACK 1.0 on each side.
for label, at, rot, off in [
    ('1.0 pt over the right edge', [285.0, 50.0], 0.0, False), ('1.1 pt over the right edge', [285.1, 50.0], 0.0, True),
    ('1.0 pt over the top edge', [50.0, 195.16], 0.0, False), ('1.1 pt over the top edge', [50.0, 195.26], 0.0, True),
    ('0.9 pt under the bottom edge', [50.0, 0.78], 0.0, False), ('1.1 pt under the bottom edge', [50.0, 0.58], 0.0, True),
    # Rotated 90: x = -normal, y = along. A line along 190..206 passes the top (200) by 6.
    ('a rotated label inside', [100.0, -50.0], 90.0, False), ('a rotated label past the top', [190.0, -50.0], 90.0, True),
]:
    r, m = raises(lambda: LP.layout(dict(OK, at=[at]), TWO[:1], w05, CUES, rot, (300, 200)))
    check(f"L4 {label}: {'refused `off-page`' if off else 'accepted'}", r == ('off-page' if off else None), m)

# ── V. figure-compose.py: verify()'s contract, the pre-flight and the plumbing ─────────────────
_spec = importlib.util.spec_from_file_location('figure_compose', HERE / 'figure-compose.py')
FCW = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(FCW)
BLOCKS = [{'key': 'NaCl', 'send': False}, {'key': 'Gold foil', 'send': True}, {'key': 'Gold foil', 'send': True}]
TR = {'Gold foil': 'Gullþynna'}
BASE = {'blocks': ['NaCl', 'Gold foil', 'Gold foil'], 'missing': ['NaCl'], 'translated': ['Gold foil', 'Gold foil'],
        'held': [], 'heldErrors': [], 'explicitBreaks': [], 'explicitBreakErrors': [], 'anchorExcluded': []}
DRAWN = {'key': 'Gold foil', 'block': 1, 'lines': 1, 'sizePt': 9.0}
GOOD = {**BASE, 'placed': [DRAWN, {**DRAWN, 'block': 2}], 'placementErrors': []}


def verdict(report, placements):
    try:
        FCW.verify(report, BLOCKS, TR, None, None, None, placements)
    except FCW.ComposeError as exc:
        return str(exc)
    return ''


check('V1 CONTROL configured, and both twins drawn: accepted', verdict(GOOD, {'Gold foil': OK}) == '')
check('V1 CONTROL nothing configured, a report without the lists (an older composer): accepted', verdict(BASE, {}) == '')
for label, report, conf, needle in [
    ('one twin not drawn', {**GOOD, 'placed': [DRAWN]}, {'Gold foil': OK}, 'dropped a twin'),
    ('configured and nothing drawn', {**GOOD, 'placed': []}, {'Gold foil': OK}, 'ignored --label-placements'),
    ('configured and a report without the lists', BASE, {'Gold foil': OK}, 'no `placed` list'),
    ('a label drawn that nobody configured', GOOD, {}, 'placed a key nobody configured'),
    ('a placement error', {**GOOD, 'placementErrors': [dict(key='Gold foil', block=1, reason='off-page', detail='d')]},
     {'Gold foil': OK}, 'off-page'),
    ('entries that are not objects', {**GOOD, 'placed': ['Gold foil']}, {'Gold foil': OK}, 'no `placed` list'),
]:
    m = verdict(report, conf)
    check(f'V2 {label}: refused', needle in m, m[:200])
for label, key, needle in [('a key no block carries', 'Gold  foil', 'matches no block'),
                           ('a send:false key', 'NaCl', 'is a send:false block')]:
    r, m = raises(lambda: FCW.load_label_placements(BLOCKS, '/c', BASENAME, {LP.TABLE: {BASENAME: {key: OK}}}))
    check(f'V3 the pre-flight refuses {label}', r == 'ComposeError' and needle in m, m[:200])
r, m = raises(lambda: FCW.load_label_placements(BLOCKS, '/c', BASENAME, {LP.TABLE: one(align=None)}))
check('V3 the pre-flight refuses a malformed entry, naming the config', r == 'ComposeError' and '/c' in m, m[:200])
check('V3 CONTROL the pre-flight returns a good entry',
      FCW.load_label_placements(BLOCKS, '/c', BASENAME, {LP.TABLE: one()}) == {'Gold foil': OK})
check('V4 label-placements.json is a derived output and `placed` a compose NOTE',
      'label-placements.json' in FCW.DERIVED_OUTPUTS and 'placed' in FCW.COMPOSE_NOTES)

# ── E. end to end: the committed fixture, re-planted with two labels in open space ─────────────
PREPARE, COMPOSE, FIXTURE = HERE / 'figure-prepare.py', HERE / 'compose.py', HERE / 'fixtures' / 'fixture_figure.pdf'
PAGE_W, PAGE_H = 300.0, 220.0
BLACK = ['cmyk', 0.0, 0.0, 0.0, 1.0]
TMP = tempfile.TemporaryDirectory(prefix='c140-placed-')
out, tr = Path(TMP.name) / BASENAME, Path(TMP.name) / 'tr.json'
GOLD, SCREEN = 'Gold foil', 'Glowing screen'


def run_of(text, x, y, adv):
    return dict(text=text, font='PAGE/F1', size=9.0, rot=0.0, x=x, y=y, adv=adv, fill=BLACK,
                tm=[1.0, 0.0, 0.0, 1.0, x, y])


def plant(runs):
    (out / 'runs.json').write_text(json.dumps(runs))
    surf = cairo.PDFSurface(str(out / 'artwork.pdf'), PAGE_W, PAGE_H)
    c = cairo.Context(surf)
    c.set_source_rgb(1, 1, 1)
    c.paint()
    surf.finish()
    subprocess.run(['pdftocairo', '-png', '-r', '200', '-singlefile', str(out / 'artwork.pdf'), str(out / 'artwork')],
                   capture_output=True, text=True)
    fonts = json.loads((out / 'meta.json').read_text())['fonts']
    blocks = FT.merge_blocks(FT.group(runs))
    (out / 'blocks.json').write_text(json.dumps(
        [dict(key=block_key(b), english=block_english(b), lines=block_lines(b), arc=FT.is_arc(b),
              send=FT.sendable(b, block_english(b), fonts)) for b in blocks], indent=1, ensure_ascii=False))
    return sorted(block_key(b) for b in blocks)


def compose(placements=None, basename=BASENAME):
    """-> (the child, compose-report.json or None, translated.svg's bytes or None)."""
    for name in ('compose-report.json', 'translated.svg'):
        (out / name).unlink(missing_ok=True)
    extra = []
    if placements is not None:
        LP.write_file(out / 'label-placements.json', basename, '/cfg.json', placements)
        extra = ['--label-placements', str(out / 'label-placements.json')]
    r = subprocess.run([sys.executable, str(COMPOSE), '--translations', str(tr), *extra, '--svg'],
                       capture_output=True, text=True, env=dict(os.environ, FIGTEXT_OUT=str(out)), cwd=str(HERE))
    rep, svg = out / 'compose-report.json', out / 'translated.svg'
    return r, json.loads(rep.read_text()) if rep.exists() else None, svg.read_bytes() if svg.exists() else None


def texts(svg):
    """-> {text: its attributes} of every <text> in the SVG."""
    return {m.group(2): dict(re.findall(r'([\w:-]+)="([^"]*)"', m.group(1)))
            for m in re.finditer(r'<text ([^>]*)>([^<]*)</text>', svg.decode('utf-8'))}


env = dict(os.environ)
env.pop('FIGTEXT_OUT', None)
prep = subprocess.run([sys.executable, str(PREPARE), str(FIXTURE), '--basename', BASENAME, '--out', str(out)],
                      capture_output=True, text=True, env=env)
RUNS = [run_of(GOLD, 40.0, 150.0, 40.0), run_of(SCREEN, 40.0, 60.0, 62.0)]
if prep.returncode != 0 or plant(RUNS) != [SCREEN, GOLD]:
    check('PRECONDITION the fixture prepares and re-plants as the two labels', False, prep.stderr[-400:])
    finish()
tr.write_text(json.dumps({GOLD: 'Gullþynna', SCREEN: 'Ljómandi skjár úr stáli'}, ensure_ascii=False))

r, rep, plain = compose()
_, rep0, empty = compose({})
check('E1 PRECONDITION with no file both labels are drawn, and `placed` / `placementErrors` are []',
      r.returncode == 0 and rep and rep['placed'] == rep['placementErrors'] == [] and len(rep['translated']) == 2,
      r.stderr[-300:])
check('E2 an empty placements file draws byte for byte as no file at all', plain is not None and plain == empty)

ENTRY = {SCREEN: dict(OK, align='center', at=[[150, 90], [150, 78]], words=[2, 2], size=8, halo=1.4)}
r, rep, svg = compose(ENTRY)
t = texts(svg) if svg else {}
check('E3 the entry is drawn: two lines, named in `placed` with its size, and no error',
      rep and rep['placementErrors'] == []
      and rep['placed'] == [dict(key=SCREEN, block=rep['blocks'].index(SCREEN), lines=2, sizePt=8)],
      repr(rep and (rep['placed'], rep['placementErrors'])) + r.stderr[-300:])
a, b = t.get('Ljómandi skjár', {}), t.get('úr stáli', {})
check('E3 ... the two lines sit 12 pt apart, on the baselines `at` names (y down in the SVG)',
      bool(a and b) and abs(float(a['y']) - (PAGE_H - 90)) < 0.01 and abs(float(b['y']) - (PAGE_H - 78)) < 0.01,
      repr((a, b)))
# Centred on 150: the longer line starts further left, and both start left of the centre by half their width.
check('E3 ... each is centred: the longer line starts further left, both left of 150',
      bool(a and b) and float(a['x']) < float(b['x']) < 150, repr((a.get('x'), b.get('x'))))
check('E3 ... at the entry\'s size, with a black outline painted behind the fill',
      a.get('font-size') == '8.000' and (a.get('stroke'), a.get('stroke-width'), a.get('paint-order'))
      == ('#231f20', '1.400', 'stroke'), repr(a))
check('E3 CONTROL the other label is exactly what it is with no entry',
      texts(plain)['Gullþynna'] == t.get('Gullþynna') and 'stroke' not in t['Gullþynna'])

for label, entry, want in [
    ('a size over the source', {GOLD: dict(OK, size=9.5)}, 'size-over-source'),
    ('more lines than the value has', {GOLD: dict(OK, at=[[40, 90], [40, 80]])}, 'line-count'),
    ('a place off the page', {GOLD: dict(OK, at=[[290, 90]])}, 'off-page'),
    ('bold where the source has no bold run', {GOLD: dict(OK, weight='bold')}, 'no-bold-run'),
    ('a key that never reaches the layout', {'Magnet': OK}, 'not-laid-out'),
]:
    _, rep, svg = compose(entry)
    key = next(iter(entry))
    got = [(e['key'], e['reason']) for e in (rep or {}).get('placementErrors', [])]
    check(f'E4 {label}: placementErrors names it `{want}`, `placed` is []',
          got == [(key, want)] and rep['placed'] == [], repr(got))
    check(f'E4 ... {label}: laid out as if it had no entry (the figure is refused by the wrapper)', svg == plain)
r, rep, _ = compose(ENTRY, basename='CNX_Someone_Else')
check('E5 a file written for another figure raises before anything is drawn', r.returncode != 0 and rep is None
      and 'CNX_Someone_Else' in r.stderr, r.stderr[-300:])

cfg = Path(TMP.name) / 'cfg.json'


def wrapper(placements):
    cfg.write_text(json.dumps({LP.TABLE: {BASENAME: placements}}, ensure_ascii=False), encoding='utf-8')
    return subprocess.run([sys.executable, str(HERE / 'figure-compose.py'), '--out', str(out), '--translations',
                           str(tr), '--config', str(cfg)], capture_output=True, text=True, cwd=str(HERE))


r = wrapper(ENTRY)
cj = json.loads((out / 'compose.json').read_text()) if (out / 'compose.json').exists() else {}
check('E6 figure-compose.py with the entry: accepted, compose.json names the placed label',
      r.returncode == 0 and [e['key'] for e in cj.get('placed', [])] == [SCREEN], f'{r.returncode} {r.stderr[-300:]}')
r = wrapper({GOLD: dict(OK, at=[[290, 90]])})
check('E6 an entry that cannot be drawn refuses the figure', r.returncode != 0 and 'off-page' in r.stdout + r.stderr,
      (r.stdout + r.stderr)[-300:])
r = wrapper({'Magnet': OK})
check('E6 a key that is no block is refused before anything is composed',
      r.returncode != 0 and 'matches no block' in r.stdout + r.stderr, (r.stdout + r.stderr)[-300:])

# Two blocks with one key: an entry without `at` places each on its own source line; with `at` it is ambiguous.
plant([run_of(GOLD, 40.0, 150.0, 40.0), run_of(GOLD, 40.0, 60.0, 40.0)])
tr.write_text(json.dumps({GOLD: 'Gullþynna'}, ensure_ascii=False))
_, rep, svg = compose({GOLD: dict(OK)})
ys = sorted(float(m) for m in re.findall(r'<text [^>]*?y="([\d.]+)"[^>]*>Gullþynna<', svg.decode('utf-8')))
check('E7 twins without `at`: both placed, each on its own baseline', rep and len(rep['placed']) == 2
      and ys == [PAGE_H - 150, PAGE_H - 60], repr((rep and rep['placed'], ys)))
_, rep, _ = compose({GOLD: dict(OK, at=[[40, 90]])})
check('E7 twins with `at`: refused `at-ambiguous`, never drawn twice in one place',
      rep and rep['placed'] == [] and {e['reason'] for e in rep['placementErrors']} == {'at-ambiguous'},
      repr(rep and rep['placementErrors']))

# What a placed line carries over from its source line. The fixture has one regular font, so a bold and an
# italic one are added to its meta.json by name (compose.py reads no more of them than that).
meta = json.loads((out / 'meta.json').read_text())
meta['fonts'].update({f'PAGE/F{k}': {**meta['fonts']['PAGE/F1'], 'base': f'/ABCDEF+Helvetica-{face}'}
                      for k, face in ((2, 'Bold'), (3, 'Oblique'))})
(out / 'meta.json').write_text(json.dumps(meta))


def styled(text, x, y, adv, font='PAGE/F1', size=9.0, rot=0.0):
    c, s_ = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    return {**run_of(text, x, y, adv), 'font': font, 'size': size, 'rot': rot, 'tm': [c, s_, -s_, c, x, y]}


def placed(runs, value, **entry):
    """Plant ONE label, translate it as `value` and place it with `entry`. -> (its key, {text: attributes})."""
    keys = plant(runs)
    if len(keys) != 1:
        return keys, {}
    tr.write_text(json.dumps({keys[0]: value}, ensure_ascii=False))
    _, rep_, svg_ = compose({keys[0]: dict(OK, **entry)})
    return keys[0], texts(svg_) if svg_ and rep_ and rep_['placementErrors'] == [] else {}


k, t = placed([styled('Open tube', 40, 150, 40), styled('closed tube', 40, 139, 50, 'PAGE/F2')], 'Opið rör\nlokað rör')
check('E8 each line takes the weight of its OWN source line: regular, then bold',
      [t.get(x, {}).get('font-weight') for x in ('Opið rör', 'lokað rör')] == ['400', '700'], repr((k, t)))
OPENS = [styled('a ', 40, 150, 7), styled('closed tube', 47, 150, 50, 'PAGE/F2')]
k, t = placed(OPENS, 'lokað rör')
check('E8 PRECONDITION a line that opens with a regular run is drawn regular',
      t.get('lokað rör', {}).get('font-weight') == '400', repr((k, t)))
k, t = placed(OPENS, 'lokað rör', weight='bold')
check('E8 ... and `weight: bold` draws it in the font of its bold run',
      t.get('lokað rör', {}).get('font-weight') == '700', repr((k, t)))
k, t = placed([styled('Mass of H', 40, 150, 40), styled('2', 80, 147, 4, size=6.0), styled('O in ', 84, 150, 20),
               styled('V', 104, 150, 6, 'PAGE/F3')], 'Massi H2O í V')
sub, it = t.get('2', {}), t.get('V', {})
check('E8 a subscript stays small and low, and an italic letter stays italic',
      bool(sub and it) and float(sub['font-size']) == 6 and float(sub['y']) == PAGE_H - 147
      and it.get('font-style') == 'italic' and float(it['y']) == PAGE_H - 150, repr((k, t)))
k, t = placed([styled('Glowing screen', 60, 60, 60, rot=45.0)], 'Ljómandi skjár')
a = t.get('Ljómandi skjár', {})
check('E8 a label at 45 degrees is drawn at 45 degrees, from its own origin',
      a.get('transform', '').startswith('rotate(-45.0000 ') and abs(float(a['x']) - 60) < 0.01
      and abs(float(a['y']) - (PAGE_H - 60)) < 0.01, repr((k, t)))

finish()
