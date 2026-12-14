"""make_controls.py <dir> <basename>...: positive controls for the re-font check, one directory per control,
each holding <b>.june.svg (a copy) and a <b>.refont.svg that MUST read as different:
  ctl-font/   the re-fonted copy with every embedded font's base64 data corrupted, so its faces fail and the
              browser falls back: probe.mjs must report moved characters;
  ctl-pixel/  the re-fonted copy plus one 6x6 user-unit rect filled #fefefe (one level off white) near the
              top-left corner, drawn LAST so no artwork covers it (VapPress1's artwork is one full-size JPEG
              <image>; a rect drawn first sits under it and the control reads 0): compare.py must report pixels
              changed outside the text ink."""
import os, re, sys, shutil
d, *names = sys.argv[1:]
for b in names:
    june = open(f'{d}/{b}.june.svg', encoding='utf-8').read()
    ref = open(f'{d}/{b}.refont.svg', encoding='utf-8').read()
    n = 0
    def corrupt(m):
        global n; n += 1
        data = m.group(2)
        return m.group(1) + data[:200] + 'A' * 64 + data[264:]
    bad = re.sub(r'(url\(\s*["\']?data:[^;,]+;base64,)([A-Za-z0-9+/=]{300,})', corrupt, ref)
    assert n > 0 and bad != ref, (b, n)
    os.makedirs(f'{d}/ctl-font', exist_ok=True)
    open(f'{d}/ctl-font/{b}.june.svg', 'w', encoding='utf-8').write(june)
    open(f'{d}/ctl-font/{b}.refont.svg', 'w', encoding='utf-8').write(bad)
    end = ref.rindex('</svg>')
    px = ref[:end] + '<rect x="8" y="8" width="6" height="6" fill="#fefefe"/>' + ref[end:]
    os.makedirs(f'{d}/ctl-pixel', exist_ok=True)
    open(f'{d}/ctl-pixel/{b}.june.svg', 'w', encoding='utf-8').write(june)
    open(f'{d}/ctl-pixel/{b}.refont.svg', 'w', encoding='utf-8').write(px)
    import xml.dom.minidom as M
    M.parseString(bad.encode()); M.parseString(px.encode())
    print(b, 'faces corrupted:', n, '| both controls parse')
