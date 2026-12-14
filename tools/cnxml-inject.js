#!/usr/bin/env node

/**
 * cnxml-inject.js
 *
 * Inject translated segments back into CNXML structure.
 * Part of the Extract-Translate-Inject pipeline.
 *
 * Takes:
 *   - Translated segments (segments.is.md)
 *   - Document structure (structure.json)
 *   - Equations (equations.json)
 *   - Original CNXML (for reference)
 *
 * Outputs:
 *   - Complete translated CNXML file
 *
 * Usage:
 *   node tools/cnxml-inject.js --chapter <num> --module <id> [--lang is]
 *   node tools/cnxml-inject.js --chapter <num> [--lang is]
 *   node tools/cnxml-inject.js --chapter <num> --source-dir 03-faithful-translation
 *
 * Options:
 *   --chapter <num>    Chapter number
 *   --module <id>      Specific module ID (default: all in chapter)
 *   --lang <code>      Language code for translated segments (default: is)
 *   --source-dir <dir> Directory containing translated segments, relative to
 *                      books/<book>/ (default: the book's served layer, from
 *                      tools/lib/served-layer.cjs: 02-mt-fable for chemistry,
 *                      02-mt-output for every other book — §C291).
 *                      03-faithful-translation for reviewed translations,
 *                      04-localized-content for localized. For the MT preview,
 *                      any directory but the served layer is refused unless
 *                      --allow-unserved-source is given.
 *   --track <name>     Publication track: mt-preview, faithful, localized
 *                      (auto-detected from --source-dir if not specified;
 *                      if given, it must match the track --source-dir maps to)
 *   --verbose          Show detailed progress
 *   -h, --help         Show this help
 */

import fs from 'fs';
import path from 'path';
import { safeWrite, logBackup } from './lib/safeWrite.js';
import {
  parseArgs,
  BOOK_OPTION,
  CHAPTER_OPTION,
  MODULE_OPTION,
  requireBook,
} from './lib/parseArgs.js';
import { compareTagCounts } from './cnxml-fidelity-check.js';
import {
  extractGlossary,
  TAG_ATTR_SPAN,
  extractElements,
  firstDirectChildTitle,
  openTagPattern,
} from './lib/cnxml-parser.js';
import { resolveRestorePolicy } from './lib/provenance.js';
import { updateTranslationErrors } from './lib/update-translation-errors.js';
import { detectResidue, upsertResidueModule } from './lib/residue-check.js';
// ⚠️ Different "residue": residue-check.js finds UNTRANSLATED ENGLISH (A2);
// marker-residue.js finds a surviving [[type:…]] MARKER (§C145). One name, two
// unrelated predicates — do not merge them.
import { findMarkerResidue, describeMarkerResidue } from './lib/marker-residue.js';
import { loadResidueAllowlist, classifyResidue } from './lib/residue-allowlist.js';
import { SEG_MARKER, parseSegmentsMap } from './lib/seg-markers.cjs';
import {
  servedLayerDirFor,
  trackSourceDirFor,
  PREVIEW_TRACK,
  TRACKS,
} from './lib/served-layer.cjs';
import { loadImageBasenameMap } from './lib/image-basename-map.cjs';
import {
  parseCnxmlFragment,
  serializeCnxmlFragment,
  replaceParaContent as replaceParaContentDom,
  replaceListItems as replaceListItemsDom,
  removeElementsByTag,
  insertCnxmlBefore,
  directChildTitle,
} from './lib/cnxml-dom.js';
import {
  loadMathLabelResolver,
  substituteMathLabels,
  reportMathLabels,
} from './lib/math-label-substitute.js';
import { formatCollisionReport } from './lib/glossary-collisions.js';
import {
  readAlt,
  stripAltMarkers,
  stripMarkupToText,
  isAttributeValueSegmentId,
} from './lib/alt-segments.js';
import { stripInlineMarkers, resolveMathPlaceholders } from './lib/term-text.js';
import { isSentenceInitial, sentenceInitialGlossCase } from './lib/gloss-case.js';

// =====================================================================
// CONFIGURATION
// =====================================================================

let BOOKS_DIR = 'books/efnafraedi-2e';

// =====================================================================
// HELPER FUNCTIONS
// =====================================================================

/**
 * Format chapter for use in directory paths.
 * @param {number|string} chapter - Chapter number or "appendices"
 * @returns {string} Formatted chapter string (e.g., "ch01", "appendices")
 */
function formatChapter(chapter) {
  if (chapter === 'appendices') {
    return 'appendices';
  }
  return `ch${String(chapter).padStart(2, '0')}`;
}

// =====================================================================
// ARGUMENT PARSING
// =====================================================================

/**
 * Derive publication track from source directory.
 * @param {string} sourceDir - Source directory name
 * @returns {string} Track name: mt-preview, faithful, or localized
 */
function trackFromSourceDir(sourceDir) {
  if (sourceDir.includes('faithful')) return 'faithful';
  if (sourceDir.includes('localized')) return 'localized';
  return 'mt-preview';
}

/** `02-mt-fable/`, `./02-mt-fable` and `02-mt-fable` name one directory. */
function sameSourceDir(a, b) {
  const norm = (d) => path.normalize(d).replace(/[\\/]+$/, '');
  return norm(a) === norm(b);
}

/**
 * Decide which segments directory an inject reads and which track it writes, or refuse.
 *
 * The default source is the book's served layer (§C291): the setting in
 * tools/lib/served-layer.cjs, which the server's inject runner and publish readiness check read
 * too (server/lib/servedLayer.js re-exports it), so the command line and a server-side publish
 * cannot pick different preview text. server/__tests__/previewSourceAgreement.test.js pins that.
 *
 * Refuses, before any write:
 *   - a `--track` that is not a track;
 *   - a `--track` that disagrees with the track `--source-dir` maps to (Decision 4, §C210);
 *   - an explicit `--source-dir` for the preview that is not the served layer (§C291 D3), unless
 *     `allowUnservedSource`, which returns a warning instead.
 *
 * @param {{book: string, sourceDir?: string|null, track?: string|null, allowUnservedSource?: boolean}} opts
 * @returns {{ok: true, sourceDir: string, track: string, warning: string|null} | {ok: false, error: string}}
 */
function resolveInjectSource({
  book,
  sourceDir: explicitDir = null,
  track: explicitTrack = null,
  allowUnservedSource = false,
}) {
  const servedDir = servedLayerDirFor(book);
  const sourceDir = explicitDir || servedDir;
  const track = explicitTrack || trackFromSourceDir(sourceDir);

  // Decision 4 (faithful retirement), widened by §C210: --source-dir chooses the
  // segments and --track chooses where they are written, so an explicit --track
  // that disagrees with its source dir writes one track's text into another.
  // `--track faithful` alone read MACHINE text into 03-translated/faithful/,
  // which a faithful render publishes as reviewed; and `--track localized` alone
  // did the same to the localized track. Refuse every disagreement, and any
  // unknown track. Without --track the effective track IS
  // trackFromSourceDir(sourceDir), so only an explicit --track can fire this.
  // The server always passes --source-dir and never --track, so it is unaffected.
  if (!TRACKS.includes(track)) {
    return {
      ok: false,
      error: `--track ${track} is not a track. Use one of: ${TRACKS.join(', ')}.`,
    };
  }
  const derivedTrack = trackFromSourceDir(sourceDir);
  if (track !== derivedTrack) {
    return {
      ok: false,
      error:
        `--track ${track} but --source-dir '${sourceDir}' maps to '${derivedTrack}'. ` +
        `Refusing to write ${derivedTrack} text into the ${track} track. ` +
        `Use --source-dir ${trackSourceDirFor(book, track)}.`,
    };
  }

  // §C291 D3: the preview publishes the layer the book is served from. Reading another layer
  // here would publish text a later server-side publish silently replaces (or, for chemistry,
  // put pure MT where readers were shown the Fable layer), so it takes a deliberate flag.
  let warning = null;
  if (track === PREVIEW_TRACK && explicitDir && !sameSourceDir(explicitDir, servedDir)) {
    const what =
      `--source-dir '${explicitDir}' is not ${book}'s served layer '${servedDir}' ` +
      `(tools/lib/served-layer.cjs), which the ${PREVIEW_TRACK} track publishes`;
    if (!allowUnservedSource) {
      return {
        ok: false,
        error:
          `${what}. Refusing, so the command line cannot publish different preview text from ` +
          `the server. Omit --source-dir, or pass --allow-unserved-source to read it anyway.`,
      };
    }
    warning =
      `--allow-unserved-source: ${what}. A server-side publish of this chapter will put ` +
      `'${servedDir}' back.`;
  }
  return { ok: true, sourceDir, track, warning };
}

function parseCliArgs(args) {
  const result = parseArgs(args, [
    BOOK_OPTION,
    CHAPTER_OPTION,
    MODULE_OPTION,
    { name: 'lang', flags: ['--lang'], type: 'string', default: 'is' },
    { name: 'sourceDir', flags: ['--source-dir'], type: 'string', default: null },
    { name: 'track', flags: ['--track'], type: 'string', default: null },
    { name: 'allowIncomplete', flags: ['--allow-incomplete'], type: 'boolean', default: false },
    {
      name: 'allowUnservedSource',
      flags: ['--allow-unserved-source'],
      type: 'boolean',
      default: false,
    },
    {
      name: 'allowEnFallback',
      flags: ['--allow-en-fallback'],
      type: 'string',
      default: null,
      parse: (val) => {
        // parseArgs consumes the next token as the value; reject a flag-looking
        // token (e.g. `--allow-en-fallback --verbose`) instead of swallowing it.
        if (val.startsWith('-')) {
          console.error(
            'Error: --allow-en-fallback requires module id(s), e.g. --allow-en-fallback m68764'
          );
          process.exit(1);
        }
        return val;
      },
    },
    { name: 'noAnnotateEn', flags: ['--no-annotate-en'], type: 'boolean', default: false },
  ]);
  // A2-a: --allow-en-fallback is a per-module allowlist, not a run-wide switch.
  // A trailing bare `--allow-en-fallback` leaves the value at its default (parseArgs
  // skips the assignment when there is no next token), so guard against it here.
  if (args.includes('--allow-en-fallback') && !result.allowEnFallback) {
    console.error(
      'Error: --allow-en-fallback requires module id(s), e.g. --allow-en-fallback m68764'
    );
    process.exit(1);
  }
  result.enFallbackModules = new Set(
    (result.allowEnFallback || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  delete result.allowEnFallback;
  // Invert --no-annotate-en to annotateEn
  result.annotateEn = !result.noAnnotateEn;
  delete result.noAnnotateEn;
  return result;
}

function printHelp() {
  console.log(`
cnxml-inject.js - Inject translated segments into CNXML structure

Part of the Extract-Translate-Inject pipeline for OpenStax content translation.
Reconstructs complete CNXML from translated segments and preserved structure.

Usage:
  node tools/cnxml-inject.js --chapter <num> --module <id>
  node tools/cnxml-inject.js --chapter <num>
  node tools/cnxml-inject.js --chapter appendices

Options:
  --chapter <num|appendices>  Chapter number or "appendices"
  --module <id>        Specific module ID (default: all in chapter)
  --lang <code>        Language code (default: is)
  --source-dir <dir>   Segments directory relative to books/<book>/
                       (default: the book's served layer: 02-mt-fable for
                       chemistry, 02-mt-output otherwise; see
                       tools/lib/served-layer.cjs)
  --allow-unserved-source  Let an MT-preview inject read a --source-dir that is
                       not the book's served layer (refused otherwise; warns)
  --track <name>       Publication track: mt-preview, faithful, localized
                       (auto-detected from --source-dir if not specified;
                       if given, it must match the track --source-dir maps to)
  --verbose            Show detailed progress
  --allow-incomplete   Write output even if segments are missing (for diagnostics)
  --allow-en-fallback <ids>  Comma-separated module id(s) permitted to fall back to
                       untranslated EN when their translation is missing
                       (e.g. --allow-en-fallback m68764,m68770). Any OTHER missing
                       module is a loud per-module skip, never a silent EN publish.
  --no-annotate-en     Disable English term annotations (e. term) in output
  -h, --help           Show this help

Input Files (read from):
  <source-dir>/chNN/<module>-segments.<lang>.md  Translated segments
  02-structure/chNN/<module>-structure.json       Document structure
  02-structure/chNN/<module>-equations.json       MathML equations
  01-source/chNN/<module>.cnxml                   Original CNXML (reference)

Output:
  03-translated/<track>/chNN/<module>.cnxml       Translated CNXML

Examples:
  node tools/cnxml-inject.js --chapter 5 --module m68724
  node tools/cnxml-inject.js --chapter 5 --lang is --verbose
  node tools/cnxml-inject.js --chapter 5 --source-dir 03-faithful-translation
  node tools/cnxml-inject.js --chapter 5 --source-dir 04-localized-content
`);
}

// =====================================================================
// SEGMENT PARSING
// =====================================================================

/**
 * Parse segments from markdown file.
 * Uses first-match-wins: if a segment ID appears multiple times (e.g., from
 * overlapping MT file splits), the first occurrence is kept because it has
 * the correct MATH placeholder numbering from the original extraction.
 * @param {string} content - Segments markdown content
 * @returns {Map<string, string>} Map of segment ID to text
 */
function parseSegments(content) {
  const all = [...content.matchAll(new RegExp(SEG_MARKER.source, 'g'))].map((m) => m[1]);
  const segments = parseSegmentsMap(content); // first-wins
  const duplicateCount = all.length - segments.size;
  if (duplicateCount > 0) {
    console.error(`  Note: ${duplicateCount} duplicate segment(s) skipped (first-match-wins)`);
  }
  return segments;
}

/**
 * Restore __term__ markers in IS segments by comparing with EN segment marker positions.
 *
 * The MT service converts __term__ to **term**, making terms indistinguishable from
 * bold text. This function compares the EN source (which has distinct __term__ and
 * **bold** markers) with the IS translation to restore the correct marker type.
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @returns {{ segments: Map<string, string>, restoredCount: number }}
 */
/**
 * C16(a′) — the guarded legacy `__term__` pattern, SINGLE-SOURCED.
 *
 * A `__` that abuts more underscores is a fill-in-the-blank, not a term
 * delimiter. Every matcher of the legacy dialect must carry these guards or it
 * reads the prose BETWEEN two blanks as a term — which shipped
 * `______<dfn class="term"> og  (e.  and )</dfn>______` to readers.
 *
 * ⚠️ It is single-sourced BECAUSE the first fix guarded two call sites, declared
 * "both sites must carry the guard", and an adversarial review then found four
 * more in this file alone — in a function that runs FIRST and mutates in place.
 * Add a new legacy-term matcher by referencing these, not by writing `__` again.
 * The guards are zero-width and non-capturing, so group numbering is unchanged.
 */
const LEGACY_TERM = String.raw`(?<!_)__([^_]+)__(?!_)`;
const LEGACY_TERM_NC = String.raw`(?<!_)__[^_]+__(?!_)`;

function restoreTermMarkers(isSegments, enSegments) {
  let restoredCount = 0;
  let strippedCount = 0;

  // Regex to find inline markers in order: __term__, **bold**, or {{b}}bold{{/b}}
  // Handles both legacy markdown bold and new API-safe bold markers.
  const enMarkerPattern = new RegExp(
    `(${LEGACY_TERM}|\\*\\*(.+?)\\*\\*|\\{\\{b\\}\\}(.+?)\\{\\{\\/b\\}\\})`,
    'g'
  );
  // In IS segments from the old web UI, all markers are **text** (MT converted __ to **)
  const isStarPattern = /\*\*(.+?)\*\*/g;
  // In IS segments from the API, terms stay as __text__ (API preserves them)
  const isUnderscorePattern = new RegExp(LEGACY_TERM, 'g');
  const legacyTermCount = new RegExp(LEGACY_TERM_NC, 'g');

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    // New {{term}} format: EN uses {{term}}text{{/term}} markers.
    // Only strip __term__ from IS when IS also has {{term}} markers — this proves
    // the IS was API-translated with new extraction, and __term__ are glossary artifacts.
    // If IS has __term__ but NO {{term}}, it's a legacy translation — keep them.
    const enHasNewTerms = enText.includes('{{term}}') || enText.includes('[[term:');
    if (enHasNewTerms) {
      const isHasNewTerms = isText.includes('{{term}}') || isText.includes('[[term:');
      if (isHasNewTerms) {
        // Both use new format: any __term__ in IS is API glossary overproduction
        const legacyTerms = isText.match(new RegExp(LEGACY_TERM_NC, 'g'));
        if (legacyTerms) {
          const stripped = isText.replace(new RegExp(LEGACY_TERM, 'g'), '$1');
          strippedCount += legacyTerms.length;
          isSegments.set(segId, stripped);
        }
      }
      // Skip legacy logic — EN uses new format, so positional **→__ matching doesn't apply
      continue;
    }

    // Count EN term markers (__text__)
    const enTermCount = (enText.match(new RegExp(LEGACY_TERM_NC, 'g')) || []).length;

    // Parse EN markers to determine the type sequence
    const enTypes = [];
    let enMatch;
    enMarkerPattern.lastIndex = 0;
    while ((enMatch = enMarkerPattern.exec(enText)) !== null) {
      if (enMatch[2] !== undefined) {
        enTypes.push('term');
      } else {
        enTypes.push('bold');
      }
    }

    // Check if IS has __text__ markers (API pipeline) or **text** markers (web UI pipeline)
    legacyTermCount.lastIndex = 0;
    const isTermCount = (isText.match(legacyTermCount) || []).length;
    const isStarCount = (isText.match(/\*\*(.+?)\*\*/g) || []).length;

    if (isTermCount > 0 && isTermCount > enTermCount) {
      // API pipeline: IS has __text__ markers, some added by the API's glossary.
      // Keep only the first N that match the EN count, strip the rest to plain text.
      let termIndex = 0;
      const restored = isText.replace(isUnderscorePattern, (match, inner) => {
        termIndex++;
        if (termIndex <= enTermCount) {
          return match; // Keep this term marker
        }
        strippedCount++;
        return inner; // Strip marker, keep text
      });
      if (restored !== isText) {
        isSegments.set(segId, restored);
      }
    } else if (isTermCount === 0 && isStarCount > 0 && enTypes.some((t) => t === 'term')) {
      // Web UI pipeline: IS has **text** (MT converted __ to **).
      // Restore terms based on EN positional order.
      let markerIndex = 0;
      const restored = isText.replace(isStarPattern, (match, inner) => {
        const type = markerIndex < enTypes.length ? enTypes[markerIndex] : 'bold';
        markerIndex++;
        if (type === 'term') {
          restoredCount++;
          return `__${inner}__`;
        }
        return match;
      });
      if (restored !== isText) {
        isSegments.set(segId, restored);
      }
    }
    // If IS term count matches EN exactly, or no terms in EN — leave as-is
  }

  return { segments: isSegments, restoredCount, strippedCount };
}

/**
 * Limit superscript (^text^) and subscript (~text~) markers in IS segments
 * to match the count found in EN segments.
 *
 * The MT API sometimes produces extra sup/sub markers (overproduction).
 * This function counts markers in EN and IS for each segment, and strips
 * excess markers from the end of IS when IS has more than EN.
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @returns {{ segments: Map<string, string>, supStripped: number, subStripped: number }}
 */
function restoreSupersubMarkers(isSegments, enSegments) {
  let supStripped = 0;
  let subStripped = 0;

  // Patterns for legacy sup (^text^) and sub (~text~)
  const supPattern = /\^([^\s^]{1,15})\^/g;
  const subPattern = /~([^\s~]{1,15})~/g;
  // Patterns for new API-safe [[sup:content]] and [[sub:content]]
  const newSupPattern = /\[\[sup:[^\]]+\]\]/g;
  const newSubPattern = /\[\[sub:[^\]]+\]\]/g;

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    // Count sup markers in EN vs IS — include BOTH old and new formats.
    // This prevents false "excess" detection when EN uses new [[sup:...]] format
    // but IS still uses old ^text^ format from a prior translation.
    const enSupCount =
      (enText.match(supPattern) || []).length + (enText.match(newSupPattern) || []).length;
    supPattern.lastIndex = 0;
    const isSupCount =
      (isText.match(supPattern) || []).length + (isText.match(newSupPattern) || []).length;
    supPattern.lastIndex = 0;

    let result = isText;

    if (isSupCount > enSupCount) {
      // Strip excess legacy sup markers from end (keep first N matching EN count)
      // Only strip old ^text^ markers — new [[sup:...]] markers are API-safe
      const isLegacySupCount = (isText.match(supPattern) || []).length;
      supPattern.lastIndex = 0;
      const enLegacySupCount = (enText.match(supPattern) || []).length;
      supPattern.lastIndex = 0;
      if (isLegacySupCount > enLegacySupCount) {
        const target = isLegacySupCount - enLegacySupCount;
        let stripped = 0;
        const matches = [];
        let m;
        supPattern.lastIndex = 0;
        while ((m = supPattern.exec(result)) !== null) {
          matches.push({ start: m.index, end: m.index + m[0].length, inner: m[1] });
        }
        for (let i = matches.length - 1; i >= 0 && stripped < target; i--) {
          const match = matches[i];
          result = result.substring(0, match.start) + match.inner + result.substring(match.end);
          stripped++;
          supStripped++;
        }
      }
    }

    // Count sub markers in EN vs IS — include BOTH old and new formats
    const enSubCount =
      (enText.match(subPattern) || []).length + (enText.match(newSubPattern) || []).length;
    subPattern.lastIndex = 0;
    const isSubCount =
      (result.match(subPattern) || []).length + (result.match(newSubPattern) || []).length;
    subPattern.lastIndex = 0;

    if (isSubCount > enSubCount) {
      const isLegacySubCount = (result.match(subPattern) || []).length;
      subPattern.lastIndex = 0;
      const enLegacySubCount = (enText.match(subPattern) || []).length;
      subPattern.lastIndex = 0;
      if (isLegacySubCount > enLegacySubCount) {
        const target = isLegacySubCount - enLegacySubCount;
        let stripped = 0;
        const matches = [];
        let m;
        subPattern.lastIndex = 0;
        while ((m = subPattern.exec(result)) !== null) {
          matches.push({ start: m.index, end: m.index + m[0].length, inner: m[1] });
        }
        for (let i = matches.length - 1; i >= 0 && stripped < target; i--) {
          const match = matches[i];
          result = result.substring(0, match.start) + match.inner + result.substring(match.end);
          stripped++;
          subStripped++;
        }
      }
    }

    if (result !== isText) {
      isSegments.set(segId, result);
    }
  }

  return { segments: isSegments, supStripped, subStripped };
}

/**
 * Restore [[BR]] placeholders in IS segments by matching EN segment positions.
 *
 * For already-processed IS segments that went through MT without [[BR]]:
 * looks at what follows [[BR]] in EN (the "anchor" pattern) and inserts
 * [[BR]] before the same anchor in IS.
 *
 * Common anchors: (a), (b), (c), [[MEDIA:N]], start-of-text after break.
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @returns {{ segments: Map<string, string>, restoredCount: number }}
 */
function restoreNewlines(isSegments, enSegments) {
  let restoredCount = 0;

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    // Skip if EN has no [[BR]] or IS already has [[BR]]
    if (!enText.includes('[[BR]]') || isText.includes('[[BR]]')) continue;

    // Split EN text by [[BR]] to find anchor patterns after each break
    const enParts = enText.split('[[BR]]');
    if (enParts.length < 2) continue;

    let result = isText;
    let modified = false;

    // For each [[BR]] in EN, find the anchor (start of the next part) in IS
    for (let i = 1; i < enParts.length; i++) {
      const afterBreak = enParts[i].trimStart();

      // Extract anchor pattern: (a), (b), [[MEDIA:N]], [[MATH:N]], or first few words
      let anchor = null;

      // Try parenthesized letter/number: (a), (b), (1), etc.
      const parenMatch = afterBreak.match(/^\(([a-z0-9]+)\)/);
      if (parenMatch) {
        anchor = `(${parenMatch[1]})`;
      }

      // Try [[MEDIA:N]] or [[MATH:N]] placeholder
      if (!anchor) {
        const placeholderMatch = afterBreak.match(/^(\[\[(MEDIA|MATH):\d+\]\])/);
        if (placeholderMatch) {
          anchor = placeholderMatch[1];
        }
      }

      if (!anchor) continue; // No recognizable anchor — skip this break

      // Find anchor in IS text and insert [[BR]] before it
      const anchorIdx = result.indexOf(anchor);
      if (anchorIdx > 0) {
        // Insert [[BR]] before the anchor, trimming trailing space before it
        const before = result.substring(0, anchorIdx).replace(/\s+$/, '');
        const after = result.substring(anchorIdx);
        result = `${before} [[BR]]${after}`;
        modified = true;
        restoredCount++;
      }
    }

    if (modified) {
      isSegments.set(segId, result);
    } else {
      // Warn about unrestorable newline loss — EN has [[BR]] but IS has none
      // and no anchor-based restoration was possible. This is an MT API limitation.
      const enBrCount = (enText.match(/\[\[BR\]\]/g) || []).length;
      console.error(
        `  Warning: ${segId} lost ${enBrCount} [[BR]] marker(s) — no anchors found for restoration`
      );
    }
  }

  return { segments: isSegments, restoredCount };
}

/**
 * Restore [[MEDIA:N]] placeholders that the MT service dropped entirely.
 *
 * The web UI MT service strips [[MEDIA:N]] and [[BR]] markers from segments.
 * This function compares EN and IS segments: if EN has [[MEDIA:N]] but IS has 0,
 * it appends the missing markers to the IS segment (preserving their order from EN).
 *
 * Also restores [[BR]] that precedes [[MEDIA:N]] (common pattern: "text:[[BR]] [[MEDIA:1]]").
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @returns {{ segments: Map<string, string>, restoredCount: number }}
 */
function restoreMediaMarkers(isSegments, enSegments) {
  let restoredCount = 0;

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    // Count [[MEDIA:N]] in EN vs IS
    const enMediaMatches = enText.match(/\[\[MEDIA:\d+\]\]/g) || [];
    const isMediaCount = (isText.match(/\[\[MEDIA:\d+\]\]/g) || []).length;

    if (enMediaMatches.length === 0 || isMediaCount >= enMediaMatches.length) continue;

    // IS is missing some or all [[MEDIA:N]] markers — restore from EN
    // Strategy: extract the tail pattern from EN (everything from first [[BR]] or [[MEDIA:]]
    // near the end) and append it to IS.
    //
    // Common patterns in EN:
    //   "text:[[BR]] [[MEDIA:1]]"
    //   "(a)[[BR]][[MEDIA:1]][[BR]] (b)[[BR]][[MEDIA:2]]"
    //   "text:[[BR]] [[MEDIA:1]][[BR]] text"
    //
    // For the simple case (all media missing), we extract markers from EN and append.

    if (isMediaCount === 0) {
      // All media markers lost — extract the marker portion from EN
      // Find all [[BR]] and [[MEDIA:N]] sequences in EN, preserving order
      const markerPattern = /(\[\[BR\]\]|\[\[MEDIA:\d+\]\])/g;
      const markers = [];
      let m;
      while ((m = markerPattern.exec(enText)) !== null) {
        markers.push(m[1]);
      }

      if (markers.length > 0) {
        // Append markers to IS text
        const markerStr = markers.join('');
        const result = isText.trimEnd();
        // If EN has a pattern like "text:[[BR]][[MEDIA:1]]", the IS likely ends with "text:"
        // Just append the markers after the text
        isSegments.set(segId, result + markerStr);
        restoredCount += enMediaMatches.length;
      }
    }
    // If IS has some but not all markers, leave it — partial restoration is risky
  }

  return { segments: isSegments, restoredCount };
}

/**
 * Run the three web-UI marker restores over a segment map and report the counts.
 * Both inject policy branches call this ONE helper so they cannot drift: 'mutate'
 * passes the real `segments` map (rewrites in place); 'warn' passes a throwaway
 * `new Map(segments)` clone (reports what WOULD change without touching the real
 * segments). The restores mutate their argument map in place — isolation is purely
 * the caller's choice of which map to hand in.
 * @param {Map<string,string>} targetSegments - map the restores mutate in place
 * @param {Map<string,string>} enSegments - English source segments
 * @returns {{ supStripped:number, subStripped:number, mediaRestored:number, brRestored:number }}
 */
function runWebUiRestores(targetSegments, enSegments) {
  const { supStripped, subStripped } = restoreSupersubMarkers(targetSegments, enSegments);
  const { restoredCount: mediaRestored } = restoreMediaMarkers(targetSegments, enSegments);
  const { restoredCount: brRestored } = restoreNewlines(targetSegments, enSegments);
  return { supStripped, subStripped, mediaRestored, brRestored };
}

/**
 * Restore [[MATH:N]] placeholders that the MT API resolved to plain text.
 *
 * The API sometimes "helpfully" replaces simple math placeholders (especially
 * chemical formulas like NH₄⁺, CO₃²⁻) with their text equivalents instead of
 * preserving the opaque [[MATH:N]] marker.
 *
 * For each segment where EN has more [[MATH:N]] than IS, this function attempts
 * to re-insert the missing placeholders by matching the EN segment structure.
 *
 * Strategy: for segments where IS has FEWER [[MATH:N]] than EN, find the missing
 * placeholder positions in EN and splice them back into IS at matching positions.
 * For simple cases (short segments where the API inlined the formula), we replace
 * the inlined text with the original placeholder.
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @returns {{ segments: Map<string, string>, restoredCount: number }}
 */
function restoreMathMarkers(isSegments, enSegments) {
  let restoredCount = 0;

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    const enMathMatches = enText.match(/\[\[MATH:\d+\]\]/g) || [];
    const isMathMatches = isText.match(/\[\[MATH:\d+\]\]/g) || [];

    if (enMathMatches.length === 0 || isMathMatches.length >= enMathMatches.length) continue;

    // IS is missing some [[MATH:N]] markers.
    const isMathIds = new Set(isMathMatches);
    const missingMaths = enMathMatches.filter((m) => !isMathIds.has(m));
    if (missingMaths.length === 0) continue;

    let result = isText;
    let modified = false;

    // Strategy 1: Separator-based restoration for (a), (b), (c) labeled segments.
    // Try this FIRST because it's more precise — it scopes each replacement to
    // its labeled chunk, preventing anchor-based greedy replacement from
    // overwriting text in adjacent chunks.
    const hasSeparators = /\([a-z]\)/.test(enText);
    if (hasSeparators) {
      const separatorRestored = restoreMathBySeparators(isText, enText);
      if (separatorRestored !== null) {
        const newMathCount = (separatorRestored.match(/\[\[MATH:\d+\]\]/g) || []).length;
        if (newMathCount > isMathMatches.length) {
          restoredCount += newMathCount - isMathMatches.length;
          result = separatorRestored;
          modified = true;
        }
      }
    }

    // Strategy 2: Anchor-based restoration (fallback for non-separator segments)
    const currentMathCount = (result.match(/\[\[MATH:\d+\]\]/g) || []).length;
    if (currentMathCount < enMathMatches.length) {
      const currentMissing = enMathMatches.filter((m) => !result.includes(m));
      for (const missing of currentMissing) {
        if (result.includes(missing)) continue;

        const mathIdx = enText.indexOf(missing);
        if (mathIdx < 0) continue;

        const beforeInEn = enText.substring(Math.max(0, mathIdx - 30), mathIdx);
        const anchor = beforeInEn
          .replace(/\[\[(MATH|BR|MEDIA):[^\]]*\]\]/g, '')
          .trim()
          .slice(-15);

        if (anchor.length < 2) continue;

        const anchorIdx = result.indexOf(anchor);
        if (anchorIdx >= 0) {
          const insertPos = anchorIdx + anchor.length;
          const nextMathInIs = result.indexOf('[[MATH:', insertPos);
          // Also use label separators as boundaries to avoid greedy replacement
          const nextSepInIs = result.slice(insertPos).search(/\([a-z]\)/);
          let nextAnchorEnd = result.length;
          if (nextMathInIs >= 0) nextAnchorEnd = Math.min(nextAnchorEnd, nextMathInIs);
          if (nextSepInIs >= 0) nextAnchorEnd = Math.min(nextAnchorEnd, insertPos + nextSepInIs);
          const inlinedText = result.substring(insertPos, nextAnchorEnd).trim();

          if (inlinedText.length > 0 && inlinedText.length < 40) {
            const before = result.substring(0, insertPos);
            const after = result.substring(nextAnchorEnd);
            result = `${before} ${missing}${after}`;
            modified = true;
            restoredCount++;
          }
        }
      }
    }

    if (modified) {
      isSegments.set(segId, result);
    }
  }

  return { segments: isSegments, restoredCount };
}

