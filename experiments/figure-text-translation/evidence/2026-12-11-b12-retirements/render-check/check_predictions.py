# Compare blind predictions with the render, by value: for each predicted page, the exact old and new
# <img> open tags must be the tags at HEAD and in the working tree (byte for byte), the changed-page set must
# equal the predicted set, and every other byte of each page must be unchanged (text outside that one tag).
import json, subprocess, sys, re
J, W = sys.argv[1], sys.argv[2]
PUB = 'books/efnafraedi-2e/05-publication/mt-preview/'
rows = [json.loads(l) for l in open(J, encoding='utf-8') if l.strip()]
lab = {r['key']: r['label'] for r in rows if r.get('type') == 'started'}
changed = sorted(l[3:][len(PUB):] for l in subprocess.run(['git', '-C', W, 'status', '--porcelain'], capture_output=True, text=True).stdout.splitlines() if l[3:].startswith(PUB))
ok_all = True
for r in rows:
    if r.get('type') != 'result': continue
    name, v = lab[r['key']], r['result']
    pages = sorted(v['pages_changed']); res = {'pages_equal': pages == changed}
    for img in v['imgs']:
        p = img['page']
        old = subprocess.run(['git', '-C', W, 'show', 'HEAD:' + PUB + p], capture_output=True, text=True).stdout
        new = open(f'{W}/{PUB}{p}', encoding='utf-8').read()
        o, n = img['old_open_tag'], img['new_open_tag']
        a = old.count(o) == 1; b = new.count(n) == 1
        rest = a and b and old.replace(o, '\0') == new.replace(n, '\0')
        attrs = dict(re.findall(r'(\w+)="([^"]*)"', n)) == img['new_attributes']
        res[p.split('/')[-1][:12]] = dict(old_tag_at_HEAD=a, new_tag_in_tree=b, rest_of_page_identical=rest, attrs_match_tag=attrs)
        ok_all &= a and b and rest and attrs
    ok_all &= res['pages_equal']
    print(name, json.dumps(res))
print('ALL HOLD' if ok_all else 'SOMETHING DIFFERS', '| changed pages in tree:', changed)
