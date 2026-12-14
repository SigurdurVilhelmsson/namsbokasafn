# AmmonDeriv on the B11 sheet (1:1 px): ink extent of the structures in each column, with the dark bar's columns left out.
# Bar column = more than 80% of the box's rows are dark there. Ink = luminance < 160 (labels and bonds; the dashed box
# edge is mid-grey and excluded by also requiring the pixel not be part of a 1-px dashed rule: we skip the box's border rows/cols).
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('L'); px = im.load(); W, H = im.size
def col_box(x0, x1):
    # rows 45..H-10 hold the box; find dark pixels strictly inside the dashed border (2 px inset)
    ys = range(48, H - 12)
    bar = [x for x in range(x0 + 2, x1 - 2) if sum(1 for y in ys if px[x, y] < 60) > 0.8 * len(ys)]
    xs = [x for x in range(x0 + 2, x1 - 2) if x not in bar and any(px[x, y] < 160 for y in ys)]
    return (min(xs), max(xs), max(xs) - min(xs) + 1, (min(bar), max(bar)) if bar else None) if xs else None
for name, x0, w in (('OpenStax', 18, 337), ('B1b', 760, 337), ('print', 1500, 432)):
    print(name, col_box(x0, x0 + w + 1))
