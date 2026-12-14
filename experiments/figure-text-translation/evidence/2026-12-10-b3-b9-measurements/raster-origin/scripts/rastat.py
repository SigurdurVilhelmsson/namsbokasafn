"""Raster statistics of an artwork/composed SVG, split by origin class using the base arm's element sizes.
usage: python3 -I -B rastat.py <svg> [<svg> ...]"""
import sys, statistics
sys.path.insert(0, '/tmp/claude-1000/s/000000000001/scratchpad/iq')
from svg_raster import analyse
for p in sys.argv[1:]:
    d = analyse(p)
    ims = d['images']
    mask = [i for i in ims if i['ctx'] != 'body']; body = [i for i in ims if i['ctx'] == 'body']
    def st(xs):
        v = sorted(i['px_per_unit'] for i in xs if i['px_per_unit'])
        return (len(v), v[0] if v else None, statistics.median(v) if v else None, v[-1] if v else None)
    px_mask = sum(i['px'][0] * i['px'][1] for i in mask if i.get('px'))
    print(f"{p.split('/')[-3] if '/arms/' in p else p[-50:]:>12}  {d['width']} x {d['height']} vb={d['viewBox']}  uses={len(ims)}  "
          f"mask (n,min,med,max ppu)={st(mask)} mask-pixels={px_mask:,}  body={st(body)}")
