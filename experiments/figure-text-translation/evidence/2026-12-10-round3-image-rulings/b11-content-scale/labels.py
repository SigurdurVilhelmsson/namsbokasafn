"""labels.py <worktree> <content-scale.json> <material.json> <out.json>: for every B11 candidate (more than 25% off
OpenStax's content scale under B1b, or flagged by the framing check), what Icelandic its translated copy carries.
Sidecar copies: the blocks whose Icelandic differs from the English. Copies without a sidecar: every <text>
element's string (tspans joined), from the committed media/ copy, read with a parser."""
import json, os, re, sys
from xml.dom import minidom
W, csf, matf, outf = sys.argv[1:]
cs = {r['src']: r for r in json.load(open(csf))}
mat = {m['src']: m for m in json.load(open(matf))}
members = sorted({s for s, r in cs.items() if abs(r['r_b1b'] - 1) > 0.25} | set(mat))
ICE = re.compile('[áéíóúýþæðöÁÉÍÓÚÝÞÆÐÖ]')
out = []
for src in members:
    base = src[:-len('_IS.svg')]
    sc = f'{W}/books/efnafraedi-2e/figure-text/{base}.is.json'
    row = {'src': src, 'r_b1b': round(cs[src]['r_b1b'], 2), 'r_print': round(cs[src]['r_print'], 2),
           'inline': cs[src]['inline'], 'aspect': round(mat[src]['aspectRatio'], 2) if src in mat else None}
    if os.path.exists(sc):
        blocks = json.load(open(sc))['blocks']
        row['sidecar'] = True
        row['icelandic'] = {k: v for k, v in blocks.items() if v.strip() != k.strip()}
        row['same_as_english'] = [k for k, v in blocks.items() if v.strip() == k.strip()]
    else:
        doc = minidom.parse(f'{W}/books/efnafraedi-2e/media/{src}')
        texts = []
        for t in doc.getElementsByTagName('text'):
            s = ''.join(n.data for n in t.getElementsByTagName('*') + [t] for n in n.childNodes if n.nodeType == n.TEXT_NODE)
            texts.append(s.strip())
        row['sidecar'] = False
        row['texts'] = sorted(set(x for x in texts if x))
        row['icelandic_letters'] = sorted(set(x for x in row['texts'] if ICE.search(x)))
    out.append(row)
json.dump(out, open(outf, 'w'), indent=1, ensure_ascii=False)
for r in out:
    if r['sidecar']:
        tag = f"IS labels {len(r['icelandic'])}: {list(r['icelandic'].values())[:4]}" if r['icelandic'] else f"NO Icelandic (blocks same as English: {r['same_as_english'][:4]})"
    else:
        tag = f"no sidecar; texts {r['texts'][:8]}; Icelandic letters in {r['icelandic_letters'][:3]}"
    print(f"{r['src'][:42]:42s} r_b1b={r['r_b1b']:.2f} print={r['r_print']:.2f} {'span ' if r['inline'] else ''}aspect={r['aspect']} | {tag}"[:330])
