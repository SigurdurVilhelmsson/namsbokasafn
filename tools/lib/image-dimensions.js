/**
 * image-dimensions.js — the `width`/`height` a rendered content `<img>` carries
 * (vefur request H1, register §C201).
 *
 * An `<img>` with no size takes no space until it loads, so the reader's paged
 * mode cannot split a section into pages before every figure has downloaded.
 * The attributes let the browser reserve the box first.
 *
 * 🔴 THE VALUES ARE THE SIZE THE IMAGE ALREADY DISPLAYS AT, IN CSS PIXELS. An HTML
 * `width` attribute becomes the CSS `width`, so a wrong number resizes the
 * figure. §C162 ([USER] 2026-09-19: keep print size) stands, so:
 *  - an SVG's declared `width`/`height` is converted to CSS px the way a browser
 *    converts it (`pt` × 4/3, so 117pt → 156; `in` × 96; and so on);
 *  - an SVG with no absolute size (none, `%`, `em`, or only a `viewBox`) gets NO
 *    attributes: a browser sizes it from its container, and any number written
 *    here would change it;
 *  - a raster image gets its pixel size, swapped for a JPEG whose EXIF
 *    orientation turns it a quarter turn, because a browser shows it turned.
 * Anything unreadable gets no attributes, never a guess.
 *
 * 🔴 B1b ([USER] 2026-12-10, "OpenStax's width") SUPERSEDES §C162 FOR ONE CLASS OF IMAGE:
 * a TRANSLATED drawing OUTSIDE a figure (a standalone `<media>`, or one inside a paragraph
 * or a table cell). OpenStax draws those from the original raster: its pixel width, x0.6
 * under the CNXML class `scaled-down`, capped by the column (and the cap x0.6 too), so a
 * translated copy at print size drew at about half OpenStax's width. Measured on
 * openstax.org at 1280 and 390 px: 15 standalone rows, and all 26 `scaled-down` drawings
 * inside paragraphs (2026-12-10). `inlineMediaSizeAttrs` writes that width, with the
 * height from the translated SVG's own aspect; the reader's CSS (`max-width`) supplies the
 * column cap.
 *
 * 🔴 B1c ([USER] 2026-12-10, "extend") applies the same rule to an UNTRANSLATED raster outside a
 * figure. An image no image-mapping row names is its own original, so its own pixels stand in for
 * the original's: x0.6 under `scaled-down` (B1b's premise that an untranslated image already drew
 * at OpenStax's width held for the unclassed ones only; the scaled-down ones drew at 1/0.6 of it,
 * measured against openstax.org by media id on 2026-12-10). Nothing else changes:
 *  - a figure keeps its print size (B1 sizes figures by CSS, to the column);
 *  - `scaled-down-30` keeps its print size (OpenStax draws it at 0.3; B7 rules it);
 *  - an unclassed untranslated image keeps exactly its own size, which already is OpenStax's;
 *  - an SVG no row names has a print size, not pixels, and keeps it;
 *  - a class nobody measured, or a translated copy whose original raster cannot be found (or is
 *    ambiguous), keeps its print size: no guess.
 * Whether an image is a raster is read from its bytes (the same sniff that sizes it), never from
 * its name: a file whose name says raster and whose bytes are SVG has a print size, not pixels.
 * cnxml-render's CLI (its main()) installs the media dirs and the original lookup for every book
 * it renders, so B1c reaches every page the CLI writes, with or without an image-mapping.json, and
 * every writer of 05-publication runs the CLI. A caller with media dirs but no lookup (some unit
 * tests) keeps every image at its print size. A caller that installs neither writes no size
 * attributes at all, as before B1c: the editor's live preview (server/services/renderService.js)
 * and tools/render-oracle-check.js call renderCnxmlToHtml that way.
 */

import fs from 'node:fs';
import { safeJoin } from './safe-join.js';

/** CSS px per unit, as CSS Values 4 defines them. */
const PX_PER_UNIT = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};