/**
 * Restore MATH markers by splitting segments at letter-label separators.
 *
 * Handles cases like "(b) [[MATH:39]] [[MATH:40]]" where the API replaced
 * the markers with inline chemical formulas. Splits both EN and IS by
 * (a), (b), (c), etc. and restores within each chunk.
 *
 * @param {string} isText - Current IS text (possibly partially restored)
 * @param {string} enText - Original EN text with [[MATH:N]] markers
 * @returns {string|null} Restored text, or null if no restoration possible
 */
function restoreMathBySeparators(isText, enText) {
  const sepRegex = /(\([a-z]\))/g;

  const enParts = enText.split(sepRegex);
  const isParts = isText.split(sepRegex);

  // Must have same number of parts (same separator structure)
  if (enParts.length !== isParts.length || enParts.length < 3) return null;

  // Verify separators match
  for (let i = 0; i < enParts.length; i++) {
    const enIsSep = /^\([a-z]\)$/.test(enParts[i]);
    const isIsSep = /^\([a-z]\)$/.test(isParts[i]);
    if (enIsSep !== isIsSep) return null;
    if (enIsSep && enParts[i] !== isParts[i]) return null;
  }

  const resultParts = [];
  let anyRestored = false;

  for (let i = 0; i < enParts.length; i++) {
    const enPart = enParts[i];
    const isPart = isParts[i];

    // Separator — keep as-is
    if (/^\([a-z]\)$/.test(enPart)) {
      resultParts.push(isPart);
      continue;
    }

    // Content chunk — check for missing MATH
    const chunkMaths = enPart.match(/\[\[MATH:\d+\]\]/g) || [];
    const isChunkMathCount = (isPart.match(/\[\[MATH:\d+\]\]/g) || []).length;

    if (chunkMaths.length === 0 || isChunkMathCount >= chunkMaths.length) {
      resultParts.push(isPart);
      continue;
    }

    // Missing MATH markers in this chunk — attempt restoration
    const firstMathIdx = enPart.indexOf(chunkMaths[0]);
    const enPrefix = enPart.substring(0, firstMathIdx);
    const lastMath = chunkMaths[chunkMaths.length - 1];
    const lastMathEnd = enPart.lastIndexOf(lastMath) + lastMath.length;
    const enSuffix = enPart.substring(lastMathEnd);

    if (enPrefix.trim().length === 0) {
      // No meaningful text before MATHs — replace IS content with MATH markers
      const leading = isPart.match(/^(\s*)/)[1];
      const suffixTrimmed = enSuffix.trim();
      if (suffixTrimmed) {
        const suffixIdx = isPart.lastIndexOf(suffixTrimmed);
        if (suffixIdx > leading.length) {
          resultParts.push(leading + chunkMaths.join(' ') + isPart.substring(suffixIdx));
        } else {
          resultParts.push(leading + chunkMaths.join(' ') + enSuffix);
        }
      } else {
        resultParts.push(leading + chunkMaths.join(' '));
      }
      anyRestored = true;
    } else {
      // Has text before MATHs — use shared punctuation as anchor
      const punctMatch = enPrefix.match(/[,;:]\s*$/);
      if (punctMatch) {
        const punct = punctMatch[0].trimEnd();
        const punctIdx = isPart.indexOf(punct);
        if (punctIdx >= 0) {
          const insertPos = punctIdx + punct.length;
          const mathStr = ' ' + chunkMaths.join(' ');
          const suffixTrimmed = enSuffix.trim();
          if (suffixTrimmed) {
            const suffixIdx = isPart.indexOf(suffixTrimmed, insertPos);
            if (suffixIdx >= 0) {
              resultParts.push(
                isPart.substring(0, insertPos) + mathStr + isPart.substring(suffixIdx)
              );
            } else {
              resultParts.push(isPart.substring(0, insertPos) + mathStr);
            }
          } else {
            resultParts.push(isPart.substring(0, insertPos) + mathStr);
          }
          anyRestored = true;
          continue;
        }
      }
      // Fallback: can't find anchor — keep IS text
      resultParts.push(isPart);
    }
  }

  return anyRestored ? resultParts.join('') : null;
}

/**
 * Strip inline API/CNXML markers from an EN term string down to plain text for
 * "(e. …)" reference annotations, CASE INTACT, and resolve [[MATH:N]] to its
 * visible notation. Shared by annotateInlineTerms() and the glossary annotator;
 * single-sourcing this prevents divergent fixes (the m68852 misdiagnosis).
 *
 * 🔴 §C191 ① — THIS USED TO LOWERCASE THE WHOLE VALUE, AND THAT WAS THE DEFECT.
 * Readers saw "(e. aufbau principle)", "(e. hund’s rule)", "(e. ph)" and Δ/Π
 * folded to δ/π. Measured 2026-10-09: every capitalised glossary term and every
 * capitalised mid-sentence inline term in chemistry is genuine. The one place a
 * capital can be an accident — a sentence-initial inline term — is decided by
 * `sentenceInitialGlossCase` (tools/lib/gloss-case.js) at that call site only.
 *
 * Callers do their own leading pre-strip (e.g. the glossary strips __term__/
 * {{term}} first). `trim` reproduces the glossary site's mid-chain trim; the
 * inline-term site does NOT trim (see roadmap #17).
 *
 * @param {string} text  EN term text after the caller's own pre-strip
 * @param {Object} equations  math-N → { mathml }
 * @param {{trim?: boolean}} [opts]
 * @returns {string}
 */
function stripTermMarkersToText(text, equations, { trim = false } = {}) {
  // ⚠️ Still NOT flattenMarkersToText(): that collapses internal whitespace, and
  // site A (trim: false) is pinned to keep it (term-text.test.js).
  let out = stripInlineMarkers(text);
  if (trim) out = out.trim();
  return resolveMathPlaceholders(out, equations);
}

/**
 * Does the text straight after a term marker already give this English term?
 *
 * The AI-reviewed layer writes some glosses itself: `[[term:tvíhegða|t1]] (e. amphiprotic)`. Adding ours
 * as well printed the English twice (chemistry 14.1 and 19.2). Only a gloss that directly follows the
 * marker and opens with the SAME term counts: `(e. acid rain)` does not gloss "acid". The term is looked
 * for whole, because it may itself hold a comma or a parenthesis: "atomic mass unit (amu)".
 *
 * @param {string} rest    the segment text from the end of the marker
 * @param {string} enTerm  the plain-text English term
 * @returns {boolean}
 */
function isGlossedByText(rest, enTerm) {
  const own = /^\s*\(e\.\s*([\s\S]*)/.exec(stripInlineMarkers(rest));
  const term = enTerm.trim().toLowerCase();
  return (
    own !== null &&
    own[1].toLowerCase().startsWith(term) &&
    /^\s*[),;]/.test(own[1].slice(term.length))
  );
}

/**
 * Annotate inline __term__ markers in IS segments with the English original.
 *
 * For each segment present in both maps, extracts __term__ texts from the EN
 * source in order and inserts `(e. en_term)` after the IS term inside the
 * markers: `__IS_term (e. en_term)__`.
 *
 * Skips annotation when IS and EN terms are identical (case-insensitive),
 * e.g. "pH", "ATP", and when the text already glosses the term itself (isGlossedByText).
 *
 * @param {Map<string, string>} isSegments - Translated (IS) segments (mutated in place)
 * @param {Map<string, string>} enSegments - Original English segments
 * @param {Object} [equations] - Equations map (math-N → { mathml }), used to resolve
 *   [[MATH:N]] placeholders in the EN term text to visible notation instead of
 *   dropping them. Defaults to {} so existing callers with the old 2-arg arity
 *   keep working (unresolved placeholders fall back to the old drop behaviour).
 * @returns {{ segments: Map<string, string>, annotatedCount: number }}
 */
function annotateInlineTerms(isSegments, enSegments, equations = {}) {
  let annotatedCount = 0;

  // C2/C3: the [[term:…]] text token must tolerate ONE level of nested non-term
  // markers ([[sub:]], [[i:]], [[MATH:n]]) — annotateInlineTerms runs on RAW
  // segment text where those inner markers are still unresolved brackets. The old
  // content-exclusion group `(?!\[\[|\]\])` matched NEITHER side, causing silent
  // annotation loss AND positional mis-pairing (a WRONG "(e. …)" onto the wrong
  // term) when only one dialect/side matched. `|` stays excluded so the trailing
  // (?:\|id)? still anchors the id split. MATH-alt first: the base class excludes
  // `[` so a nested marker is only reachable via the token alternatives.
  const TERM_TEXT = String.raw`(?:\[\[MATH:\d+\]\]|\[\[[a-z]+:[^\]]*\]\]|[^\[\]|])+?`;
  // C16(a'): the `__term__` alternations carry the same (?<!_)/(?!_) guards as the
  // converters in reverseInlineMarkup — a `__` abutting more underscores is a
  // fill-in-the-blank, never a term marker. Without them this annotator read the
  // prose BETWEEN two blanks as a term on both sides and emitted an orphaned
  // `(e.  and )` into published output. Both sites must carry the guard: fixing
  // only the converter left the gloss behind, with every test still green.
  // The lookarounds are zero-width, so capture-group numbering is unchanged.
  // EN markers: {{term}}text{{/term}}, __term__, **bold**, {{b}}bold{{/b}}, [[term:text|id]]
  const enMarkerPattern = new RegExp(
    String.raw`(\{\{term\}\}([\s\S]*?)\{\{\/term\}\}|(?<!_)__([^_]+)__(?!_)|\*\*(.+?)\*\*|\{\{b\}\}(.+?)\{\{\/b\}\}|\[\[term:(${TERM_TEXT})(?:\|[A-Za-z0-9_.:-]+)?\]\])`,
    'g'
  );
  // IS: new {{term}}, legacy __term__, and B4 bracket [[term:text|id]] formats
  const isTermPattern = new RegExp(
    String.raw`(\{\{term\}\}([\s\S]*?)\{\{\/term\}\}|(?<!_)__([^_]+)__(?!_)|\[\[term:(${TERM_TEXT})(?:\|([A-Za-z0-9_.:-]+))?\]\])`,
    'g'
  );

  // §C191 ①: per-module casing evidence, built once per module on first need —
  // the module's own glossary terms (its "twins") and its marker-stripped EN text.
  const caseContexts = new Map();
  const moduleCaseContext = (segId) => {
    const mod = String(segId).split(':')[0];
    if (!caseContexts.has(mod)) {
      const twins = new Map();
      const parts = [];
      for (const [id, text] of enSegments) {
        if (String(id).split(':')[0] !== mod) continue;
        parts.push(stripInlineMarkers(text));
        if (String(id).includes(':glossary-term:')) {
          const t = stripTermMarkersToText(text, equations, { trim: true });
          twins.set(t.toLowerCase(), t);
        }
      }
      caseContexts.set(mod, { twins, text: parts.join('\n') });
    }
    return caseContexts.get(mod);
  };

  for (const [segId, isText] of isSegments) {
    const enText = enSegments.get(segId);
    if (!enText) continue;

    // Extract EN term texts in order (skip bold markers), each with whether it
    // opens a sentence — the one position where its capital may be an accident.
    const enTermTexts = [];
    const enTermInitial = [];
    let enMatch;
    enMarkerPattern.lastIndex = 0;
    while ((enMatch = enMarkerPattern.exec(enText)) !== null) {
      const text = enMatch[2] ?? enMatch[3] ?? enMatch[6];
      // {{term}}text{{/term}} / __term__ / [[term:text|id]]; **bold** or {{b}} — skip
      if (text === undefined) continue;
      enTermTexts.push(text);
      enTermInitial.push(isSentenceInitial(stripInlineMarkers(enText.slice(0, enMatch.index))));
    }

    if (enTermTexts.length === 0) continue;

    // Replace IS term markers positionally (handles {{term}}, __term__, and
    // [[term:text|id]] formats)
    let termIndex = 0;
    const annotated = isText.replace(
      isTermPattern,
      (match, _full, newInner, legacyInner, bracketInner, bracketId, offset) => {
        const inner =
          newInner !== undefined
            ? newInner
            : legacyInner !== undefined
              ? legacyInner
              : bracketInner;
        if (termIndex >= enTermTexts.length) return match;

        // Strip inline markers from EN term text to plain text for annotations.
        // Annotations are reference hints "(e. english term)" — they don't exist in
        // source CNXML, so any CNXML tags (sub, sup, emphasis) inside them would be
        // overcounted by the fidelity check. Plain text avoids this side-effect and
        // also prevents raw API markers from leaking into IS segments.
        const enTermRaw = enTermTexts[termIndex];
        let enTerm = stripTermMarkersToText(enTermRaw, equations); // trim:false — site A's current behavior (#17)
        if (enTermInitial[termIndex]) {
          const ctx = moduleCaseContext(segId);
          enTerm = sentenceInitialGlossCase(enTerm, {
            twin: ctx.twins.get(enTerm.trim().toLowerCase()) ?? null,
            moduleText: ctx.text,
          });
        }
        termIndex++;

        // Skip if IS and EN terms are the same (case-insensitive)
        if (inner.toLowerCase() === enTerm.toLowerCase()) return match;
        if (isGlossedByText(isText.slice(offset + match.length), enTerm)) return match;

        annotatedCount++;
        if (bracketInner !== undefined) {
          // B4: annotation lands INSIDE the text field so the id stays opaque
          return bracketId !== undefined
            ? `[[term:${inner} (e. ${enTerm})|${bracketId}]]`
            : `[[term:${inner} (e. ${enTerm})]]`;
        }
        if (newInner !== undefined) {
          return `{{term}}${inner} (e. ${enTerm}){{/term}}`;
        }
        return `__${inner} (e. ${enTerm})__`;
      }
    );

    if (annotated !== isText) {
      isSegments.set(segId, annotated);
    }
  }

  return { segments: isSegments, annotatedCount };
}

/**
 * Restore inline emphasis/sub/sup markup in a translated glossary term
 * by matching against the original CNXML term element.
 *
 * The extraction strips inline markup from glossary terms (e.g., "heat (q)"
 * instead of "heat ([[i:q]])"). This function restores the markup by finding
 * the same text in the translated term (mathematical variables like q, C, m
 * are preserved exactly in translation).
 *
 * @param {string} translatedTerm - Translated term text (from getSeg)
 * @param {string} originalRawTerm - Original CNXML term content (with markup)
 * @returns {string} Term with inline markup restored
 */
function restoreGlossaryTermMarkup(translatedTerm, originalRawTerm) {
  if (!originalRawTerm || !originalRawTerm.includes('<')) return translatedTerm;

  let result = translatedTerm;

  // Restore MathML elements from original term. The extraction strips these,
  // losing formulas like (ΔG°f) from glossary terms. We append them to the
  // translated term since they're notation that should be language-independent.
  const mathBlocks = originalRawTerm.match(/<m:math[\s\S]*?<\/m:math>/g);
  if (mathBlocks) {
    // Count existing math in result to avoid duplicates
    const existingMath = (result.match(/<m:math/g) || []).length;
    for (let i = existingMath; i < mathBlocks.length; i++) {
      result = result + ' ' + mathBlocks[i];
    }
  }

  // Restore inline markup as whole NOTATION RUNS (a contiguous run of emphasis/sub/sup
  // elements plus the notation chars gluing them, e.g. "Δ<emphasis>H</emphasis><sub>lattice</sub>").
  // Anchor each run on its parenthesized plain form "(NA)" when the original parenthesizes
  // it (parens disambiguate a single letter like "(l)" from a letter inside the translated
  // word), else on the bare plain form — and only when that anchor occurs EXACTLY ONCE.
  // This never mis-anchors a bare letter onto the wrong occurrence (the old first-match bug:
  // <sub>A</sub>vogadrosartala); when the notation content was translated away (lattice→grind)
  // the anchor is absent and the run is left plain rather than corrupted.
  for (const { plain, markup, parenthesized } of collectNotationRuns(originalRawTerm)) {
    if (!plain || result.includes(markup)) continue;
    const anchor = parenthesized ? `(${plain})` : plain;
    const idx = result.indexOf(anchor);
    if (idx === -1 || result.indexOf(anchor, idx + 1) !== -1) continue; // absent or ambiguous → skip
    const replacement = parenthesized ? `(${markup})` : markup;
    result = result.slice(0, idx) + replacement + result.slice(idx + anchor.length);
  }

  return result;
}

/** Strip all XML tags from a fragment, leaving its text content. */
function stripInlineTags(s) {
  return s.replace(/<[^>]+>/g, '');
}

/**
 * Outermost <emphasis>/<sub>/<sup> element spans in `s`, balanced (a nested
 * <sub> inside an <emphasis> yields one span covering the whole <emphasis>).
 * @returns {Array<{start:number,end:number}>}
 */
function findTopLevelInlineElements(s) {
  const tagRe = /<(\/?)(?:emphasis|sub|sup)\b[^>]*>/g;
  const spans = [];
  let depth = 0;
  let start = -1;
  let m;
  while ((m = tagRe.exec(s)) !== null) {
    if (m[1] === '/') {
      depth--;
      if (depth === 0) spans.push({ start, end: m.index + m[0].length });
    } else {
      if (depth === 0) start = m.index;
      depth++;
    }
  }
  return spans;
}

/**
 * Group the original term's inline markup into notation runs — maximal contiguous
 * sequences of markup elements plus the non-space, non-paren "glue" chars between and
 * directly around them. Each run carries its verbatim markup, its plain (tag-stripped)
 * text, and whether the original wraps it in parentheses.
 * @param {string} original  original CNXML term inner
 * @returns {Array<{plain:string, markup:string, parenthesized:boolean}>}
 */
function collectNotationRuns(original) {
  const els = findTopLevelInlineElements(original);
  const isGlue = (c) => c !== undefined && /[^\s()]/.test(c);
  const runs = [];
  let i = 0;
  while (i < els.length) {
    let runStart = els[i].start;
    let runEnd = els[i].end;
    let j = i + 1;
    while (j < els.length) {
      const gap = original.slice(runEnd, els[j].start);
      if (gap.length === 0 || [...gap].every(isGlue)) {
        runEnd = els[j].end;
        j++;
      } else break;
    }
    while (runStart > 0 && isGlue(original[runStart - 1])) runStart--;
    while (runEnd < original.length && isGlue(original[runEnd])) runEnd++;
    const markup = original.slice(runStart, runEnd);
    runs.push({
      plain: stripInlineTags(markup),
      markup,
      parenthesized: original[runStart - 1] === '(' && original[runEnd] === ')',
    });
    i = j;
  }
  return runs;
}

/**
 * Load image mapping from a book's media directory.
 * Maps figureId → translated image info for swapping original images
 * with translated variants (e.g., from docx-import).
 * @param {string} bookDir - Book directory (e.g., 'books/liffraedi-2e')
 * @returns {Map<string, {outputName: string, extension: string}>} Map from figureId to image info
 */
function loadImageMapping(bookDir) {
  const mappingPath = path.join(bookDir, 'media', 'image-mapping.json');
  const map = new Map();
  try {
    const data = JSON.parse(fs.readFileSync(mappingPath, 'utf-8'));
    for (const entry of data) {
      if (entry.figureId && entry.outputName) {
        map.set(entry.figureId, entry);
      }
    }
  } catch {
    // No mapping file — nothing to swap
  }
  return map;
}

/**
 * Swap an image src path with a translated variant if one exists in the mapping.
 * Preserves the relative directory prefix (e.g., '../../media/').
 * @param {string} src - Original image src (e.g., '../../media/Figure_03_03_01.jpg')
 * @param {string} figureId - Figure element ID (e.g., 'fig-ch03_03_01')
 * @param {Map} imageMapping - Map from figureId to translated image info
 * @returns {{src: string, mimeType: string|null}} Swapped src and optional mime type
 */
function resolveTranslatedImage(src, figureId, imageMapping) {
  if (!imageMapping || !figureId || !imageMapping.has(figureId)) {
    return { src, mimeType: null };
  }
  const entry = imageMapping.get(figureId);
  // Preserve directory prefix from original src
  const lastSlash = src.lastIndexOf('/');
  const prefix = lastSlash >= 0 ? src.substring(0, lastSlash + 1) : '';
  const newSrc = prefix + entry.outputName;
  const mimeType = inferMimeType(entry.outputName);
  return { src: newSrc, mimeType };
}

/**
 * Infer MIME type from file extension.
 * @param {string} src - Image source filename
 * @returns {string} MIME type
 */
function inferMimeType(src) {
  const ext = src.split('.').pop().toLowerCase();
  const mimeTypes = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
  };
  return mimeTypes[ext] || 'image/jpeg';
}

/**
 * "From-scratch SVG" image-localization route (distinct from the legacy
 * figure-id mechanism in resolveTranslatedImage). Swap any <image> whose src
 * basename matches a translated variant, regardless of the enclosing element
 * (figure / example / exercise / standalone media). The figure-id mechanism
 * only reaches <figure> images; this pass reaches all of them because it keys
 * on the image basename, which render emits uniformly.
 *
 * Entries are matched by an exact `originalImage` basename (no extension); the
 * presence of that field is what distinguishes new-route entries from legacy
 * figure-id entries (which carry `figureId` and are left untouched here).
 *
 * @param {string} cnxml - Assembled module CNXML
 * @param {Array<{originalImage:string,outputName:string}>} basenameMap
 * @returns {string} CNXML with matching <image> srcs (and mime-types) swapped
 */
function applyImageBasenameSwaps(cnxml, basenameMap) {
  if (!cnxml || !Array.isArray(basenameMap) || basenameMap.length === 0) return cnxml;
  const byBasename = new Map();
  for (const e of basenameMap) {
    if (e && e.originalImage && e.outputName) byBasename.set(e.originalImage, e);
  }
  if (byBasename.size === 0) return cnxml;

  return cnxml.replace(/<image\b[^>]*?\/?>/g, (tag) => {
    const srcMatch = tag.match(/\ssrc="([^"]*)"/);
    if (!srcMatch) return tag;
    const file = srcMatch[1].split('/').pop();
    const basename = file.replace(/\.[^.]+$/, '');
    const entry = byBasename.get(basename);
    if (!entry) return tag;
    const prefix = srcMatch[1].slice(0, srcMatch[1].length - file.length);
    const newSrc = prefix + entry.outputName;
    const mimeType = inferMimeType(entry.outputName);
    let updated = tag.replace(/\ssrc="[^"]*"/, ` src="${newSrc}"`);
    updated = /\smime-type="[^"]*"/.test(updated)
      ? updated.replace(/\smime-type="[^"]*"/, ` mime-type="${mimeType}"`)
      : updated.replace(/<image\b/, `<image mime-type="${mimeType}"`);
    return updated;
  });
}

// loadImageBasenameMap moved to ./lib/image-basename-map.cjs — see the header
// there. It is re-exported below so cnxml-render.js's existing import of it
// FROM THIS FILE keeps working; the binding is the same function object, which
// tools/__tests__/image-basename-map.test.js asserts by identity so a second
// copy cannot quietly appear on either side.

/**
 * Escape XML special characters.
 * @param {string} text - Text to escape
 * @returns {string} Escaped text
 */
function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build a media element from metadata.
 * @param {Object} media - Media metadata
 * @returns {string} CNXML media element
 */
function buildMediaElement(media) {
  const idAttr = media.id ? ` id="${media.id}"` : '';
  const classAttr = media.class ? ` class="${media.class}"` : '';
  // §C81: backstop only — the caller (reverseInlineMarkup's caller, in getSeg) resolves
  // each inline-media entry's alt to a plain string before this ever runs. No getSeg is
  // passed here on purpose: an unresolved {segmentId,text} object still falls back to its
  // English text instead of reaching a published page as "[object Object]".
  const altValue = readAlt(media.alt);
  const altAttr = altValue ? ` alt="${escapeXml(altValue)}"` : '';

  if (media.embedSrc) {
    const w = media.width ? ` width="${escapeXml(media.width)}"` : '';
    const h = media.height ? ` height="${escapeXml(media.height)}"` : '';
    return `<media${idAttr}${classAttr}${altAttr}><iframe${w}${h} src="${escapeXml(media.embedSrc)}"/></media>`;
  }

  const mimeType = media.mimeType || inferMimeType(media.src);
  return `<media${idAttr}${classAttr}${altAttr}><image mime-type="${mimeType}" src="${media.src}"/></media>`;
}

/**
 * Reverse inline markup back to CNXML.
 * Converts markdown-style markup back to CNXML inline elements.
 * @param {string} text - Text with inline markup
 * @param {Object} equations - Equations map
 * @param {Array} inlineMedia - Inline media metadata
 * @param {Array} inlineTables - Inline table structures
 * @returns {string} CNXML-compatible text
 */
