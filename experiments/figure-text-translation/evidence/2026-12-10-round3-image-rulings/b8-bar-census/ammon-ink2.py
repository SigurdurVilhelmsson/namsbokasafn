# AmmonDeriv on the B11 sheet (1:1 px). Inside each column's box, mark x as inked if any pixel in it is darker than 160,
# split the inked xs into runs separated by gaps of 15+ px, and report the runs. In our copies the first run is the bar.
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('L'); px = im.load(); W, H = im.size
for name, x0, w in (('OpenStax', 18, 337), ('B1b', 760, 337), ('print', 1500, 432)):
    xs = [x for x in range(x0 + 3, x0 + w - 2) if any(px[x, y] < 160 for y in range(47, H - 10))]
    runs = []
    for x in xs:
        if runs and x - runs[-1][1] < 15: runs[-1][1] = x
        else: runs.append([x, x])
    print(name, 'box', x0, x0 + w, 'runs', runs)
