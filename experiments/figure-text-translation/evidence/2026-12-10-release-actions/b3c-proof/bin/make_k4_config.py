"""make_k4_config.py -- the effect proof's config: the SHIPPED figure-text.config.json, byte for byte, except that
its empty maskSupersample table holds both Electrolys copies at factor 4. Written to scratch only."""
import json
src = '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation/figure-text.config.json'
dst = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/electrolys-build/scratch/proof/effect/figure-text.config.k4.json'
raw = open(src, encoding='utf-8').read()
old = '"maskSupersample": {},'
assert raw.count(old) == 1
reason = 'SCRATCH PROOF ONLY: the effect measurement the B3c ruling will read; this entry is not a ruling'
entries = {b: {'factor': 4, 'reason': reason} for b in ('CNX_Chem_01_01_Electrolys', 'CNX_Chem_18_05_Electrolys')}
open(dst, 'w', encoding='utf-8').write(raw.replace(old, '"maskSupersample": ' + json.dumps(entries) + ','))
print(json.load(open(dst))['maskSupersample'])