/**
 * Whether a segment's text carries a new-format (bracket/brace) marker. reverseInlineMarkup converts the legacy
 * forms (`**x**`, `*x*`, `__x__`, `~x~`, `^x^`) only when this is false. Exported so the editor's toolbar can be
 * held to the same decision: server/public/js/marker-integrity.js `isBracketDialect` carries this regex verbatim,
 * and server/__tests__/markerDialectAgreement.test.js asserts the two agree on every segment of the corpus (§C248).
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasApiMarkers(text) {
  return /\{\{[ib]\}\}|\{\{[ib]:|\{\{term\}\}|\{\{fn\}\}|\[\[sub:|\[\[sup:|\[\[i:|\[\[b:|\[\[term:|\[\[fn:|\[\[u:|\[\[em:|\[\[span:|\[\[sc:/.test(
    text
  );
}
const segmentHasApiMarkers = hasApiMarkers;

function reverseInlineMarkup(
  text,
  equations,
  inlineMedia = [],
  inlineTables = [],
  inlineAttrs = null,
  blockEquationIds = null,
  blockMediaIds = null,
  context = null
) {
  let result = text;

  // Detect if this segment was API-translated by looking for new-format markers.
  // API segments use {{i}}, {{b}}, {{term}}, {{fn}}, [[sub:]], [[sup:]] — so legacy
  // patterns (*text*, ~text~, ^text^) would be false positives from translated content.
  const hasApiMarkers = segmentHasApiMarkers(text);

  // B4: id-anchored markers make the positional attr restore unnecessary AND
  // unsafe (an attr-less [[term:text]] must not consume a positional slot).
  // One extraction produced the segment, so formats never mix within it.
  const hasIdAnchoredMarkers = /\[\[(?:term|fn):/.test(text);

  // A new-format segment carries class in the [[em:text|class]] marker itself;
  // its emphases sidecar entries are vestigial and must not trigger the
  // positional path or its mismatch warning.
  const hasEmBrackets = /\[\[em:/.test(text);

  // B4 hardening: report a positional count mismatch loudly and let the caller
  // aggregate it. Missing attrs beat silently-wrong attrs.
  const reportAttrMismatch = (family, expected, found) => {
    const segLabel = context && context.segmentId ? ` [${context.segmentId}]` : '';
    console.warn(
      `  Warning: inline-attrs count mismatch${segLabel} — ${family}: sidecar has ${expected}, ` +
        `text has ${found}. Attaching NO ${family} attributes for this segment ` +
        `(a dropped/duplicated marker would mis-assign ids positionally).`
    );
    if (context && Array.isArray(context.attrMismatches)) {
      context.attrMismatches.push({ segmentId: context.segmentId, family, expected, found });
    }
  };

  // Remove backslash escapes from MT (e.g., \[\[MATH:1\]\] → [[MATH:1]])
  result = result.replace(/\\\[/g, '[');
  result = result.replace(/\\\]/g, ']');

  // Remove backslash escapes from emphasis markers (e.g., \*text\* → *text*)
  result = result.replace(/\\\*/g, '*');

  // Restore newline and space placeholders to CNXML
  result = result.replace(/\[\[BR\]\]/g, '<newline/>');
  result = result.replace(/\[\[SPACE(?::(\d+))?\]\]/g, (match, count) => {
    return count && parseInt(count, 10) > 1 ? `<space count="${count}"/>` : '<space/>';
  });

  // Restore math placeholders (with equation wrappers if present)
  result = result.replace(/\[\[MATH:(\d+)\]\]/g, (match, num) => {
    const mathId = `math-${num}`;
    if (equations[mathId]) {
      const eq = equations[mathId];
      // Skip entirely if this equation is already handled as a block-level element
      // by buildEquation() — otherwise we'd produce a duplicate <equation>+<m:math>.
      if (eq.equationId && blockEquationIds && blockEquationIds.has(eq.equationId)) {
        return '';
      }
      // Wrap in <equation> if the original had one (equationId stored during extraction)
      if (eq.equationId) {
        const classAttr = eq.equationClass ? ` class="${eq.equationClass}"` : '';
        return `<equation id="${eq.equationId}"${classAttr}>${eq.mathml}</equation>`;
      }
      return eq.mathml;
    }
    console.error(
      `  Warning: Unresolved math placeholder ${match} (no ${mathId} in equations.json)`
    );
    return match;
  });

  // Restore inline media placeholders
  result = result.replace(/\[\[MEDIA:(\d+)\]\]/g, (match, num) => {
    const placeholder = `[[MEDIA:${num}]]`;
    const media = inlineMedia.find((m) => m.placeholder === placeholder);
    if (media) {
      // OC-E Layer 2: suppress if this media is a list-item block child re-emitted
      // in place by buildList (avoid a duplicate <media>).
      if (media.id && blockMediaIds && blockMediaIds.has(media.id)) {
        return '';
      }
      return buildMediaElement(media);
    }
    return match; // Keep placeholder if not found
  });

  // Restore embedded table placeholders
  // Note: buildTable function is defined later in the file
  result = result.replace(/\[\[TABLE:([^\]]+)\]\]/g, (match, tableId) => {
    const tableData = inlineTables.find((t) => t.tableId === tableId);
    if (tableData && tableData.structure) {
      // We'll build the table inline - this is handled after we have access to getSeg
      // For now, keep the placeholder and handle it in buildPara
      return match;
    }
    return match; // Keep placeholder if not found
  });

  // ── Bracket markers: innermost-first resolution ───────────────────
  // Nested bracket markers like [[sup:[[i:x]]−1]] and [[i:[[sub:p]]]]
  // require processing from the inside out. Each iteration converts
  // leaf-level markers — those whose content has no [[ or ]] sequences.
  // Single brackets are allowed (e.g., chemical notation [NO], [O₃]).
  // After conversion, outer markers become leaf-level for the next iteration.
  // Resolve leaf-level emphasis/sub/sup markers to a fixpoint, innermost-first.
  // Called again after link conversion so [[i:[[link:…]]]] (emphasis wrapping a
  // link) resolves once the inner link becomes a leaf (F5).
  function resolveBracketEmphasis(s) {
    let changed = true;
    while (changed) {
      const before = s;

      // Leaf-level emphasis: [[i:text]] and [[b:text]] where text has no [[ or ]]
      s = s.replace(
        /\[\[i:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g,
        '<emphasis effect="italics">$1</emphasis>'
      );
      s = s.replace(
        /\[\[b:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g,
        '<emphasis effect="bold">$1</emphasis>'
      );

      // §C118: [[span:text|class]] belongs INSIDE this fixed-point loop, not in a
      // pass of its own, because span and emphasis nest in BOTH directions on the
      // real corpus:
      //   <span class="magenta-text">1<emphasis effect="italics">s</emphasis></span>
      //     -> [[span:1[[i:s]]|magenta-text]]      (span outside — emphasis must resolve first)
      //   <emphasis effect="bold"><span class="red-text">STEP 1</span></emphasis>
      //     -> [[b:[[span:STEP 1|red-text]]]]      (span inside — span must resolve first)
      // A single ordered pass can satisfy one and not the other; the loop satisfies
      // both by resolving whichever is leaf-level this round and re-testing. Placing
      // it after the loop instead left `[[b:<span …>STEP 1</span>]]` unresolved on
      // m00035/37/38 — caught by assertNoMarkerResidue, which is why it surfaced as a
      // loud error rather than a silently mangled page.
      s = s.replace(
        /\[\[span:((?:(?!\[\[|\]\])[\s\S])+)\|([^\]|]+)\]\]/g,
        '<span class="$2">$1</span>'
      );

      // §C178 — [[sc:text]] (<emphasis effect="smallcaps">, the D/L carbohydrate
      // notation) BELONGS INSIDE THIS LOOP, and that is measured, not stylistic.
      // Its own content is always plain text on the real corpus (D ×86, L ×28,
      // BC ×2 — never wrapping markup), so it is always leaf-level itself and a
      // single pass would resolve it fine in isolation.
      //
      // 🔴 THE REASON IS THE OTHER DIRECTION: 10 of the 116 sit INSIDE another
      // inline element (parent `emphasis` ×6, `term` ×2, `link` ×2), which extracts
      // as `[[i:…[[sc:D]]…]]`. The `[[i:` pattern above forbids `[[` in its body,
      // so that outer marker is NOT leaf-level until `sc` is resolved.
      //
      // ⚠️ AND THE MECHANISM IS `term`, NOT `emphasis` — a first version of this
      // comment named the wrong one. MEASURED by counterfactual: move this
      // replace to the `[[u:]]` site after the loop and the corpus run THROWS,
      // `assertNoMarkerResidue` catching two unresolved
      // `[[term:<emphasis effect="smallcaps">D</emphasis> sugars|term-00001]]`
      // on m00301. The emphasis-parent cases (×6) survive that move, because
      // `resolveBracketEmphasis` is called AGAIN after the link conversion (the
      // C1 re-resolve) and rescues them. `[[term:` is converted BEFORE that
      // re-resolve and forbids `[[` in its body, so the term-parent instances
      // (×2) are what genuinely require this placement.
      // ▶ The failure is LOUD, not silent — which is the good case, not the safe
      // one: it refuses the module rather than publishing a literal marker.
      s = s.replace(
        /\[\[sc:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g,
        '<emphasis effect="smallcaps">$1</emphasis>'
      );

      // Leaf-level sub/sup: [[sub:content]] and [[sup:content]] where content has no [[ or ]].
      // Inner legacy {{i}}/{{b}} handled for backward compat with older segments.
      s = s.replace(/\[\[sub:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g, (match, content) => {
        const inner = content
          .replace(/\{\{b\}\}([\s\S]*?)\{\{\/b\}\}/g, '<emphasis effect="bold">$1</emphasis>')
          .replace(/\{\{i\}\}([\s\S]*?)\{\{\/i\}\}/g, '<emphasis effect="italics">$1</emphasis>');
        return `<sub>${inner}</sub>`;
      });
      s = s.replace(/\[\[sup:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g, (match, content) => {
        const inner = content
          .replace(/\{\{b\}\}([\s\S]*?)\{\{\/b\}\}/g, '<emphasis effect="bold">$1</emphasis>')
          .replace(/\{\{i\}\}([\s\S]*?)\{\{\/i\}\}/g, '<emphasis effect="italics">$1</emphasis>');
        return `<sup>${inner}</sup>`;
      });

      changed = s !== before;
    }
    return s;
  }

  result = resolveBracketEmphasis(result);

  // Restore API-safe {{i}}text{{/i}} and {{b}}text{{/b}} emphasis markers to CNXML.
  // Legacy paired marker format — kept for backward compatibility.
  // (Runs after bracket loop since bracket content may contain legacy markers)
  result = result.replace(
    /\{\{b\}\}([\s\S]*?)\{\{\/b\}\}/g,
    '<emphasis effect="bold">$1</emphasis>'
  );
  result = result.replace(
    /\{\{i\}\}([\s\S]*?)\{\{\/i\}\}/g,
    '<emphasis effect="italics">$1</emphasis>'
  );

  // Handle hybrid {{i:text}} format — API occasionally converts [[brackets]]
  // to {{braces}}. Same self-contained pattern, different delimiters.
  result = result.replace(/\{\{i:([^}]+)\}\}/g, '<emphasis effect="italics">$1</emphasis>');
  result = result.replace(/\{\{b:([^}]+)\}\}/g, '<emphasis effect="bold">$1</emphasis>');

  // IMPORTANT: Extract MathML blocks before applying term wrapping to prevent
  // term markers from being applied inside MathML (which causes malformed XML)
  const mathBlocks = [];
  result = result.replace(/<m:math>[\s\S]*?<\/m:math>/g, (match) => {
    mathBlocks.push(match);
    return `{{MATHBLOCK:${mathBlocks.length - 1}}}`;
  });

  // Convert ++text++ underline markers — used by current extraction for ALL segments
  // (underline has no API-safe {{u}} variant, so ++text++ is always the format)
  result = result.replace(/\+\+(.+?)\+\+/g, '<emphasis effect="underline">$1</emphasis>');

  // §C16(a): a LITERAL asterisk is not markup. Extraction never emits `*` as
  // markup, so every `*` in the EN source is literal text (σ*, π*, P*); getSeg
  // passes their count. When this segment holds no more asterisks than that,
  // none can be an editor's Ctrl+I, and the asterisk converters stand down —
  // otherwise 8-4's `(σ, σ*, π, π*)` reads `σ<em>, π, π</em>`. Decided from the
  // read-only source, never by comparing translated strings.
  const literalAsterisks =
    context && Number.isInteger(context.literalAsterisks) ? context.literalAsterisks : 0;
  const asterisksAreLiteral = (text.match(/\*/g) || []).length <= literalAsterisks;

  // BACKWARD COMPAT: Legacy patterns only for non-API segments.
  // API segments use {{i}}/{{b}}/[[sub:]]/[[sup:]] — legacy *text*, ~text~, ^text^
  // would create false-positive markup from translated content (chemical formulas, etc.)
  if (!hasApiMarkers && !asterisksAreLiteral) {
    // Convert legacy combined sub/sup + emphasis patterns.
    // Old extraction used ~*t*~ for <sub><emphasis>t</emphasis></sub>.
    // Bold variants first (** before *) to avoid partial matching.
    result = result.replace(
      /~\*\*([^*~]+)\*\*~/g,
      '<sub><emphasis effect="bold">$1</emphasis></sub>'
    );
    result = result.replace(
      /~\*([^*~]+)\*~/g,
      '<sub><emphasis effect="italics">$1</emphasis></sub>'
    );
    result = result.replace(
      /\^\*\*([^*^]+)\*\*\^/g,
      '<sup><emphasis effect="bold">$1</emphasis></sup>'
    );
    result = result.replace(
      /\^\*([^*^]+)\*\^/g,
      '<sup><emphasis effect="italics">$1</emphasis></sup>'
    );

    // Convert legacy markdown emphasis markers to CNXML
    result = result.replace(/\*\*([^*]+)\*\*/g, '<emphasis effect="bold">$1</emphasis>');
    result = result.replace(/\*([^*]+)\*/g, '<emphasis effect="italics">$1</emphasis>');
  }

  // Convert class-only emphasis markers {=text=} back to CNXML.
  // Restore class from sidecar by occurrence index — HARDENED: on a count
  // mismatch, convert without class instead of mis-assigning positionally.
  // New-format [[em:]] segments skip this path entirely (the marker carries
  // its own class; the sidecar is vestigial for them — see hasEmBrackets).
  if (inlineAttrs && inlineAttrs.emphases && !hasEmBrackets) {
    const found = (result.match(/\{=(.+?)=\}/g) || []).length;
    const expected = inlineAttrs.emphases.length;
    if (found !== expected) {
      reportAttrMismatch('emphases', expected, found);
      result = result.replace(/\{=(.+?)=\}/g, '<emphasis>$1</emphasis>');
    } else {
      let emphasisIndex = 0;
      result = result.replace(/\{=(.+?)=\}/g, (match, inner) => {
        const attrs = inlineAttrs.emphases[emphasisIndex] || null;
        emphasisIndex++;
        if (attrs && attrs.class) {
          return `<emphasis class="${attrs.class}">${inner}</emphasis>`;
        }
        return `<emphasis>${inner}</emphasis>`;
      });
    }
  } else {
    // No sidecar (or new-format [[em:]] segment) — convert any {=...=} to
    // plain emphasis (no-op for [[em:]] segments; formats never mix).
    result = result.replace(/\{=(.+?)=\}/g, '<emphasis>$1</emphasis>');
  }

  // API-safe term markers: {{term}}text{{/term}} → <term>text</term>
  // Must come BEFORE legacy __term__ handler so new format takes priority
  result = result.replace(/\{\{term\}\}([\s\S]*?)\{\{\/term\}\}/g, '<term>$1</term>');

  // BACKWARD COMPAT: Convert legacy term markers back to CNXML (non-API only).
  // API segments use {{term}} (already converted above); any remaining __text__
  // would be false positives from translated content.
  if (!hasApiMarkers) {
    // Handle both normal (__term__) and MT-escaped (\_\_term\_\_) markers.
    //
    // C16(a'): the (?<!_) / (?!_) guards keep the delimiters from being part of a
    // LONGER underscore run. Without them the regex matched ACROSS two
    // fill-in-the-blank blanks — taking the last two underscores of the first
    // blank, the connecting prose, and the first two of the second — and shipped
    // `______<dfn class="term"> og  (e.  and )</dfn>______` to readers in three
    // published pages. It also ate a legitimate __term__ standing next to a blank,
    // because the blank's tail paired with the term's opening delimiter.
    // A `__` that abuts more underscores is a blank, never a term marker.
    // ⚠️ The ESCAPED dialect needs `\_`-aware guards, not `_`-aware ones. A bare
    // (?!_) here is INERT: an escaped run is `\ _ \ _ \ _ \ _`, so the character
    // following a `\_\_` delimiter is always a BACKSLASH and the lookahead can
    // never fail — measured 0 of 36 escaped cases before this was corrected,
    // while the code comment claimed a protection that did not exist.
    result = result.replace(/(?<!\\?_)\\_\\_([^_]+)\\_\\_(?!\\?_)/g, '<term>$1</term>');
    result = result.replace(/(?<!_)__([^_]+)__(?!_)/g, '<term>$1</term>');
  }

  // Restore MathML blocks after term wrapping
  result = result.replace(/\{\{MATHBLOCK:(\d+)\}\}/g, (match, index) => {
    return mathBlocks[parseInt(index)];
  });

  // Restore sup/sub inside terms — handle both new [[sub:...]] and legacy ~..~ formats
  result = result.replace(/<term>([\s\S]*?)<\/term>/g, (match, inner) => {
    const restored = inner
      .replace(/\[\[sub:([^\]]+)\]\]/g, '<sub>$1</sub>')
      .replace(/\[\[sup:([^\]]+)\]\]/g, '<sup>$1</sup>')
      .replace(/\^([^^]{1,15})\^/g, '<sup>$1</sup>')
      .replace(/~([^~]{1,15})~/g, '<sub>$1</sub>');
    return `<term>${restored}</term>`;
  });

  // API-safe bracket link formats — unambiguous, no false positives
  // [[xref:target-id]] or [[xref:text|target-id]]
  result = result.replace(/\[\[xref:([^\]|]+)\|([^\]]+)\]\]/g, '<link target-id="$2">$1</link>');
  result = result.replace(/\[\[xref:([^\]]+)\]\]/g, '<link target-id="$1"/>');

  // [[docref:doc#target]] or [[docref:text|doc#target]] or [[docref:text|doc]]
  result = result.replace(
    /\[\[docref:([^\]|]+)\|([^\]#]+)#([^\]]+)\]\]/g,
    '<link document="$2" target-id="$3">$1</link>'
  );
  result = result.replace(/\[\[docref:([^\]|]+)\|([^\]]+)\]\]/g, '<link document="$2">$1</link>');
  result = result.replace(
    /\[\[docref:([^\]#]+)#([^\]]+)\]\]/g,
    '<link document="$1" target-id="$2"/>'
  );
  result = result.replace(/\[\[docref:([^\]]+)\]\]/g, '<link document="$1"/>');

  // [[link:text|url]]
  result = result.replace(/\[\[link:([^\]|]+)\|([^\]]+)\]\]/g, '<link url="$2">$1</link>');

  // F5: an emphasis marker that wrapped a link (e.g. [[i:[[link:…]]]]) is only now
  // leaf-level (its inner link became a <link>). Re-resolve emphasis to catch it.
  result = resolveBracketEmphasis(result);

  // BACKWARD COMPAT: Legacy link formats (for segments not yet re-translated)
  // Self-closing document cross-references (e.g., [m68674#fs-idm81346144])
  result = result.replace(/\[(m\d+)#([^\]]+)\]/g, '<link document="$1" target-id="$2"/>');

  // Self-closing document links without target-id (e.g., [doc:m68860])
  result = result.replace(/\[doc:(m\d+)\]/g, '<link document="$1"/>');

  // Self-closing cross-references (e.g., [#CNX_Chem_05_02_Fig])
  result = result.replace(/\[#([A-Za-z_][\w.-]+)\]/g, '<link target-id="$1"/>');

  // Links with text — only match valid reference patterns
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, linkText, url) => {
    if (url.startsWith('doc:m')) {
      return `<link document="${url.substring(4)}">${linkText}</link>`;
    } else if (url.startsWith('#') && /^#[A-Za-z_][\w.-]+$/.test(url)) {
      return `<link target-id="${url.substring(1)}">${linkText}</link>`;
    } else if (/^m\d+#/.test(url)) {
      const [doc, target] = url.split('#');
      return `<link document="${doc}" target-id="${target}">${linkText}</link>`;
    } else if (url.startsWith('http://') || url.startsWith('https://')) {
      return `<link url="${url}">${linkText}</link>`;
    }
    return match;
  });

  // Convert legacy sub/sup back — only for non-API segments.
  // API segments already use [[sub:]] and [[sup:]] (converted above).
  if (!hasApiMarkers) {
    // First handle isotope notations: space + ^number^ + letter (e.g., " ^14^C")
    result = result.replace(/\s\^([0-9]+)\^([A-Z][a-z]?)/g, ' <sup>$1</sup>$2');

    // General sub/sup that are part of words
    // Requires non-whitespace before tilde/caret and no whitespace in capture
    result = result.replace(/(?<=[^\s~])~([^\s~]{1,15})~/g, '<sub>$1</sub>');
    result = result.replace(/(?<=[^\s^])\^([^\s^]{1,15})\^/g, '<sup>$1</sup>');
  }

  // API-safe footnote markers: {{fn}}text{{/fn}} → <footnote>text</footnote>
  // Must come BEFORE legacy [footnote:] handler so new format takes priority
  result = result.replace(/\{\{fn\}\}([\s\S]*?)\{\{\/fn\}\}/g, '<footnote>$1</footnote>');

  // BACKWARD COMPAT: Convert legacy footnotes back — handle both English and MT-translated Icelandic
  // Use lazy [\s\S]+? with lookahead to handle footnotes containing ] (e.g., math placeholders)
  result = result.replace(
    / \[(?:footnote|neðanmálsgrein): ([\s\S]+?)\](?=\s|$|[.,;:<\[])/g,
    '<footnote>$1</footnote>'
  );

  // ── B4: id-anchored bracket markers (term/fn/u/em) ────────────────
  // Text-first pipe like [[xref:text|id]]; the id (an XML NCName) rides in the
  // marker so restoration is content-anchored — a dropped marker can no longer
  // shift downstream ids. Runs AFTER link conversion + resolveBracketEmphasis,
  // so inner markers in the text field have already resolved to XML and the
  // content-exclusion groups below only ever see [[/]]-free text. GREEDY text
  // + trailing id-charset constraint anchors the split on the LAST pipe
  // (MathML restored into term text may legitimately contain |).
  result = result.replace(
    /\[\[term:((?:(?!\[\[|\]\])[\s\S])+)\|([A-Za-z0-9_.:-]+)\]\]/g,
    (match, inner, id) => {
      const entry =
        inlineAttrs && inlineAttrs.terms ? inlineAttrs.terms.find((t) => t && t.id === id) : null;
      if (inlineAttrs && inlineAttrs.terms && !entry) {
        // Loud miss: either the API corrupted the id or the sidecar is stale.
        console.warn(
          `  Warning: [[term:…|${id}]] id not found in inline-attrs sidecar — ` +
            `keeping the marker-carried id without class`
        );
      }
      const classAttr = entry && entry.class ? ` class="${entry.class}"` : '';
      return `<term${classAttr} id="${id}">${inner}</term>`;
    }
  );
  // B4 hardening: the bare (no-payload) fallback content group must ALSO
  // exclude `|` — otherwise a marker whose id failed the charset check above
  // (e.g. a corrupted/space-containing id) would fall through here and the
  // pipe + mangled id would be silently swallowed into visible text instead
  // of surviving for assertNoMarkerResidue to catch.
  result = result.replace(/\[\[term:((?:(?!\[\[|\]\])[^|])+)\]\]/g, '<term>$1</term>');

  result = result.replace(
    /\[\[fn:((?:(?!\[\[|\]\])[\s\S])+)\|([A-Za-z0-9_.:-]+)\]\]/g,
    '<footnote id="$2">$1</footnote>'
  );
  result = result.replace(/\[\[fn:((?:(?!\[\[|\]\])[^|])+)\]\]/g, '<footnote>$1</footnote>');

  result = result.replace(
    /\[\[u:((?:(?!\[\[|\]\])[\s\S])+)\]\]/g,
    '<emphasis effect="underline">$1</emphasis>'
  );
  result = result.replace(
    /\[\[em:((?:(?!\[\[|\]\])[\s\S])+)\|([^\]|]+)\]\]/g,
    '<emphasis class="$2">$1</emphasis>'
  );

  // C1: an emphasis marker that wrapped a term/footnote (e.g. [[i:[[term:…|id]]]]
  // from <emphasis><term>…</term></emphasis>) is only NOW leaf-level — its inner
  // [[term:]]/[[fn:]] became <term>/<footnote> XML in the block above. Re-resolve
  // emphasis to finish it, mirroring the F5 precedent applied after link conversion
  // (:1477). Without this pass the [[i:]]/[[b:]] wrapper survives as residue and
  // assertNoMarkerResidue aborts the whole --chapter batch.
  result = resolveBracketEmphasis(result);

  // Restore inline attributes from sidecar metadata (term class, footnote id, etc.)
  if (inlineAttrs && !hasIdAnchoredMarkers) {
    // Restore term attributes by occurrence index
    if (inlineAttrs.terms) {
      const found = (result.match(/<term>/g) || []).length;
      const expected = inlineAttrs.terms.length;
      if (found !== expected) {
        reportAttrMismatch('terms', expected, found);
      } else {
        let termIndex = 0;
        result = result.replace(/<term>/g, () => {
          const attrs = inlineAttrs.terms[termIndex] || null;
          termIndex++;
          if (attrs) {
            const parts = ['<term'];
            if (attrs.class) parts.push(` class="${attrs.class}"`);
            if (attrs.id) parts.push(` id="${attrs.id}"`);
            parts.push('>');
            return parts.join('');
          }
          return '<term>';
        });
      }
    }
    // Restore footnote attributes by occurrence index
    if (inlineAttrs.footnotes) {
      const found = (result.match(/<footnote>/g) || []).length;
      const expected = inlineAttrs.footnotes.length;
      if (found !== expected) {
        reportAttrMismatch('footnotes', expected, found);
      } else {
        let footnoteIndex = 0;
        result = result.replace(/<footnote>/g, () => {
          const attrs = inlineAttrs.footnotes[footnoteIndex] || null;
          footnoteIndex++;
          if (attrs && attrs.id) {
            return `<footnote id="${attrs.id}">`;
          }
          return '<footnote>';
        });
      }
    }
  }

  // Safely escape XML entities: protect known-good CNXML tags with placeholders,
  // escape ALL remaining < and &, then restore the placeholders.
  // This prevents user-typed HTML (e.g. <script>, <div>) from passing through unescaped.
  const cnxmlTags = [];
  result = result.replace(
    // §C118: `span` belongs on this allowlist because it IS a CNXML tag in this
    // corpus — organic's 1,071 reaction-colouring spans, which OpenStax ships and
    // CLAUDE.md's clean-CNXML ruling keeps. Without it the [[span:]] conversion
    // above is undone right here: the rebuilt `<span class="magenta-text">` was
    // escaped to `&lt;span class="magenta-text">`, so the marker resolved, the
    // residue check passed, and the output was still wrong. That is the whole
    // reason this is a THIRD site rather than the expected two.
    // ⚠️ This list is a real boundary — it is what stops translated prose
    // containing literal `<script>`/`<div>` from reaching the output unescaped.
    // Add a tag only when the corpus genuinely carries it as CNXML.
    /<(\/?)(term|emphasis|sup|sub|span|newline|space|footnote|link|equation|media|image|m:math|m:[a-z]+)([\s>\/])/g,
    (match) => {
      cnxmlTags.push(match);
      return `\x00CNXML:${cnxmlTags.length - 1}\x00`;
    }
  );
  // Also protect self-closing tags like <newline/>, <space/>, <link ... />, <iframe ... />
  result = result.replace(/<(newline|space|link|image|iframe)\s[^>]*\/>/g, (match) => {
    cnxmlTags.push(match);
    return `\x00CNXML:${cnxmlTags.length - 1}\x00`;
  });
  // Protect full MathML blocks (already restored from placeholders above)
  result = result.replace(/<m:math>[\s\S]*?<\/m:math>/g, (match) => {
    cnxmlTags.push(match);
    return `\x00CNXML:${cnxmlTags.length - 1}\x00`;
  });

  // Now safely escape ALL remaining < and &
  // §C118: the lookahead must also spare NUMERIC character references. It listed the
  // five NAMED entities and nothing else, so `&#8201;` (thin space) had its `&`
  // escaped and became `&amp;#8201;` — READER-VISIBLE, because the page then prints
  // the text "&#8201;" instead of the space. Measured on organic m00038: rendering
  // from source gives 28 thin spaces and 0 literal entities; via the pipeline, 0 and
  // 28. Exposure 627 references across 89 of 342 organic modules, 12 in chemistry.
  // ⚠️ Matched by FORM (`&#\d+;`, `&#x[0-9a-fA-F]+;`), never by code point — the bug
  // was an enumeration and a longer enumeration is the same bug. The corpus already
  // carries 221 hex references, and the next module may use any character at all.
  // ⚠️ The escape itself is load-bearing: a bare `&` in translated prose must still
  // become `&amp;` or the output is not well-formed. Hence a lookahead, not a deletion.
  // NB: the sibling escapeXml() above escapes every `&` on purpose — it takes RAW,
  // never-escaped values (an alt string), not mixed content. A related latent
  // double-encode on the RENDER side (escapeAttr over entity-bearing attrs) is
  // already logged separately and is not touched here.
  result = result.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');
  result = result.replace(/</g, '&lt;');

  // Restore CNXML tags
  result = result.replace(/\x00CNXML:(\d+)\x00/g, (_, i) => cnxmlTags[parseInt(i)]);

  return result;
}

// =====================================================================
// CNXML RECONSTRUCTION
// =====================================================================

/**
 * Build CNXML from structure and segments.
 * @param {Object} structure - Document structure from structure.json
 * @param {Map<string, string>} segments - Translated segments
 * @param {Object} equations - Equations from equations.json
 * @param {string} originalCnxml - Original CNXML content for reference
 * @param {Object} options - Build options
 * @returns {string} Complete CNXML document
 */

/**
 * Recursively collect figure IDs and their caption segment IDs from the structure.
 * Used to translate figure captions inside notes.
 */
function collectFigureCaptions(elements, map) {
  for (const el of elements) {
    if (el.type === 'figure' && el.id && el.caption && el.caption.segmentId) {
      map[el.id] = el.caption.segmentId;
    }
    if (el.content) {
      collectFigureCaptions(el.content, map);
    }
  }
}

/**
 * Recursively map every `<figure>` id to its media's alt segment (§C89).
 *
 * Deliberately mirrors `collectFigureCaptions` above, because it solves the same
 * problem: a figure kept inside a `<note>`/`<example>`/`<exercise>` is emitted by
 * that container's builder from PRESERVED CNXML, and those builders hold the
 * container's structure node — not the figure's. Without a lookup keyed on figure
 * id they cannot reach the translation at all.
 *
 * Captions already had this map; alt did not, which is why 83 note-nested and 32
 * example-nested alt translations were still discarded after `buildFigure` itself
 * was fixed. Measured 2026-08-16.
 *
 * @param {Array} elements structure nodes
 * @param {Record<string,{mediaId: string, segmentId: string}>} map out-param
 */
function collectFigureAlts(elements, map) {
  for (const el of elements) {
    // ⚠️ `el.media.id` is NOT required — 243 of organic's 1,918 alt translations
    // (12.7%, 110 modules) are on ID-LESS media, and requiring an id skipped every
    // one. A null mediaId means "the figure's first media", which is exactly what
    // the extractor captured (processFigure records only the first).
    if (el.type === 'figure' && el.id && el.media && el.media.alt?.segmentId) {
      map[el.id] = { mediaId: el.media.id || null, segmentId: el.media.alt.segmentId };
    }
    if (el.content) {
      collectFigureAlts(el.content, map);
    }
  }
}

/**
 * §C88 — recursively map every BARE `<media>` structure node's id to its alt
 * segment. The §C89 companion, `collectFigureAlts`, keys on FIGURE id and so
 * cannot reach these: all 197 chemistry instances are bare `<media>` with no
 * `<figure>` ancestor (measured 0 of 197).
 *
 * ⚠️ Keyed on the MEDIA's own id, and an id is REQUIRED here — unlike
 * collectFigureAlts, where a null mediaId legitimately means "the figure's
 * first media". A bare media has no enclosing element to anchor on, so an
 * id-less one cannot be addressed at inject and is skipped rather than guessed.
 * All 197 in scope carry an id (measured).
 *
 * ⚠️ §C88 Task 4 fix-round-1 (2026-08-18) — an `exercise` structure node has NO
 * `.content` of its own; its children live at `.problem.content`/`.solution.content`
 * instead (`processExercise`, cnxml-extract.js:1795-1830), so the `.content` walk
 * below never reached a bare `<media>` Task 4 emits there. Measured: chemistry
 * `reached` was stuck at 951 while `emitted` moved to 1004 — 53 alt segments
 * extracted, translated, and silently discarded at inject, across exactly the 24
 * modules Task 4 touched. Two EXPLICIT descent paths fix it, matching this file's
 * own idiom (`collectTableNodes` immediately below takes the same explicit
 * approach) rather than a generic "recurse into any array-valued property" walker
 * — a generic walker's failure mode is silently descending into an array nobody
 * intended, which is exactly the class of invisible defect this branch closes.
 * `table` has the same shape of gap (`.rows[].cells`, not `.content`) — Task 7
 * adds that third explicit path below.
 *
 * @param {Array} elements structure nodes
 * @param {Record<string,{segmentId: string}>} map out-param
 */
function collectMediaAlts(elements, map) {
  for (const el of elements) {
    if (el.type === 'media' && el.id && el.alt?.segmentId) {
      map[el.id] = { segmentId: el.alt.segmentId };
    }
    if (el.content) {
      collectMediaAlts(el.content, map);
    }
    if (el.type === 'exercise') {
      if (el.problem?.content) collectMediaAlts(el.problem.content, map);
      if (el.solution?.content) collectMediaAlts(el.solution.content, map);
    }
    if (el.type === 'table' && Array.isArray(el.rows)) {
      for (const row of el.rows) {
        for (const cell of row?.cells || []) {
          // §C88 Task 7 — a table cell is not a {type:'media'} node, so the
          // branch above never sees it. Key on `cell.alt.mediaId`, which
          // processTable (cnxml-extract.js) carries EXPLICITLY: reading it
          // directly means not reconstructing a value the producer already
          // handed us, for no reason, and not coupling this reader to the
          // seg-id's format. Read the field.
          if (cell && cell.alt?.segmentId && cell.alt.mediaId) {
            map[cell.alt.mediaId] = { segmentId: cell.alt.segmentId };
          }
        }
      }
    }
  }
}

/**
 * Recursively map every <table> node's id to its structure node (with .rows/.cells).
 * Used so container builders can translate direct-child tables they keep in place
 * (their structure node is a sibling of the container, not held by the builder). OC-B fix.
 */
function collectTableNodes(elements, map) {
  for (const el of elements) {
    if (el.type === 'table' && el.id) {
      map[el.id] = el;
    }
    if (el.content) {
      collectTableNodes(el.content, map);
    }
  }
}

/**
 * Recursively collect equation IDs from block-level elements in the structure tree.
 * These are equations handled by buildEquation() from the original CNXML — if the
 * same equationId appears in a [[MATH:N]] placeholder, reverseInlineMarkup() should
 * NOT wrap it in an <equation> tag (to avoid duplication).
 *
 * IMPORTANT: We do NOT recurse into examples or exercises because their equations
 * are preserved from the original CNXML by buildExample()/buildExercise() — they
 * are never built separately by buildEquation(). The [[MATH:N]] placeholders inside
 * example/exercise paragraphs should still produce equation wrappers.
 */
function collectBlockEquationIds(elements, idSet) {
  for (const el of elements) {
    if (el.type === 'equation' && el.id) {
      idSet.add(el.id);
    }
    // Recurse into sections and notes, but NOT examples/exercises
    // (their equations are handled by original CNXML extraction, not buildEquation)
    if (el.type === 'example' || el.type === 'exercise') {
      continue;
    }
    // List-item block children (OC-E Layer 2): a leading-<para> item's trailing
    // block <equation> is re-emitted in place by buildList, so its in-item
    // [[MATH:N]] placeholder must be suppressed to avoid a duplicate.
    for (const item of el.items || []) {
      for (const bc of item.blockChildren || []) {
        if (bc.type === 'equation' && bc.id) idSet.add(bc.id);
      }
      for (const child of item.children || []) collectBlockEquationIds([child], idSet);
    }
    if (el.content) {
      collectBlockEquationIds(el.content, idSet);
    }
  }
}

/**
 * OC-E Layer 2 companion to collectBlockEquationIds for list-item block <media>
 * children. Their in-item [[MEDIA:N]] placeholder is suppressed in reverseInlineMarkup
 * because buildList re-emits the media element in place.
 */
function collectBlockMediaIds(elements, idSet) {
  for (const el of elements) {
    if (el.type === 'example' || el.type === 'exercise') continue;
    for (const item of el.items || []) {
      for (const bc of item.blockChildren || []) {
        if (bc.type === 'media' && bc.id) idSet.add(bc.id);
      }
      for (const child of item.children || []) collectBlockMediaIds([child], idSet);
    }
    if (el.content) collectBlockMediaIds(el.content, idSet);
  }
}

/**
 * F5/F6 gate: fail loud if any marker-form placeholder [[TYPE:…]] survived into
 * injected output. Marker-form (requires `word:`) so legit nested chemistry brackets
 * like [[Ag(NH3)2]+] are not flagged.
 *
 * Carve-outs (all case-sensitive):
 *  - [[MATH:N]] / [[MEDIA:N]] — pre-existing tolerant soft-report path (line ~1720).
 *
 * As of F4, [[TABLE:…]] is NOT carved out — it hard-fails like any other unconverted
 * marker. TABLE expansion is handled upstream by buildExerciseDom/buildExampleDom/
 * buildNoteDom, so a surviving [[TABLE:…]] here means a real inject-path miss.
 *
 * 🔴 §C145 ① — THE PREDICATE IS THE MARKER'S OPENER, NOT THE WHOLE TOKEN. This
 * gate used to require a closing `]]`, and ⑰'s `annotateInlineTerms` corruption
 * CONSUMES it: on the committed corrupt chemistry m68700 (`66612e43d`) the old
 * pattern scored 0 while `[[term:tala Avogadros …` sat in the file, was
 * committed past a `green: false` fidelity manifest, and reached a prepared
 * reader page where it went unnoticed for eleven days. The owner of the
 * predicate is now `tools/lib/marker-residue.js`, shared with the render-side
 * gate (§C145 ②) so the two cannot drift.
 *
 * @param {string} cnxml - assembled module output
 * @param {string} moduleId
 */
function assertNoMarkerResidue(cnxml, moduleId) {
  const residue = findMarkerResidue(cnxml);
  if (residue.length) {
    throw new Error(
      `Marker residue in injected output for ${moduleId}: ` +
        `${residue.length} marker(s) survived — a [[TYPE:…]] placeholder was not converted. ` +
        `Fix the inject path before publishing.\n${describeMarkerResidue(residue)}`
    );
  }
}

function buildCnxml(structure, segments, equations, originalCnxml, options = {}, inlineAttrs = {}) {
  const verbose = options.verbose || false;

  // Normalize self-closing entries in original CNXML for pattern matching.
  // Self-closing <entry align="left"/> doesn't match the <entry...>...</entry>
  // replacement regex used by buildTable().
  // Note: self-closing <para/> is NOT normalized here — it requires re-extraction
  // (Fix F in cnxml-extract.js) to align the structure.json with the normalized content.
  originalCnxml = originalCnxml.replace(/<entry([^>]*)\/>/g, '<entry$1></entry>');

  // Collect block-level equation IDs to prevent duplication in reverseInlineMarkup
  const blockEquationIds = new Set();
  collectBlockEquationIds(structure.content, blockEquationIds);
  // OC-E Layer 2: list-item block <media> children re-emitted in place by buildList —
  // suppress their in-item [[MEDIA:N]] placeholder to avoid a duplicate.
  const blockMediaIds = new Set();
  collectBlockMediaIds(structure.content, blockMediaIds);

  // Injection tracking
  const stats = {
    segmentsRequested: 0,
    segmentsFound: 0,
    segmentsMissing: [],
    mathPlaceholders: 0,
    mathResolved: 0,
    mathUnresolved: [],
    residues: [], // exact untranslated-EN (gates complete)
    residueWarnings: [], // ratio "mostly English" (non-gating)
    tolerated: [], // allowlisted language-neutral residues (non-gating)
    attrMismatches: [], // B4: positional-restore count mismatches (terms/footnotes/emphases)
    tableCellGaps: [], // RC4/B4-D5: row.cells under-counts <entry> elements (gates complete)
    _residueSeen: new Set(), // de-dupe segments referenced more than once
  };

  // §C81: reverseInlineMarkup stays a pure text transformer (the mirror of
  // extractInlineText on the extract side) — it must never gain a getSeg. So the
  // resolution of each inline-media entry's alt happens HERE, at getSeg's own call
  // site, before the array is handed to reverseInlineMarkup below. This starts out
  // holding the raw (possibly dual-shape) list and is reassigned, ONCE, immediately
  // after getSeg closes — not recomputed inline on every call: an alt segment's own
  // text is itself fetched via this same getSeg, and unconditionally rebuilding the
  // resolved array on every invocation would recurse into itself forever the moment
  // an inline-media alt segment is actually present in `segments`.
  let resolvedInlineMedia = structure.inlineMedia || [];

  // Helper to get segment text
  const getSeg = (segmentId) => {
    if (!segmentId) return '';
    stats.segmentsRequested++;
    const text = segments.get(segmentId);
    if (!text) {
      stats.segmentsMissing.push(segmentId);
      if (verbose) {
        console.error(`Warning: Missing segment ${segmentId}`);
      }
      return '';
    }
    stats.segmentsFound++;

    // A2: flag segments left as untranslated English. Compare the raw
    // marker-form IS text against the EN source (same marker form). Only
    // when an EN counterpart exists and we haven't already judged this id.
    const enText = options.enSegments && options.enSegments.get(segmentId);
    const checkResidue = options.checkResidue !== false; // default on when EN is present
    if (checkResidue && enText && !stats._residueSeen.has(segmentId)) {
      stats._residueSeen.add(segmentId);
      const r = detectResidue(enText, text);
      if (r.exact) {
        if (options.isAllowlisted && options.isAllowlisted(structure.moduleId, segmentId)) {
          stats.tolerated.push(segmentId);
        } else {
          stats.residues.push(segmentId);
        }
      } else if (r.warn) {
        stats.residueWarnings.push({ segmentId, ratio: Number(r.ratio.toFixed(2)) });
      }
    }

    return reverseInlineMarkup(
      text,
      equations,
      resolvedInlineMedia,
      structure.inlineTables || [],
      inlineAttrs[segmentId] || null,
      blockEquationIds,
      blockMediaIds,
      {
        segmentId,
        attrMismatches: stats.attrMismatches,
        // §C16(a): literal `*` in the read-only EN source (see reverseInlineMarkup).
        literalAsterisks: enText ? (enText.match(/\*/g) || []).length : 0,
      }
    );
  };

  // §C81: now that getSeg is fully bound, resolve each inline-media entry's alt
  // through it — string alt passes through unchanged (readAlt's contract), an
  // unresolved {segmentId,text} object resolves to its Icelandic segment text (or
  // falls back to the English text if that segment is missing). Any getSeg call
  // made *during* this resolution (fetching an alt segment's own text) still sees
  // the raw list above, breaking the self-reference instead of recursing into it.
  resolvedInlineMedia = (structure.inlineMedia || []).map((m) => ({
    ...m,
    alt: readAlt(m.alt, getSeg),
  }));

  // Extract metadata section from original
  const metadataMatch = originalCnxml.match(/<metadata[^>]*>[\s\S]*?<\/metadata>/);
  const metadata = metadataMatch ? metadataMatch[0] : '';

  // Extract document attributes from original
  const documentAttrsMatch = originalCnxml.match(/<document([^>]*)>/);
  const documentAttrs = documentAttrsMatch ? documentAttrsMatch[1] : '';

  // Build document
  const lines = [];
  lines.push(`<document${documentAttrs}>`);

  // Add title.
  //
  // 🔴 THE DOCUMENT `<title>` TAKES INLINE MARKUP AND `<md:title>` BELOW DOES
  // NOT — the two are written from the SAME string and must not be written the
  // SAME WAY (§C126 ②). Organic's m00163 source is the proof, both slots in one
  // file: `<title><emphasis effect="italics">sp</emphasis><sup>3</sup> Hybrid
  // Orbitals…</title>` beside `<md:title>sp3 Hybrid Orbitals…</md:title>`.
  // `getSeg` ends in `reverseInlineMarkup`, so it restores exactly that markup
  // from the `[[i:]]`/`[[sup:]]` the wire carries — correct HERE.
  //
  // ⚠️ THE FALLBACK IS MARKER-FORM ENGLISH, NOT PLAIN TEXT, AND THAT CHANGED
  // UNDER THIS FILE. Until §C126 ② `structure.title.text` was always plain (the
  // extractor could not see a marked-up title at all), so publishing it raw was
  // safe. It now carries `[[i:sp]][[sup:3]] …`, and a literal `[[` reaching a
  // page is §C140 ㉟'s measured damage shape — so it is stripped, not published.
  // A missing title segment already makes the module `complete: false`; this
  // only decides what the refused artifact holds.
  const injectedTitle = getSeg(structure.title?.segmentId);
  const titleText = injectedTitle || stripMarkupToText(structure.title?.text || '') || 'Untitled';
  lines.push(`<title>${titleText}</title>`);

  // Add metadata (with translated abstract if present)
  if (metadata) {
    let translatedMetadata = metadata;

    // Translate abstract if we have segments for it
    if (structure.abstract) {
      const abstractLines = [];

      // Build abstract content
      if (structure.abstract.intro && structure.abstract.intro.segmentId) {
        const introText = getSeg(structure.abstract.intro.segmentId);
        if (introText) {
          abstractLines.push(`<para id="para-00001">${introText}</para>`);
        }
      }

      if (structure.abstract.items && structure.abstract.items.length > 0) {
        abstractLines.push('<list id="list-00001">');
        for (const item of structure.abstract.items) {
          const itemText = getSeg(item.segmentId);
          if (itemText) {
            abstractLines.push(`<item>${itemText}</item>`);
          }
        }
        abstractLines.push('</list>');
      }

      if (abstractLines.length > 0) {
        const abstractContent = abstractLines.join('');
        translatedMetadata = translatedMetadata.replace(
          /<md:abstract[^>]*>[\s\S]*?<\/md:abstract>/,
          `<md:abstract>${abstractContent}</md:abstract>`
        );
      }
    }

    // Replace md:title with the translated document title, AS TEXT.
    //
    // 🔴 MEASURED, AND THE NUMBER FLIPPED SIGN RATHER THAN GOING TO ZERO.
    // `source-roundtrip-check lifraen-efnafraedi ch01` scored m00163
    // `{"emphasis":"32->31","sup":"11->10"}` before §C126 ② — the title's markup
    // LOST, because extraction never captured it. Writing the marked-up value
    // into BOTH slots turned that into `32->33 / 11->12` — the same markup
    // DUPLICATED into metadata. Neither is 0. Stripping here is what reaches 0,
    // and m00166 (an `<emphasis>`-only title, `emphasis` alone in its delta)
    // is the control that says the mechanism is the title and nothing else.
    //
    // ⚠️ Reuses `titleText` rather than calling `getSeg` a second time: the
    // second call re-counted the same id in `segmentsRequested`/`segmentsFound`.
    const translatedTitle = stripMarkupToText(titleText);
    if (translatedTitle) {
      translatedMetadata = translatedMetadata.replace(
        /<md:title>[^<]*<\/md:title>/,
        `<md:title>${translatedTitle}</md:title>`
      );
    }

    lines.push(translatedMetadata);
  }

  // Build content
  lines.push('');
  lines.push('<content>');

  // Build context for tracking figures handled inside notes/examples (to avoid duplicates)
  const figureCaptions = {};
  collectFigureCaptions(structure.content, figureCaptions);
  const figureAlts = {};
  collectFigureAlts(structure.content, figureAlts);
  const mediaAlts = {};
  collectMediaAlts(structure.content, mediaAlts);
  // §C88 — SECOND SOURCE, beyond the task-2 spec: `structure.inlineMedia` (the
  // pre-existing [[MEDIA:N]] placeholder mechanism from §C81/§C89) is where the
  // ALREADY-EXTRACTED residual m68801 actually carries its alt. collectMediaAlts
  // alone cannot reach it: m68801's media is a list-item block child, recorded
  // in structure as a bare `{type:'media', id}` (no `.alt`) inside the item's
  // `blockChildren`, never as a `type:'media'` node in `.content` with `.alt`.
  // Its [[MEDIA:N]] placeholder is deliberately suppressed at expansion time
  // (blockMediaIds, "OC-E Layer 2") to avoid duplicating the block-preserved
  // DOM node, so nothing else ever reaches this alt without this second source.
  // ⚠️ Source from `structure.inlineMedia`, NEVER `resolvedInlineMedia` — that
  // is built later (after getSeg binds) and its `.alt` is already flattened to
  // a plain string by then, with the segmentId gone.
  // ⚠️ `m.id &&` guard kept for the same reason collectMediaAlts requires an id:
  // organic has 243 id-less inline media entries (12.7%) that cannot be
  // addressed at inject.
  for (const m of structure.inlineMedia || []) {
    if (m.id && m.alt?.segmentId) mediaAlts[m.id] = { segmentId: m.alt.segmentId };
  }
  // §C88 Task 7 fix round 1 (review Finding 1) — THIRD SOURCE, same shape as
  // the second: an inline (para-embedded) table is explicitly EXCLUDED from
  // `structure.content` (cnxml-extract.js:1263, the `inlineTablesMap.has(
  // item.id)` break) and lives only in `structure.inlineTables[].structure`.
  // `collectMediaAlts(structure.content, …)` above can never reach a
  // bare-media alt inside an inline table's cell — yet that table IS still
  // rendered, through `expandInlineTables`/`buildPara`'s `[[TABLE:id]]`
  // restoration (both call `buildTable` → `applyMediaAltString`). Without
  // this fold, `ctx.mediaAlts` has no key for that media id, the English alt
  // is retained, and the translation is extracted, sent to the paid MT, and
  // silently discarded at write-back — the §C89 shape this whole branch
  // exists to close. Reuses `collectMediaAlts`'s existing `table` branch; no
  // new logic.
  for (const t of structure.inlineTables || []) collectMediaAlts([t.structure], mediaAlts);
  const tableNodesById = {};
  collectTableNodes(structure.content, tableNodesById);
  const figuresHandledInNotes = new Set();
  const figuresHandledInContainers = new Set();
  const tablesHandledInContainers = new Set();
  // 🔴 §C89 — a NON-RECORDING lookup, and the distinction is load-bearing.
  // `getSeg` pushes every miss onto `stats.segmentsMissing`, and enough misses make
  // inject REFUSE the module ("incomplete injection"). An absent alt translation is
  // NOT a defect: §C82 re-extracts one module at a time, so pre-§C81 `02-mt-output`
  // vintages — which carry no alt segments at all — stay live for the whole run.
  // Asking for one through `getSeg` turned that normal condition into a hard refusal
  // and broke injection of every old-vintage module (caught by
  // pipeline-integration's no-emphasis round-trip on m68687, 5 alts counted twice).
  // ▶ Alt substitution must be BEST-EFFORT: translate when a translation exists,
  // silently leave the source alt alone when it does not.
  // 🔴 §C169 — A BRACKET MARKER IN AN `alt` IS INVENTED BY CONSTRUCTION, AND THE
  // RULE BELONGS HERE, AT THE LOOKUP, NOT AT THE WRITERS. An `alt` is an XML
  // ATTRIBUTE VALUE: markup cannot live there, so extraction can never emit a
  // marker into an alt segment — measured 2026-09-20 over the whole committed
  // corpus, **0 of 3,312 EN alt segments carry one**. So a marker on the IS side
  // came from the MT, and unwrapping it to its visible content destroys nothing.
  //
  // ⚠️ THE PLACEMENT IS THE WHOLE POINT, AND IT WAS GOT WRONG TWICE FIRST.
  // Fixing `readAlt` does nothing here: both figure-alt callers deliberately
  // bypass it via `ctx.peekSeg` and say so ("DELIBERATELY NOT readAlt") because
  // readAlt records a lookup MISS, which makes inject refuse a pre-§C81 vintage.
  // Fixing `replaceMediaAlt` does nothing either: it is one of SEVEN sites that
  // write an `alt="…"`, and this figure is served by `rewriteOpenTag` instead.
  // ▶ Patching writers means maintaining an enumeration that rots; patching the
  // single lookup they all share does not. Keyed on `:alt:` so nothing else moves.
  //
  // Live instance, chemistry ch12 m68791: OpenStax spells subscripts out in words
  // in alt text because a screen reader reads it aloud ("C subscript 4 H
  // subscript 6"); the MT rendered them as real markup, `C[[sub:4]]H[[sub:6]]`,
  // and inject refused the module rather than publish a raw placeholder.
  //
  // §C126 #4 — widened from `:alt:` to every ATTRIBUTE-VALUE segment. A table
  // `summary` is the same kind of value with the same trigger (91 of chemistry's
  // 191 spell a subscript or superscript out in words — 79 and 48, some both),
  // and `buildTable` reads it through here.
  const peekSeg = (segmentId) => {
    if (!segmentId) return null;
    const value = segments.get(segmentId) || null;
    return value && isAttributeValueSegmentId(segmentId) ? stripAltMarkers(value) : value;
  };

  const ctx = {
    figureCaptions,
    figureAlts,
    mediaAlts,
    peekSeg,
    figuresHandledInNotes,
    figuresHandledInContainers,
    tablesHandledInContainers,
    tableNodesById,
    inlineMedia: structure.inlineMedia || [],
    inlineTables: structure.inlineTables || [],
    imageMapping: options.imageMapping || new Map(),
    tableCellGaps: stats.tableCellGaps, // RC4/B4-D5 gap sink for buildTable
  };

  for (const element of structure.content) {
    const elementCnxml = buildElement(element, getSeg, equations, originalCnxml, ctx);
    if (elementCnxml) {
      lines.push(elementCnxml);
    }
  }

  lines.push('</content>');

  // Add glossary if present
  if (structure.glossary) {
    const enSegments = options.enSegments;
    const annotateEn = options.annotateEn !== false;

    // Build map of original glossary term markup for restoring emphasis/sub/sup.
    // The extraction strips inline markup from glossary terms; this recovers it
    // from the original CNXML so translated terms have matching tag counts.
    const originalGlossaryTerms = new Map();
    const originalGlossary = extractGlossary(originalCnxml);
    for (const g of originalGlossary) {
      if (g.rawTerm) originalGlossaryTerms.set(g.id, g.rawTerm);
    }

    lines.push('<glossary>');
    for (const item of structure.glossary.items) {
      const termText = getSeg(item.termSegmentId);
      const defText = getSeg(item.definitionSegmentId);
      if (termText && defText) {
        // Restore inline markup (emphasis, sub, sup) from original glossary term.
        // Mathematical variables (q, C, m, v) are preserved in translation,
        // so matching by text content is reliable.
        let annotatedTerm = restoreGlossaryTermMarkup(termText, originalGlossaryTerms.get(item.id));
        if (annotateEn && enSegments && item.termSegmentId) {
          const enTermRaw = enSegments.get(item.termSegmentId);
          if (enTermRaw) {
            // Glossary pre-strips its paired term markers, then shares the tail.
            // C16(a′): guarded like every other legacy-term matcher. Behaviour is
            // unchanged today — 0 of 34,288 glossary segments contain an underscore
            // run — but an unguarded sibling here is a trap for the next reader,
            // who would have to re-derive that census to know it was safe.
            const enTerm = stripTermMarkersToText(
              enTermRaw
                .replace(new RegExp(LEGACY_TERM, 'g'), '$1')
                .replace(/\{\{term\}\}([\s\S]*?)\{\{\/term\}\}/g, '$1'),
              equations,
              { trim: true }
            );
            // Strip any __term__ markers from IS text for comparison
            const isTermClean = annotatedTerm
              .replace(new RegExp(LEGACY_TERM, 'g'), '$1')
              .replace(/<term>([^<]*)<\/term>/g, '$1')
              .trim();
            if (isTermClean.toLowerCase() !== enTerm.toLowerCase()) {
              // Insert annotation before closing </term> if it's a CNXML term element,
              // or append if plain text
              if (annotatedTerm.includes('</term>')) {
                annotatedTerm = annotatedTerm.replace(/<\/term>/, ` (e. ${enTerm})</term>`);
              } else {
                annotatedTerm = `${annotatedTerm} (e. ${enTerm})`;
              }
            }
          }
        }

        lines.push(`<definition id="${item.id}">`);
        lines.push(`<term>${annotatedTerm}</term>`);
        lines.push(`<meaning id="${item.id}-meaning">${defText}</meaning>`);
        lines.push('</definition>');
      }
    }
    lines.push('</glossary>');
  }

  lines.push('</document>');

  let output = lines.join('\n');

  // Deduplicate media elements at the document level.
  // Examples/exercises preserve original CNXML (with inline media), and the
  // structure tree may also emit standalone media blocks for the same IDs.
  output = deduplicateMedia(output);

  // F5/F6 gate: no [[TYPE:…]] marker residue may reach output (fail loud).
  // Marker-residue gate: any unconverted [[TYPE:…]] (incl. [[TABLE:]]) hard-fails. (F4)
  assertNoMarkerResidue(output, structure.moduleId);

  // Verify: check for unresolved [[MATH:N]] placeholders in output
  const unresolvedMath = output.match(/\[\[MATH:(\d+)\]\]/g) || [];
  stats.mathUnresolved = unresolvedMath.map((m) => m.match(/\d+/)[0]);
  stats.mathPlaceholders = stats.mathUnresolved.length;

  // Build completeness report
  const report = {
    segmentsInFile: segments.size,
    segmentsRequested: stats.segmentsRequested,
    segmentsFound: stats.segmentsFound,
    segmentsMissing: stats.segmentsMissing,
    unresolvedMathPlaceholders: stats.mathUnresolved,
    residues: stats.residues.slice().sort(),
    residueWarnings: stats.residueWarnings,
    tolerated: stats.tolerated.slice().sort(),
    attrMismatches: stats.attrMismatches,
    tableCellGaps: stats.tableCellGaps,
    complete:
      stats.segmentsMissing.length === 0 &&
      stats.mathUnresolved.length === 0 &&
      stats.residues.length === 0 &&
      stats.tableCellGaps.length === 0,
  };

  // Always report missing segments (not just verbose)
  if (stats.segmentsMissing.length > 0) {
    console.error(`  WARNING: ${stats.segmentsMissing.length} missing segment(s):`);
    for (const id of stats.segmentsMissing.slice(0, 10)) {
      console.error(`    - ${id}`);
    }
    if (stats.segmentsMissing.length > 10) {
      console.error(`    ... and ${stats.segmentsMissing.length - 10} more`);
    }
  }

  if (stats.mathUnresolved.length > 0) {
    console.error(
      `  WARNING: ${stats.mathUnresolved.length} unresolved [[MATH:N]] placeholder(s) in output`
    );
  }

  // RC4/B4-D5: structure.json under-counts a row's cells vs its <entry>
  // elements — untranslated source entry emitted; module gated incomplete.
  if (stats.tableCellGaps.length > 0) {
    console.error(
      `  WARNING: ${stats.tableCellGaps.length} table cell gap(s) — structure.json ` +
        `under-counts row cells; untranslated source entry emitted (RC4/B4-D5). ` +
        `Re-extract this module's structure.json.`
    );
    for (const g of stats.tableCellGaps.slice(0, 10)) {
      console.error(
        `    - table ${g.tableId} row ${g.rowIndex} entry ${g.entryIndex} ` +
          `(${g.recordedCells} cell(s) recorded): "${g.text}"`
      );
    }
    if (stats.tableCellGaps.length > 10) {
      console.error(`    ... and ${stats.tableCellGaps.length - 10} more`);
    }
  }

  if (verbose) {
    console.error(
      `  Injection: ${stats.segmentsFound}/${stats.segmentsRequested} segments resolved`
    );
    console.error(`  Translation file has ${segments.size} segments total`);
    const unused = segments.size - stats.segmentsFound;
    if (unused > 0) {
      console.error(`  Note: ${unused} segments in translation file not referenced by structure`);
    }
  }

  return { cnxml: output, report };
}

/**
 * Build CNXML for a single element from structure.
 * @param {Object} element - Element structure
 * @param {Function} getSeg - Function to get segment text
 * @param {Object} equations - Equations map
 * @param {string} originalCnxml - Original CNXML for extracting complex elements
 * @param {Object} ctx - Context for tracking figures in notes
 * @returns {string} CNXML string for this element
 */
function buildElement(element, getSeg, equations, originalCnxml, ctx) {
  switch (element.type) {
    case 'para':
      return buildPara(element, getSeg, equations, originalCnxml, ctx);
    case 'section':
      return buildSection(element, getSeg, equations, originalCnxml, ctx);
    case 'figure':
      return buildFigure(element, getSeg, originalCnxml, ctx);
    case 'table':
      if (ctx && ctx.tablesHandledInContainers && ctx.tablesHandledInContainers.has(element.id)) {
        return null;
      }
      return buildTable(element, getSeg, originalCnxml, ctx && ctx.tableCellGaps, ctx);
    case 'example':
      return buildExampleDom(element, getSeg, equations, originalCnxml, ctx);
    case 'exercise':
      return buildExerciseDom(element, getSeg, equations, originalCnxml, ctx);
    case 'note':
      return buildNoteDom(element, getSeg, equations, originalCnxml, ctx);
    case 'quote':
      return buildQuote(element, getSeg, originalCnxml);
    case 'equation':
      return buildEquation(element, equations, originalCnxml);
    case 'list':
      return buildList(element, getSeg, equations, ctx, originalCnxml);
    case 'media':
      return buildMedia(element, getSeg);
    default:
      return null;
  }
}

/**
 * Build a paragraph element.
 */
function buildPara(element, getSeg, equations, originalCnxml, ctx) {
  const idAttr = element.id ? ` id="${element.id}"` : '';

  // Handle para title if present (e.g., "Check Your Learning", "Solution")
  let titleElement = '';
  if (element.title) {
    const titleText = getSeg(element.title.segmentId) || element.title.text;
    if (titleText) {
      titleElement = `<title>${titleText}</title>`;
    }
  }

  // Get para content (coerce null to empty string to avoid "null" in output)
  let text = element.segmentId ? getSeg(element.segmentId) || '' : '';

  // Restore embedded table placeholders if present
  // This needs to happen after getSeg because the placeholder is in the translated segment
  if (text && ctx && ctx.inlineTables) {
    text = text.replace(/\[\[TABLE:([^\]]+)\]\]/g, (match, tableId) => {
      const tableData = ctx.inlineTables.find((t) => t.tableId === tableId);
      if (tableData && tableData.structure) {
        return buildTable(tableData.structure, getSeg, originalCnxml, ctx.tableCellGaps, ctx);
      }
      return match; // Keep placeholder if not found
    });
  }

  // Return null only if neither title nor content
  if (!titleElement && !text) return null;

  return `<para${idAttr}>${titleElement}${text}</para>`;
}

/**
 * Build a section element.
 */
function buildSection(element, getSeg, equations, originalCnxml, ctx) {
  const lines = [];
  const idAttr = element.id ? ` id="${element.id}"` : '';
  const classAttr = element.class ? ` class="${element.class}"` : '';

  lines.push(`<section${idAttr}${classAttr}>`);

  // Add title
  if (element.title) {
    const titleText = getSeg(element.title.segmentId) || element.title.text;
    if (titleText) {
      lines.push(`<title>${titleText}</title>`);
    }
  }

  // Add content
  for (const child of element.content || []) {
    const childCnxml = buildElement(child, getSeg, equations, originalCnxml, ctx);
    if (childCnxml) {
      lines.push(childCnxml);
    }
  }

  lines.push('</section>');
  return lines.join('\n');
}

/**
 * Rewrite one `<media>`'s `alt` inside a block of PRESERVED CNXML (§C89).
 *
 * The extractor reads a media's alt from EITHER the `<media>` tag or its child
 * `<image>` (`mediaAlt`: `media.alt || image.alt`), so this must write back to
 * whichever one actually carries it, or the substitution silently no-ops on half
 * the corpus. Media tag wins when both are present, matching the read order.
 *
 * Scoped to the single `<media …id="mediaId"…>…</media>` element rather than
 * applied to the whole figure block: a figure can hold several media (subfigures),
 * and a bare `.replace(/alt="[^"]*"/, …)` would rewrite the first one it met
 * regardless of which media the translation belongs to.
 *
 * Returns the block unchanged when the media or an `alt` cannot be located — a
 * failed substitution must never corrupt preserved markup. The sentinel test is
 * what proves the substitution actually happened; silence here is not success.
 *
 * @param {string} block preserved CNXML containing the media
 * @param {string} mediaId the `id` of the `<media>` whose alt to rewrite
 * @param {string} altText the translated alt, unescaped
 * @returns {string}
 */
function replaceMediaAlt(block, mediaId, altText) {
  // A null mediaId targets the figure's FIRST media — the id-less case. See
  // collectFigureAlts: the extractor captures only the first media per figure, so
  // "first" is not a guess, it is the same element the segment came from.
  const mediaRe = mediaId
    ? new RegExp(`<media\\s${TAG_ATTR_SPAN}id="${escapeRegExp(mediaId)}"[\\s\\S]*?<\\/media>`)
    : /<media[\s>][\s\S]*?<\/media>/;
  const m = mediaRe.exec(block);
  if (!m) return block;
  const escaped = escapeXml(altText);
  let mediaBlock = m[0];

  // 🔴 §C115 — THE OPENING TAG IS *NOT* "EVERYTHING UP TO THE FIRST '>'", which is
  // what this line used to say and do (`mediaBlock.indexOf('>')`). A raw `>` is legal
  // inside an attribute value, so on chemistry ch05/m68727 the first `>` sits 483
  // characters INSIDE the 485-character alt. The truncated openTag then failed the
  // `alt="…"` test (the quote was never closed), execution fell through to the
  // `<image>` branch, no image alt existed, and the function returned the block
  // UNCHANGED — silently discarding a translation that had been extracted, sent to
  // the paid MT and paid for. Exactly the §C89 shape, in the injector.
  //
  // ⚠️ WORTH GENERALISING: this was NOT a `[^>]*` regex, it was `indexOf('>')` —
  // the same defect in imperative form. A sweep that greps for the regex idiom
  // cannot see it. The class is "find the end of an open tag", however written.
  const openMatch = mediaBlock.match(new RegExp(`^<media\\b${TAG_ATTR_SPAN}>`));
  if (!openMatch) return block;
  const openTag = openMatch[0];
  const openEnd = openTag.length - 1;
  if (/\salt="[^"]*"/.test(openTag)) {
    mediaBlock =
      openTag.replace(/\salt="[^"]*"/, ` alt="${escaped}"`) + mediaBlock.slice(openEnd + 1);
  } else {
    // Otherwise it rides on the first <image> inside. ⚠️ Match the whole open tag
    // quote-aware FIRST and test for `alt` on the result, rather than requiring
    // `alt` inside the pattern: a greedy attribute span that has to backtrack out
    // of a quoted value to find `alt="` is both hard to read and easy to get
    // subtly wrong. Same reason the media branch above matches then inspects.
    const imgRe = new RegExp(`<image\\s${TAG_ATTR_SPAN}\\/?>`, 'g');
    let img = null;
    for (const cand of mediaBlock.match(imgRe) || []) {
      if (/\salt="[^"]*"/.test(cand)) {
        img = cand;
        break;
      }
    }
    if (!img) return block;
    mediaBlock = mediaBlock.replace(img, img.replace(/\salt="[^"]*"/, ` alt="${escaped}"`));
  }
  return block.slice(0, m.index) + mediaBlock + block.slice(m.index + m[0].length);
}

/** Escape a string for literal use inside a RegExp. */
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * DOM twin of `replaceMediaAlt` (§C89) — write a figure's translated alt onto the
 * media node the extractor read it from.
 *
 * The container builders (`buildNoteDom`, `buildExampleDom`, `buildExerciseDom`)
 * work on a parsed DOM rather than a CNXML string, and they hold the CONTAINER's
 * structure node, not the figure's — so the translation is reached through
 * `ctx.figureAlts`, keyed on figure id, exactly as captions already are.
 *
 * Writes to `<media alt>` when that is where the alt lives, else to the child
 * `<image alt>` — mirroring `mediaAlt`'s read order. Setting the attribute (rather
 * than string-replacing) means the serializer handles escaping, so this path must
 * NOT pre-escape.
 *
 * @param {Element} figEl a `<figure>` DOM element inside preserved container markup
 * @param {object} ctx build context carrying `figureAlts` and `peekSeg`
 * @returns {boolean} true when an alt was actually rewritten
 */
