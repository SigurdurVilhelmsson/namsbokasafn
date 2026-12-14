"""figweight_run.py <out.json> <label>=<svg> ...  -- figweight.should_rasterise on each composed SVG."""
import json, sys
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation')
import figweight  # noqa: E402
out = {}
for arg in sys.argv[2:]:
    label, path = arg.split('=', 1)
    r, m, why = figweight.should_rasterise(open(path, encoding='utf-8').read())
    out[label] = {'path': path, 'rasterise': r, 'metrics': m, 'reason': why}
    print(f'{label:18s} rasterise={r}  {m}  {why}')
json.dump(out, open(sys.argv[1], 'w'), indent=1)
