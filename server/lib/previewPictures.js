'use strict';

/**
 * Design three, IR-30: "Forskoðun" shows its pictures.
 *
 * The renderer writes the reader site's address into every picture
 * (/content/<book>/chapters/<NN>/images/media/<file>), and the editor's server has no such address, so the preview
 * window showed none of them. The preview route now points each picture at an address beside the preview, which sends
 * the file by name from one of two fixed folders. The renderer is not touched: the published pages stay as they are.
 *
 * The book, chapter and unit in the new address come from the request, never from the page: the renderer writes '-1'
 * for an appendix, while the published folder is named 'appendices'. Only the file name is taken from the page, and
 * only when it passes the same rule the address checks.
 */

const fs = require('fs');
const path = require('path');
const { VALID_TRACKS } = require('../constants');

/** One plain file name: letters, digits, _ - . and parentheses, no leading dot, ending .jpg .jpeg .png or .svg. */
const PICTURE_NAME = /^(?!\.)[A-Za-z0-9_().-]+\.(?:jpe?g|png|svg)$/i;

/** The style line that keeps a picture inside the preview window. */
const PICTURE_STYLE = '<style>img{max-width:100%;height:auto}</style>';

/** @param {unknown} name */
function isPictureName(name) {
  return typeof name === 'string' && PICTURE_NAME.test(name);
}

/**
 * The published tree's chapter folder: bare and two-digit (01), 'appendices' for -1. This is the publication-track
 * convention, NOT chapterLabel.chapterDir()'s 'chNN' (CLAUDE.md § Directory Structure, the two conventions).
 * @param {number} chapterNum the canonical chapter number validateBookChapter sets (-1 for the appendices)
 */
function publishedChapterDir(chapterNum) {
  return chapterNum === -1 ? 'appendices' : String(chapterNum).padStart(2, '0');
}

/**
 * The file a picture address sends, or null. It looks in books/<book>/media/ first, then in the chapter's published
 * picture folder for the track: the order the renderer copies from. It never looks in 01-source.
 * @param {string} bookDir books/<book>
 * @param {number} chapterNum
 * @param {string} track one of VALID_TRACKS
 * @param {string} name
 * @returns {{root: string, name: string} | null} a folder and a bare name, for res.sendFile(name, {root})
 */
function pictureFile(bookDir, chapterNum, track, name) {
  if (!isPictureName(name) || !VALID_TRACKS.includes(track)) return null;
  const roots = [
    path.join(bookDir, 'media'),
    path.join(
      bookDir,
      '05-publication',
      track,
      'chapters',
      publishedChapterDir(chapterNum),
      'images',
      'media'
    ),
  ];
  for (const root of roots) {
    try {
      if (fs.statSync(path.join(root, name)).isFile()) return { root, name };
    } catch {
      // not in this folder
    }
  }
  return null;
}

// Matched by its pattern, attribute by attribute: a src whose value is a reader-site picture address.
const READER_PICTURE = /(\ssrc=")\/content\/[^"/]+\/chapters\/[^"/]+\/images\/media\/([^"/]+)(")/g;
const ENTITIES = { amp: '&', quot: '"', '#39': "'", '#x27': "'", lt: '<', gt: '>' };
const decodeAttr = (s) => s.replace(/&(amp|quot|#39|#x27|lt|gt);/g, (_whole, e) => ENTITIES[e]);
const escapeAttr = (s) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Points every reader-site picture address in a rendered preview at the picture address beside the preview.
 * A name the address would refuse is left as it was.
 * @param {string} html
 * @param {{baseUrl: string, book: string, chapter: string, moduleId: string, track: string}} at from the request
 */
function rewritePictures(html, { baseUrl, book, chapter, moduleId, track }) {
  const enc = encodeURIComponent;
  const prefix = `${baseUrl}/${enc(book)}/${enc(chapter)}/${enc(moduleId)}/preview/media/`;
  const query = `?track=${enc(track)}`;
  return String(html).replace(READER_PICTURE, (whole, open, raw, close) => {
    let name;
    try {
      name = decodeURIComponent(decodeAttr(raw));
    } catch {
      return whole;
    }
    if (!isPictureName(name)) return whole;
    return `${open}${escapeAttr(prefix + enc(name) + query)}${close}`;
  });
}

/** Adds PICTURE_STYLE to the page's head, or first in a page without one. */
function addPictureStyle(html) {
  const page = String(html);
  const at = page.indexOf('</head>');
  return at === -1 ? PICTURE_STYLE + page : page.slice(0, at) + PICTURE_STYLE + page.slice(at);
}

module.exports = {
  PICTURE_NAME,
  PICTURE_STYLE,
  isPictureName,
  publishedChapterDir,
  pictureFile,
  rewritePictures,
  addPictureStyle,
};
