"""Independent check: for every glyph the source PDF draws, how much of its box lies inside the
active clip (bbox of each clip path under the CTM, page CropBox and Form BBox included)?
Read-only on the cache; writes OUT json. Sound for 'fully outside a clip bbox'; blind to
non-rectangular clips (bbox approximation), soft masks, opacity and covering objects."""
import json, os, sys
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation/pylibs')
import logging; logging.disable(logging.CRITICAL)
from pdfminer.pdfparser import PDFParser
from pdfminer.pdfdocument import PDFDocument
from pdfminer.pdfpage import PDFPage
from pdfminer.pdfinterp import PDFResourceManager, PDFPageInterpreter
from pdfminer.converter import PDFPageAggregator
from pdfminer.utils import mult_matrix

def tpt(m, x, y):
    a, b, c, d, e, f = m
    return (a * x + c * y + e, b * x + d * y + f)

def isect(c1, c2):
    if c1 is None: return c2
    if c2 is None: return c1
    return (max(c1[0], c2[0]), max(c1[1], c2[1]), min(c1[2], c2[2]), min(c1[3], c2[3]))

def bbox_pts(pts):
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))

class Dev(PDFPageAggregator):
    def __init__(self, rsrcmgr):
        super().__init__(rsrcmgr, laparams=None)
        self.recs = []; self.cur = None
    def render_char(self, matrix, font, fontsize, scaling, rise, cid, ncs, graphicstate):
        adv = super().render_char(matrix, font, fontsize, scaling, rise, cid, ncs, graphicstate)
        it = self.cur_item._objs[-1]
        seq, clip, render = self.cur
        self.recs.append((seq, it.get_text(), (it.x0, it.y0, it.x1, it.y1), clip, render))
        return adv

class Interp(PDFPageInterpreter):
    seq = 0
    def init_state(self, ctm):
        super().init_state(ctm)
        self.clip = getattr(self, 'inherit_clip', None); self.clipstack = []; self.pending = False
        self.next_form_clip = None
    def dup(self):
        i = self.__class__(self.rsrcmgr, self.device)
        i.inherit_clip = isect(self.clip, self.next_form_clip)
        return i
    def do_q(self):
        self.clipstack.append(self.clip); super().do_q()
    def do_Q(self):
        if self.clipstack: self.clip = self.clipstack.pop()
        super().do_Q()
    def do_W(self): self.pending = True
    def do_W_a(self): self.pending = True
    def _take_clip(self):
        if self.pending:
            pts = []
            for seg in self.curpath:
                v = seg[1:]
                pts += [tpt(self.ctm, v[k], v[k + 1]) for k in range(0, len(v) - 1, 2)]
            if pts: self.clip = isect(self.clip, bbox_pts(pts))
            self.pending = False
    def do_n(self): self._take_clip(); super().do_n()
    def do_S(self): self._take_clip(); super().do_S()
    def do_f(self): self._take_clip(); super().do_f()
    def do_F(self): self._take_clip(); super().do_f()
    def do_f_a(self): self._take_clip(); super().do_f_a()
    def do_B(self): self._take_clip(); super().do_B()
    def do_B_a(self): self._take_clip(); super().do_B_a()
    def do_Do(self, xobjid_arg):
        from pdfminer.psparser import literal_name
        from pdfminer.pdftypes import stream_value, list_value
        try:
            xobj = stream_value(self.xobjmap[literal_name(xobjid_arg)])
            if 'BBox' in xobj:
                bb = list_value(xobj['BBox']); m = list_value(xobj.get('Matrix', (1, 0, 0, 1, 0, 0)))
                fm = mult_matrix(tuple(m), self.ctm)
                self.next_form_clip = bbox_pts([tpt(fm, bb[0], bb[1]), tpt(fm, bb[2], bb[1]), tpt(fm, bb[0], bb[3]), tpt(fm, bb[2], bb[3])])
        except Exception:
            self.next_form_clip = None
        super().do_Do(xobjid_arg)
        self.next_form_clip = None
    def do_TJ(self, seq):
        Interp.seq += 1
        self.device.cur = (Interp.seq, self.clip, self.textstate.render)
        super().do_TJ(seq)

def frac_inside(b, c):
    if c is None: return 1.0
    area = max(1e-9, (b[2] - b[0]) * (b[3] - b[1]))
    w = max(0.0, min(b[2], c[2]) - max(b[0], c[0])); h = max(0.0, min(b[3], c[3]) - max(b[1], c[1]))
    return w * h / area

SPREP, OUT = sys.argv[1], sys.argv[2]
names = sorted(os.listdir(SPREP))
res = []; nglyph = 0
for b in names:
    pdf = os.path.join(SPREP, b, b + '.pdf')
    try:
        with open(pdf, 'rb') as fh:
            doc = PDFDocument(PDFParser(fh)); rm = PDFResourceManager(); dev = Dev(rm); it = Interp(rm, dev)
            page = next(PDFPage.create_pages(doc))
            x0, y0 = page.mediabox[0], page.mediabox[1]
            cb = page.cropbox
            it.inherit_clip = (cb[0] - x0, cb[1] - y0, cb[2] - x0, cb[3] - y0)
            it.process_page(page)
    except Exception as ex:
        res.append({'figure': b, 'error': str(ex)[:200]}); continue
    shows = {}
    for seq, t, bb, clip, render in dev.recs:
        nglyph += 1
        s = shows.setdefault(seq, {'text': '', 'glyphs': 0, 'out': 0, 'partial': 0, 'minfrac': 1.0, 'render': render, 'bbox': list(bb), 'clip': clip})
        f = frac_inside(bb, clip)
        s['text'] += t; s['glyphs'] += 1
        if t.strip():
            s['minfrac'] = min(s['minfrac'], f)
            if f <= 0.0: s['out'] += 1
            elif f < 0.999: s['partial'] += 1
        s['bbox'] = [min(s['bbox'][0], bb[0]), min(s['bbox'][1], bb[1]), max(s['bbox'][2], bb[2]), max(s['bbox'][3], bb[3])]
    flagged = [dict(v, seq=k) for k, v in shows.items() if v['out'] or v['partial'] or v['render'] in (3, 7)]
    res.append({'figure': b, 'shows': len(shows), 'flagged': flagged})
json.dump({'figures': res, 'glyphs': nglyph, 'done': True}, open(OUT, 'w'), default=float)
print('done', len(res), 'glyphs', nglyph, 'errors', sum(1 for r in res if 'error' in r))
