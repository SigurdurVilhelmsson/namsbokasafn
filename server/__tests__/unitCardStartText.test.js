/**
 * A unit's card names the text its editor starts from ([USER] 2026-12-25): "Upphafstexti" in a book served from the Fable
 * layer (chemistry), as the open unit does, and "Vélþýðing" in every other. The list says which by `hasFable`.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const segmentParser = require('../services/segmentParser');
const mtFindings = require('../lib/mtFindings');
const { SERVED_LAYER_BY_BOOK, FABLE_LAYER } = require('../lib/servedLayer');

const BOOKS = path.join(import.meta.dirname, '..', '..', 'books');
const useBooks = (dir) => [segmentParser, mtFindings].forEach((m) => m._setTestBooksDir(dir));
const SERVED = Object.keys(SERVED_LAYER_BY_BOOK).find(
  (book) => SERVED_LAYER_BY_BOOK[book] === FABLE_LAYER
);

describe('the unit list, in books made for the test', () => {
  let booksDir;
  const plant = (book, dir, unit, name) => {
    const at = path.join(booksDir, book, dir, 'ch03');
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(
      path.join(at, `${unit}-segments.${name}.md`),
      `<!-- SEG:${unit}:para:para-00001 -->\nTexti.\n`
    );
  };
  const listed = (book) =>
    Object.fromEntries(
      segmentParser
        .listChapterModules(book, 3)
        .map((m) => [m.moduleId, [m.hasMtOutput, m.hasFable]])
    );

  beforeEach(() => {
    booksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-text-'));
    useBooks(booksDir);
    for (const book of [SERVED, 'onnur-bok']) {
      for (const unit of ['m00001', 'm00002']) {
        plant(book, '02-for-mt', unit, 'en');
        plant(book, '02-mt-output', unit, 'is');
      }
      plant(book, '02-mt-fable', 'm00001', 'is');
    }
  });
  afterEach(() => {
    useBooks(BOOKS);
    fs.rmSync(booksDir, { recursive: true, force: true });
  });

  it('a unit of a served book has it when its file is there', () => {
    expect(listed(SERVED)).toEqual({ m00001: [true, true], m00002: [true, false] });
  });

  it('a unit of any other book does not, whatever files lie in its tree', () => {
    expect(listed('onnur-bok')).toEqual({ m00001: [true, false], m00002: [true, false] });
  });
});

describe('the unit list, in the books themselves', () => {
  const units = (book) =>
    segmentParser
      .listChapters(book)
      .flatMap((chapter) => segmentParser.listChapterModules(book, chapter));

  it('every unit of the served book starts from that text', () => {
    const all = units(SERVED);
    expect(all.length).toBeGreaterThan(100); // control: the book was read
    expect(all.filter((m) => m.hasFable !== true).map((m) => m.moduleId)).toEqual([]);
  });

  it('no unit of a book that is not served from it does', () => {
    const all = units('liffraedi-2e');
    expect(all.length).toBeGreaterThan(0); // control
    expect(all.filter((m) => m.hasFable !== false).map((m) => m.moduleId)).toEqual([]);
  });
});