function applyFigureAltDom(figEl, ctx) {
  const figId = figEl.getAttribute && figEl.getAttribute('id');
  if (!figId || !ctx || !ctx.figureAlts) return false;
  const entry = ctx.figureAlts[figId];
  if (!entry) return false;
  const translated = ctx.peekSeg ? ctx.peekSeg(entry.segmentId) : null;
  if (!translated) return false;

  const medias = figEl.getElementsByTagName('media');
  for (let i = 0; i < medias.length; i++) {
    const media = medias[i];
    // entry.mediaId === null is the id-less case: take the first media.
    if (entry.mediaId !== null && media.getAttribute('id') !== entry.mediaId) continue;
    if (media.getAttribute('alt')) {
      media.setAttribute('alt', translated);
      return true;
    }
    const images = media.getElementsByTagName('image');
    for (let j = 0; j < images.length; j++) {
      if (images[j].getAttribute('alt')) {
        images[j].setAttribute('alt', translated);
        return true;
      }
    }
  }
  return false;
}

/**
 * §C148 — write a kept figure's translated CAPTION into preserved container markup.
 *
 * The caption twin of `applyFigureAltDom`, and it exists for the same reason: the
 * container builders (`buildNoteDom`, `buildExampleDom`, `buildExerciseDom`) keep
 * their figures in place and mark them handled, so `buildFigure` — the only other
 * caption writer `buildElement` dispatches (the legacy string `buildNote` also
 * writes one, but nothing calls it outside a comparison test) — skips them.
 * Until 2026-09-17 only the note builder did this, so
 * every captioned figure inside an `<example>` or `<exercise>` shipped its ENGLISH
 * caption: 32 in chemistry (31 example-direct + m68764), with the MT extracted,
 * bought and discarded — §C89's shape, invisible to any count because the English
 * caption is still present. Pinned by `tools/__tests__/caption-writeback-corpus.test.js`.
 *
 * Reads through `getSeg`, NOT `ctx.peekSeg` — deliberately unlike the alt helpers.
 * Captions are not a new segment class with mixed-vintage MT behind them (§C81's
 * alts were), and `buildFigure` and the note builder already record caption
 * misses and residue through `getSeg`, so a container-kept caption is now held to
 * the same gate as every other caption.
 *
 * ⚠️ `getElementsByTagName('caption')[0]` is depth-blind ON PURPOSE: it returns the
 * first caption in document order, which is exactly the one `processFigure`
 * (cnxml-extract.js) reads with its first-match regex. Writing to a direct-child
 * caption instead would diverge from the extract side on a figure whose
 * `<subfigure>` carries its own caption (0 such files in chemistry and organic).
 *
 * @param {Document} doc the parsed container fragment
 * @param {Element} figEl a `<figure>` DOM element inside preserved container markup
 * @param {object} ctx build context carrying `figureCaptions`
 * @param {(segmentId: string) => string} getSeg recording segment lookup
 * @returns {boolean} true when the figure HAS a caption segment (translated or not)
 */
