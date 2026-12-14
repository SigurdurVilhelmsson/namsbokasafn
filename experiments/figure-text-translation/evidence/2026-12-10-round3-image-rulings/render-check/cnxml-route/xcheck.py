"""Second, independent parse with defusedxml.ElementTree: recount media outside figures in
03-translated, and compare figure-membership per media id against 01-source."""
import json, os, sys, collections
import defusedxml.ElementTree as ET
BOOK = sys.argv[1]
def scan(tree_root, suffix='.cnxml'):
    res = {}
    for chdir in sorted(os.listdir(tree_root)):
        d = os.path.join(tree_root, chdir)
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if not fn.endswith(suffix):
                continue
            root = ET.parse(os.path.join(d, fn)).getroot()
            parent = {c: p for p in root.iter() for c in p}
            for el in root.iter():
                if el.tag.split('}')[-1] != 'media':
                    continue
                p, infig = parent.get(el), False
                while p is not None:
                    if p.tag.split('}')[-1] == 'figure':
                        infig = True; break
                    p = parent.get(p)
                imgs = [c for c in el if c.tag.split('}')[-1] == 'image']
                src = imgs[0].get('src') if imgs else None
                res[(chdir, fn[:-6], el.get('id'))] = (infig, el.get('class'), os.path.basename(src) if src else None)
    return res
tr = scan(os.path.join(BOOK, '03-translated', 'mt-preview'))
src = scan(os.path.join(BOOK, '01-source'))
out = {k: v for k, v in tr.items() if not v[0]}
print('translated media', len(tr), 'outside', len(out))
mapping = {r['outputName'] for r in json.load(open(os.path.join(BOOK, 'media', 'image-mapping.json')))}
sel = sorted(k for k, v in out.items() if v[2] not in mapping and v[2].lower().endswith(('.jpg','.jpeg','.png','.gif')) and (v[1] or '').strip() == 'scaled-down' and v[1] is not None)
print('rule-2', len(sel))
json.dump([list(k) for k in sel], open('xcheck-sel.json', 'w'))
# compare against 01-source by (chapter, module, id)
missing_in_src = [k for k in tr if k not in src]
missing_in_tr = [k for k in src if k not in tr]
fig_diff = [(k, src[k][0], tr[k][0]) for k in tr if k in src and src[k][0] != tr[k][0]]
cls_diff = [(k, src[k][1], tr[k][1]) for k in tr if k in src and src[k][1] != tr[k][1]]
print('source media', len(src), '| in translated not source', len(missing_in_src), '| in source not translated', len(missing_in_tr))
print('figure-membership differs', len(fig_diff), fig_diff[:5])
print('class differs', len(cls_diff), cls_diff[:5])
print('src basename differs (non-swap):', [(k, src[k][2], tr[k][2]) for k in tr if k in src and src[k][2] != tr[k][2] and tr[k][2] not in mapping][:10])
print('missing_in_tr sample', missing_in_tr[:10])
