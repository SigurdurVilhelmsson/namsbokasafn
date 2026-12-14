"""summary.py -- every proof number, read from the artifacts the proofs wrote, into proof/SUMMARY.json."""
import hashlib, json
S = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/electrolys-build/scratch'
M = '/home/siggi/dev/repos/namsbokasafn-efni/books/efnafraedi-2e/media'
F = f'{S}/proof/effect-final'
J = lambda p: json.load(open(p))  # noqa: E731
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()[:16]  # noqa: E731
same = lambda a, b: open(a, 'rb').read() == open(b, 'rb').read()  # noqa: E731
out = {'inertness': {}, 'effect': {}}
for B in ('CNX_Chem_01_01_Electrolys', 'CNX_Chem_18_05_Electrolys', 'CNX_Chem_01_04_CylGold', 'CNX_Chem_04_05_combustion'):
    d = f'{S}/proof/inert-final2/{B}'
    out['inertness'][B] = {'translated': f'{d}/translated.svg', 'sha256_16': sha(f'{d}/translated.svg'),
                           'committed': f'{M}/{B}_IS.svg', 'committedSha256_16': sha(f'{M}/{B}_IS.svg'),
                           'byteIdentical': same(f'{d}/translated.svg', f'{M}/{B}_IS.svg'),
                           'prepareJsonHasMaskSupersample': 'maskSupersample' in J(f'{d}/prepare.json'),
                           'censusCandidates': len(J(f'{d}/census.json')[0].get('candidates') or [])}
fig = J(f'{F}/figweight.json')
rings = J(f'{S}/proof/effect/rings.json')['files']
for B, t in (('CNX_Chem_01_01_Electrolys', '01_01'), ('CNX_Chem_18_05_Electrolys', '18_05')):
    d = f'{F}/{B}'
    cj = J(f'{d}/compose.json')
    out['effect'][B] = {
        'sameBytesAsFirstEffectRun': {f: same(f'{d}/{f}', f'{S}/proof/effect/{B}/{f}') for f in ('artwork.svg', 'translated.svg')},
        'prepare.json maskSupersample': J(f'{d}/prepare.json').get('maskSupersample'),
        'compose.json': {'file': f'{d}/compose.json', 'hasErrorKey': 'error' in cj,
                         **{k: len(v) for k, v in cj.items() if isinstance(v, list)}},
        'censusCandidates': len(J(f'{d}/census.json')[0].get('candidates') or []),
        'ppi': J(f'{F}/ppi-{t}.json'),
        'identityTranslated': {k: v for k, v in J(f'{d}/identity.translated.json').items() if k != 'census'},
        'identityArtwork': {k: v for k, v in J(f'{d}/identity.artwork.json').items() if k != 'census'},
        'figweightAfter': fig[f'after-{t}'], 'figweightCommitted': fig[f'committed-{t}'],
        'gate': J(f'{S}/proof/effect/gate/{B}.gate.json'),
        'render': J(f'{S}/proof/render/side-by-side-{t}.json'),
        'boxExcursion': J(f'{F}/box-excursion-{t}.json'),
        'rings': {'committed': {k: v for k, v in rings[f'committed-{t}'].items() if k not in ('unplanted', 'planted')}
                  | {x: rings[f'committed-{t}']['unplanted'][x] for x in ('examinedByStock', 'stockCandidates', 'directScanHits', 'directScan5Hits', 'directScanHitsBySmallerSide')}
                  | {'planted:' + x: rings[f'committed-{t}']['planted'][x] for x in ('stockCandidates', 'stockRefused', 'directScanHits', 'directScan5Hits', 'directScan5')},
                  'after': {k: v for k, v in rings[f'effect-k4-{t}'].items() if k not in ('unplanted', 'planted')}
                  | {x: rings[f'effect-k4-{t}']['unplanted'][x] for x in ('examinedByStock', 'stockCandidates', 'directScanHits', 'directScan5Hits', 'directScanHitsBySmallerSide')}
                  | {'planted:' + x: rings[f'effect-k4-{t}']['planted'][x] for x in ('stockCandidates', 'stockRefused', 'directScanHits', 'directScan5Hits', 'directScan5')}},
    }
out['ringsCrosstab01_01'] = J(f'{F}/rings-crosstab-01_01.json')
json.dump(out, open(f'{S}/proof/SUMMARY.json', 'w'), indent=1)
print(json.dumps({'inertness': {k: v['byteIdentical'] for k, v in out['inertness'].items()},
                  'effect': {k: {'same': v['sameBytesAsFirstEffectRun'], 'grownMin': v['ppi']['grownMinPxPerPtAfter'],
                                 'ident': v['identityTranslated']['normalisedByteIdentical'],
                                 'compose': v['compose.json'], 'fig': v['figweightAfter']['reason'],
                                 'rings5': (v['rings']['after']['directScan5Hits'], v['rings']['after']['planted:directScan5Hits'])}
                             for k, v in out['effect'].items()}}, ensure_ascii=False))
print('# -> proof/SUMMARY.json')
