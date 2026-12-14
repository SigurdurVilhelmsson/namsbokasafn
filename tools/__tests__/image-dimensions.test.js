import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  svgDimensions,
  imageDimensions,
  setImageMediaDirs,
  setTranslatedImageOriginals,
  imageSizeAttrs,
  inlineMediaSizeAttrs,
} from '../lib/image-dimensions.js';

/**
 * H1 (register §C201): `<img width/height>` must be the size the image already
 * displays at, in CSS px, or absent. A wrong number resizes a figure (§C162).
 * Measured 2026-11-05 against Chromium over chemistry's 1,141 published files:
 * 1,137 exact, 4 within 0.5 px (rounding of a fractional pt size).
 */

const svg = (attrs) =>
  `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><g/></svg>`;

function png(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

function gif(w, h) {
  const b = Buffer.alloc(13);
  b.write('GIF89a', 0, 'latin1');
  b.writeUInt16LE(w, 6);
  b.writeUInt16LE(h, 8);
  return b;
}

/** A non-EXIF APP1 segment: XMP, which Photoshop writes after the EXIF one. */
function xmpApp1() {
  const body = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>', 'latin1');
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/**
 * A minimal JPEG: SOI, an optional EXIF APP1 carrying `orientation`, SOF0.
 * `xmp: 'before' | 'after'` adds an XMP APP1 before or after the EXIF one.
 */
function jpeg(w, h, orientation, { xmp } = {}) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (xmp === 'before') parts.push(xmpApp1());
  if (orientation) {
    const tiff = Buffer.alloc(8 + 2 + 12 + 4);
    tiff.write('II', 0, 'latin1');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(0x0112, 10);
    tiff.writeUInt16LE(3, 12);
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt16LE(orientation, 18);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    parts.push(head, body);
  }
  if (xmp === 'after') parts.push(xmpApp1());
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
  sof.writeUInt16BE(h, 5);
  sof.writeUInt16BE(w, 7);
  parts.push(sof, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

describe('H1 — SVG sizes, as a browser converts them', () => {
  it('converts pt to CSS px (117pt → 156)', () => {
    expect(svgDimensions(svg('width="117pt" height="90pt"'))).toEqual({ width: 156, height: 120 });
  });

  it('takes px and unitless lengths as they are', () => {
    expect(svgDimensions(svg('width="300px" height="150"'))).toEqual({ width: 300, height: 150 });
  });

  it('gives nothing for a relative or missing size, even with a viewBox', () => {
    expect(svgDimensions(svg('width="100%" height="50%"'))).toBeNull();
    expect(svgDimensions(svg('viewBox="0 0 400 200"'))).toBeNull();
    expect(svgDimensions(svg('width="10em" height="5em"'))).toBeNull();
    expect(svgDimensions(svg('width="200"'))).toBeNull();
  });

  it('reads the root open tag past a bare > inside an attribute value', () => {
    expect(svgDimensions(svg('aria-label="a > b" width="72pt" height="36pt"'))).toEqual({
      width: 96,
      height: 48,
    });
  });
});

describe('H1 — raster sizes and the missing file', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'imgdim-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads a PNG', () => {
    writeFileSync(join(dir, 'a.png'), png(640, 480));
    expect(imageDimensions(join(dir, 'a.png'))).toEqual({ width: 640, height: 480 });
  });

  it('reads a JPEG, and swaps a quarter-turned one as a browser shows it', () => {
    writeFileSync(join(dir, 'a.jpg'), jpeg(200, 100));
    writeFileSync(join(dir, 'b.jpg'), jpeg(200, 100, 6));
    writeFileSync(join(dir, 'c.jpg'), jpeg(200, 100, 3));
    expect(imageDimensions(join(dir, 'a.jpg'))).toEqual({ width: 200, height: 100 });
    expect(imageDimensions(join(dir, 'b.jpg'))).toEqual({ width: 100, height: 200 });
    expect(imageDimensions(join(dir, 'c.jpg'))).toEqual({ width: 200, height: 100 });
  });

  it('keeps the EXIF orientation when a non-EXIF APP1 (XMP) follows it', () => {
    // The usual export layout: 2,807 of chemistry's 2,836 EXIF-bearing JPEGs
    // put XMP after EXIF (measured 2026-11-07; none is rotated today).
    writeFileSync(join(dir, 'd.jpg'), jpeg(200, 100, 6, { xmp: 'after' }));
    writeFileSync(join(dir, 'e.jpg'), jpeg(200, 100, 6, { xmp: 'before' }));
    writeFileSync(join(dir, 'f.jpg'), jpeg(200, 100, 0, { xmp: 'after' }));
    expect(imageDimensions(join(dir, 'd.jpg'))).toEqual({ width: 100, height: 200 });
    // Controls: XMP first, and XMP with no EXIF at all.
    expect(imageDimensions(join(dir, 'e.jpg'))).toEqual({ width: 100, height: 200 });
    expect(imageDimensions(join(dir, 'f.jpg'))).toEqual({ width: 200, height: 100 });
  });

  it('gives nothing for a missing or unreadable file', () => {
    expect(imageDimensions(join(dir, 'none.png'))).toBeNull();
    writeFileSync(join(dir, 'junk.jpg'), Buffer.from('not an image'));
    expect(imageDimensions(join(dir, 'junk.jpg'))).toBeNull();
  });
});

describe('H1 — imageSizeAttrs looks the file up the way the render copies it', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'imgattrs-'));
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'book'));
  });
  afterEach(() => {
    setImageMediaDirs([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('is empty until the media dirs are set', () => {
    writeFileSync(join(dir, 'src', 'a.png'), png(10, 20));
    setImageMediaDirs([]);
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/a.png')).toBe('');
  });

  it('uses the basename of the published src, and the first dir that has it', () => {
    writeFileSync(join(dir, 'src', 'a.png'), png(10, 20));
    writeFileSync(join(dir, 'book', 'a.png'), png(99, 99));
    writeFileSync(join(dir, 'book', 'b_IS.svg'), svg('width="117pt" height="90pt"'));
    setImageMediaDirs([join(dir, 'src'), join(dir, 'book')]);
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/a.png')).toBe(
      ' width="10" height="20"'
    );
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/b_IS.svg')).toBe(
      ' width="156" height="120"'
    );
  });

  it('is empty for an image the dirs do not hold', () => {
    setImageMediaDirs([join(dir, 'src')]);
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/gone.svg')).toBe('');
  });

  it('never reads outside the media dirs, even through an encoded slash', () => {
    mkdirSync(join(dir, 'secret'));
    writeFileSync(join(dir, 'secret', 'outside.png'), png(7, 9));
    writeFileSync(join(dir, 'src', 'inside.png'), png(10, 20));
    setImageMediaDirs([join(dir, 'src')]);
    // `%2F` survives the split on '/' and decodes to a real '/'.
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/..%2Fsecret%2Foutside.png')).toBe(
      ''
    );
    // Controls: a raw ../ keeps only the basename, and an encoded name inside the dir resolves.
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/../secret/outside.png')).toBe('');
    expect(imageSizeAttrs('/content/x/chapters/01/images/media/inside%2Epng')).toBe(
      ' width="10" height="20"'
    );
  });
});

