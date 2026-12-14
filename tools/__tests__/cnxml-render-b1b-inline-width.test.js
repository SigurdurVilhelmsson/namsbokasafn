import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { renderCnxmlToHtml, _loadBookConfigForTest, _setBooksDirForTest } from '../cnxml-render.js';
import { openstaxInlineFactor } from '../lib/image-dimensions.js';

/**
 * B1b ([USER] 2026-12-10, "OpenStax's width"): a translated drawing outside a figure carries the
 * size OpenStax draws its original at — the original raster's width, x0.6 for `scaled-down` —
 * where every other image keeps H1's rule (register §C201: the size it displays at today).
 *
 * The fixture: `draw` is a 650 x 250 raster in 01-source/media; its translated copy
 * `draw_IS.svg` declares its print size, 234 x 90 pt (312 x 120 CSS px), which is the shape a
 * composed figure has: about half the raster's width, the same aspect.
 */

beforeAll(() => {
  _loadBookConfigForTest('efnafraedi-2e');
});

const doc = (
  body
) => `<document xmlns="http://cnx.rice.edu/cnxml" xmlns:m="http://www.w3.org/1998/Math/MathML">
<title>Prófun</title>
<metadata xmlns:md="http://cnx.rice.edu/mdml"><md:content-id>m00009</md:content-id><md:title>Prófun</md:title><md:uuid>00000000-0000-0000-0000-000000000009</md:uuid></metadata>
<content>
${body}
</content>
</document>`;

