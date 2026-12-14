import sys, time, json
EXP = '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation'
sys.path.insert(0, EXP); sys.path.insert(0, EXP + '/pylibs')
from pathlib import Path
import masksupersample as M
for d in sys.argv[1:]:
    k = int(d.rsplit('k', 1)[1])
    t = time.time()
    try:
        r = M.apply_to_dir(Path(d), k)
        print(d, 'OK', json.dumps(r), '%.1fs' % (time.time() - t))
    except M.MaskSupersampleError as e:
        print(d, 'REFUSED', e.reason, '|', e.detail[:200], '%.1fs' % (time.time() - t))