describe('B1b — inlineMediaSizeAttrs: a translated copy outside a figure takes OpenStax’s width', () => {
  // The copy b_IS.svg is 234 x 90 pt (312 x 120 px); its original b.png is 650 x 250 px.
  const SRC = '/content/x/chapters/01/images/media/b_IS.svg';
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'imgattrs-b1b-'));
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'book'));
    writeFileSync(join(dir, 'src', 'b.png'), png(650, 250));
    writeFileSync(join(dir, 'book', 'b_IS.svg'), svg('width="234pt" height="90pt"'));
    setImageMediaDirs([join(dir, 'src'), join(dir, 'book')]);
    setTranslatedImageOriginals((base) => (base === 'b_IS.svg' ? 'b' : undefined));
  });
  afterEach(() => {
    setTranslatedImageOriginals(null);
    setImageMediaDirs([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('scaled-down: 0.6 of the original’s width, at the copy’s aspect', () => {
    expect(inlineMediaSizeAttrs(SRC, 'scaled-down')).toBe(' width="390" height="150"');
  });

  it('two candidate originals in one dir are ambiguous: print size, no guess', () => {
    // A real size, so a first-candidate-wins rule would show (400 wide), not vanish at 1 px.
    writeFileSync(join(dir, 'src', 'b.jpg'), png(400, 200));
    expect(inlineMediaSizeAttrs(SRC, '')).toBe(' width="312" height="120"');
  });

  it('with no way to find originals, it is exactly imageSizeAttrs', () => {
    setTranslatedImageOriginals(null);
    expect(inlineMediaSizeAttrs(SRC, '')).toBe(imageSizeAttrs(SRC));
  });

  it('a translated copy whose original raster is missing keeps its print size', () => {
    setTranslatedImageOriginals((base) => (base === 'b_IS.svg' ? 'gone' : undefined));
    expect(inlineMediaSizeAttrs(SRC, 'scaled-down')).toBe(' width="312" height="120"');
  });

  it('an original whose name says raster and whose bytes are SVG has no pixel size: print size', () => {
    // 487.5pt x 187.5pt is 650 x 250 px, so reading it as pixels would give 390 x 150.
    writeFileSync(join(dir, 'src', 'b.png'), svg('width="487.5pt" height="187.5pt"'));
    expect(inlineMediaSizeAttrs(SRC, 'scaled-down')).toBe(' width="312" height="120"');
  });

  it('takes the height from the copy’s aspect where it differs from the original’s', () => {
    // b.png is 650 x 250 (2.6); w_IS.svg is 300pt x 150pt = 400 x 200 px (2.0): 390 x 195, not 390 x 150.
    writeFileSync(join(dir, 'book', 'w_IS.svg'), svg('width="300pt" height="150pt"'));
    setTranslatedImageOriginals((base) => (base === 'w_IS.svg' ? 'b' : undefined));
    expect(inlineMediaSizeAttrs('/m/w_IS.svg', 'scaled-down')).toBe(' width="390" height="195"');
  });

  // 20.1's LineStruct8 ([USER] 2026-12-12, "Page count that changes while reading"). 117 x 46 pt is
  // 156 x 61.33 px, so at 195 px the drawing is 76.67 px tall. Taken from the rounded 156 x 61 the
  // height came out as 76, a box shorter than the drawing: the text moved when the picture loaded.
  it('takes the height from the copy’s unrounded size, rounding once (195 x 77, not 76)', () => {
    writeFileSync(join(dir, 'src', 'r.png'), png(325, 128));
    writeFileSync(join(dir, 'book', 'r_IS.svg'), svg('width="117pt" height="46pt"'));
    setTranslatedImageOriginals((base) => (base === 'r_IS.svg' ? 'r' : undefined));
    expect(inlineMediaSizeAttrs('/m/r_IS.svg', 'scaled-down')).toBe(' width="195" height="77"');
  });

  // 20.4's amide1: 234 x 127.5 pt at 390 px is exactly 212.5 px. Dividing first gives 212.49999999999997,
  // which rounds down to a box half a pixel shorter than the drawing.
  it('rounds an exact half up when the division leaves it just under one (390 x 213, not 212)', () => {
    writeFileSync(join(dir, 'src', 't.png'), png(650, 354));
    writeFileSync(join(dir, 'book', 't_IS.svg'), svg('width="234pt" height="127.5pt"'));
    setTranslatedImageOriginals((base) => (base === 't_IS.svg' ? 't' : undefined));
    expect(inlineMediaSizeAttrs('/m/t_IS.svg', 'scaled-down')).toBe(' width="390" height="213"');
  });

  // 60 x 10 pt at 195 px is exactly 32.5 px. The error is there before any division: 10 pt is kept as
  // 13.333333333333334 px, so the product over the width gives 32.49999999999999.
  it('rounds an exact half up when the point size itself is not exact in px (195 x 33, not 32)', () => {
    writeFileSync(join(dir, 'src', 'h.png'), png(325, 54));
    writeFileSync(join(dir, 'book', 'h_IS.svg'), svg('width="60pt" height="10pt"'));
    setTranslatedImageOriginals((base) => (base === 'h_IS.svg' ? 'h' : undefined));
    expect(inlineMediaSizeAttrs('/m/h_IS.svg', 'scaled-down')).toBe(' width="195" height="33"');
  });
});

describe('B1c — inlineMediaSizeAttrs: an untranslated raster outside a figure takes OpenStax’s width too', () => {
  // [USER] ruled B1c on 2026-12-10 ("extend"): an image no mapping row names is its own
  // original, so OpenStax's rule applies to its own pixels. b.png is 650 x 250 px.
  const RASTER = '/content/x/chapters/01/images/media/b.png';
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'imgattrs-b1c-'));
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'book'));
    writeFileSync(join(dir, 'src', 'b.png'), png(650, 250));
    writeFileSync(join(dir, 'src', 'odd.png'), png(108, 77));
    writeFileSync(join(dir, 'src', 'turned.jpg'), jpeg(300, 500, 6));
    writeFileSync(join(dir, 'book', 'free.svg'), svg('width="234pt" height="90pt"'));
    setImageMediaDirs([join(dir, 'src'), join(dir, 'book')]);
    // A configured mapping in which no row names any of these files.
    setTranslatedImageOriginals(() => undefined);
  });
  afterEach(() => {
    setTranslatedImageOriginals(null);
    setImageMediaDirs([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('scaled-down: 0.6 of its own width, at its own aspect', () => {
    expect(inlineMediaSizeAttrs(RASTER, 'scaled-down')).toBe(' width="390" height="150"');
  });

  it('no class: exactly imageSizeAttrs (OpenStax draws it at its natural width already)', () => {
    expect(inlineMediaSizeAttrs(RASTER, '')).toBe(imageSizeAttrs(RASTER));
  });

  it('scaled-down-30 keeps its own size (B7 rules it)', () => {
    expect(inlineMediaSizeAttrs(RASTER, 'scaled-down-30')).toBe(' width="650" height="250"');
  });

  it('a class nobody measured keeps its own size', () => {
    expect(inlineMediaSizeAttrs(RASTER, 'scaled-down extra')).toBe(' width="650" height="250"');
  });

  it('rounds the width to the nearest pixel and takes the height from its own aspect', () => {
    // 108 x 0.6 = 64.8 -> 65; 65 x 77 / 108 = 46.3 -> 46.
    expect(inlineMediaSizeAttrs('/m/odd.png', 'scaled-down')).toBe(' width="65" height="46"');
  });

  it('a quarter-turned JPEG scales the width a browser shows (500 x 300 -> 300 x 180)', () => {
    expect(inlineMediaSizeAttrs('/m/turned.jpg', 'scaled-down')).toBe(' width="300" height="180"');
  });

  it('an SVG no row names has a print size, not pixels: it keeps it', () => {
    expect(inlineMediaSizeAttrs('/m/free.svg', 'scaled-down')).toBe(' width="312" height="120"');
  });

  it('a translated RASTER copy whose original is missing is not its own original', () => {
    // A row names t_IS.png, so it is a copy; its original t is in no media dir.
    writeFileSync(join(dir, 'book', 't_IS.png'), png(500, 100));
    setTranslatedImageOriginals((base) => (base === 't_IS.png' ? 't' : undefined));
    expect(inlineMediaSizeAttrs('/m/t_IS.png', 'scaled-down')).toBe(' width="500" height="100"');
  });

  it('with no mapping configured, a raster is exactly imageSizeAttrs (no guess)', () => {
    setTranslatedImageOriginals(null);
    expect(inlineMediaSizeAttrs(RASTER, 'scaled-down')).toBe(imageSizeAttrs(RASTER));
  });

  it('a file whose name says raster and whose bytes are SVG has a print size: it keeps it', () => {
    // 234pt x 90pt is 312 x 120 px; read as pixels it would become 187 x 72.
    writeFileSync(join(dir, 'book', 'named.png'), svg('width="234pt" height="90pt"'));
    expect(inlineMediaSizeAttrs('/m/named.png', 'scaled-down')).toBe(' width="312" height="120"');
  });

  it('a raster whose name has no raster extension is still a raster: 0.6 of its width', () => {
    writeFileSync(join(dir, 'src', 'pic.jpe'), jpeg(650, 250));
    expect(inlineMediaSizeAttrs('/m/pic.jpe', 'scaled-down')).toBe(' width="390" height="150"');
  });

  it('an upper-case .JPG is a raster', () => {
    writeFileSync(join(dir, 'src', 'UP.JPG'), jpeg(650, 250));
    expect(inlineMediaSizeAttrs('/m/UP.JPG', 'scaled-down')).toBe(' width="390" height="150"');
  });

  it('a GIF is a raster', () => {
    writeFileSync(join(dir, 'src', 'g.gif'), gif(650, 250));
    expect(inlineMediaSizeAttrs('/m/g.gif', 'scaled-down')).toBe(' width="390" height="150"');
  });

  it('takes the height from its own aspect, not as 0.6 of its height (169 x 158 -> 101 x 94, not 95)', () => {
    writeFileSync(join(dir, 'src', 'h.png'), png(169, 158));
    expect(inlineMediaSizeAttrs('/m/h.png', 'scaled-down')).toBe(' width="101" height="94"');
  });
});