function applyFigureCaptionDom(doc, figEl, ctx, getSeg) {
  const figId = figEl.getAttribute && figEl.getAttribute('id');
  if (!figId || !ctx || !ctx.figureCaptions) return false;
  const captionSegId = ctx.figureCaptions[figId];
  if (!captionSegId) return false;
  const captionText = getSeg(captionSegId);
  if (captionText) {
    const captions = figEl.getElementsByTagName('caption');
    if (captions.length > 0) {
      const captionEl = captions[0];
      while (captionEl.firstChild) captionEl.removeChild(captionEl.firstChild);
      insertCnxmlBefore(doc, captionEl, captionText, null);
    }
  }
  return true;
}

/**
 * §C88 — write translated alt onto every BARE `<media>` inside a
 * preserved-verbatim container, before it is serialized.
 *
 * The §C89 mirror of applyFigureAltDom, keyed on MEDIA id instead of figure id.
 * Runs over the whole container subtree: a media that IS inside a `<figure>`
 * has already been handled by applyFigureAltDom, and re-writing the same value
 * is idempotent, so no ancestor test is needed.
 *
 * 🔴 Reads through ctx.peekSeg, NOT getSeg. An absent alt translation is normal
 * (§C82 keeps pre-§C81 vintages live), and getSeg would record a miss and make
 * inject REFUSE the module — §C89's first-cut defect.
 *
 * 🔴 Rewrites attributes IN PLACE and never constructs a `<media>`:
 * deduplicateMedia keeps the FIRST media by id, so an appended translated copy
 * would be silently deleted (§C81's Critical).
 *
 * @param {Element} containerEl a preserved container element (example/exercise/note)
 * @param {object} ctx build context carrying `mediaAlts` and `peekSeg`
 * @returns {number} how many alt attributes were actually rewritten
 */
function applyMediaAltDom(containerEl, ctx) {
  if (!containerEl || !ctx || !ctx.mediaAlts) return 0;
  let written = 0;
  const medias = Array.from(containerEl.getElementsByTagName('media'));
  for (const media of medias) {
    const mediaId = media.getAttribute('id');
    if (!mediaId) continue;
    const entry = ctx.mediaAlts[mediaId];
    if (!entry) continue;
    const translated = ctx.peekSeg ? ctx.peekSeg(entry.segmentId) : null;
    if (!translated) continue;

    if (media.getAttribute('alt')) {
      media.setAttribute('alt', translated);
      written++;
      continue;
    }
    const images = Array.from(media.getElementsByTagName('image'));
    for (const image of images) {
      if (image.getAttribute('alt')) {
        image.setAttribute('alt', translated);
        written++;
        break;
      }
    }
  }
  return written;
}

/**
 * §C88 — the string-path twin of applyMediaAltDom, for buildTable.
 *
 * buildTable is regex/string based, and an empty-text entry falls through to
 * `return entryMatch` — the VERBATIM source entry, English alt included. The 29
 * chemistry `entry-not-in-figure` alts live exactly there.
 *
 * ⚠️ Rewrites ONLY the value of an existing alt attribute on a media whose id is
 * in the map. It never adds an attribute and never builds an element, so it
 * cannot trip deduplicateMedia and cannot change the entry's structure.
 *
 * 🔴 peekSeg, not getSeg — best-effort, see applyMediaAltDom.
 *
 * @param {string} entryCnxml verbatim `<entry>…</entry>` source
 * @param {object} ctx build context carrying `mediaAlts` and `peekSeg`
 * @returns {string} the entry with translated alt values, or the input unchanged
 */
/**
 * Write translated `alt` values into the bare `<media>` elements of ONE verbatim
 * table `<entry>`.
 *
 * Two populations, two keys — and they are resolved differently on purpose:
 *  - **id-bearing media** (chemistry 29, physics 8) are looked up in `ctx.mediaAlts`
 *    by their own id, exactly as before.
 *  - **id-less media** (§C88 Unit A — organic's 244) have no id to look up, so
 *    `buildTable` passes the cell's own alt record in directly as `cellAlt`. It is
 *    matched to a `<media>` by the child `<image>`'s `src`, NOT by position: an alt
 *    written to the wrong cell is SILENT — no count moves (§C89) — so the key is
 *    anchored to the content it describes.
 *
 * @param {string} entryCnxml - the verbatim `<entry>…</entry>` source
 * @param {object|null} ctx - build context (`mediaAlts`, `peekSeg`)
 * @param {{segmentId: string, text?: string, mediaId: string|null, src: string|null}|null} [cellAlt]
 *   §C88 Unit A — the structure record for an id-less media in THIS cell.
 * @returns {string}
 */
function applyMediaAltString(entryCnxml, ctx, cellAlt = null) {
  if (!entryCnxml || !ctx) return entryCnxml;
  if (!ctx.mediaAlts && !cellAlt) return entryCnxml;

  // §C88 — `&` MUST be escaped first: escaping `"` before `&` would then
  // re-escape the `&` inside the just-produced `&quot;`, yielding `&amp;quot;`.
  // ⚠️ `>` is escaped too. It need not be, but writing `&gt;` keeps a translated
  // value from re-introducing the §C115 truncation hazard into our own output.
  const escapeAttr = (s) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const translationFor = (segmentId) => (ctx.peekSeg ? ctx.peekSeg(segmentId) : null);

  // §C115 — the open tag is delimited QUOTE-AWARE. A raw `>` inside an existing
  // alt value would otherwise truncate the match, and the rewrite below would
  // splice a replacement into the middle of an attribute.
  // ⚠️ BOTH FORMS, and the self-closing one is not hypothetical: `<media …/>` with
  // no `</media>` is what this function's own fixtures use, and an earlier cut of
  // this rewrite matched only the paired form and silently stopped writing to them.
  // The span is LAZY here for the same reason `extractElements` makes it lazy — a
  // greedy span swallows the `/` and defeats the self-closing branch.
  const MEDIA_BLOCK = new RegExp(`<media\\b${TAG_ATTR_SPAN}?(?:\\/>|>[\\s\\S]*?<\\/media>)`, 'g');
  const MEDIA_OPEN = new RegExp(`^<media\\b${TAG_ATTR_SPAN}?\\/?>`);

  const rewriteOpenTag = (openTag, translated) => {
    if (!translated) return openTag;
    // Only REPLACE an existing alt; never invent one. A media with no alt in the
    // source had nothing to translate, and adding an attribute here would change
    // the source shape on a path that is supposed to be verbatim.
    if (!/\balt="/.test(openTag)) return openTag;
    return openTag.replace(/\balt="[^"]*"/, `alt="${escapeAttr(translated)}"`);
  };

  return entryCnxml.replace(MEDIA_BLOCK, (block) => {
    const openMatch = block.match(MEDIA_OPEN);
    if (!openMatch) return block;
    const openTag = openMatch[0];
    const idMatch = openTag.match(/\bid="([^"]*)"/);

    if (idMatch) {
      const entry = ctx.mediaAlts && ctx.mediaAlts[idMatch[1]];
      if (!entry) return block;
      return block.replace(openTag, rewriteOpenTag(openTag, translationFor(entry.segmentId)));
    }

    // §C88 Unit A — id-less. The only key is the child <image>'s src.
    if (!cellAlt || cellAlt.mediaId || !cellAlt.src) return block;
    const imageOpen = block.match(new RegExp(`<image\\b${TAG_ATTR_SPAN}\\/?>`));
    const src = imageOpen ? (imageOpen[0].match(/\bsrc="([^"]*)"/) || [])[1] : null;
    if (!src || src !== cellAlt.src) return block;
    return block.replace(openTag, rewriteOpenTag(openTag, translationFor(cellAlt.segmentId)));
  });
}

/**
 * Build a figure element.
 */
function buildFigure(element, getSeg, originalCnxml, ctx) {
  // Skip figures that were already translated in-place inside a note
  if (ctx && ctx.figuresHandledInNotes && ctx.figuresHandledInNotes.has(element.id)) {
    return null;
  }

  // Skip figures kept inside examples/exercises (same pattern as notes)
  if (ctx && ctx.figuresHandledInContainers && ctx.figuresHandledInContainers.has(element.id)) {
    return null;
  }

  // Try to extract original figure from CNXML and just replace caption
  if (element.id) {
    const figurePattern = new RegExp(
      `<figure\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/figure>`,
      'g'
    );
    const match = figurePattern.exec(originalCnxml);
    if (match) {
      let figureCnxml = match[0];

      // Swap image src with translated variant if available
      const imageMapping = ctx && ctx.imageMapping;
      if (imageMapping && imageMapping.has(element.id)) {
        figureCnxml = figureCnxml.replace(
          /<image([^>]*)\ssrc="([^"]*)"([^>]*)\/>/,
          (imgMatch, before, origSrc, after) => {
            const { src: newSrc, mimeType } = resolveTranslatedImage(
              origSrc,
              element.id,
              imageMapping
            );
            // Also update mime-type if it changed
            let updated = `<image${before} src="${newSrc}"${after}/>`;
            if (mimeType) {
              updated = updated.replace(/mime-type="[^"]*"/, `mime-type="${mimeType}"`);
            }
            return updated;
          }
        );
      }

      // §C155 — replace the figure's own <title> with its translation.
      //
      // Same idiom as the caption directly below, and needed for the same reason:
      // this branch returns originalCnxml's figure block VERBATIM, so without an
      // explicit substitution the title stayed ENGLISH in the injected CNXML no
      // matter what the editor did to the segment. That is §C89's shape exactly —
      // the English text is still present, so no tag or attribute COUNT moves.
      //
      // 🔴 Located with firstDirectChildTitle, not a bare /<title>…<\/title>/ on the
      // block: a <subfigure>'s title would otherwise be overwritten with the FIGURE's
      // translation. The open tag is skipped first with openTagPattern so the scan
      // starts at the figure's children — firstDirectChildTitle measures depth from
      // the start of the string it is given, and `figureCnxml` begins with <figure>.
      if (element.title && element.title.segmentId) {
        const titleText = getSeg(element.title.segmentId);
        if (titleText) {
          const openMatch = figureCnxml.match(openTagPattern('figure'));
          if (openMatch) {
            const innerStart = openMatch.index + openMatch[0].length;
            const inner = figureCnxml.slice(innerStart);
            const t = firstDirectChildTitle(inner);
            if (t) {
              figureCnxml =
                figureCnxml.slice(0, innerStart) +
                inner.replace(t.fullMatch, `<title>${titleText}</title>`);
            }
          }
        }
      }

      // Replace caption if we have a translation
      if (element.caption && element.caption.segmentId) {
        const captionText = getSeg(element.caption.segmentId);
        if (captionText) {
          figureCnxml = figureCnxml.replace(
            /<caption>[\s\S]*?<\/caption>/,
            `<caption>${captionText}</caption>`
          );
        }
      }

      // 🔴 §C89 — replace the media's alt with its translation.
      //
      // WITHOUT THIS THE WHOLE FIGURE PATH WAS A NO-OP FOR alt. This branch returns
      // `originalCnxml`'s figure block VERBATIM, so before 2026-08-16 it returned the
      // English alt on every id-bearing figure: 627 of 951 chemistry alt segments
      // (65.9%, 130 of 149 modules) were extracted, translated, paid for and thrown
      // away. `readAlt(…, getSeg)` existed only in the fallback branch below, which
      // fires only when a figure has no id or no source match.
      //
      // ⚠️ NO COUNT-BASED CHECK COULD SEE IT — the English alt was still present, so
      // the attribute count never moved and the round-trip check, the alt-corpus test
      // and E5's coverage check were all green corpus-wide. That is why the guard for
      // this is a SENTINEL test (tools/__tests__/alt-writeback.test.js), which compares
      // VALUES, not counts.
      //
      // Same idiom as the caption substitution directly above — that was already the
      // precedent for writing a translated value into preserved CNXML.
      // ⚠️ DELIBERATELY NOT `readAlt(alt, getSeg)`. readAlt calls getSeg internally,
      // which RECORDS A MISS — and on a pre-§C81 `02-mt-output` vintage (no alt
      // segments at all) that made inject refuse the module outright. Measured: an
      // earlier cut of this fix put 5 phantom misses on m68687 and broke
      // pipeline-integration's round-trip, which main passes 115/115.
      // Only the TRANSLATION is ever written here; when there is none, the source's
      // own alt is left exactly as it was.
      if (element.media && element.media.alt && element.media.alt.segmentId) {
        const translated = ctx && ctx.peekSeg ? ctx.peekSeg(element.media.alt.segmentId) : null;
        if (translated) {
          figureCnxml = replaceMediaAlt(figureCnxml, element.media.id, translated);
        }
      }

      return figureCnxml;
    }
  }

  // Fallback: build from structure
  const lines = [];
  const idAttr = element.id ? ` id="${element.id}"` : '';
  const classAttr = element.class ? ` class="${element.class}"` : '';

  lines.push(`<figure${idAttr}${classAttr}>`);

  // §C155 — the figure's own <title>, first so the rebuilt block matches document
  // order. This fallback fires only when a figure has no id or no source match, so
  // it is rarely exercised; leaving the title out here would make the two branches
  // disagree about what a figure contains, which is how one of them silently rots.
  if (element.title && element.title.segmentId) {
    const titleText = getSeg(element.title.segmentId);
    if (titleText) {
      lines.push(`<title>${titleText}</title>`);
    }
  }

  // Add media
  if (element.media) {
    const mediaId = element.media.id ? ` id="${element.media.id}"` : '';
    const altText = readAlt(element.media.alt, getSeg);
    const alt = altText ? ` alt="${escapeXml(altText)}"` : '';
    lines.push(`<media${mediaId}${alt}>`);
    if (element.media.src) {
      const imageMapping = ctx && ctx.imageMapping;
      const { src: imageSrc, mimeType: resolvedMime } = resolveTranslatedImage(
        element.media.src,
        element.id,
        imageMapping
      );
      const mimeType = resolvedMime || element.media.mimeType || 'image/jpeg';
      lines.push(`<image mime-type="${mimeType}" src="${imageSrc}"/>`);
    }
    lines.push('</media>');
  }

  // Add caption
  if (element.caption && element.caption.segmentId) {
    const captionText = getSeg(element.caption.segmentId);
    if (captionText) {
      lines.push(`<caption>${captionText}</caption>`);
    }
  }

  lines.push('</figure>');
  return lines.join('\n');
}

/**
 * Build a table element.
 */
/**
 * Build a table by extracting the source table block and replacing entry
 * content positionally from the structure's row/cell records.
 * @param {Array|undefined} tableCellGaps - optional sink (buildCnxml's
 *   stats.tableCellGaps, threaded via ctx): records RC4-class gaps where a
 *   row's <entry> has NO structure cell record and non-blank source text
 *   (see the !cell branch below). Absent for isolated-builder/library calls,
 *   which then keep the lenient pre-fix pass-through (same contract as
 *   translateKeptContainerTables' missing-ctx no-op).
 * @param {object|null} ctx - §C88: build context carrying `mediaAlts`/`peekSeg`,
 *   consulted ONLY on the verbatim-entry fall-through (a bare <media>'s alt is
 *   rewritten in place there via applyMediaAltString). Additive fifth param —
 *   absent for isolated-builder/library calls, which then no-op (same contract
 *   as tableCellGaps above).
 */
function buildTable(element, getSeg, originalCnxml, tableCellGaps, ctx = null) {
  // For tables, extract from original and replace cell content
  if (element.id) {
    // Match table by ID - id attribute can appear anywhere in the opening tag
    const tablePattern = new RegExp(
      `<table[^>]*\\sid="${element.id}"[^>]*>[\\s\\S]*?<\\/table>`,
      'g'
    );
    const match = tablePattern.exec(originalCnxml);
    if (match) {
      let tableCnxml = match[0];

      // 🔴 §C82 L143/L144 — WRITE THE TABLE'S OWN <title> BACK. This branch
      // preserves the source table block and replaces cell content inside it,
      // so without this the <title> ships in ENGLISH: extracted, sent to the
      // paid MT, and then silently not written (the §C89 class).
      //
      // ⚠️ Anchored on the table's INNER content, never on a tag-boundary
      // calculation: `firstDirectChildTitle` is depth-aware, so a <title>
      // belonging to a nested container cannot be overwritten with the table's
      // translation. `extractElements` supplies the inner span quote-aware
      // (§C115), so a bare `>` in an attribute cannot mislocate the boundary.
      //
      // ⚠️ Chemistry has ZERO <table> elements with a direct-child <title>
      // (0 of 191), so this branch is unreachable there.
      if (element.title?.segmentId) {
        const translatedTitle = getSeg(element.title.segmentId);
        if (translatedTitle) {
          const [tableEl] = extractElements(tableCnxml, 'table');
          const titleHit = tableEl && firstDirectChildTitle(tableEl.content);
          if (titleHit) {
            // ⚠️ FUNCTION REPLACERS, NOT STRING ONES. `String.replace` expands
            // `$&`, `` $` ``, `$'`, `$$` and `$n` IN THE REPLACEMENT, and the
            // replacement here is TRANSLATED text — editor- and MT-authored,
            // so its content is not ours to predict. Measured: a title
            // containing `$&` rewrites to
            // `<title>A <title>Old</title> B</title>` — corrupt nested markup
            // from a value that merely passed through. A function replacer is
            // immune, and is behaviour-identical for every other input.
            const rewritten = tableEl.content.replace(
              titleHit.fullMatch,
              () => `<title>${translatedTitle}</title>`
            );
            tableCnxml = tableCnxml.replace(tableEl.content, () => rewritten);
          }
        }
      }

      // Expand self-closing <entry.../> to <entry...></entry> so the
      // replacement regex can match all entries and cellIdx stays aligned.
      // Without this, <entry align="left"/> gets mismatched by the regex
      // (the / becomes part of attributes), consuming the NEXT entry's
      // </entry> and causing cell misalignment + content duplication.
      tableCnxml = tableCnxml.replace(/<entry([^>]*?)\/>/g, '<entry$1></entry>');

      // Replace entry content with translations
      // This is simplified - a full implementation would need to match entries by position
      let rowIdx = 0;
      tableCnxml = tableCnxml.replace(
        /<row([^>]*)>([\s\S]*?)<\/row>/g,
        (rowMatch, rowAttrs, rowContent) => {
          if (element.rows && element.rows[rowIdx]) {
            const row = element.rows[rowIdx];
            let cellIdx = 0;
            rowContent = rowContent.replace(
              /<entry([^>]*)>([\s\S]*?)<\/entry>/g,
              (entryMatch, entryAttrs, entryContent) => {
                const cell = row.cells && row.cells[cellIdx];
                if (cell && cell.paras) {
                  // Multi-para cell: replace each <para> content individually
                  let newContent = entryContent;
                  for (const paraInfo of cell.paras) {
                    const paraText = getSeg(paraInfo.segmentId);
                    if (paraText && paraInfo.paraId) {
                      // Replace para content by matching its ID
                      const paraPattern = new RegExp(
                        `(<para\\s+id="${paraInfo.paraId}"[^>]*>)[\\s\\S]*?(</para>)`
                      );
                      // ⚠️ FUNCTION REPLACER — same class as the table-title site
                      // above, and this one is PRE-EXISTING. The replacement
                      // interpolates TRANSLATED cell text, and `String.replace`
                      // expands `$&`, `` $` ``, `$'`, `$$` and `$n` inside it,
                      // so a cell translated as "kostar $5" or carrying `$&`
                      // rewrites itself with the matched span. The `$1`/`$2`
                      // here are deliberate capture references, which is exactly
                      // why the string form looked correct; taking the groups as
                      // ARGUMENTS keeps them while making the payload inert.
                      newContent = newContent.replace(
                        paraPattern,
                        (_m, open, close) => `${open}${paraText}${close}`
                      );
                    }
                  }
                  cellIdx++;
                  // 🔴 §C85-alt — THE WRITE-BACK THIS BRANCH NEVER HAD. It rebuilds the
                  // entry from the ORIGINAL content (that is what preserves a sibling
                  // `<media>`, §C85) — and preserving it verbatim means preserving its
                  // ENGLISH alt too. The fallthrough branch below has made exactly this
                  // call since §C88; the two branches simply diverged.
                  // ⚠️ FIXING THE EXTRACT SIDE ALONE MAKES THIS WORSE, MEASURED: with the
                  // emitter added and this line absent, m00032 goes `emitted 36 / reached
                  // 35` — the alt is extracted, sent to the paid MT and discarded, which
                  // is a fresh §C89 drop manufactured by a partial fix. Not done until a
                  // sentinel shows `emitted === reached`.
                  return applyMediaAltString(
                    `<entry${entryAttrs}>${newContent}</entry>`,
                    ctx,
                    cell.alt || null
                  );
                } else if (cell && cell.segmentId) {
                  const cellText = getSeg(cell.segmentId);
                  if (cellText) {
                    cellIdx++;
                    return `<entry${entryAttrs}>${cellText}</entry>`;
                  }
                } else if (!cell && tableCellGaps) {
                  // RC4 / m68863 class defect: structure.rows[rowIdx].cells has no
                  // entry at this position at all (as opposed to a legitimate
                  // { segmentId: null } placeholder for a blank cell — that case is
                  // handled by the `cell && cell.segmentId` branch above and falls
                  // through silently, which is correct). This means extraction
                  // under-counted cells relative to the actual <entry> elements in
                  // this row, so the raw untranslated SOURCE entry is about to be
                  // emitted (exactly what happened to m68863's "ΔH (kJ/mol)"
                  // header cell). Do NOT throw here — a throw at this depth
                  // bypasses the CLI's per-module isolation (fires before the
                  // incomplete-check, isn't gated by --allow-incomplete, and
                  // aborts the whole chapter batch). Instead: record the gap so
                  // buildCnxml gates report.complete on it, and emit the source
                  // entry as before — the CLI's established skip+continue+
                  // exitCode=1 path then handles the module. Only a gap with
                  // visible text counts; a genuinely blank uncovered entry is
                  // harmless.
                  const rawText = entryContent.replace(/<[^>]*>/g, '').trim();
                  if (rawText) {
                    tableCellGaps.push({
                      tableId: element.id,
                      rowIndex: rowIdx,
                      entryIndex: cellIdx,
                      recordedCells: row.cells ? row.cells.length : 0,
                      text: rawText.slice(0, 60),
                    });
                  }
                }
                cellIdx++;
                // §C88 — this is the VERBATIM source entry (empty-text cell, or a
                // cell whose translation is missing). Any bare <media> in it still
                // carries its English alt; rewrite it in place before returning.
                //
                // §C88 Unit A — `cell.alt` is passed DIRECTLY rather than looked up.
                // Organic's 244 id-less media have no id for `collectMediaAlts` to
                // key on, and `cell` is already in scope here, so the record travels
                // straight from the producer to the writer. `collectMediaAlts`'
                // id-keyed table branch is untouched, which is why chemistry's 29
                // and physics's 8 are unaffected.
                // ⚠️ `cell` may be undefined here (the RC4 gap branch above), so
                // read `alt` defensively — an undefined cell is a structure defect
                // already recorded in tableCellGaps, not a reason to throw.
                return applyMediaAltString(entryMatch, ctx, cell ? cell.alt || null : null);
              }
            );
          }
          rowIdx++;
          return `<row${rowAttrs}>${rowContent}</row>`;
        }
      );

      // §C85-A — a <figure> KEPT inside this table must be given its translated
      // alt AND marked handled. This is the §C89 container×figure matrix with the
      // `table` cell filled in; buildExampleDom/buildNoteDom already fill theirs.
      //
      // 🔴 REGISTERING ALONE IS A REGRESSION, NOT A FIX. Marking the figure
      // handled suppresses the STANDALONE copy — which is the one carrying the
      // TRANSLATED alt — and leaves the kept in-table copy holding the source
      // ENGLISH. The media count then reads a clean 4 -> 4 while the content gets
      // WORSE. Measured across all four arms: off -> 5 media (English+sentinel),
      // register-only -> 4 (English), string-apply -> 4 (English),
      // register + DOM-apply -> 4 (SENTINEL). Only the last is correct, and only a
      // VALUE assertion distinguishes them — see
      // tools/__tests__/table-kept-figure-alt.test.js.
      //
      // ⚠️ The §C89 idiom does not transfer verbatim: buildExampleDom is DOM-based
      // and this builder is string-based, so there is no string twin of
      // applyFigureAltDom. Hence the parse → apply → serialize below, which is
      // entered ONLY when this table actually contains a figure, so tables without
      // one are not re-serialized and cannot churn.
      //
      // ⚠️ Deliberately inside buildTable rather than at a call site: buildTable is
      // also reached from translateKeptContainerTables.
      const keptFigureIds = [...tableCnxml.matchAll(/<figure\b[^>]*?\bid="([^"]+)"/g)].map(
        (m) => m[1]
      );
      if (keptFigureIds.length > 0) {
        if (ctx && ctx.figureAlts) {
          const { root } = parseCnxmlFragment(tableCnxml);
          const tableEl = root.getElementsByTagName('table')[0];
          if (tableEl) {
            for (const fig of Array.from(tableEl.getElementsByTagName('figure'))) {
              applyFigureAltDom(fig, ctx);
            }
            tableCnxml = serializeCnxmlFragment(tableEl);
          }
        }
        if (ctx && ctx.figuresHandledInContainers) {
          for (const figId of keptFigureIds) ctx.figuresHandledInContainers.add(figId);
        }
      }

      // §C126 #4 — LAST, so the figure-alt DOM round-trip above cannot undo it.
      return applyTableSummary(tableCnxml, element, ctx);
    }
  }

  return null; // Fallback not implemented for tables
}

/**
 * §C126 #4 — write a table's translated `summary` back into its open tag.
 *
 * 🔴 BEST-EFFORT, THROUGH `ctx.peekSeg`, NEVER `getSeg`. Every committed MT
 * predates the `table-summary` type — chemistry is fully bought — so an ABSENT
 * translation is the normal case, and `getSeg` records a miss that makes inject
 * refuse the whole module. Absent or blank ⇒ the source summary stays, untouched.
 * (Consequence, accepted as for alts: a summary never reaches `residue-report`,
 * whose English-residue check lives inside the recording lookup.)
 *
 * `peekSeg` also unwraps any bracket marker the MT invented: a summary is an
 * ATTRIBUTE VALUE, so the extractor can never have put one there (§C169).
 *
 * ⚠️ The open tag is scanned attribute by attribute with quoted values consumed
 * whole, so a `summary=` inside some other attribute's value cannot be mistaken
 * for the attribute, and a raw `>` in a value cannot end the tag (§C115).
 * ⚠️ FUNCTION replacer: the replacement is translated text, and `String.replace`
 * would expand `$&`/`$1` inside it.
 * ⚠️ `&`, `<`, `>` and `"` are escaped — `>` because a raw one in our OWN output
 * would re-open §C115 for every `[^>]*` reader downstream.
 *
 * @param {string} tableCnxml - the rebuilt `<table …>…</table>` block
 * @param {{summarySegmentId?: string|null}} element - the structure node
 * @param {object|null} ctx - build context carrying `peekSeg`
 * @returns {string}
 */
