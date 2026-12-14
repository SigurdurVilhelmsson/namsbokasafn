"""compare.py <dir> <pylibs> <basename>... : June vs re-fonted screenshots (device scale 2).
Text ink = pixels where June differs from June with every <text> removed, dilated by 2 px.
Reports pixels that differ at all / by more than 8 levels, inside and outside the text-ink mask.
Control: June against June-without-text must differ (else the mask is empty and 'outside' means nothing)."""
import sys, json
d, pylibs, *names = sys.argv[1:]
sys.path.insert(0, pylibs)
import numpy as np
from PIL import Image
out = {}
for b in names:
    j = np.asarray(Image.open(f'{d}/{b}.june.png').convert('RGB')).astype(int)
    r = np.asarray(Image.open(f'{d}/{b}.refont.png').convert('RGB')).astype(int)
    n = np.asarray(Image.open(f'{d}/{b}.june-notext.png').convert('RGB')).astype(int)
    assert j.shape == r.shape == n.shape, (j.shape, r.shape, n.shape)
    ink = np.abs(j - n).max(axis=2) > 0
    m = ink.copy()
    for _ in range(2):  # dilate 2 px (4-neighbour, twice)
        m = m | np.roll(m, 1, 0) | np.roll(m, -1, 0) | np.roll(m, 1, 1) | np.roll(m, -1, 1)
    dif = np.abs(j - r).max(axis=2)
    out[b] = {'shape': list(j.shape[:2]), 'textInkPx': int(ink.sum()),
              'differAll': int((dif > 0).sum()), 'differ>8': int((dif > 8).sum()),
              'outsideInk_differAll': int(((dif > 0) & ~m).sum()), 'outsideInk_differ>8': int(((dif > 8) & ~m).sum()),
              'maxDiff': int(dif.max())}
    print(b, json.dumps(out[b]))
json.dump(out, open(f'{d}/compare.json', 'w'), indent=1)