/** @returns {number|null} the length in CSS px, or null if it has no absolute size. */
function svgLengthPx(value) {
  if (value == null) return null;
  const m = /^\s*([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(String(value));
  if (!m) return null;
  const unit = m[2].toLowerCase();
  if (!(unit in PX_PER_UNIT)) return null;
  const px = parseFloat(m[1]) * PX_PER_UNIT[unit];
  return px > 0 ? px : null;
}

/** Read one attribute's value out of an open tag, respecting quotes. */
function attrValue(openTag, name) {
  const re = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`);
  const m = re.exec(openTag);
  return m ? (m[2] ?? m[3]) : null;
}

/**
 * The root `<svg>` open tag, found by scanning with quotes respected (an
 * attribute value may hold a bare `>`; see CLAUDE.md on open-tag ends).
 */
function svgOpenTag(text) {
  const start = text.search(/<svg[\s>]/);
  if (start < 0) return null;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return text.slice(start, i + 1);
    }
  }
  return null;
}

/** The declared size in CSS px, unrounded: 117pt x 46pt is 156 x 61.33. */
function svgExactSize(text) {
  const tag = svgOpenTag(text);
  if (!tag) return null;
  const w = svgLengthPx(attrValue(tag, 'width'));
  const h = svgLengthPx(attrValue(tag, 'height'));
  return w == null || h == null ? null : { width: w, height: h };
}

/** @returns {{width:number,height:number}|null} */
export function svgDimensions(text) {
  const exact = svgExactSize(text);
  return exact && { width: Math.round(exact.width), height: Math.round(exact.height) };
}

function pngDimensions(buf) {
  if (buf.length < 24 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function gifDimensions(buf) {
  if (buf.length < 10) return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

/**
 * EXIF orientation (1–8) from a JPEG APP1 segment: 1 for an EXIF segment with
 * no usable tag, and null for an APP1 that is not EXIF (XMP, for one), so the
 * caller can ignore it.
 */
function exifOrientation(seg) {
  if (seg.length < 14 || seg.toString('latin1', 0, 6) !== 'Exif\0\0') return null;
  const t = seg.subarray(6);
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 1;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

function jpegDimensions(buf) {
  let i = 2;
  let orientation = 1;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    // Only an EXIF APP1 sets the orientation: an XMP APP1 usually follows the
    // EXIF one, and must not reset it.
    if (marker === 0xe1) {
      const o = exifOrientation(buf.subarray(i + 4, i + 2 + len));
      if (o !== null) orientation = o;
    }
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      return orientation >= 5 ? { width: height, height: width } : { width, height };
    }
    i += 2 + len;
  }
  return null;
}

/**
 * The displayed size of an image file, the same size unrounded, and the format its bytes say it is.
 * A height for another width is worked out from the UNROUNDED size, so it is rounded once. From the
 * rounded one, 20.1's LineStruct8 got a box a pixel shorter than its drawing, and the text below it
 * moved when the picture loaded.
 * @param {string} filePath
 * @returns {{width:number,height:number,exact:{width:number,height:number},kind:'png'|'jpeg'|'gif'|'svg'}|null}
 */
function sniffImage(filePath) {
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return null;
  }
  let dims = null;
  let exact = null;
  let kind = null;
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
    dims = pngDimensions(buf);
    kind = 'png';
  } else if (buf[0] === 0xff && buf[1] === 0xd8) {
    dims = jpegDimensions(buf);
    kind = 'jpeg';
  } else if (buf.toString('latin1', 0, 4) === 'GIF8') {
    dims = gifDimensions(buf);
    kind = 'gif';
  } else if (/\.svgz?$/i.test(filePath) || buf.toString('utf8', 0, 512).includes('<svg')) {
    const text = buf.toString('utf8');
    dims = svgDimensions(text);
    exact = svgExactSize(text);
    kind = 'svg';
  }
  if (!dims || !(dims.width > 0) || !(dims.height > 0)) return null;
  return { width: dims.width, height: dims.height, exact: exact ?? dims, kind };
}

/**
 * @param {string} filePath
 * @returns {{width:number,height:number}|null} the displayed size in CSS px, or
 *   null when there is none to state (see the header).
 */
export function imageDimensions(filePath) {
  const d = sniffImage(filePath);
  return d ? { width: d.width, height: d.height } : null;
}

// The media directories, in the renderer's precedence (01-source/media first,
// then the book's media/: the order copyChapterImages copies from, so the size
// is read from the file that is published). Set by cnxml-render per book.
let MEDIA_DIRS = [];
const CACHE = new Map();
const ORIGINAL_CACHE = new Map();
/** (published basename) => the English original's basename, without extension; see below. */
let ORIGINAL_OF = null;

/** @param {string[]} dirs */
export function setImageMediaDirs(dirs) {
  MEDIA_DIRS = [...dirs];
  CACHE.clear();
  ORIGINAL_CACHE.clear();
}

/**
 * B1b: how to find a translated copy's original. cnxml-render passes the inverse of
 * cnxml-inject's swap (books/<slug>/media/image-mapping.json, outputName → originalImage),
 * read lazily so a book's mapping is read once and only when needed.
 * @param {((basename: string) => string|undefined)|null} fn
 */
export function setTranslatedImageOriginals(fn) {
  ORIGINAL_OF = typeof fn === 'function' ? fn : null;
  ORIGINAL_CACHE.clear();
}

/** The decoded basename of a published src, or null. */
function srcBasename(src) {
  let base;
  try {
    base = decodeURIComponent(String(src).split(/[?#]/)[0].split('/').pop());
  } catch {
    return null;
  }
  return !base || base === '.' || base === '..' ? null : base;
}

/** The displayed size and format of the published file `base`, looked up in the media dirs; cached. */
function publishedDimensions(base) {
  if (CACHE.has(base)) return CACHE.get(base);
  let dims = null;
  for (const dir of MEDIA_DIRS) {
    // The name is decoded after the split on '/', so an encoded slash (%2F)
    // can carry a path: keep the lookup inside the dir, as copyChapterImages does.
    const file = safeJoin(dir, base);
    if (!file || !fs.existsSync(file)) continue;
    dims = sniffImage(file);
    break;
  }
  CACHE.set(base, dims);
  return dims;
}

/**
 * ` width="W" height="H"` for a published image src (any path; its basename is
 * looked up in the media dirs), or '' when the size is unknown or unstateable.
 * @param {string} src
 */
export function imageSizeAttrs(src) {
  if (!src || MEDIA_DIRS.length === 0) return '';
  const base = srcBasename(src);
  const d = base && publishedDimensions(base);
  return d ? ` width="${d.width}" height="${d.height}"` : '';
}

/** The extensions an original OpenStax picture may carry. */
const RASTER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif'];

/**
 * The pixel size of the original picture `name` (a basename without extension): the
 * first media dir holding it decides, and two candidates there (`.jpg` and `.png`, say)
 * are ambiguous, so they give null rather than a guess. A candidate whose bytes are not
 * a raster has no pixel size, so it gives null too.
 */
function originalRasterDimensions(name) {
  if (ORIGINAL_CACHE.has(name)) return ORIGINAL_CACHE.get(name);
  let dims = null;
  for (const dir of MEDIA_DIRS) {
    const found = RASTER_EXTENSIONS.map((ext) => safeJoin(dir, name + ext)).filter(
      (f) => f && fs.existsSync(f)
    );
    if (found.length === 0) continue;
    if (found.length === 1) {
      const d = sniffImage(found[0]);
      if (d && d.kind !== 'svg') dims = { width: d.width, height: d.height };
    }
    break;
  }
  ORIGINAL_CACHE.set(name, dims);
  return dims;
}

/**
 * B1b: the factor OpenStax draws a media outside a figure at, by its CNXML class, or
 * null for a class this rule does not cover (`scaled-down-30` is B7's; any other class
 * was never measured).
 * @param {string|null|undefined} mediaClass
 * @returns {number|null}
 */
export function openstaxInlineFactor(mediaClass) {
  const cls = String(mediaClass ?? '').trim();
  if (cls === '') return 1;
  if (cls === 'scaled-down') return 0.6;
  return null;
}

/**
 * The size attributes for an image in a `<media>` OUTSIDE a figure (see the header,
 * B1b and B1c): OpenStax's width, the original's pixel width times
 * `openstaxInlineFactor(mediaClass)`, and the height that keeps the published image's
 * own aspect. The original is found for a translated copy (B1b), and is the image
 * itself for a raster no mapping row names (B1c; with factor 1 that is exactly its own
 * size, so it is left as it is). Every other image gets exactly `imageSizeAttrs(src)`.
 * @param {string} src - the published src
 * @param {string|null|undefined} mediaClass - the CNXML `<media class>`
 */
export function inlineMediaSizeAttrs(src, mediaClass) {
  const printSize = imageSizeAttrs(src);
  const factor = openstaxInlineFactor(mediaClass);
  if (!printSize || factor == null || !ORIGINAL_OF) return printSize;
  const base = srcBasename(src);
  const copy = publishedDimensions(base);
  const original = ORIGINAL_OF(base);
  let raster = null;
  if (original) raster = originalRasterDimensions(original);
  else if (factor !== 1 && copy.kind !== 'svg') raster = copy;
  if (!raster) return printSize;
  const width = Math.round(raster.width * factor);
  // A size in pt is not exact in px (10 pt is 13.333333333333334), so an exact half can come out just
  // under one. Cut to six decimals first, it is a half again and rounds up.
  const height = Math.round(Number(((width * copy.exact.height) / copy.exact.width).toFixed(6)));
  return width > 0 && height > 0 ? ` width="${width}" height="${height}"` : printSize;
}