function applyTableSummary(tableCnxml, element, ctx) {
  if (!element || !element.summarySegmentId || !ctx || !ctx.peekSeg) return tableCnxml;
  const translated = ctx.peekSeg(element.summarySegmentId);
  if (!translated || !translated.trim()) return tableCnxml;

  const open = tableCnxml.match(new RegExp(`^<table\\b${TAG_ATTR_SPAN}>`));
  if (!open) return tableCnxml;
  const escaped = String(translated)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const rewritten = open[0].replace(
    /(\s)([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g,
    (whole, sp, name, eq) => (name === 'summary' ? `${sp}${name}${eq}"${escaped}"` : whole)
  );
  return rewritten + tableCnxml.slice(open[0].length);
}

/**
 * Replace, inside an already-serialized container fragment, each OC-B-kept direct-child
 * table's SOURCE block with its buildTable() translation. Fail loud rather than leave a
 * source (untranslated) table in the published output.
 *
 * Contract: if `ctx.tableNodesById` (the structure map) is absent entirely — i.e. this is
 * an isolated-builder/library call (e.g. a DOM-comparison test calling buildExampleDom/
 * buildExerciseDom/buildNoteDom directly, without the full buildCnxml context) rather than
 * a full document build — this is a no-op: `result` is returned unchanged. `buildCnxml`
 * always provides `ctx.tableNodesById` for real production builds. If the map IS present
 * but a specific kept-table id is missing from it (or its translation/serialized block is
 * missing), that is a real production gap and still throws.
 * @param {Set<string>} keptContainerTableIds - OC-B kept, non-inline table ids: direct children
 *   of the container, or (§C185 ⑤) of a note nested in an example.
 */
function translateKeptContainerTables(
  result,
  keptContainerTableIds,
  ctx,
  getSeg,
  originalCnxml,
  moduleId
) {
  // No table-node map → isolated-builder/library context (not a full buildCnxml
  // document build). Leave tables as the caller's DOM has them; buildCnxml always
  // provides ctx.tableNodesById for real production builds.
  if (!ctx || !ctx.tableNodesById) return result;

  for (const tableId of keptContainerTableIds) {
    const node = ctx && ctx.tableNodesById && ctx.tableNodesById[tableId];
    if (!node) {
      throw new Error(
        `translateKeptContainerTables: no structure node for kept container table id="${tableId}" in module ${moduleId} — cannot translate; refusing to emit source table.`
      );
    }
    const translated = buildTable(node, getSeg, originalCnxml, ctx.tableCellGaps, ctx);
    if (!translated) {
      throw new Error(
        `translateKeptContainerTables: buildTable returned null for table id="${tableId}" in module ${moduleId}.`
      );
    }
    const blockRe = new RegExp(`<table[^>]*\\sid="${tableId}"[^>]*>[\\s\\S]*?<\\/table>`);
    if (!blockRe.test(result)) {
      throw new Error(
        `translateKeptContainerTables: source table block id="${tableId}" not found in serialized container for module ${moduleId}.`
      );
    }
    result = result.replace(blockRe, () => translated);
  }
  return result;
}

/**
 * Expand [[TABLE:id]] placeholders in a para's translated text into full <table>
 * markup, recording each expanded id so the container's post-strip pass keeps it.
 * Mirrors buildPara's inline-table restoration (cnxml-inject.js ~1853). (F4)
 * @param {string} text - translated para text possibly containing [[TABLE:id]]
 * @param {object} ctx - inject context; ctx.inlineTables = [{ tableId, structure }]
 * @param {Function} getSeg - segment resolver
 * @param {string} originalCnxml - original module CNXML (buildTable dependency)
 * @param {Set<string>} keptTableIds - mutated: ids that were expanded inline
 * @returns {string} text with known [[TABLE:id]] replaced by <table> markup
 */
function expandInlineTables(text, ctx, getSeg, originalCnxml, keptTableIds) {
  if (!text || !ctx || !ctx.inlineTables) return text;
  return text.replace(/\[\[TABLE:([^\]]+)\]\]/g, (match, tableId) => {
    const tableData = ctx.inlineTables.find((t) => t.tableId === tableId);
    if (tableData && tableData.structure) {
      keptTableIds.add(tableId);
      return buildTable(tableData.structure, getSeg, originalCnxml, ctx.tableCellGaps, ctx);
    }
    return match; // unknown id → leave placeholder; the gate will catch it
  });
}

/**
 * Remove every <table> descendant of parentElement whose id is NOT in keptTableIds.
 * Mirrors the keep-unless-kept figure loop (cnxml-inject.js ~2727). (F4)
 *
 * Invariant (F4 review fix): a table whose id is in inlineTableIds was
 * inline-referenced by extraction (a `[[TABLE:id]]` placeholder exists in some
 * para's segment). Such a table must never be stripped unless it was actually
 * expanded (i.e. its id is in keptTableIds) — if its containing para's
 * translation was empty/missing, `expandInlineTables` never ran for it, so
 * stripping it here would silently delete the table with no `[[TABLE:]]`
 * residue for `assertNoMarkerResidue` to catch. Fail loud instead of
 * publishing a silently-vanished table.
 * @param {Element} parentElement
 * @param {Set<string>} keptTableIds
 * @param {Set<string>} [inlineTableIds] - ids extraction inline-referenced via [[TABLE:id]]
 */
function removeTablesExceptKept(parentElement, keptTableIds, inlineTableIds = new Set()) {
  const tables = Array.from(parentElement.getElementsByTagName('table'));
  for (const table of tables) {
    const id = table.getAttribute('id');
    if (keptTableIds.has(id)) continue;
    if (inlineTableIds.has(id)) {
      const containerId = parentElement.getAttribute('id') || '(unknown)';
      throw new Error(
        `removeTablesExceptKept: table id="${id}" inside <${parentElement.nodeName} id="${containerId}"> was inline-referenced ([[TABLE:${id}]]) by extraction but never expanded — its containing para's translation was likely empty/missing, so expandInlineTables never ran. Refusing to silently strip the table (would delete it from the published output with no [[TABLE:]] residue for assertNoMarkerResidue to catch). Fix the missing translation for that para, or investigate why the table wasn't expanded.`
      );
    }
    table.parentNode.removeChild(table);
  }
}

/**
 * Remove the pre-existing untranslated <table> node(s) from paraElement whose id
 * was just re-expanded (added to keptTableIds by expandInlineTables during this
 * call). CNXML nests container-embedded tables as a block child of the para
 * (same shape as figures), and replaceParaContent deliberately preserves block
 * children — so without this, the stale original survives alongside the newly
 * built translated <table> string inserted as inline content. (F4)
 * @param {Element} paraElement
 * @param {Set<string>} keptTableIds - ids kept after this para's expansion
 * @param {Set<string>} idsBefore - snapshot of keptTableIds before this para's expansion
 */
function removeStaleExpandedTables(paraElement, keptTableIds, idsBefore) {
  const tables = Array.from(paraElement.getElementsByTagName('table'));
  for (const table of tables) {
    const id = table.getAttribute('id');
    if (id && keptTableIds.has(id) && !idsBefore.has(id)) {
      table.parentNode.removeChild(table);
    }
  }
}

/**
 * Check if a list in the CNXML contains any already-replaced para IDs.
 * Used to prevent replaceListItems from overwriting paras that were
 * already individually translated in buildExample/buildExercise.
 *
 * Root cause: when a list's <item> elements contain <para> children,
 * the para-replacement pass (step 1) translates them individually.
 * If replaceListItems then replaces the entire <item> content (step 2),
 * it overwrites the already-translated paras with flat text, destroying
 * the <para> wrappers and their translated content.
 */
function listContainsReplacedParas(cnxml, listElement, replacedParaIds) {
  if (!listElement || !listElement.id || replacedParaIds.size === 0) return false;

  // Find the list's content in the CNXML
  const listPattern = new RegExp(`<list\\s+id="${listElement.id}"[^>]*>[\\s\\S]*?</list>`);
  const match = listPattern.exec(cnxml);
  if (!match) return false;

  const listContent = match[0];
  for (const paraId of replacedParaIds) {
    if (listContent.includes(`id="${paraId}"`)) {
      return true;
    }
  }
  return false;
}

/**
 * Replace list items within CNXML extracted from an example, exercise, or note.
 * Items are matched by position within the list element.
 */
function replaceListItems(cnxml, listElement, getSeg) {
  if (!listElement || !listElement.id || !listElement.items) return cnxml;

  const listPattern = new RegExp(`(<list\\s+id="${listElement.id}"[^>]*>)([\\s\\S]*?)(</list>)`);
  const listMatch = listPattern.exec(cnxml);
  if (!listMatch) return cnxml;

  let listContent = listMatch[2];
  let itemIndex = 0;

  // Replace each <item> in order with translated text
  listContent = listContent.replace(/<item[^>]*>[\s\S]*?<\/item>/g, (originalItem) => {
    if (itemIndex < listElement.items.length) {
      const item = listElement.items[itemIndex];
      itemIndex++;
      if (item.segmentId) {
        const translatedText = getSeg(item.segmentId);
        if (translatedText) {
          const itemIdAttr = item.id ? ` id="${item.id}"` : '';
          // If the original item wraps content in a <para>, preserve that wrapper.
          // (paras inside list items are extracted as item segments, not standalone
          // para segments, but the <para> element must remain in the CNXML.)
          const paraWrapMatch = originalItem.match(
            /^<item[^>]*>\s*(<para[^>]*>)[\s\S]*?<\/para>\s*<\/item>$/
          );
          if (paraWrapMatch) {
            const paraOpenTag = paraWrapMatch[1];
            return `<item${itemIdAttr}>${paraOpenTag}${translatedText}</para></item>`;
          }
          return `<item${itemIdAttr}>${translatedText}</item>`;
        }
      }
    }
    return originalItem;
  });

  return cnxml.replace(listPattern, `${listMatch[1]}${listContent}${listMatch[3]}`);
}

/**
 * Replace a para's text content while preserving nested block elements.
 *
 * The non-greedy regex `<para id="X">[\s\S]*?</para>` stops at the first
 * inner `</para>` when a para contains nested lists/equations with inner paras.
 * This function uses depth-aware matching to find the full outer para, then
 * replaces only the text portion (before nested block elements) while keeping
 * nested lists, equations, figures, etc. intact.
 *
 * @param {string} cnxml - CNXML content
 * @param {string} paraId - ID of the para to replace
 * @param {string} newText - New text content (already processed through reverseInlineMarkup)
 * @param {string} titleElement - Title CNXML to insert (e.g., `<title>...</title>` or '')
 * @param {string[]} stripFromNested - Tag names to strip from preserved nested content
 *   (elements that were extracted as sibling structure entries, e.g., equations)
 * @returns {string} Modified CNXML, or original if para not found
 */
function replaceParaPreservingNested(cnxml, paraId, newText, titleElement, stripFromNested = []) {
  const openPattern = new RegExp(`<para\\s+id="${paraId}"[^>]*>`);
  const openMatch = openPattern.exec(cnxml);
  if (!openMatch) return cnxml;

  const paraStart = openMatch.index;
  const openEnd = paraStart + openMatch[0].length;

  // Find the matching </para> with depth tracking
  let depth = 1;
  let pos = openEnd;
  let closeStart = -1;
  while (depth > 0 && pos < cnxml.length) {
    const nextOpen = cnxml.indexOf('<para', pos);
    const nextClose = cnxml.indexOf('</para>', pos);
    if (nextClose === -1) break;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++;
      pos = nextOpen + 5;
    } else {
      depth--;
      if (depth === 0) {
        closeStart = nextClose;
      }
      pos = nextClose + 7;
    }
  }

  if (closeStart === -1) return cnxml; // Couldn't find matching close

  const innerContent = cnxml.substring(openEnd, closeStart);

  // Only activate when the para contains a nested <para> — this is the specific
  // condition that breaks the non-greedy regex (it stops at the inner </para>).
  // For paras with other nested block elements but no inner paras, the non-greedy
  // regex works fine and produces better results.
  if (!/<para\s/.test(innerContent)) {
    return cnxml; // Signal to caller to use the fallback regex
  }

  // Find the first nested block element (list, equation, figure, table, note)
  const firstBlockMatch = innerContent.match(
    /^([\s\S]*?)(<(?:list|equation|figure|table|note|media)\s)/
  );

  if (!firstBlockMatch) {
    // No nested block elements — replace entirely (same as current behavior)
    return cnxml.substring(0, openEnd) + titleElement + newText + cnxml.substring(closeStart);
  }

  // Replace only the text before the first block element, keep blocks intact
  let blocksAndAfter = innerContent.substring(firstBlockMatch[1].length);

  // Strip elements from the preserved nested content that were extracted as
  // sibling structure entries (they'll be output separately by the build pipeline).
  // Without this, equations/figures/tables inside the preserved list would be
  // duplicated — once from the preserved content and once from buildEquation() etc.
  if (stripFromNested.length > 0) {
    blocksAndAfter = stripNestedElements(blocksAndAfter, stripFromNested);
  }

  return (
    cnxml.substring(0, openEnd) +
    titleElement +
    newText +
    '\n' +
    blocksAndAfter +
    cnxml.substring(closeStart)
  );
}

/**
 * Build an example element.
 */
function buildExample(element, getSeg, equations, originalCnxml) {
  // Extract from original and replace translatable content
  if (element.id) {
    const examplePattern = new RegExp(
      `<example\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/example>`,
      'g'
    );
    const match = examplePattern.exec(originalCnxml);
    if (match) {
      let exampleCnxml = match[0];

      // Replace title if present
      if (element.title && element.title.segmentId) {
        const titleText = getSeg(element.title.segmentId);
        if (titleText) {
          exampleCnxml = exampleCnxml.replace(
            /<title>([^<]*)<\/title>/,
            `<title>${titleText}</title>`
          );
        }
      }

      // Replace paragraph content
      // Note: The example title is often inside the FIRST paragraph's <title> child element.
      // When we replace paragraph content, we need to preserve this title.
      // Other paras may have their own titles (e.g., "Check Your Learning") which should also be preserved.
      let isFirstPara = true;
      const replacedParaIds = new Set();
      for (const child of element.content || []) {
        if (child.type === 'para' && child.id) {
          const paraText = child.segmentId ? getSeg(child.segmentId) : '';

          let titleText = '';
          // First para: use the example title
          if (isFirstPara && element.title && element.title.segmentId) {
            titleText = getSeg(element.title.segmentId) || '';
          }
          // Non-first paras: use their own title if present (e.g., "Check Your Learning")
          else if (child.title && child.title.segmentId) {
            titleText = getSeg(child.title.segmentId) || child.title.text || '';
          }

          const titleElement = titleText ? `<title>${titleText}</title>` : '';

          // Collect sibling element types that the extraction pulled out of this
          // para as separate structure entries (equations, figures, tables).
          // These need to be stripped from preserved nested content to avoid
          // duplication with their standalone build outputs.
          const siblingBlockTypes = new Set();
          for (const sibling of element.content || []) {
            if (sibling !== child && sibling.type) {
              siblingBlockTypes.add(sibling.type);
            }
          }
          // Map structure types to CNXML tag names
          const stripTags = [...siblingBlockTypes].filter((t) =>
            ['equation', 'figure', 'table'].includes(t)
          );

          // Try nested-preserving replacement first: if the para contains nested
          // block elements (lists, equations), replace only the text portion while
          // keeping nested content intact. Falls back to non-greedy regex for
          // simple paras (which is equivalent and slightly faster).
          const preserved = replaceParaPreservingNested(
            exampleCnxml,
            child.id,
            paraText,
            titleElement,
            stripTags
          );
          if (preserved !== exampleCnxml) {
            exampleCnxml = preserved;
          } else {
            // Fallback: non-greedy regex for paras not matched by depth-aware method
            const paraPattern = new RegExp(
              `<para\\s+id="${child.id}"[^>]*>[\\s\\S]*?<\\/para>`,
              'g'
            );
            exampleCnxml = exampleCnxml.replace(
              paraPattern,
              `<para id="${child.id}">${titleElement}${paraText}</para>`
            );
          }
          replacedParaIds.add(child.id);

          isFirstPara = false;
        }
        // Replace list items — but skip if the list contains paras already
        // replaced above (they'd be overwritten with flat text, losing <para> wrappers)
        if (child.type === 'list') {
          if (!listContainsReplacedParas(exampleCnxml, child, replacedParaIds)) {
            exampleCnxml = replaceListItems(exampleCnxml, child, getSeg);
          }
        }
      }

      // Note: We do NOT strip equations - they should pass through unchanged.
      // Strip figures (handled by buildFigure) and tables (handled by buildTable
      // from the structure tree — keeping them here would produce duplicates).
      exampleCnxml = stripNestedElements(exampleCnxml, ['figure', 'table']);

      // Remove duplicate media elements — the original CNXML has media inside
      // items/paras, and the translated segments may also generate media from
      // [[MEDIA:N]] markers, producing two copies with the same ID.
      exampleCnxml = deduplicateMedia(exampleCnxml);

      return exampleCnxml;
    }
  }

  return buildGenericElement('example', element, getSeg, equations, originalCnxml);
}

/**
 * DOM-based shadow of buildExample.
 * Same signature, same behavior, but uses DOM manipulation instead of regex.
 * Comparison-tested against the regex version before deployment.
 */
/**
 * 🔴 §C4 — the nested <para> whose text a para's segment actually carries, or null.
 *
 * Extraction matches a para non-greedily, so the match stops at the FIRST inner
 * `</para>`. When the outer para holds nothing of its own (only a <title> and
 * blocks, e.g. m68710's "Solution" para around a stepwise list), its segment is
 * the first inner para's text, and that inner para gets no segment. Writing the
 * segment into the outer para showed it twice and left the inner one in English.
 * The extract traversal is frozen (seg-ids are the corpus join key), so the text
 * is written back here. Decided from the read-only source DOM, never from text.
 * @param {Element} paraEl - the outer para, as parsed from 01-source
 * @param {Set<string>} segmentedIds - ids that own a segment in this container
 * @returns {Element|null}
 */
function donatedInnerPara(paraEl, segmentedIds) {
  const inner = paraEl.getElementsByTagName('para')[0];
  if (!inner || segmentedIds.has(inner.getAttribute('id'))) return null;
  const OWNLESS = new Set(['title', 'list', 'equation', 'figure', 'table', 'note', 'media']);
  const hasOwn = Array.from(paraEl.childNodes).some(
    (c) => (c.nodeType === 3 && c.data.trim()) || (c.nodeType === 1 && !OWNLESS.has(c.nodeName))
  );
  return hasOwn ? null : inner;
}

function buildExampleDom(element, getSeg, equations, originalCnxml, ctx) {
  if (!element.id) {
    return buildGenericElement('example', element, getSeg, equations, originalCnxml);
  }

  // Step 1: Extract example from original CNXML (same regex as buildExample)
  const examplePattern = new RegExp(
    `<example\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/example>`,
    'g'
  );
  const match = examplePattern.exec(originalCnxml);
  if (!match) {
    return buildGenericElement('example', element, getSeg, equations, originalCnxml);
  }

  // Step 2: Parse into DOM
  const { doc } = parseCnxmlFragment(match[0]);
  const exampleEl = doc.getElementById(element.id);
  if (!exampleEl) return match[0]; // fallback

  // §C82 L149 — nested notes are preserved here, so their titles are ours to write.
  writeNestedNoteTitles(doc, element, getSeg);

  // 🔴 §C82 L143/L144 — WHERE THE EXAMPLE'S TITLE GOES DEPENDS ON THE SOURCE
  // SHAPE, AND THE SHAPE IS READ FROM `01-source`, NEVER INFERRED FROM TEXT.
  //
  // Chemistry writes the example title INSIDE the first para
  //     <example><para id="fs-id…"><title>Measuring Heat</title> body…</para>
  // so the `isFirstPara` branches below correctly put the translation there.
  // Organic writes it as a DIRECT CHILD of <example>, alongside paras that have
  // sub-headings of their own ("Strategy", "Solution"). Running the chemistry
  // branch on that shape does BOTH halves wrong: the example's own <title>
  // element is preserved verbatim from the source and ships ENGLISH, while the
  // translation is written over the first paragraph's heading.
  //
  // ⚠️ MEASURED, and it is why the extract-side fix alone is reader-invisible:
  // injecting organic ch03/m00033 before and after that fix produced BYTE-
  // IDENTICAL output — `<title>Drawing the Structures of Isomers</title>` in
  // English with "Leiðarvísir" on para-00009 — because nothing ever wrote the
  // container's own title. This is the §C89 class (extracted, paid for, then
  // discarded) and the reason CLAUDE.md requires both sides in one change.
  //
  // ⚠️ The discriminator is the DOM shape of the READ-ONLY source, never a
  // comparison of two translated strings: every segment is independently
  // editable in the segment editor, so an equality test stops matching the
  // first time an editor revises one side (CLAUDE.md § inject behaviour).
  //
  // ⚠️ Chemistry is unreachable through this branch by construction: it has
  // ZERO <title> elements whose parent is <example> (0 of 301, measured over
  // all 149 source modules), so `exampleDirectTitleEl` is always null there and
  // the `isFirstPara` behaviour below is bit-for-bit what it always was.
  const exampleDirectTitleEl = directChildTitle(exampleEl);
  // 🔴 GATE ON OWNERSHIP, NOT ON THE ELEMENT'S MERE EXISTENCE. An empty or
  // self-closing `<title/>` is a direct-child ELEMENT that carries no segment,
  // so the structure's title (if any) still came from a paragraph. Gating the
  // isFirstPara branches on the element alone would suppress that paragraph's
  // write and STRAND the title — measured exposure: organic source carries 20
  // literal `<title/>`. Chemistry has none, so it was never at risk, which is
  // exactly the kind of luck this repo does not rely on.
  const exampleOwnsTitle = Boolean(exampleDirectTitleEl && element.title?.segmentId);
  if (exampleOwnsTitle) {
    const translated = getSeg(element.title.segmentId);
    if (translated) {
      // Same idiom as buildNoteDom: clear and re-insert as CNXML, because a
      // title's text may carry inline markup (<sub>, <sup>, <emphasis>).
      while (exampleDirectTitleEl.firstChild)
        exampleDirectTitleEl.removeChild(exampleDirectTitleEl.firstChild);
      insertCnxmlBefore(doc, exampleDirectTitleEl, translated, null);
    }
  }

  // Step 3: Replace para content and list items via DOM.
  // Track replaced para IDs: if a list contains an already-replaced para,
  // skip list-item replacement to avoid destroying the para content
  // (paras are not block-level in the DOM util, so replaceListItems would remove them).
  const replacedParaIds = new Set();

  // Detect paras that contain <figure> elements in the DOM. These figures were
  // extracted as [[MEDIA:N]] placeholders during extraction AND as top-level
  // structure entries. To avoid duplication, we keep the figure in the DOM and
  // strip the expanded <media> from the segment text before injection.
  const keptFigureIds = new Set();
  const keptTableIds = new Set();
  const keptContainerTableIds = new Set();
  const parasWithFigures = new Map(); // paraId → Set of figure IDs
  // §C4 — ids that own a segment anywhere in this example (see donatedInnerPara).
  const segmentedIds = new Set();
  (function collect(node) {
    if (!node || typeof node !== 'object') return;
    if (node.id && node.segmentId) segmentedIds.add(node.id);
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === 'object') collect(v);
    }
  })(element);

  for (const child of element.content || []) {
    if (child.type !== 'para' || !child.id || !child.segmentId) continue;
    const paraEl = doc.getElementById(child.id);
    if (!paraEl) continue;
    const figures = paraEl.getElementsByTagName('figure');
    if (figures.length === 0) continue;

    const figIds = new Set();
    for (let i = 0; i < figures.length; i++) {
      const figId = figures[i].getAttribute('id');
      if (figId) {
        figIds.add(figId);
        keptFigureIds.add(figId);
      }
    }
    if (figIds.size > 0) parasWithFigures.set(child.id, figIds);
  }

  let isFirstPara = true;

  for (const child of element.content || []) {
    if (child.type === 'para' && child.id) {
      const paraEl = doc.getElementById(child.id);
      if (!paraEl) {
        isFirstPara = false;
        continue;
      }

      // For paras that contain figures: strip expanded <media> from segment text
      // so the figure (already in the DOM) isn't duplicated. If the para is
      // media-only (no other text), skip text injection entirely.
      if (parasWithFigures.has(child.id)) {
        const paraText = child.segmentId ? getSeg(child.segmentId) : '';
        // Strip expanded <media>...</media> from segment text. \b (not \s) so a
        // media reconstructed with NO attributes at all (§C81 Task 10: an
        // id-less, alt-suppressed duplicate — see extractInlineText's ownership
        // suppression in cnxml-extract.js) still matches; \s required at least
        // one attribute, which every id-bearing or alt-bearing media happened
        // to have, so this gap was latent until Task 10 made a zero-attribute
        // <media> reachable.
        const textWithoutMedia = paraText.replace(/<media\b[^>]*>[\s\S]*?<\/media>/g, '').trim();

        let titleText = '';
        if (!exampleOwnsTitle && isFirstPara && element.title?.segmentId) {
          titleText = getSeg(element.title.segmentId) || '';
        } else if (child.title?.segmentId) {
          titleText = getSeg(child.title.segmentId) || child.title.text || '';
        }
        const titleCnxml = titleText ? `<title>${titleText}</title>` : '';
        const idsBefore = new Set(keptTableIds);
        const expandedText = expandInlineTables(
          textWithoutMedia,
          ctx,
          getSeg,
          originalCnxml,
          keptTableIds
        );
        removeStaleExpandedTables(paraEl, keptTableIds, idsBefore);
        replaceParaContentDom(doc, paraEl, expandedText, titleCnxml);
        replacedParaIds.add(child.id);
        isFirstPara = false;
        continue;
      }

      const paraText = child.segmentId ? getSeg(child.segmentId) : '';

      // Check if this para contains a sibling list whose content is already
      // included in the para's segment (the extraction flattens nested lists
      // into the para text). Preserve the list for the list handler — only
      // inject the title. (audit #33: unified via paraHasFlattenedList)
      const skipParaText = paraHasFlattenedList(child, paraEl, element.content, paraText, doc);

      let titleText = '';
      if (!exampleOwnsTitle && isFirstPara && element.title?.segmentId) {
        titleText = getSeg(element.title.segmentId) || '';
      } else if (child.title?.segmentId) {
        titleText = getSeg(child.title.segmentId) || child.title.text || '';
      }

      const titleCnxml = titleText ? `<title>${titleText}</title>` : '';
      const idsBefore = new Set(keptTableIds);
      const expandedParaText = skipParaText
        ? ''
        : expandInlineTables(paraText, ctx, getSeg, originalCnxml, keptTableIds);
      removeStaleExpandedTables(paraEl, keptTableIds, idsBefore);
      const donee = donatedInnerPara(paraEl, segmentedIds);
      if (donee) {
        replaceParaContentDom(doc, paraEl, '', titleCnxml);
        replaceParaContentDom(doc, donee, expandedParaText, '');
        replacedParaIds.add(donee.getAttribute('id'));
      } else {
        replaceParaContentDom(doc, paraEl, expandedParaText, titleCnxml);
      }
      replacedParaIds.add(child.id);
      isFirstPara = false;
    }

    if (child.type === 'list' && child.id) {
      const listEl = doc.getElementById(child.id);
      if (listEl && child.items) {
        // Guard: skip if list contains paras we already replaced
        const listHasReplacedParas = [...replacedParaIds].some((paraId) => {
          const paraEl = doc.getElementById(paraId);
          return paraEl && isDescendantOf(paraEl, listEl);
        });
        if (!listHasReplacedParas) {
          replaceListItemsDom(doc, listEl, child.items, getSeg);
        }
      }
    }
  }

  // Step 4a: keep figures AND non-inline tables that are direct children of the example.
  const exampleInlineTableIds = new Set((ctx?.inlineTables || []).map((t) => t.tableId));
  for (const child of Array.from(exampleEl.childNodes)) {
    if (child.nodeName === 'figure') {
      const figId = child.getAttribute('id');
      if (figId) keptFigureIds.add(figId);
    } else if (child.nodeName === 'table') {
      const tId = child.getAttribute('id');
      if (tId && !exampleInlineTableIds.has(tId)) {
        keptTableIds.add(tId);
        keptContainerTableIds.add(tId);
      }
    }
  }
  // 🔴 §C185 ⑤ — a NESTED note is preserved in place here (buildNoteDom returns
  // null for it), so a table that is its direct child is ours to keep too.
  // Stripping it shipped the section-level copy instead: m68738's "Answer:"
  // table moved out of its example to section level, with every count intact.
  for (const nestedNote of Array.from(exampleEl.getElementsByTagName('note'))) {
    for (const child of Array.from(nestedNote.childNodes)) {
      if (child.nodeName !== 'table') continue;
      const tId = child.getAttribute('id');
      if (tId && !exampleInlineTableIds.has(tId)) {
        keptTableIds.add(tId);
        keptContainerTableIds.add(tId);
      }
    }
  }

  // Step 4b: Remove tables UNLESS they were kept (expanded inline / already in DOM);
  // remove figures UNLESS they were kept.
  // Equations are NOT removed — they pass through unchanged inside examples.
  removeTablesExceptKept(
    exampleEl,
    keptTableIds,
    new Set((ctx?.inlineTables || []).map((t) => t.tableId))
  );
  const allFigures = Array.from(exampleEl.getElementsByTagName('figure'));
  for (const fig of allFigures) {
    const figId = fig.getAttribute('id');
    if (!keptFigureIds.has(figId)) {
      fig.parentNode.removeChild(fig);
    }
  }

  // §C89 — write each kept figure's translated alt before the container is
  // serialized. These figures are preserved in place, so nothing else ever
  // substitutes their alt: buildFigure returns null for them (they are marked
  // handled just below), and the container holds its OWN structure node, not the
  // figure's — hence the ctx.figureAlts lookup, keyed on figure id exactly as
  // captions already are.
  if (ctx && ctx.figureAlts) {
    for (const fig of Array.from(exampleEl.getElementsByTagName('figure'))) {
      applyFigureAltDom(fig, ctx);
    }
  }
  // 🔴 §C148 — and each kept figure's translated CAPTION. The §C89 comment above
  // said captions were already keyed this way; that was true only in buildNoteDom,
  // so every captioned figure directly inside an <example> shipped English.
  for (const fig of Array.from(exampleEl.getElementsByTagName('figure'))) {
    applyFigureCaptionDom(doc, fig, ctx, getSeg);
  }
  // §C88 — bare <media> in this container have no <figure> to key on.
  applyMediaAltDom(exampleEl, ctx);

  // Mark kept figures so buildFigure skips the standalone copy
  if (ctx && ctx.figuresHandledInContainers) {
    for (const figId of keptFigureIds) {
      ctx.figuresHandledInContainers.add(figId);
    }
  }

  if (ctx && ctx.tablesHandledInContainers) {
    for (const tId of keptTableIds) ctx.tablesHandledInContainers.add(tId);
  }

  // Step 5: Serialize
  let result = serializeCnxmlFragment(exampleEl);
  result = translateKeptContainerTables(
    result,
    keptContainerTableIds,
    ctx,
    getSeg,
    originalCnxml,
    element.id
  );

  // Step 6: Deduplicate media and equations.
  // The DOM preserves block children (equations) inside list items, but the
  // translated text also includes them via expanded [[MATH:N]] markers,
  // producing duplicates. Same pattern as deduplicateMedia.
  result = deduplicateMedia(result);
  result = deduplicateElementsById(result, 'equation');

  return result;
}

/**
 * Check if a node is a descendant of a given ancestor element.
 */
function isDescendantOf(node, ancestor) {
  let current = node.parentNode;
  while (current) {
    if (current === ancestor) return true;
    current = current.parentNode;
  }
  return false;
}

/**
 * True iff `child` (a para) has a sibling <list> that extraction flattened into
 * the para's segment text. Detected by: the para's (restored) segment text
 * contains <m:math> AND a sibling <list> (with id) is a DOM descendant of paraEl.
 * When true, callers inject only the para title and leave the list for the list
 * handler to preserve — they must NOT removeChild the list. (audit #33)
 */
function paraHasFlattenedList(child, paraEl, contentArray, paraText, doc) {
  if (!paraText || !/<m:math/.test(paraText)) return false;
  for (const sibling of contentArray || []) {
    if (sibling !== child && sibling.type === 'list' && sibling.id) {
      const siblingEl = doc.getElementById(sibling.id);
      if (siblingEl && isDescendantOf(siblingEl, paraEl)) return true;
    }
  }
  return false;
}

/**
 * True iff a <para>'s source DOM content is nothing but <figure> elements —
 * no prose, no other block children (whitespace and comments are ignored).
 *
 * Such a para's extracted segment is entirely figure-derived: the figure's
 * <media> became a [[MEDIA:N]] placeholder. Injecting it duplicates what the DOM
 * figure already carries. (C13)
 *
 * ⚠️ AMENDED 2026-09-18 (§C149 ②) — THIS USED TO ADD "and, when the figure is
 * captioned, the caption prose was flattened in alongside it". That is no longer
 * true: extractInlineText now removes a nested figure's first <caption> before
 * stripTags() can flatten its words into the paragraph, because processFigure
 * already owns that text. THE GUARD BELOW IS UNCHANGED AND STILL NECESSARY — the
 * [[MEDIA:N]] placeholder alone is enough to cause the failure this exists to
 * stop (an orphan <media> ahead of the block-preserved figure, which
 * deduplicateMedia then resolves by deleting the FIGURE's copy). Only the
 * description of what the segment contains changed.
 *
 * @param {Element} paraElement - The <para> element from the original CNXML
 * @returns {boolean} true when the para contains only figures
 */
function paraContainsOnlyFigures(paraElement) {
  let sawFigure = false;
  for (const node of Array.from(paraElement.childNodes)) {
    if (node.nodeType === 1) {
      if (node.localName !== 'figure') return false;
      sawFigure = true;
    } else if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim()) {
      return false;
    }
  }
  return sawFigure;
}

/**
 * Build an exercise element.
 */
