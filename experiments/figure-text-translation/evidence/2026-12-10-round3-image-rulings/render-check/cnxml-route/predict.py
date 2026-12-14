"""Apply the B1c rule (as specified, not as implemented) to the census.

Inputs: census.json (from census.py), the book dir. Output: predictions.json.
Cross-checks every natural size with two independent instruments: PIL (with EXIF
orientation via getexif) and `file`'s JPEG header readout.
"""
import json
import math
import os
import re
import subprocess
import sys
from fractions import Fraction

from PIL import Image

BOOK = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
census = json.load(open(os.path.join(HERE, 'census.json'), encoding='utf-8'))
mapping = json.load(open(os.path.join(BOOK, 'media', 'image-mapping.json'), encoding='utf-8'))
output_names = {r['outputName'] for r in mapping}
SRC_MEDIA = os.path.join(BOOK, '01-source', 'media')
RASTER = ('.jpg', '.jpeg', '.png', '.gif')


def js_math_round(x):
    """Math.round on an IEEE double: nearest integer, exact .5 goes toward +inf."""
    f = math.floor(x)
    return f + 1 if (x - f) >= 0.5 else f


def exact_half_up(q):
    """floor(q + 1/2) on an exact rational."""
    return math.floor(q + Fraction(1, 2))


outside = [r for r in census['rows'] if not r['inFigure']]
preds = []
flags = []
for r in outside:
    assert len(r['basenames']) == 1, r
    bn = r['basenames'][0]
    cls_raw = r['class_raw']
    is_translated = bn in output_names
    is_raster = bn.lower().endswith(RASTER)
    cls_ok = cls_raw is not None and cls_raw.strip() == 'scaled-down'
    if is_translated or not is_raster or not cls_ok:
        continue
    s = census['sizes'][bn]
    w, h = s['w'], s['h']

    # independent instrument 1: PIL, orientation-aware
    with Image.open(os.path.join(SRC_MEDIA, bn)) as im:
        pw, ph = im.size
        orient = im.getexif().get(0x0112)
        fmt = im.format
    if orient in (5, 6, 7, 8):
        pw, ph = ph, pw
    # independent instrument 2: `file`
    out = subprocess.run(['file', '-b', os.path.join(SRC_MEDIA, bn)], capture_output=True, text=True).stdout
    m = re.search(r', (\d+)x(\d+),', out)
    fw, fh = (int(m.group(1)), int(m.group(2))) if m else (None, None)
    if (pw, ph) != (w, h) or (fw, fh) != (s['w'] if orient not in (5, 6, 7, 8) else s['h'],
                                         s['h'] if orient not in (5, 6, 7, 8) else s['w']):
        flags.append({'basename': bn, 'mine': [w, h], 'pil': [pw, ph], 'file': [fw, fh], 'orient': orient})

    # the rule
    width_exact = exact_half_up(Fraction(3, 5) * w)
    width_float = js_math_round(0.6 * w)
    if width_exact != width_float:
        flags.append({'basename': bn, 'width_disagree': [width_exact, width_float]})
    width = width_float
    hq = Fraction(width * h, w)
    height_exact = exact_half_up(hq)
    height_float = js_math_round(width * h / w)
    tie = (hq - math.floor(hq)) == Fraction(1, 2)
    if height_exact != height_float:
        flags.append({'basename': bn, 'height_disagree': [height_exact, height_float]})
    preds.append({
        'module': r['module'],
        'chapterDir': r['chapterDir'],
        'mediaId': r['mediaId'],
        'src': bn,
        'cls': cls_raw,
        'natural': [w, h],
        'predicted': [width, height_float],
        'exif_orientation': s['info'].get('exif_orientation'),
        'height_exact_tie': tie,
        'width_times_h_over_w': float(hq),
        'parent': r['ancestors'][0],
        'pil_format': fmt,
    })

retired = {'CNX_Chem_18_05_AmmonDeriv_img.jpg', 'CNX_Chem_07_06_CHCl3_img.jpg', 'CNX_Chem_15_03_hydronium_img.jpg'}
summary = {
    'totalMediaOutsideFigures': len(outside),
    'totalUntranslatedRasterScaledDown': len(preds),
    'retired_in_predictions': sorted(p['src'] for p in preds if p['src'] in retired),
    'ties': [p for p in preds if p['height_exact_tie']],
    'flags': flags,
}
json.dump({'summary': summary, 'predictions': preds}, open(os.path.join(HERE, 'predictions.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
print(json.dumps(summary, indent=1))
print('DONE')
