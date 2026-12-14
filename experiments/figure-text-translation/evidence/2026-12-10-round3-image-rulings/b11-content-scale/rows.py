# Find the full-width dark rules that separate the rows of each B11 sheet, and print each row's span and label text area.
import sys
from PIL import Image
for path in sys.argv[1:]:
    im = Image.open(path).convert('L')
    w, h = im.size
    px = im.load()
    rules = []
    for y in range(h):
        dark = sum(1 for x in range(0, w, 4) if px[x, y] < 80)
        if dark > (w // 4) * 0.6:
            rules.append(y)
    # collapse consecutive ys
    spans = []
    for y in rules:
        if spans and y - spans[-1][1] <= 2: spans[-1][1] = y
        else: spans.append([y, y])
    print(path.split('/')[-1], im.size, 'rules at', [s[0] for s in spans])