function buildExercise(element, getSeg, equations, originalCnxml) {
  // Extract from original and replace content
  if (element.id) {
    const exercisePattern = new RegExp(
      `<exercise\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/exercise>`,
      'g'
    );
    const match = exercisePattern.exec(originalCnxml);
    if (match) {
      let exerciseCnxml = match[0];

      // Replace problem and solution paragraphs and lists.
      // Track replaced para IDs to prevent list replacement from overwriting them.
      const replacedParaIds = new Set();

      if (element.problem) {
        for (const child of element.problem.content || []) {
          if (child.type === 'para' && child.id && child.segmentId) {
            const paraText = getSeg(child.segmentId);
            if (paraText) {
              // Use nested-preserving replacement to handle paras containing lists
              const preserved = replaceParaPreservingNested(exerciseCnxml, child.id, paraText, '');
              if (preserved !== exerciseCnxml) {
                exerciseCnxml = preserved;
              } else {
                const paraPattern = new RegExp(
                  `<para\\s+id="${child.id}"[^>]*>[\\s\\S]*?<\\/para>`,
                  'g'
                );
                exerciseCnxml = exerciseCnxml.replace(
                  paraPattern,
                  `<para id="${child.id}">${paraText}</para>`
                );
              }
              replacedParaIds.add(child.id);
            }
          }
          if (child.type === 'list') {
            if (!listContainsReplacedParas(exerciseCnxml, child, replacedParaIds)) {
              exerciseCnxml = replaceListItems(exerciseCnxml, child, getSeg);
            }
          }
        }
      }

      if (element.solution) {
        const solContent = element.solution.content || [];
        for (let ci = 0; ci < solContent.length; ci++) {
          const child = solContent[ci];
          if (child.type === 'para' && child.id && child.segmentId) {
            const paraText = getSeg(child.segmentId);
            if (paraText) {
              // Check if the next content entry is a list that was originally
              // nested inside this para (extracted as a sibling by the extractor).
              // If so, build the list and embed it inside the para.
              let embeddedListCnxml = '';
              while (ci + 1 < solContent.length && solContent[ci + 1].type === 'list') {
                const listChild = solContent[ci + 1];
                // buildExercise has no `ctx` param (unlike buildExerciseDom, the
                // production dispatch path) — pass null explicitly. buildList
                // treats a null 4th arg as "no blockChildren context", which is
                // the correct legacy behavior for this dead/comparison-only path.
                embeddedListCnxml += '\n' + buildList(listChild, getSeg, equations, null);
                ci++;
              }

              const paraPattern = new RegExp(
                `<para\\s+id="${child.id}"[^>]*>[\\s\\S]*?<\\/para>`,
                'g'
              );
              exerciseCnxml = exerciseCnxml.replace(
                paraPattern,
                `<para id="${child.id}">${paraText}${embeddedListCnxml}</para>`
              );
              replacedParaIds.add(child.id);
            }
          }
          if (child.type === 'list') {
            if (!listContainsReplacedParas(exerciseCnxml, child, replacedParaIds)) {
              exerciseCnxml = replaceListItems(exerciseCnxml, child, getSeg);
            }
          }
        }
      }

      // Note: We do NOT strip equations - they should pass through unchanged.
      // Strip figures (handled by buildFigure) and tables (handled by buildTable
      // from the structure tree — keeping them here would produce duplicates).
      exerciseCnxml = stripNestedElements(exerciseCnxml, ['figure', 'table']);

      // Remove duplicate media elements (same issue as buildExample)
      exerciseCnxml = deduplicateMedia(exerciseCnxml);

      return exerciseCnxml;
    }
  }

  return null;
}

/**
 * DOM-based shadow of buildExercise.
 * Same signature, same behavior, but uses DOM manipulation instead of regex.
 */
function buildExerciseDom(element, getSeg, equations, originalCnxml, ctx) {
  if (!element.id) return null;

  const exercisePattern = new RegExp(
    `<exercise\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/exercise>`,
    'g'
  );
  const match = exercisePattern.exec(originalCnxml);
  if (!match) return null;

  const { doc } = parseCnxmlFragment(match[0]);
  const exerciseEl = doc.getElementById(element.id);
  if (!exerciseEl) return match[0];

  // §C82 L149 — same nested-note gap as buildExampleDom.
  writeNestedNoteTitles(doc, element, getSeg);

  // Process problem and solution content via DOM
  const replacedParaIds = new Set();
  const keptFigureIds = new Set();
  const keptTableIds = new Set();
  const keptContainerTableIds = new Set();

  function processContent(contentArray) {
    for (const child of contentArray || []) {
      if (child.type === 'para' && child.id && child.segmentId) {
        const paraEl = doc.getElementById(child.id);
        if (!paraEl) continue;

        const paraText = getSeg(child.segmentId);
        if (!paraText) continue;

        // For paras that contain figures: strip expanded <media> from segment text
        // so the figure (already in the DOM) isn't duplicated.
        const figures = paraEl.getElementsByTagName('figure');
        if (figures.length > 0) {
          for (let i = 0; i < figures.length; i++) {
            const figId = figures[i].getAttribute('id');
            if (figId) keptFigureIds.add(figId);
          }
          const tableIdsBefore = new Set(keptTableIds);
          // \b (not \s) — see the matching comment in buildExampleDom above.
          const textWithoutMedia = expandInlineTables(
            paraText.replace(/<media\b[^>]*>[\s\S]*?<\/media>/g, '').trim(),
            ctx,
            getSeg,
            originalCnxml,
            keptTableIds
          );
          // The original CNXML nests <table> as a block child of this para (same
          // pattern as figures); replaceParaContentDom preserves block children,
          // so remove the stale untranslated node for any id just re-expanded from
          // text, or the translated + original copies would both survive. (F4)
          removeStaleExpandedTables(paraEl, keptTableIds, tableIdsBefore);
          replaceParaContentDom(doc, paraEl, textWithoutMedia, '');
          replacedParaIds.add(child.id);
          continue;
        }

        // Preserve a list flattened into this para's segment (audit #33): inject
        // only text the list handler won't duplicate, and never removeChild the list.
        const skipParaText = paraHasFlattenedList(child, paraEl, contentArray, paraText, doc);
        const tableIdsBeforeExpand = new Set(keptTableIds);
        const expandedParaText = skipParaText
          ? ''
          : expandInlineTables(paraText, ctx, getSeg, originalCnxml, keptTableIds);
        // See comment above: strip the stale nested <table> this para's text just
        // re-expanded, so replaceParaContentDom's block-preservation doesn't leave
        // a duplicate untranslated copy behind. (F4)
        removeStaleExpandedTables(paraEl, keptTableIds, tableIdsBeforeExpand);
        replaceParaContentDom(doc, paraEl, expandedParaText, '');
        replacedParaIds.add(child.id);
      }

      if (child.type === 'list' && child.id) {
        const listEl = doc.getElementById(child.id);
        if (listEl && child.items) {
          const listHasReplacedParas = [...replacedParaIds].some((paraId) => {
            const pEl = doc.getElementById(paraId);
            return pEl && isDescendantOf(pEl, listEl);
          });
          if (!listHasReplacedParas) {
            replaceListItemsDom(doc, listEl, child.items, getSeg);
          }
        }
      }
    }
  }

  if (element.problem) processContent(element.problem.content);
  if (element.solution) processContent(element.solution.content);

  // Also keep figures that are direct children of the exercise, problem, or solution elements.
  const containers = [exerciseEl];
  const problems = exerciseEl.getElementsByTagName('problem');
  const solutions = exerciseEl.getElementsByTagName('solution');
  for (let i = 0; i < problems.length; i++) containers.push(problems[i]);
  for (let i = 0; i < solutions.length; i++) containers.push(solutions[i]);
  const exerciseInlineTableIds = new Set((ctx?.inlineTables || []).map((t) => t.tableId));
  for (const container of containers) {
    for (const child of Array.from(container.childNodes)) {
      if (child.nodeName === 'figure') {
        const figId = child.getAttribute('id');
        if (figId) keptFigureIds.add(figId);
      } else if (child.nodeName === 'table') {
        const tId = child.getAttribute('id');
        if (tId && !exerciseInlineTableIds.has(tId)) {
          keptTableIds.add(tId);
          keptContainerTableIds.add(tId);
        }
      }
    }
  }

  // Remove tables and figures UNLESS they were kept (expanded inline / already in DOM).
  removeTablesExceptKept(
    exerciseEl,
    keptTableIds,
    new Set((ctx?.inlineTables || []).map((t) => t.tableId))
  );
  const allFigures = Array.from(exerciseEl.getElementsByTagName('figure'));
  for (const fig of allFigures) {
    const figId = fig.getAttribute('id');
    if (!keptFigureIds.has(figId)) {
      fig.parentNode.removeChild(fig);
    }
  }

  // §C89 — write each kept figure's translated alt before the container is
  // serialized. These figures are preserved in place, so nothing else ever
  // substitutes their alt: buildFigure returns null for them (they are marked
  // handled just below), and the container holds its OWN structure node, not the
  // figure's — hence the ctx.figureAlts lookup, keyed on figure id exactly as
  // captions already are.
  if (ctx && ctx.figureAlts) {
    for (const fig of Array.from(exerciseEl.getElementsByTagName('figure'))) {
      applyFigureAltDom(fig, ctx);
    }
  }
  // 🔴 §C148 — same gap as buildExampleDom: kept figures' captions were never written.
  for (const fig of Array.from(exerciseEl.getElementsByTagName('figure'))) {
    applyFigureCaptionDom(doc, fig, ctx, getSeg);
  }
  // §C88 — bare <media> in this container have no <figure> to key on.
  applyMediaAltDom(exerciseEl, ctx);

  // Mark kept figures so buildFigure skips the standalone copy
  if (ctx && ctx.figuresHandledInContainers) {
    for (const figId of keptFigureIds) {
      ctx.figuresHandledInContainers.add(figId);
    }
  }

  if (ctx && ctx.tablesHandledInContainers) {
    for (const tId of keptTableIds) ctx.tablesHandledInContainers.add(tId);
  }

  let result = serializeCnxmlFragment(exerciseEl);
  result = translateKeptContainerTables(
    result,
    keptContainerTableIds,
    ctx,
    getSeg,
    originalCnxml,
    element.id
  );
  result = deduplicateMedia(result);
  result = deduplicateElementsById(result, 'equation');

  return result;
}

/**
 * Build a <quote> element (§C179).
 *
 * Pulls the quote out of the READ-ONLY original by id and replaces each child
 * para's content — the `buildNote` idiom with nothing else, because every corpus
 * instance is a bare wrapper around one `<para>`.
 *
 * ⚠️ NO `buildGenericElement` FALLBACK, deliberately. A quote whose id does not
 * resolve returns null and the block is dropped — which the block walk's loud
 * seam then reports — rather than being silently rebuilt from a shape this
 * function has not verified. The population is 4 elements; a wrong reconstruction
 * that looks plausible is worse than a visible gap.
 */
function buildQuote(element, getSeg, originalCnxml) {
  if (!element.id) return null;

  // §C115 — TAG_ATTR_SPAN, never `[^>]*`: a raw `>` is legal inside an attribute
  // value, so `[^>]*` can end the open tag early and hand back a truncated block.
  const pattern = new RegExp(
    `<quote\\s${TAG_ATTR_SPAN}id="${element.id}"${TAG_ATTR_SPAN}>[\\s\\S]*?<\\/quote>`
  );
  const match = originalCnxml.match(pattern);
  if (!match) return null;

  let quoteCnxml = match[0];
  for (const child of element.content || []) {
    if (child.type !== 'para' || !child.id || !child.segmentId) continue;
    const paraText = getSeg(child.segmentId);
    if (!paraText) continue;
    const paraPattern = new RegExp(
      `<para\\s+id="${child.id}"${TAG_ATTR_SPAN}>[\\s\\S]*?<\\/para>`,
      'g'
    );
    quoteCnxml = quoteCnxml.replace(paraPattern, `<para id="${child.id}">${paraText}</para>`);
  }
  return quoteCnxml;
}

/**
 * Build a note element.
 */
function buildNote(element, getSeg, equations, originalCnxml, ctx) {
  // Extract from original and replace content
  if (element.id) {
    // Check if this note is nested inside an example or exercise in the original
    // If so, skip it - it's already included via buildExample/buildExercise
    // Use position-based check to avoid matching across element boundaries
    const noteMatch = originalCnxml.match(new RegExp(`<note\\s+id="${element.id}"`));
    if (noteMatch) {
      const notePos = noteMatch.index;

      // Check if note is inside any example
      const examplePattern = /<example[^>]*>[\s\S]*?<\/example>/g;
      let exMatch;
      let isInsideExample = false;
      while ((exMatch = examplePattern.exec(originalCnxml)) !== null) {
        const exStart = exMatch.index;
        const exEnd = exStart + exMatch[0].length;
        if (notePos > exStart && notePos < exEnd) {
          isInsideExample = true;
          break;
        }
      }

      // Check if note is inside any exercise
      const exercisePattern = /<exercise[^>]*>[\s\S]*?<\/exercise>/g;
      let exerMatch;
      let isInsideExercise = false;
      while ((exerMatch = exercisePattern.exec(originalCnxml)) !== null) {
        const exerStart = exerMatch.index;
        const exerEnd = exerStart + exerMatch[0].length;
        if (notePos > exerStart && notePos < exerEnd) {
          isInsideExercise = true;
          break;
        }
      }

      if (isInsideExample || isInsideExercise) {
        // This note is nested inside an example/exercise, skip standalone creation
        return null;
      }
    }

    const notePattern = new RegExp(`<note\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/note>`, 'g');
    const match = notePattern.exec(originalCnxml);
    if (match) {
      let noteCnxml = match[0];

      // Replace title
      if (element.title && element.title.segmentId) {
        const titleText = getSeg(element.title.segmentId);
        if (titleText) {
          noteCnxml = noteCnxml.replace(/<title>([^<]*)<\/title>/, `<title>${titleText}</title>`);
        }
      }

      // Replace paragraphs and lists
      for (const child of element.content || []) {
        if (child.type === 'para' && child.id && child.segmentId) {
          const paraText = getSeg(child.segmentId);
          if (paraText) {
            const paraPattern = new RegExp(
              `<para\\s+id="${child.id}"[^>]*>[\\s\\S]*?<\\/para>`,
              'g'
            );
            noteCnxml = noteCnxml.replace(paraPattern, `<para id="${child.id}">${paraText}</para>`);
          }
        }
        if (child.type === 'list') {
          noteCnxml = replaceListItems(noteCnxml, child, getSeg);
        }
      }

      // Replace figure captions inside the note with translated versions.
      // Figures nested inside notes are kept in-place to preserve layout,
      // and the standalone figure build is skipped via ctx.figuresHandledInNotes.
      if (ctx && ctx.figureCaptions) {
        const figIdPattern = /<figure\s+id="([^"]+)"/g;
        let figMatch;
        while ((figMatch = figIdPattern.exec(noteCnxml)) !== null) {
          const figId = figMatch[1];
          const captionSegId = ctx.figureCaptions[figId];
          if (captionSegId) {
            const captionText = getSeg(captionSegId);
            if (captionText) {
              // Replace the caption for this specific figure within the note
              const figureBlockPattern = new RegExp(
                `(<figure\\s+id="${figId}"[^>]*>[\\s\\S]*?)<caption>[\\s\\S]*?</caption>([\\s\\S]*?</figure>)`
              );
              noteCnxml = noteCnxml.replace(
                figureBlockPattern,
                `$1<caption>${captionText}</caption>$2`
              );
            }
            // Mark this figure as handled so standalone buildFigure skips it
            ctx.figuresHandledInNotes.add(figId);
          }
          // §C89 — and its alt, which is reached the same way. Independent of the
          // caption above: a figure can have a translated alt and no caption.
          const altEntry = ctx.figureAlts && ctx.figureAlts[figId];
          if (altEntry) {
            const altText = ctx.peekSeg ? ctx.peekSeg(altEntry.segmentId) : null;
            if (altText) {
              noteCnxml = replaceMediaAlt(noteCnxml, altEntry.mediaId, altText);
            }
            ctx.figuresHandledInNotes.add(figId);
          }
        }
      }

      // Note: We do NOT strip equations or figures - they pass through with translated
      // captions to preserve document order. Only strip elements that cause nesting issues.
      noteCnxml = stripNestedElements(noteCnxml, ['table', 'example', 'exercise']);

      return noteCnxml;
    }
  }

  return buildGenericElement('note', element, getSeg, equations, originalCnxml);
}

/**
 * 🔴 §C82 L149 — WRITE BACK THE TITLES OF `<note>`s PRESERVED INSIDE A CONTAINER.
 *
 * `buildNoteDom` deliberately returns null for a note nested in an
 * `<example>`/`<exercise>` so the note is not ALSO emitted standalone. The
 * consequence nobody wrote down is that its `<title>` was then written by
 * nobody: the enclosing builder keeps the note's subtree, so the title shipped
 * in ENGLISH after being extracted and sent to the paid MT — the §C89 class.
 *
 * MEASURED 2026-08-31 by a title sentinel over all 491 source modules:
 * chemistry emitted 365 note-title segments and only 72 reached the injected
 * output. The 293-way gap is exactly the nested population — 292 notes are
 * inside an example/exercise and 72 are recoverable standalone, and 292 + 72
 * reconciles with the sentinel to one segment.
 *
 * ⚠️ SEVERITY IS LOWER THAN §C82 L149 STATES, AND ONLY TRACING THE CONSUMER
 * SHOWS IT. All 292 nested titles are the single string "Answer:", and
 * `SHARED_TITLE_TRANSLATIONS` in tools/lib/book-rendering-config.js maps
 * 'Answer:' → 'Svar:' at RENDER time. So the published page already reads
 * "Svar:" (verified in
 * books/efnafraedi-2e/05-publication/mt-preview/chapters/01/1-4-maelingar.html)
 * even though 87 of 153 injected chemistry modules carry the English string.
 * ▶ This is a FIDELITY fix — the injected CNXML is what an OpenStax remerge and
 * any future renderer read — not a reader-visible one, and it removes a silent
 * dependence on a hardcoded render-time patch rather than a visible defect.
 *
 * ⚠️ Uses `directChildTitle`, never `getElementsByTagName('title')[0]`: that
 * selector is depth-blind and returns a nested PARAGRAPH's sub-heading for 301
 * of 301 chemistry examples, which would overwrite a para heading with the
 * note's translation.
 *
 * @param {Document} doc - the parsed container fragment
 * @param {object} element - the container's structure node
 * @param {Function} getSeg - segment lookup
 */
function writeNestedNoteTitles(doc, element, getSeg) {
  // ⚠️ TRAVERSE THE SHAPE, NOT ONE KEY. An earlier version walked `node.content`
  // only, which made the `buildExerciseDom` call DEAD CODE that still read as
  // coverage: `processExercise` builds `{type, id, problem, solution}` and has
  // no `content` key at all, so the walker never descended into an exercise.
  // It happened to matter not at all today — measured, ZERO titled notes sit
  // inside an <exercise> in either book (chemistry 292 are all in <example>,
  // organic has 3 and none is nested) — which is exactly why it would have
  // stayed invisible. A gate that cannot fire is worse than no gate.
  const childrenOf = (node) => {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node;
    return [node.content, node.problem, node.solution, node.items]
      .filter(Boolean)
      .flatMap((v) => (Array.isArray(v) ? v : [v]));
  };
  const seen = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (seen.has(node)) return; // structures are trees today; cheap cycle guard
    seen.add(node);
    const children = childrenOf(node);
    for (const child of children) {
      if (child && child.type === 'note' && child.id && child.title?.segmentId) {
        const noteEl = doc.getElementById(child.id);
        const titleEl = noteEl && directChildTitle(noteEl);
        const translated = getSeg(child.title.segmentId);
        if (titleEl && translated) {
          while (titleEl.firstChild) titleEl.removeChild(titleEl.firstChild);
          insertCnxmlBefore(doc, titleEl, translated, null);
        }
      }
      visit(child);
    }
  };
  visit(element);
}

/**
 * DOM-based shadow of buildNote.
 * Same signature, same behavior, but uses DOM manipulation instead of regex.
 * Keeps the regex nesting check (note inside example/exercise) since it
 * operates on the full originalCnxml, not the note fragment.
 */
function buildNoteDom(element, getSeg, equations, originalCnxml, ctx) {
  if (!element.id) {
    return buildGenericElement('note', element, getSeg, equations, originalCnxml);
  }

  // Nesting check: skip notes inside examples/exercises (same regex as old version)
  const noteMatch = originalCnxml.match(new RegExp(`<note\\s+id="${element.id}"`));
  if (noteMatch) {
    const notePos = noteMatch.index;

    const examplePattern = /<example[^>]*>[\s\S]*?<\/example>/g;
    let exMatch;
    while ((exMatch = examplePattern.exec(originalCnxml)) !== null) {
      if (notePos > exMatch.index && notePos < exMatch.index + exMatch[0].length) {
        return null;
      }
    }

    const exercisePattern = /<exercise[^>]*>[\s\S]*?<\/exercise>/g;
    let exerMatch;
    while ((exerMatch = exercisePattern.exec(originalCnxml)) !== null) {
      if (notePos > exerMatch.index && notePos < exerMatch.index + exerMatch[0].length) {
        return null;
      }
    }
  }

  // Extract note from original CNXML
  const notePattern = new RegExp(`<note\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/note>`, 'g');
  const match = notePattern.exec(originalCnxml);
  if (!match) {
    return buildGenericElement('note', element, getSeg, equations, originalCnxml);
  }

  // Parse into DOM
  const { doc } = parseCnxmlFragment(match[0]);
  const noteEl = doc.getElementById(element.id);
  if (!noteEl) return match[0];

  // Replace title
  if (element.title && element.title.segmentId) {
    const titleText = getSeg(element.title.segmentId);
    if (titleText) {
      const titleEls = noteEl.getElementsByTagName('title');
      if (titleEls.length > 0) {
        const titleEl = titleEls[0];
        // Clear existing content and insert translated text as CNXML
        // (title text from getSeg may contain inline markup like <sub>, <sup>)
        while (titleEl.firstChild) titleEl.removeChild(titleEl.firstChild);
        insertCnxmlBefore(doc, titleEl, titleText, null);
      }
    }
  }

  // Replace paragraphs and lists via DOM
  const replacedParaIds = new Set();
  const keptTableIds = new Set();
  const keptContainerTableIds = new Set();

  // C13: detect paras that contain <figure> elements in the DOM. Extraction
  // hoists such a figure into a top-level structure entry AND flattens its
  // <media> into the para's segment as [[MEDIA:N]]. Injecting that text verbatim
  // puts an orphan
  // <media> ahead of the (block-preserved) figure, and buildCnxml's
  // document-level deduplicateMedia keeps the FIRST occurrence of a media id,
  // so it then deletes the figure's own copy — leaving <figure><caption/>, which
  // the OpenStax RelaxNG schema rejects and which renders as an unlabelled image
  // plus an image-less figure. Same pre-scan buildExampleDom/buildExerciseDom
  // already do for <example>/<exercise>; <note> was the uncovered sibling.
  //
  // ⚠️ AMENDED 2026-09-18 (§C149 ②) — this used to add "plus, when the figure is
  // captioned, the caption prose", and that half is no longer true: extraction
  // now drops a nested figure's first <caption> (processFigure owns it). The
  // pre-scan is UNCHANGED and still required — the [[MEDIA:N]] placeholder alone
  // triggers the deduplicateMedia failure described above.
  const keptFigureIds = new Set();
  const parasWithFigures = new Set();
  for (const child of element.content || []) {
    if (child.type !== 'para' || !child.id) continue;
    const paraEl = doc.getElementById(child.id);
    if (!paraEl) continue;
    const figures = paraEl.getElementsByTagName('figure');
    if (figures.length === 0) continue;
    parasWithFigures.add(child.id);
    for (let i = 0; i < figures.length; i++) {
      const figId = figures[i].getAttribute('id');
      if (figId) keptFigureIds.add(figId);
    }
  }

  for (const child of element.content || []) {
    if (child.type === 'para' && child.id && parasWithFigures.has(child.id)) {
      const paraEl = doc.getElementById(child.id);
      // getSeg is still called for its side effects (residue accounting, missing
      // segment stats) even when nothing is injected.
      const paraText = child.segmentId ? getSeg(child.segmentId) : '';
      // When the para holds nothing but figures — all 71 corpus occurrences —
      // the WHOLE segment is figure-derived, so inject nothing. The predicate
      // inspects `paraEl`, i.e. the DOM parsed from `originalCnxml`, which this
      // tool loads from the READ-ONLY books/<book>/01-source/ copy (see the
      // originalPath join in main()). It deliberately does NOT compare the
      // leftover text against the caption segment: those are two independently
      // editable translations, so an equality check would silently stop matching
      // the first time an editor revises either one.
      const onlyFigures = paraContainsOnlyFigures(paraEl);
      // Preserve the pre-C13 fail-safe: an untranslated para keeps its original
      // (English) content rather than being blanked. Content loss is worse than
      // EN residue, which the A2 residue gate already reports. Skipping here is
      // byte-identical to the `if (!paraText) continue` the old path used, so
      // the F4 fail-loud on an unexpanded inline-referenced table is unchanged.
      // A figure-only para is exempt: there is no prose to lose, and its
      // whitespace-only text nodes are what we want removed.
      if (!onlyFigures && !paraText) continue;
      // The path this branch replaced also consulted paraHasFlattenedList
      // (audit #33): when extraction flattened a nested <list> into the para's
      // segment, injecting that text alongside the preserved <list> emits the
      // item content twice. Keep honouring it, or a para holding BOTH a figure
      // and a flattened list would silently regress.
      const skipParaText =
        onlyFigures || paraHasFlattenedList(child, paraEl, element.content, paraText, doc);
      // \b (not \s) — see the matching comment in buildExampleDom above.
      const injectText = skipParaText
        ? ''
        : paraText.replace(/<media\b[^>]*>[\s\S]*?<\/media>/g, '').trim();
      const idsBefore = new Set(keptTableIds);
      const expandedParaText = expandInlineTables(
        injectText,
        ctx,
        getSeg,
        originalCnxml,
        keptTableIds
      );
      removeStaleExpandedTables(paraEl, keptTableIds, idsBefore);
      replaceParaContentDom(doc, paraEl, expandedParaText, '');
      replacedParaIds.add(child.id);
      continue;
    }

    if (child.type === 'para' && child.id && child.segmentId) {
      const paraEl = doc.getElementById(child.id);
      if (!paraEl) continue;

      const paraText = getSeg(child.segmentId);
      if (!paraText) continue;

      const skipParaText = paraHasFlattenedList(child, paraEl, element.content, paraText, doc);
      const idsBefore = new Set(keptTableIds);
      const expandedParaText = skipParaText
        ? ''
        : expandInlineTables(paraText, ctx, getSeg, originalCnxml, keptTableIds);
      removeStaleExpandedTables(paraEl, keptTableIds, idsBefore);
      replaceParaContentDom(doc, paraEl, expandedParaText, '');
      replacedParaIds.add(child.id);
    }

    if (child.type === 'list' && child.id) {
      const listEl = doc.getElementById(child.id);
      if (listEl && child.items) {
        const listHasReplacedParas = [...replacedParaIds].some((paraId) => {
          const pEl = doc.getElementById(paraId);
          return pEl && isDescendantOf(pEl, listEl);
        });
        if (!listHasReplacedParas) {
          replaceListItemsDom(doc, listEl, child.items, getSeg);
        }
      }
    }
  }

  // Replace figure captions inside the note (figures are kept, not stripped).
  if (ctx && ctx.figureCaptions) {
    const figures = noteEl.getElementsByTagName('figure');
    for (let i = 0; i < figures.length; i++) {
      const figEl = figures[i];
      const figId = figEl.getAttribute('id');
      if (!figId) continue;

      // §C89 — alt first, and unconditionally on the figure: it does not depend on
      // the figure having a caption, and a `continue` in the caption branch below
      // would skip it.
      if (applyFigureAltDom(figEl, ctx)) {
        ctx.figuresHandledInNotes.add(figId);
      }

      if (applyFigureCaptionDom(doc, figEl, ctx, getSeg)) {
        ctx.figuresHandledInNotes.add(figId);
      }
    }
  }

  // §C88 — bare <media> in this note have no <figure> to key on, so the loop
  // above never reaches them; and a note with zero figures skips that loop
  // entirely. Runs once, on the whole note subtree.
  applyMediaAltDom(noteEl, ctx);

  // C13: a figure kept inside a note para is already in the output DOM, so the
  // hoisted standalone structure entry must not be emitted a second time. The
  // caption loop above registers only CAPTIONED figures (its add() fires only
  // when applyFigureCaptionDom finds a caption segment), which left an
  // uncaptioned one duplicated.
  if (ctx && ctx.figuresHandledInNotes) {
    for (const figId of keptFigureIds) ctx.figuresHandledInNotes.add(figId);
  }

  // Keep + register non-inline tables that are direct children of the note (OC-B).
  const noteInlineTableIds = new Set((ctx?.inlineTables || []).map((t) => t.tableId));
  for (const child of Array.from(noteEl.childNodes)) {
    if (child.nodeName === 'table') {
      const tId = child.getAttribute('id');
      if (tId && !noteInlineTableIds.has(tId)) {
        keptTableIds.add(tId);
        keptContainerTableIds.add(tId);
      }
    }
  }
  if (ctx && ctx.tablesHandledInContainers) {
    for (const tId of keptTableIds) ctx.tablesHandledInContainers.add(tId);
  }

  // Strip examples, exercises (figures and equations are kept); tables are kept
  // unless not re-expanded inline (F4).
  removeElementsByTag(noteEl, ['example', 'exercise']);
  removeTablesExceptKept(
    noteEl,
    keptTableIds,
    new Set((ctx?.inlineTables || []).map((t) => t.tableId))
  );

  let result = serializeCnxmlFragment(noteEl);
  result = translateKeptContainerTables(
    result,
    keptContainerTableIds,
    ctx,
    getSeg,
    originalCnxml,
    element.id
  );
  return result;
}

/**
 * Build an equation element.
 */
function buildEquation(element, equations, originalCnxml) {
  // Extract from original (equations should remain unchanged)
  if (element.id) {
    const equationPattern = new RegExp(
      `<equation\\s+id="${element.id}"[^>]*>[\\s\\S]*?<\\/equation>`,
      'g'
    );
    const match = equationPattern.exec(originalCnxml);
    if (match) {
      return match[0];
    }

    // Try to build from equations JSON
    if (equations[element.id]) {
      const eq = equations[element.id];
      const classAttr = element.class ? ` class="${element.class}"` : '';
      return `<equation id="${element.id}"${classAttr}>${eq.mathml}</equation>`;
    }
  }

  return null;
}

/**
 * Build a list element.
 */
/**
 * 🔴 §C185 ⑤ — the non-inline <table> ids that are DIRECT children of each <item>
 * of source list `listId`, keyed the way extraction names an item: its own id, or
 * `${listId}-item-${n}` (1-based source position). Extraction leaves such a table
 * out of the item's segment and flattens it into the section's structure, so
 * without this buildList cannot know it exists and the section-level copy ships
 * AFTER the list: m68843's ligand table left its numbered step. The source DOM
 * is parsed once per module and cached on ctx.
 * @returns {Map<string, string[]>} item key → table ids, in source order
 */
function sourceListItemTables(listId, originalCnxml, ctx) {
  if (!ctx.sourceDomForLists) {
    ctx.sourceDomForLists = parseCnxmlFragment(originalCnxml.replace(/^\s*<\?xml[^>]*\?>/, '')).doc;
  }
  const out = new Map();
  const listEl = ctx.sourceDomForLists.getElementById(listId);
  if (!listEl) return out;
  const inlineIds = new Set((ctx.inlineTables || []).map((t) => t.tableId));
  const items = Array.from(listEl.childNodes).filter((n) => n.nodeName === 'item');
  items.forEach((itemEl, i) => {
    const tableIds = Array.from(itemEl.childNodes)
      .filter((n) => n.nodeName === 'table')
      .map((n) => n.getAttribute('id'))
      .filter((id) => id && !inlineIds.has(id));
    if (tableIds.length > 0) {
      out.set(itemEl.getAttribute('id') || `${listId}-item-${i + 1}`, tableIds);
    }
  });
  return out;
}

