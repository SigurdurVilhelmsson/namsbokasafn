"""Knob arms for B3, on a scratch copy of CNX_Chem_01_01_Electrolys.
Each arm: copy the prepared dir, regenerate artwork.svg from artwork.pdf with `pdftocairo -svg <shipped flags + arm flags>`,
apply svgfix.collapse_blend_lerp exactly as strip-text.collapse_svg does, then run the R15 transform guard with the
same flags, the ring census, figweight.should_rasterise, and figure-compose.py from the committed sidecar.
Imports repo modules read-only (run with python3 -I -B). Writes only under the scratch dir.
usage: python3 -I -B arms.py <scratch-root> <arm-name> [pdftocairo flag ...]"""
import sys, os, json, shutil, subprocess, hashlib, importlib.util
EXP = '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation'
REPO = '/home/siggi/dev/repos/namsbokasafn-efni'
B = 'CNX_Chem_01_01_Electrolys'
root, arm, *extra = sys.argv[1:]
os.environ['TMPDIR'] = os.path.join(root, 'tmp')
os.environ['FIGTEXT_PYLIBS'] = os.path.join(EXP, 'pylibs')
os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
import tempfile; tempfile.tempdir = os.environ['TMPDIR']
sys.path.insert(0, EXP); sys.path.insert(0, os.path.join(EXP, 'pylibs'))
import svgfix, figweight
spec = importlib.util.spec_from_file_location('figure_prepare', os.path.join(EXP, 'figure-prepare.py'))
fp = importlib.util.module_from_spec(spec); spec.loader.exec_module(fp)

prep = os.path.join(root, 'arms', 'prep')
out = os.path.join(root, 'arms', arm)
if os.path.exists(out): shutil.rmtree(out)
shutil.copytree(prep, out)
for f in ('translated.svg', 'translated.png', 'compose.json', 'compose-report.json', 'svgfix.json'):
    p = os.path.join(out, f)
    if os.path.exists(p): os.unlink(p)
flags = tuple(svgfix.PDFTOCAIRO_SVG_FLAGS) + tuple(extra)
k_scale = float(os.environ.get('B3_SCALE_PDF', '0') or 0)
if k_scale:
    # Scratch-only arm: pre-scale artwork.pdf (content wrapped in `k 0 0 k 0 0 cm`, every page box x k).
    import pikepdf
    _p = os.path.join(out, 'artwork.pdf'); _pdf = pikepdf.open(_p, allow_overwriting_input=True); _pg = _pdf.pages[0]
    _pg.contents_coalesce()
    _pg.contents_add(pikepdf.Stream(_pdf, b'q %g 0 0 %g 0 0 cm\n' % (k_scale, k_scale)), prepend=True)
    _pg.contents_add(pikepdf.Stream(_pdf, b'\nQ\n'))
    for _b in ('/MediaBox', '/CropBox', '/TrimBox', '/BleedBox', '/ArtBox'):
        if _b in _pg.obj: _pg.obj[_b] = pikepdf.Array([float(x) * k_scale for x in _pg.obj[_b]])
    _pdf.save(_p); _pdf.close()
art_pdf, art_svg = os.path.join(out, 'artwork.pdf'), os.path.join(out, 'artwork.svg')
os.unlink(art_svg)
argv = svgfix.pdftocairo_svg_argv(art_pdf, art_svg, flags)
r = subprocess.run(argv, capture_output=True, text=True)
rec = {'arm': arm, 'argv': argv[:-2], 'pdftocairo_exit': r.returncode, 'pdftocairo_stderr': r.stderr.strip()[-300:]}
if r.returncode != 0 or not os.path.exists(art_svg):
    print(json.dumps(rec)); sys.exit(1)
data = open(art_svg, 'rb').read()
rec['raw_svg_bytes'] = len(data); rec['raw_svg_sha'] = hashlib.sha256(data).hexdigest()[:16]
try:
    fixed, report = svgfix.collapse_blend_lerp(data)
except (ValueError, SyntaxError) as exc:
    fixed, report = data, {'error': f'{type(exc).__name__}: {exc}'}
if fixed is not data and fixed != data:
    open(art_svg, 'wb').write(fixed)
open(os.path.join(out, 'svgfix.json'), 'w').write(json.dumps(report, indent=1))
rec['svgfix'] = report
art = open(art_svg, 'rb').read()
rec['artwork_svg_bytes'] = len(art); rec['artwork_svg_sha'] = hashlib.sha256(art).hexdigest()[:16]
rec['guard'] = fp.artwork_transform_refusal(art_pdf, flags=flags) or 'PASS (None)'
rasterise, metrics, why = figweight.should_rasterise(art.decode('utf-8'))
rec['figweight'] = {'rasterise': rasterise, 'why': why, 'metrics': metrics}
env = dict(os.environ)
c = subprocess.run([sys.executable, '-B', os.path.join(EXP, 'figure-rings.py'), 'census', art_svg, '--json'],
                   capture_output=True, text=True, cwd=EXP, env=env, timeout=900)
try:
    cen = json.loads(c.stdout)[0]; rec['ring_census'] = {'candidates': [x['mask'] for x in (cen.get('candidates') or [])]}
except Exception as exc:
    rec['ring_census'] = {'error': f'{exc}: {c.stderr[-300:]}'}
k = subprocess.run([sys.executable, '-B', os.path.join(EXP, 'figure-compose.py'), '--out', out, '--translations',
                    os.path.join(REPO, 'books/efnafraedi-2e/figure-text', B + '.is.json')],
                   capture_output=True, text=True, cwd=EXP, env=env, timeout=900)
rec['compose_exit'] = k.returncode
try:
    cj = json.load(open(os.path.join(out, 'compose.json')))
    rec['compose_json'] = ('ERROR ' + cj['error']) if 'error' in cj else {kk: len(v) for kk, v in cj.items() if isinstance(v, list)}
except Exception as exc:
    rec['compose_json'] = f'unreadable: {exc}'
ts = os.path.join(out, 'translated.svg')
if os.path.exists(ts):
    t = open(ts, 'rb').read(); rec['translated_bytes'] = len(t); rec['translated_sha'] = hashlib.sha256(t).hexdigest()[:16]
    rec['compose_stdout_tail'] = [l for l in k.stdout.splitlines() if 'wrote out/' in l]
json.dump(rec, open(os.path.join(out, 'arm.json'), 'w'), indent=1)
print(json.dumps({kk: rec[kk] for kk in rec if kk not in ('svgfix',)}, indent=None)[:1500])