function png(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

const media = (id, cls, src) =>
  `<media id="${id}"${cls ? ` class="${cls}"` : ''} alt="a"><image mime-type="image/svg+xml" src="../../media/${src}"/></media>`;

/** The one <img> whose src ends in `file`, as rendered. */
function imgFor(html, file) {
  const all = html.match(/<img [^>]*>/g) || [];
  const hits = all.filter((t) => t.includes(`/${file}"`));
  if (hits.length !== 1) throw new Error(`expected one <img> for ${file}, found ${hits.length}`);
  return hits[0];
}

/** The <img> for `file`, asserting it sits inside the <p> with id `pid` (the inline path). */
function insideParagraph(html, pid, file) {
  const m = new RegExp(`<p id="${pid}">([\\s\\S]*?)</p>`).exec(html);
  if (!m) throw new Error(`no <p id="${pid}"> in the output`);
  const hits = (m[1].match(/<img [^>]*>/g) || []).filter((t) => t.includes(`/${file}"`));
  if (hits.length !== 1)
    throw new Error(`expected one <img> for ${file} inside <p id="${pid}">, found ${hits.length}`);
  return hits[0];
}

const render = (body) => renderCnxmlToHtml(doc(body), { moduleId: 'm00009', chapter: 1 }).html;

describe('B1b — a translated drawing outside a figure takes OpenStax’s width', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'b1b-inline-'));
    mkdirSync(join(dir, '01-source', 'media'), { recursive: true });
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, '01-source', 'media', 'draw.png'), png(650, 250));
    writeFileSync(join(dir, '01-source', 'media', 'plain.png'), png(400, 200));
    writeFileSync(
      join(dir, 'media', 'draw_IS.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="234pt" height="90pt"/>'
    );
    // A translated copy whose original raster is not in the book (the control for "no guess").
    writeFileSync(
      join(dir, 'media', 'lone_IS.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="234pt" height="90pt"/>'
    );
    writeFileSync(
      join(dir, 'media', 'image-mapping.json'),
      JSON.stringify([
        { originalImage: 'draw', outputName: 'draw_IS.svg', extension: '.svg' },
        { originalImage: 'lone', outputName: 'lone_IS.svg', extension: '.svg' },
      ])
    );
    _setBooksDirForTest(dir);
  });
  afterEach(() => {
    _setBooksDirForTest(null);
    rmSync(dir, { recursive: true, force: true });
  });

  it('no class: OpenStax draws the original at its own width', () => {
    expect(openstaxInlineFactor('')).toBe(1);
  });

  it('scaled-down: OpenStax draws the original at 0.6 of its width', () => {
    expect(openstaxInlineFactor('scaled-down')).toBe(0.6);
  });

  it('scaled-down-30 has no factor here (B7 rules it)', () => {
    expect(openstaxInlineFactor('scaled-down-30')).toBeNull();
  });

  it('a drawing between paragraphs draws at the raster’s width, the SVG’s aspect', () => {
    expect(imgFor(render(media('m1', '', 'draw_IS.svg')), 'draw_IS.svg')).toContain(
      ' width="650" height="250"'
    );
  });

  it('a scaled-down drawing between paragraphs: 0.6 of the raster’s width', () => {
    expect(imgFor(render(media('m1', 'scaled-down', 'draw_IS.svg')), 'draw_IS.svg')).toContain(
      ' width="390" height="150"'
    );
  });

  // A <para> in an example or an exercise keeps its <media> (only list, equation, figure and
  // table are hoisted there), so the image goes through the inline path in cnxml-elements.js;
  // a body <para> hoists it to a standalone media instead. The fixtures below take the shape of
  // chemistry's m68744 (a titled example para) and of its exercises, and each asserts that the
  // image really stayed inside its paragraph.
  it('a scaled-down drawing inside an example paragraph: 0.6 of the raster’s width', () => {
    const html = render(
      `<example id="e1"><para id="p1"><title>Dæmi</title>${media('m1', 'scaled-down', 'draw_IS.svg')}</para></example>`
    );
    expect(insideParagraph(html, 'p1', 'draw_IS.svg')).toContain(' width="390" height="150"');
  });

  it('a drawing inside an exercise paragraph draws at the raster’s width', () => {
    const html = render(
      `<exercise id="x1"><problem id="pr1"><para id="p1">(a)<newline/>${media('m1', '', 'draw_IS.svg')}</para></problem></exercise>`
    );
    expect(insideParagraph(html, 'p1', 'draw_IS.svg')).toContain(' width="650" height="250"');
  });

  it('a drawing in a table cell draws at the raster’s width', () => {
    const html = render(
      `<table id="t1" summary="s"><tgroup cols="1"><tbody><row><entry>${media('m1', '', 'draw_IS.svg')}</entry></row></tbody></tgroup></table>`
    );
    expect(imgFor(html, 'draw_IS.svg')).toContain(' width="650" height="250"');
  });

  it('B7: a scaled-down-30 drawing keeps its print size', () => {
    expect(imgFor(render(media('m1', 'scaled-down-30', 'draw_IS.svg')), 'draw_IS.svg')).toContain(
      ' width="312" height="120"'
    );
  });

  it('B7: a scaled-down-30 drawing inside an exercise paragraph keeps its print size', () => {
    const html = render(
      `<exercise id="x1"><problem id="pr1"><para id="p1">(a)<newline/>${media('m1', 'scaled-down-30', 'draw_IS.svg')}</para></problem></exercise>`
    );
    expect(insideParagraph(html, 'p1', 'draw_IS.svg')).toContain(' width="312" height="120"');
  });

  it('a translated figure keeps its print size (B1’s CSS sizes figures)', () => {
    const html = render(`<figure id="f1">${media('m1', '', 'draw_IS.svg')}</figure>`);
    expect(imgFor(html, 'draw_IS.svg')).toContain(' width="312" height="120"');
  });

  it('control: a translated drawing whose original raster is absent keeps its print size', () => {
    expect(imgFor(render(media('m1', '', 'lone_IS.svg')), 'lone_IS.svg')).toContain(
      ' width="312" height="120"'
    );
  });

  it('control: a class it was not measured for keeps the print size', () => {
    expect(
      imgFor(render(media('m1', 'scaled-down extra', 'draw_IS.svg')), 'draw_IS.svg')
    ).toContain(' width="312" height="120"');
  });
});