function buildList(element, getSeg, equations = {}, ctx = null, originalCnxml = null) {
  const lines = [];
  const idAttr = element.id ? ` id="${element.id}"` : '';
  const listType = element.listType || 'bulleted';
  const numberStyleAttr = element.numberStyle ? ` number-style="${element.numberStyle}"` : '';
  const bulletStyleAttr = element.bulletStyle ? ` bullet-style="${element.bulletStyle}"` : '';

  lines.push(`<list${idAttr} list-type="${listType}"${numberStyleAttr}${bulletStyleAttr}>`);

  // OC-E Layer 2: re-emit a list item's block <equation>/<media> children in place
  // (their in-item [[MATH:N]]/[[MEDIA:N]] placeholder was suppressed at getSeg time).
  const buildBlockChildren = (item) =>
    (item.blockChildren || [])
      .map((bc) => {
        if (bc.type === 'equation') {
          const eq = equations && equations[bc.id];
          if (!eq || !eq.mathml) return '';
          // The equation's class lives on the [[MATH:N]] placeholder meta entry
          // (equationId === bc.id), NOT on the id-keyed standalone entry — look it
          // up so class="unnumbered" etc. is preserved (no test-visible attr otherwise).
          const meta = Object.values(equations).find((e) => e && e.equationId === bc.id);
          const cls = (meta && meta.equationClass) || eq.equationClass;
          const classAttr = cls ? ` class="${cls}"` : '';
          return `<equation id="${bc.id}"${classAttr}>${eq.mathml}</equation>`;
        }
        if (bc.type === 'media') {
          const m = (ctx && ctx.inlineMedia ? ctx.inlineMedia : []).find((x) => x.id === bc.id);
          return m ? buildMedia({ ...m }, getSeg) : '';
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');

  // §C185 ⑤ — a table that is a direct child of a source <item> is re-emitted in
  // that item and marked handled, so buildElement skips its section-level copy.
  const itemTables =
    element.id && originalCnxml && ctx && ctx.tableNodesById
      ? sourceListItemTables(element.id, originalCnxml, ctx)
      : new Map();
  const buildItemTables = (item) => {
    const key =
      item.id ||
      String(item.segmentId || '')
        .split(':')
        .slice(2)
        .join(':');
    return (itemTables.get(key) || [])
      .map((tableId) => {
        const node = ctx.tableNodesById[tableId];
        if (!node) {
          throw new Error(
            `buildList: no structure node for list-item table id="${tableId}" in list ${element.id} — refusing to drop it.`
          );
        }
        if (ctx.tablesHandledInContainers) ctx.tablesHandledInContainers.add(tableId);
        return buildTable(node, getSeg, originalCnxml, ctx.tableCellGaps, ctx);
      })
      .join('\n');
  };

  for (const item of element.items || []) {
    const itemText = getSeg(item.segmentId);
    const itemIdAttr = item.id ? ` id="${item.id}"` : '';
    const blockChildXml = [buildBlockChildren(item), buildItemTables(item)]
      .filter(Boolean)
      .join('\n');

    if (item.children && item.children.length > 0) {
      // Item has nested lists — build them recursively
      const head = item.wrapsPara
        ? `${item.wrapsPara.openTag}${(itemText || '').trimEnd()}</para>`
        : itemText || '';
      lines.push(`<item${itemIdAttr}>${head}`);
      for (const child of item.children) {
        if (child.type === 'list') {
          lines.push(buildList(child, getSeg, equations, ctx, originalCnxml));
        }
      }
      if (blockChildXml) lines.push(blockChildXml);
      lines.push('</item>');
    } else if (item.wrapsPara && blockChildXml) {
      // Leading <para> followed by block <equation>/<media> siblings (OC-E Layer 2).
      // trimEnd() the para text: the suppressed placeholder left a trailing space
      // that the source <para> did not have.
      lines.push(
        `<item${itemIdAttr}>${item.wrapsPara.openTag}${itemText.trimEnd()}</para>\n${blockChildXml}</item>`
      );
    } else if (itemText) {
      if (item.wrapsPara) {
        // Original item content was wrapped in a <para> — preserve that element
        lines.push(`<item${itemIdAttr}>${item.wrapsPara.openTag}${itemText}</para></item>`);
      } else {
        // A non-<para> item's only block children are §C185 ⑤ tables.
        const tail = blockChildXml ? `\n${blockChildXml}` : '';
        lines.push(`<item${itemIdAttr}>${itemText}${tail}</item>`);
      }
    }
  }

  lines.push('</list>');
  return lines.join('\n');
}

/**
 * Build a standalone media element (not nested inside a figure).
 * Infers mime-type from the file extension of the src attribute.
 * @param {Object} element - Media element structure
 * @param {Function} [getSeg] - Function to get segment text, for the {segmentId,text} alt shape
 * @returns {string} CNXML string for this media element
 */
function buildMedia(element, getSeg) {
  const idAttr = element.id ? ` id="${element.id}"` : '';
  const classAttr = element.class ? ` class="${element.class}"` : '';
  const altText = readAlt(element.alt, getSeg);
  const alt = altText ? ` alt="${escapeXml(altText)}"` : '';

  const lines = [];
  lines.push(`<media${idAttr}${classAttr}${alt}>`);

  if (element.embedSrc) {
    const w = element.width ? ` width="${escapeXml(element.width)}"` : '';
    const h = element.height ? ` height="${escapeXml(element.height)}"` : '';
    lines.push(`<iframe${w}${h} src="${escapeXml(element.embedSrc)}"/>`);
  } else if (element.src) {
    const mimeType = inferMimeType(element.src);
    lines.push(`<image mime-type="${mimeType}" src="${element.src}"/>`);
  }

  lines.push('</media>');
  return lines.join('\n');
}

/**
 * Build a generic element with title and content.
 */
function buildGenericElement(tagName, element, getSeg, equations, originalCnxml) {
  const lines = [];
  const idAttr = element.id ? ` id="${element.id}"` : '';
  const classAttr = element.class ? ` class="${element.class}"` : '';

  lines.push(`<${tagName}${idAttr}${classAttr}>`);

  // Add title
  if (element.title && element.title.segmentId) {
    const titleText = getSeg(element.title.segmentId) || element.title.text;
    if (titleText) {
      lines.push(`<title>${titleText}</title>`);
    }
  }

  // Add content
  for (const child of element.content || []) {
    const childCnxml = buildElement(child, getSeg, equations, originalCnxml);
    if (childCnxml) {
      lines.push(childCnxml);
    }
  }

  lines.push(`</${tagName}>`);
  return lines.join('\n');
}

/**
 * Strip nested elements from CNXML content.
 * Used to remove figures, tables, etc. that are handled separately.
 * @param {string} cnxml - CNXML content
 * @param {string[]} tagNames - Array of tag names to strip
 * @returns {string} CNXML with nested elements removed
 */
function stripNestedElements(cnxml, tagNames) {
  let result = cnxml;

  for (const tagName of tagNames) {
    // Match opening and closing tags with proper nesting
    const openTag = new RegExp(`<${tagName}(\\s[^>]*)?>`, 'g');
    const closeTag = `</${tagName}>`;

    let match;
    while ((match = openTag.exec(result)) !== null) {
      const startIdx = match.index;
      let depth = 1;
      let idx = startIdx + match[0].length;

      // Find matching close tag
      while (depth > 0 && idx < result.length) {
        const nextOpen = result.indexOf(`<${tagName}`, idx);
        const nextClose = result.indexOf(closeTag, idx);

        if (nextClose === -1) break;

        if (nextOpen !== -1 && nextOpen < nextClose) {
          depth++;
          idx = nextOpen + tagName.length + 1;
        } else {
          depth--;
          if (depth === 0) {
            const endIdx = nextClose + closeTag.length;
            // Remove the element and leave a comment placeholder
            result =
              result.substring(0, startIdx) +
              `<!-- ${tagName} handled separately -->` +
              result.substring(endIdx);
            // Reset regex since we modified the string
            openTag.lastIndex = 0;
            break;
          }
          idx = nextClose + closeTag.length;
        }
      }
    }
  }

  return result;
}

/**
 * Remove duplicate media elements from CNXML.
 * When buildExample/buildExercise preserves original CNXML (which has <media>
 * elements) AND the translated segment text also generates <media> from
 * [[MEDIA:N]] markers, both copies appear in the output. This function keeps
 * only the first occurrence of each media ID.
 * @param {string} cnxml - CNXML content
 * @returns {string} CNXML with duplicate media removed
 */
function deduplicateMedia(cnxml) {
  const seenMediaIds = new Set();
  // Match <media id="xxx" ...>...</media> blocks
  return cnxml.replace(
    /<media\s+([^>]*\bid="([^"]+)"[^>]*)>[\s\S]*?<\/media>/g,
    (match, attrs, id) => {
      if (seenMediaIds.has(id)) {
        return ''; // Remove duplicate
      }
      seenMediaIds.add(id);
      return match;
    }
  );
}

/**
 * Remove duplicate elements of a given tag name, keeping the first occurrence.
 * Used to deduplicate equations that appear both as preserved block children
 * in the DOM and as expanded [[MATH:N]] markers in the translated text.
 * @param {string} cnxml - CNXML content
 * @param {string} tagName - Tag name to deduplicate (e.g., 'equation')
 * @returns {string} CNXML with duplicates removed
 */
function deduplicateElementsById(cnxml, tagName) {
  const seenIds = new Set();
  const pattern = new RegExp(
    `<${tagName}\\s+[^>]*\\bid="([^"]+)"[^>]*>[\\s\\S]*?<\\/${tagName}>`,
    'g'
  );
  return cnxml.replace(pattern, (match, id) => {
    if (seenIds.has(id)) return '';
    seenIds.add(id);
    return match;
  });
}

// =====================================================================
// FILE I/O
// =====================================================================

/**
 * Find modules to process for a chapter.
 */
function findChapterModules(chapter, moduleId = null) {
  const chapterDir = formatChapter(chapter);
  const structDir = path.join(BOOKS_DIR, '02-structure', chapterDir);

  if (!fs.existsSync(structDir)) {
    throw new Error(`Structure directory not found: ${structDir}`);
  }

  if (moduleId) {
    const structPath = path.join(structDir, `${moduleId}-structure.json`);
    if (!fs.existsSync(structPath)) {
      throw new Error(`Structure file not found: ${structPath}`);
    }
    return [moduleId];
  }

  const files = fs.readdirSync(structDir).filter((f) => f.endsWith('-structure.json'));
  return files.map((f) => f.replace('-structure.json', '')).sort();
}

/**
 * Load input files for a module.
 * @param {number} chapter - Chapter number
 * @param {string} moduleId - Module ID (e.g., m68724)
 * @param {string} lang - Language code (e.g., 'is')
 * @param {string} sourceDir - Directory containing segments, relative to BOOKS_DIR (e.g., '02-for-mt', '03-faithful-translation')
 * @param {Set<string>} [enFallbackModules] - Module ids permitted to fall back to English
 *   (02-for-mt) when their translation is missing from sourceDir (A2-a). Any other missing
 *   module throws instead of silently publishing untranslated content.
 * @returns {{structure: object, segments: Map, equations: object, originalCnxml: string,
 *   enSegments: Map, inlineAttrs: object, restorePolicy: object, usedEnFallback: boolean}}
 *   usedEnFallback is true iff this module's segments came from the EN fallback path.
 */
function loadModuleInputs(chapter, moduleId, lang, sourceDir, enFallbackModules = new Set()) {
  const chapterDir = formatChapter(chapter);
  const mtOutputChapterDir = path.join(BOOKS_DIR, '02-mt-output', chapterDir);
  const restorePolicy = resolveRestorePolicy({ mtOutputChapterDir, moduleId });

  // Load structure
  const structPath = path.join(BOOKS_DIR, '02-structure', chapterDir, `${moduleId}-structure.json`);
  const structure = JSON.parse(fs.readFileSync(structPath, 'utf-8'));

  // Load segments from specified source directory
  const segmentsPath = path.join(
    BOOKS_DIR,
    sourceDir,
    chapterDir,
    `${moduleId}-segments.${lang}.md`
  );
  let usedEnFallback = false;
  let segments;
  if (!fs.existsSync(segmentsPath)) {
    // The translation is missing. Falling back to English would publish
    // untranslated content, so refuse unless explicitly opted in (F20).
    if (!enFallbackModules.has(moduleId)) {
      throw new Error(
        `Translation not found for ${moduleId} in ${sourceDir} (${segmentsPath}). ` +
          `Refusing to publish untranslated content. ` +
          `Pass --allow-en-fallback ${moduleId} to inject English for this module.`
      );
    }
    // Fall back to English segments in 02-for-mt if translation not available
    const enPath = path.join(BOOKS_DIR, '02-for-mt', chapterDir, `${moduleId}-segments.en.md`);
    if (!fs.existsSync(enPath)) {
      throw new Error(`Segments file not found: ${segmentsPath} or ${enPath}`);
    }
    console.error(
      `Warning: Using English segments for ${moduleId} (translation not found in ${sourceDir})`
    );
    const content = fs.readFileSync(enPath, 'utf-8');
    segments = parseSegments(content);
    usedEnFallback = true;
  } else {
    const content = fs.readFileSync(segmentsPath, 'utf-8');
    segments = parseSegments(content);
  }

  // Load equations
  const eqPath = path.join(BOOKS_DIR, '02-structure', chapterDir, `${moduleId}-equations.json`);
  const equations = fs.existsSync(eqPath) ? JSON.parse(fs.readFileSync(eqPath, 'utf-8')) : {};

  // WS4 item 5: substitute English math labels before any emit site reads eq.mathml.
  const { resolve: resolveMathLabel, overlay: mathLabelOverlay } = getMathLabelResolver(BOOKS_DIR);
  applyMathLabelSubstitution(equations, resolveMathLabel);

  // Load inline attributes (term class, footnote id, etc.)
  const inlineAttrsPath = path.join(
    BOOKS_DIR,
    '02-structure',
    chapterDir,
    `${moduleId}-inline-attrs.json`
  );
  const inlineAttrs = fs.existsSync(inlineAttrsPath)
    ? JSON.parse(fs.readFileSync(inlineAttrsPath, 'utf-8'))
    : {};

  // Load EN segments (for term marker restoration)
  const enSegPath = path.join(BOOKS_DIR, '02-for-mt', chapterDir, `${moduleId}-segments.en.md`);
  const enSegments = fs.existsSync(enSegPath)
    ? parseSegments(fs.readFileSync(enSegPath, 'utf-8'))
    : new Map();

  // Load original CNXML
  const originalPath = path.join(BOOKS_DIR, '01-source', chapterDir, `${moduleId}.cnxml`);
  if (!fs.existsSync(originalPath)) {
    throw new Error(`Original CNXML not found: ${originalPath}`);
  }
  // WS4 item 5: substitute math labels in the raw source too. Standalone <equation>
  // blocks and example/exercise/note math are sliced verbatim from originalCnxml by
  // the builders and never touch the `equations` object, so the equations-object
  // substitution above does not reach them. substituteMathLabels only rewrites leaf
  // <m:mtext>/<m:mi> label text; ids/tags/structure (and thus the builders' slicing
  // regexes) are unaffected. Idempotent, so math also covered via equations is safe.
  //
  // WS4 #3: report unmapped labels + subscript advisories on the RAW source, which
  // contains ALL math (inline, standalone <equation>, note/example/exercise) — the
  // equations object misses the second-seam classes. Must run pre-substitution so
  // Icelandic fills don't pollute token collection.
  const rawOriginalCnxml = fs.readFileSync(originalPath, 'utf-8');
  const mathLabelReport = reportMathLabels(rawOriginalCnxml, resolveMathLabel, {
    overlay: mathLabelOverlay,
  });
  if (mathLabelReport.unmapped.length) {
    console.error(
      `  ⚠ ${moduleId}: ${mathLabelReport.unmapped.length} unmapped math label(s): ${mathLabelReport.unmapped.join(', ')}`
    );
  }
  for (const a of mathLabelReport.longSubscriptFills) {
    console.error(
      `  ⚠ ${moduleId}: glossary term "${a.value}" is ${a.cp} chars in a subscript (label "${a.token}") — consider a compact overlay override`
    );
  }
  const originalCnxml = substituteMathLabels(rawOriginalCnxml, resolveMathLabel);

  return {
    structure,
    segments,
    equations,
    originalCnxml,
    enSegments,
    inlineAttrs,
    restorePolicy,
    usedEnFallback,
  };
}

/**
 * Ensure output directory exists.
 */
function ensureOutputDir(chapter, track) {
  const chapterDir = formatChapter(chapter);
  const outputDir = path.join(BOOKS_DIR, '03-translated', track, chapterDir);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }
  return outputDir;
}

/**
 * Write output CNXML.
 */
function writeOutput(chapter, moduleId, cnxml, track) {
  const outputDir = ensureOutputDir(chapter, track);
  const outputPath = path.join(outputDir, `${moduleId}.cnxml`);
  const backup = safeWrite(outputPath, cnxml);
  if (backup) logBackup(path.basename(BOOKS_DIR), chapter, 'inject', outputPath, backup);
  return outputPath;
}

const _mathLabelResolverCache = new Map();
function getMathLabelResolver(bookDir) {
  if (!_mathLabelResolverCache.has(bookDir)) {
    const resolver = loadMathLabelResolver(bookDir);
    // C18: warn on cache-miss only — once per book per process. A whole-book
    // inject touches ~90 modules, so per-module warning would print ~1,170
    // lines and train the reader to ignore it. Noise fails the same way
    // silence does.
    const report = formatCollisionReport(path.basename(bookDir), resolver.collisions);
    if (report) console.warn(report);
    _mathLabelResolverCache.set(bookDir, resolver);
  }
  return _mathLabelResolverCache.get(bookDir);
}

/**
 * Substitute English math labels → Icelandic across a loaded equations object,
 * mutating each eq.mathml in place. Byte-minimal (see substituteMathLabels).
 * @param {Record<string,{mathml?:string}>} equations
 * @param {(label:string)=>{value:string,source:string}} resolve
 * @returns {{modulesSubstituted:number}}
 */
function applyMathLabelSubstitution(equations, resolve) {
  let modulesSubstituted = 0;
  for (const eq of Object.values(equations)) {
    if (eq && typeof eq.mathml === 'string') {
      const before = eq.mathml;
      eq.mathml = substituteMathLabels(eq.mathml, resolve);
      if (eq.mathml !== before) modulesSubstituted += 1;
    }
  }
  return { modulesSubstituted };
}

// =====================================================================
// MAIN
// =====================================================================

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  BOOKS_DIR = `books/${args.book}`;
  const residueAllowlist = loadResidueAllowlist(BOOKS_DIR);
  const isAllowlisted = (moduleId, segmentId) =>
    classifyResidue(moduleId, segmentId, residueAllowlist).tolerated;

  if (args.help) {
    printHelp();
    process.exit(0);
  }
  requireBook(args);

  if (args.chapter == null) {
    // NB: `== null` (not `!args.chapter`) so chapter 0 (the preface / ch00) is valid.
    console.error('Error: --chapter is required');
    printHelp();
    process.exit(1);
  }

  const resolved = resolveInjectSource({
    book: args.book,
    sourceDir: args.sourceDir,
    track: args.track,
    allowUnservedSource: args.allowUnservedSource,
  });
  if (!resolved.ok) {
    console.error(`Error: ${resolved.error}`);
    process.exit(1);
  }
  if (resolved.warning) console.error(`Warning: ${resolved.warning}`);
  const { sourceDir, track } = resolved;

  // A2: per-book, track-qualified residue manifest. Read-merge-preserve so a
  // per-chapter inject doesn't clobber other chapters' records.
  let residueReport = { track };
  const residueReportPath = path.join(BOOKS_DIR, `residue-report.${track}.json`);
  if (fs.existsSync(residueReportPath)) {
    try {
      residueReport = JSON.parse(fs.readFileSync(residueReportPath, 'utf-8'));
      residueReport.track = track; // keep authoritative
    } catch {
      residueReport = { track }; // tolerate a corrupt prior manifest
    }
  }

  // Load translated image mapping (from docx-import) if available
  const imageMapping = loadImageMapping(BOOKS_DIR);
  if (imageMapping.size > 0 && args.verbose) {
    console.error(`Loaded image mapping: ${imageMapping.size} translated image(s)`);
  }
  // New-route (from-scratch SVG) basename-keyed swaps — applied as a post-pass
  // over each assembled module so it reaches example/exercise/standalone images
  // the figure-id mechanism cannot.
  const imageBasenameMap = loadImageBasenameMap(BOOKS_DIR);
  if (imageBasenameMap.length > 0 && args.verbose) {
    console.error(`Loaded basename image swaps: ${imageBasenameMap.length} translated image(s)`);
  }

  try {
    const modules = findChapterModules(args.chapter, args.module);
    const failedModules = [];
    // §C297: the manifest is rebuilt from 03-translated on disk, where a refused module keeps its
    // old file, so the refusals are handed to it, or it reads green for a run that refused modules.
    const skippedModules = [];

    for (const moduleId of modules) {
      try {
        if (args.verbose) {
          console.error(`Processing: ${moduleId} (source: ${sourceDir}, track: ${track})`);
        }

        const {
          structure,
          segments,
          equations,
          originalCnxml,
          enSegments,
          inlineAttrs,
          restorePolicy,
          usedEnFallback,
        } = loadModuleInputs(args.chapter, moduleId, args.lang, sourceDir, args.enFallbackModules);

        // Restore/strip term markers (needed for both pipelines):
        // - New {{term}} format: strips any __term__ glossary artifacts from IS
        // - Legacy __term__ format: restores **bold** → __term__ from web UI MT
        const { restoredCount, strippedCount } = restoreTermMarkers(segments, enSegments);
        if (args.verbose && restoredCount > 0) {
          console.error(`  Restored ${restoredCount} term marker(s) from EN source`);
        }
        if (strippedCount > 0) {
          console.error(`  Note: ${strippedCount} API-added term marker(s) stripped`);
        }

        // B2: web-UI marker restoration is gated on recorded producer provenance,
        // not a content sniff. 'mutate' (docx) rewrites segments as before; 'warn'
        // (api-translate / human-authored) detects-and-reports without mutating —
        // which doubles as a mis-stamped-backfill detector.
        if (restorePolicy.policy === 'mutate') {
          const { supStripped, subStripped, mediaRestored, brRestored } = runWebUiRestores(
            segments,
            enSegments
          );
          if (supStripped > 0 || subStripped > 0) {
            console.error(
              `  Note: stripped ${supStripped} excess sup + ${subStripped} excess sub marker(s)`
            );
          }
          if (mediaRestored > 0) {
            console.error(`  Restored ${mediaRestored} [[MEDIA:N]] placeholder(s) from EN source`);
          }
          if (args.verbose && brRestored > 0) {
            console.error(`  Restored ${brRestored} newline placeholder(s) from EN source`);
          }
        } else {
          // warn-only: run on a throwaway clone so the real segments are never mutated.
          const { supStripped, subStripped, mediaRestored, brRestored } = runWebUiRestores(
            new Map(segments),
            enSegments
          );
          if (supStripped || subStripped || mediaRestored || brRestored) {
            console.error(
              `  Note [warn-only, provenance=${restorePolicy.tool || 'human-authored'}]: ` +
                `would have stripped ${supStripped} sup/${subStripped} sub and restored ` +
                `${mediaRestored} media/${brRestored} BR marker(s) — not mutating`
            );
          }
        }

        // Restore [[MATH:N]] placeholders that the API resolved to plain text (both pipelines)
        const { restoredCount: mathRestoredCount } = restoreMathMarkers(segments, enSegments);
        if (mathRestoredCount > 0) {
          console.error(`  Restored ${mathRestoredCount} [[MATH:N]] placeholder(s) from EN source`);
        }

        // Annotate inline terms with English originals: __IS (e. en)__ or {{term}}IS (e. en){{/term}}
        if (args.annotateEn) {
          const { annotatedCount } = annotateInlineTerms(segments, enSegments, equations);
          if (args.verbose && annotatedCount > 0) {
            console.error(`  Annotated ${annotatedCount} inline term(s) with EN originals`);
          }
        }

        const result = buildCnxml(
          structure,
          segments,
          equations,
          originalCnxml,
          {
            verbose: args.verbose,
            enSegments,
            annotateEn: args.annotateEn,
            imageMapping,
            // A2: residue detection only makes sense when injecting a translation.
            // Skip when deliberately injecting the EN source as content (--lang en
            // round-trip) or under the explicit EN-fallback escape hatch.
            checkResidue: args.lang !== 'en' && !usedEnFallback,
            isAllowlisted,
          },
          inlineAttrs
        );

        // New-route image localization: swap any <image> (figure or not) whose
        // basename has a translated SVG variant. No-op when the map is empty.
        result.cnxml = applyImageBasenameSwaps(result.cnxml, imageBasenameMap);

        // A2: record/clear this module's residue BEFORE the skip check below, so
        // a residue-blocked module is still recorded in the manifest, and surface
        // it on the console.
        residueReport = upsertResidueModule(residueReport, moduleId, {
          exact: result.report.residues,
          warnings: result.report.residueWarnings,
          tolerated: (result.report.tolerated || []).map((segmentId) => ({
            segmentId,
            reason: classifyResidue(moduleId, segmentId, residueAllowlist).reason,
          })),
        });
        if (result.report.residues.length > 0) {
          console.error(
            `  WARNING: ${result.report.residues.length} untranslated-EN residue segment(s):`
          );
          for (const id of result.report.residues.slice(0, 10)) {
            console.error(`    - ${id}`);
          }
          if (result.report.residues.length > 10) {
            console.error(`    ... and ${result.report.residues.length - 10} more`);
          }
        }
        if (result.report.residueWarnings.length > 0) {
          console.error(
            `  NOTE: ${result.report.residueWarnings.length} "mostly English" segment(s) (warn-only)`
          );
        }

        if (result.report.attrMismatches && result.report.attrMismatches.length > 0) {
          console.error(
            `  WARNING: ${result.report.attrMismatches.length} inline-attr count mismatch(es) — ` +
              `term/footnote ids NOT attached for those segments (see warnings above)`
          );
        }

        if (!result.report.complete && !args.allowIncomplete) {
          console.error(`${moduleId}: SKIPPED — incomplete injection`);
          if (result.report.segmentsMissing.length > 0) {
            console.error(`  Missing segments: ${result.report.segmentsMissing.length}`);
          }
          if (result.report.unresolvedMathPlaceholders.length > 0) {
            console.error(`  Unresolved math: ${result.report.unresolvedMathPlaceholders.length}`);
          }
          if (result.report.residues.length > 0) {
            console.error(`  Untranslated-EN residue: ${result.report.residues.length}`);
          }
          if (result.report.tableCellGaps.length > 0) {
            console.error(
              `  Table cell gaps (RC4/B4-D5, re-extract needed): ${result.report.tableCellGaps.length}`
            );
          }
          console.error('  Use --allow-incomplete to write anyway');
          skippedModules.push(moduleId);
          process.exitCode = 1;
          continue;
        }

        // Round-trip validation: compare source vs translated tag counts
        const fidelityDiffs = compareTagCounts(originalCnxml, result.cnxml);
        if (fidelityDiffs.length > 0 && args.verbose) {
          const totalDiff = fidelityDiffs.reduce((s, d) => s + Math.abs(d.diff), 0);
          console.error(
            `  Fidelity: ${fidelityDiffs.length} tag discrepancy(ies) (${totalDiff} total)`
          );
          for (const d of fidelityDiffs) {
            console.error(
              `    ${d.tag}: ${d.source} → ${d.translated} (${d.diff > 0 ? '+' : ''}${d.diff})`
            );
          }
        }

        const outputPath = writeOutput(args.chapter, moduleId, result.cnxml, track);

        const status = result.report.complete ? 'COMPLETE' : 'INCOMPLETE';
        const fidelityStatus = fidelityDiffs.length === 0 ? ' [PERFECT fidelity]' : '';
        console.log(`${moduleId}: Translated CNXML written [${status}]${fidelityStatus}`);
        console.log(`  → ${outputPath}`);
        if (!result.report.complete) {
          console.log(`  Missing segments: ${result.report.segmentsMissing.length}`);
          console.log(`  Unresolved math: ${result.report.unresolvedMathPlaceholders.length}`);
        }
      } catch (moduleError) {
        // A2-b: isolate per-module failures so one bad module can't abort the whole
        // chapter. Loud + non-zero exit keeps this fail-loud, not silent-swallow.
        console.error(`${moduleId}: FAILED — ${moduleError.message}`);
        if (args.verbose) console.error(moduleError.stack);
        failedModules.push(moduleId);
        process.exitCode = 1;
        continue;
      }
    }

    if (failedModules.length > 0) {
      console.error(
        `\n${failedModules.length}/${modules.length} module(s) FAILED: ${failedModules.join(', ')}`
      );
    }

    // A2: persist the per-book, track-qualified residue manifest.
    fs.writeFileSync(residueReportPath, JSON.stringify(residueReport, null, 2) + '\n');
    if (residueReport.summary && residueReport.summary.modulesWithResidue > 0) {
      console.log(
        `Residue: ${residueReport.summary.exactResidues} untranslated-EN segment(s) across ` +
          `${residueReport.summary.modulesWithResidue} module(s), ` +
          `${residueReport.summary.ratioWarnings} warning(s) → ${residueReportPath}`
      );
    }

    // Update translation-errors.json with full-book fidelity state
    const { perfect, withDiscrepancies, totalDiscrepancies, skippedUntranslated, refused } =
      updateTranslationErrors(BOOKS_DIR, {
        track,
        verbose: args.verbose,
        refused: [
          ...skippedModules.map((moduleId) => ({ moduleId, reason: 'incomplete' })),
          ...failedModules.map((moduleId) => ({ moduleId, reason: 'failed' })),
        ],
      });
    const skippedNote =
      skippedUntranslated > 0 ? `, ${skippedUntranslated} skipped (untranslated)` : '';
    const refusedNote =
      refused > 0 ? `; ${refused} refused this run, judged from the file already on disk` : '';
    console.log(
      `\nFidelity summary: ${perfect} PERFECT, ${withDiscrepancies} with discrepancies${skippedNote} (${totalDiscrepancies} total)${refusedNote}`
    );
  } catch (error) {
    console.error('Error:', error.message);
    if (args.verbose) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

// Only run main when executed directly (not imported for testing)
import { fileURLToPath } from 'url';
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}

export {
  parseCliArgs,
  resolveInjectSource, // §C291: the preview's source, read by previewSourceAgreement.test.js
  restoreTermMarkers,
  restoreGlossaryTermMarkup,
  restoreSupersubMarkers,
  restoreMediaMarkers,
  restoreMathMarkers,
  restoreMathBySeparators,
  restoreNewlines,
  stripTermMarkersToText,
  annotateInlineTerms,
  assertNoMarkerResidue,
  collectTableNodes,
  translateKeptContainerTables,
  parseSegments,
  reverseInlineMarkup,
  buildCnxml,
  // Exported for comparison testing (DOM vs regex refactor)
  buildExample,
  buildExampleDom,
  buildExercise,
  buildExerciseDom,
  buildNote,
  buildNoteDom,
  applyImageBasenameSwaps,
  loadImageBasenameMap,
  buildMediaElement,
  buildMedia,
  buildFigure, // §C81: exported for alt dual-shape tests
  applyMathLabelSubstitution,
  getMathLabelResolver,
  collectMediaAlts, // §C88: exported for bare-media alt write-back tests
  applyMediaAltDom, // §C88
  applyMediaAltString, // §C88: table-entry (string-path) twin of applyMediaAltDom
};
