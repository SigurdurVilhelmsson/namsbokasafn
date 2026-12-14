"""Prototype a generated fixture: a page with a soft-masked fill that pdftocairo turns into a generated mask image.
usage: python3 -B proto_fixture.py <out-dir>"""
import os, re, subprocess, sys
EXP = '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation'
sys.path.insert(0, EXP)
sys.path.insert(0, os.path.join(EXP, 'pylibs'))
import pikepdf
import svgfix
N = pikepdf.Name
out = sys.argv[1]
os.makedirs(out, exist_ok=True)


def synth(dst, content, with_mask=True):
    pdf = pikepdf.new()
    page = pdf.add_blank_page(page_size=(200, 150))
    res = pikepdf.Dictionary()
    if with_mask:
        # the mask group: a white disc with a soft edge (two discs) on black, luminosity
        g = pdf.make_stream(b'0 g 0 0 200 150 re f\n1 g\n'
                            b'50 60 m 50 71.046 41.046 80 30 80 c 18.954 80 10 71.046 10 60 c '
                            b'10 48.954 18.954 40 30 40 c 41.046 40 50 48.954 50 60 c h f\n'
                            b'0.5 g 120 60 m 120 66 115.5 70 110 70 c 104.5 70 100 66 100 60 c '
                            b'100 54 104.5 50 110 50 c 115.5 50 120 54 120 60 c h f\n')
        g.Type, g.Subtype, g.BBox = N('/XObject'), N('/Form'), [0, 0, 200, 150]
        g.Group = pikepdf.Dictionary(S=N('/Transparency'), CS=N('/DeviceGray'))
        smask = pikepdf.Dictionary(Type=N('/Mask'), S=N('/Luminosity'), G=g)
        gs = pikepdf.Dictionary(Type=N('/ExtGState'), SMask=smask)
        res.ExtGState = pikepdf.Dictionary(GS1=gs)
    page.Resources = res
    page.Contents = pdf.make_stream(content)
    pdf.save(str(dst), deterministic_id=True)


CONTENT = (b'0 0 1 rg 0 0 200 150 re f\n'                      # a blue ground (no mask)
           b'q 8.3 38.6 44.2 43.1 re W n /GS1 gs 1 0 0 rg 0 0 200 150 re f Q\n'   # masked red under a clip
           b'q 98.7 48.2 23.5 23.9 re W n /GS1 gs 0 1 0 rg 0 0 200 150 re f Q\n')  # masked green under a clip
synth(os.path.join(out, 'mask.pdf'), CONTENT)
synth(os.path.join(out, 'plain.pdf'), b'0 0 1 rg 0 0 200 150 re f\n1 0 0 rg 20 20 50 50 re f\n', with_mask=False)
for name in ('mask', 'plain'):
    pdf = os.path.join(out, name + '.pdf')
    svg = os.path.join(out, name + '.svg')
    r = subprocess.run(svgfix.pdftocairo_svg_argv(pdf, svg), capture_output=True, text=True)
    print(name, 'exit', r.returncode, r.stderr[-200:])
    d = open(svg, 'rb').read()
    print('  bytes', len(d), 'masks', len(re.findall(rb'<mask\b', d)), 'images', len(re.findall(rb'<image\b', d)),
          'uses', len(re.findall(rb'<use\b', d)))
    for m in re.finditer(rb'<mask\b.*?</mask>', d, re.S):
        print('  ', m.group(0)[:300])
    for m in re.finditer(rb'<image\b[^>]*?(width="[^"]*" height="[^"]*")', d):
        print('   image', m.group(1))