describe('B1c — an untranslated raster outside a figure takes OpenStax’s width too', () => {
  // [USER] ruled B1c on 2026-12-10 ("extend"). `plain.png` (400 x 200) is named by no mapping
  // row, so it is its own original: OpenStax draws it at its width, x0.6 under scaled-down.
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'b1c-inline-'));
    mkdirSync(join(dir, '01-source', 'media'), { recursive: true });
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, '01-source', 'media', 'plain.png'), png(400, 200));
    writeFileSync(join(dir, '01-source', 'media', 'draw.png'), png(650, 250));
    writeFileSync(
      join(dir, 'media', 'draw_IS.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="234pt" height="90pt"/>'
    );
    // An SVG no row names: it has a print size, not pixels.
    writeFileSync(
      join(dir, 'media', 'free.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="234pt" height="90pt"/>'
    );
    writeFileSync(
      join(dir, 'media', 'image-mapping.json'),
      JSON.stringify([{ originalImage: 'draw', outputName: 'draw_IS.svg', extension: '.svg' }])
    );
    _setBooksDirForTest(dir);
  });
  afterEach(() => {
    _setBooksDirForTest(null);
    rmSync(dir, { recursive: true, force: true });
  });

  const raster = (id, cls, src = 'plain.png') =>
    `<media id="${id}"${cls ? ` class="${cls}"` : ''} alt="a"><image mime-type="image/png" src="../../media/${src}"/></media>`;

  it('a scaled-down raster between paragraphs: 0.6 of its own width', () => {
    expect(imgFor(render(raster('m1', 'scaled-down')), 'plain.png')).toContain(
      ' width="240" height="120"'
    );
  });

  it('a scaled-down raster inside an example paragraph: 0.6 of its own width', () => {
    const html = render(
      `<example id="e1"><para id="p1"><title>Dæmi</title>${raster('m1', 'scaled-down')}</para></example>`
    );
    expect(insideParagraph(html, 'p1', 'plain.png')).toContain(' width="240" height="120"');
  });

  it('a scaled-down raster in a table cell: 0.6 of its own width', () => {
    const html = render(
      `<table id="t1" summary="s"><tgroup cols="1"><tbody><row><entry>${raster('m1', 'scaled-down')}</entry></row></tbody></tgroup></table>`
    );
    expect(imgFor(html, 'plain.png')).toContain(' width="240" height="120"');
  });

  it('an unclassed raster keeps exactly its own size', () => {
    expect(imgFor(render(raster('m1', '')), 'plain.png')).toContain(' width="400" height="200"');
  });

  it('B7: a scaled-down-30 raster inside an exercise paragraph keeps its own size', () => {
    const html = render(
      `<exercise id="x1"><problem id="pr1"><para id="p1">(a)<newline/>${raster('m1', 'scaled-down-30')}</para></problem></exercise>`
    );
    expect(insideParagraph(html, 'p1', 'plain.png')).toContain(' width="400" height="200"');
  });

  it('a scaled-down raster in a figure keeps its own size (B1’s CSS sizes figures)', () => {
    const html = render(`<figure id="f1">${raster('m1', 'scaled-down')}</figure>`);
    expect(imgFor(html, 'plain.png')).toContain(' width="400" height="200"');
  });

  it('control: a scaled-down SVG no row names keeps its print size', () => {
    const html = render(
      `<media id="m1" class="scaled-down" alt="a"><image mime-type="image/svg+xml" src="../../media/free.svg"/></media>`
    );
    expect(imgFor(html, 'free.svg')).toContain(' width="312" height="120"');
  });

  it('control: the translated copy beside it still takes its original’s width', () => {
    expect(imgFor(render(media('m1', 'scaled-down', 'draw_IS.svg')), 'draw_IS.svg')).toContain(
      ' width="390" height="150"'
    );
  });
});

describe('B1b — no media dirs, no size (goldens rendered from the real book stay unsized)', () => {
  it('a translated drawing outside a figure gets no attributes', () => {
    _setBooksDirForTest(null);
    const html = render(
      `<media id="m1" class="scaled-down" alt="a"><image mime-type="image/svg+xml" src="../../media/CNX_Chem_01_05_SigDigits5_img_IS.svg"/></media>`
    );
    expect(html).not.toMatch(/<img [^>]*width=/);
  });
});
