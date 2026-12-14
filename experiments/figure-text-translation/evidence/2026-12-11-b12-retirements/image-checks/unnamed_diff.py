# Which published images no page names, compared between two image-refs.json outputs (new, then old).
# Written on 2026-12-12 to save an inline check of 2026-12-11 as a file, with the same logic; the 2026-12-11
# output was not kept. Given an efni checkout and the two commits, it also counts the unnamed translated copies
# that have a file of the same name in books/efnafraedi-2e/media/ at that commit (git ls-tree; no worktree).
# Usage: python3 -I unnamed_diff.py image-refs.json image-refs-2bcf7ac54.json [<efni checkout> <new> <old>]
import json, subprocess, sys
new, old = (json.load(open(p, encoding='utf-8')) for p in sys.argv[1:3])
n, o = set(new['unnamed_images']), set(old['unnamed_images'])
print('newly unnamed:', sorted(n - o)); print('newly named:', sorted(o - n))
def is_tr(x): return x.rsplit('/', 1)[-1].rsplit('.', 1)[0].endswith('_IS')
print('unnamed translated copies now:', sum(map(is_tr, n)), '| at 2bcf7ac54:', sum(map(is_tr, o)))
if len(sys.argv) == 6:
    repo, cn, co = sys.argv[3:6]
    def media(c):
        out = subprocess.run(['git', '-C', repo, 'ls-tree', '--name-only', c, 'books/efnafraedi-2e/media/'],
                             capture_output=True, text=True, check=True).stdout
        return {p.rsplit('/', 1)[-1] for p in out.splitlines()}
    for label, s, c in (('now', n, cn), ('at 2bcf7ac54', o, co)):
        m = media(c); tr = [x for x in s if is_tr(x)]
        print(f'unnamed translated copies {label} with a media/ file of that name at {c}:',
              sum(x.rsplit('/', 1)[-1] in m for x in tr), 'of', len(tr), f'(media/ holds {len(m)} files)')
    # Control: the published translated copies that pages DO name (all published _IS files at the new commit,
    # minus the unnamed) should have a media/ file of that name; a 0 here would mean the test matches nothing.
    pub = 'books/efnafraedi-2e/05-publication/mt-preview/'
    out = subprocess.run(['git', '-C', repo, 'ls-tree', '-r', '--name-only', cn, pub + 'chapters/'],
                         capture_output=True, text=True, check=True).stdout
    named = [x[len(pub):] for x in out.splitlines() if '/images/media/' in x and is_tr(x) and x[len(pub):] not in n]
    m = media(cn)
    print(f'control: named translated copies with a media/ file of that name at {cn}:',
          sum(x.rsplit('/', 1)[-1] in m for x in named), 'of', len(named))
