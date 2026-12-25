#!/usr/bin/env node
/**
 * trace-math-label-stores.js
 *
 * Which of the two equation-text stores writes each equation leaf readers see.
 *
 * For each English key that both math-label-map.json and glossary/equation-text.json hold, the
 * equation leaves each store writes, and where.
 *
 * §C295 blocker 6's (6b), [USER] 2026-12-06, answer (i): trace first, decide afterwards. Read-only:
 * it reads `01-source`, both stores and the glossary, runs inject's map step and render's dictionary
 * step on each equation leaf in memory (tools/lib/math-store-trace.js), and writes nothing.
 *
 * What it does not see: a block equation's `data-latex` runs the dictionary again through
 * `translateLatexText`. It reports the MathML only.
 *
 * Usage:
 *   node tools/trace-math-label-stores.js --book efnafraedi-2e [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, BOOK_OPTION, requireBook } from './lib/parseArgs.js';
import { loadMathLabelResolver } from './lib/math-label-substitute.js';
import { loadEquationText, traceCnxml, attributeSharedKeys } from './lib/math-store-trace.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function help() {
  console.log(`Usage: node tools/trace-math-label-stores.js --book <book> [--json]

For each key both math-label-map.json (applied at inject, to a whole <m:mtext>/<m:mi>) and
glossary/equation-text.json (applied at render, to words inside <m:mtext>) hold, lists the
equation leaves each store writes, and those where the key is still English, with the
chapter, module and id of the element that holds each. Keys whose two values differ come first.

Options:
  --json        Print the full result as JSON
  -h, --help    Show this help`);
}

/** Every module of a book's 01-source, as {chapter, module, cnxml}, in order. */
function sourceModules(bookDir) {
  const src = path.join(bookDir, '01-source');
  return fs
    .readdirSync(src)
    .filter((d) => fs.statSync(path.join(src, d)).isDirectory())
    .sort()
    .flatMap((chapter) =>
      fs
        .readdirSync(path.join(src, chapter))
        .filter((f) => f.endsWith('.cnxml'))
        .sort()
        .map((f) => ({
          chapter,
          module: f.slice(0, -'.cnxml'.length),
          cnxml: fs.readFileSync(path.join(src, chapter, f), 'utf8'),
        }))
    );
}

/** One occurrence, as the report prints and the JSON carries it. */
const occurrence = (r) => ({
  chapter: r.chapter,
  module: r.module,
  elementId: r.elementId,
  kind: r.kind,
  text: r.text,
  rendered: r.rendered,
});
const where = (o) => `${o.chapter}/${o.module} #${o.elementId ?? '(no id)'}`;
const shown = (o) => `${o.kind} "${o.text}"${o.rendered === o.text ? '' : ` → "${o.rendered}"`}`;

function main() {
  process.exitCode = 2; // overwritten only when a report is produced
  const args = parseArgs(process.argv.slice(2), [
    BOOK_OPTION,
    { name: 'json', flags: ['--json'], type: 'boolean', default: false },
  ]);
  if (args.help) {
    help();
    process.exitCode = 0;
    return;
  }
  requireBook(args);
  const bookDir = path.join(REPO_ROOT, 'books', args.book);
  const dictionary = loadEquationText(bookDir);
  if (!dictionary) {
    if (args.json) console.log(JSON.stringify({ book: args.book, equationText: null, keys: [] }));
    else
      console.log(
        `${args.book} has no glossary/equation-text.json: only math-label-map.json writes equation text.`
      );
    process.exitCode = 0;
    return;
  }

  const { resolve, overlay } = loadMathLabelResolver(bookDir);
  const modules = sourceModules(bookDir);
  const rows = modules.flatMap(({ chapter, module, cnxml }) =>
    traceCnxml(cnxml, { resolve, dictionary }).map((r) => ({ ...r, chapter, module }))
  );
  const dictionaryValue = new Map(dictionary);
  const keys = [...attributeSharedKeys(rows, { overlay, dictionary })].map(([key, slot]) => ({
    key,
    mapValue: overlay[key],
    equationTextValue: dictionaryValue.get(key),
    differ: overlay[key] !== dictionaryValue.get(key),
    map: slot.map.map(occurrence),
    equationText: slot.equationText.map(occurrence),
    english: slot.english.map(occurrence),
  }));
  const differ = keys.filter((k) => k.differ);
  const agree = keys.filter((k) => !k.differ);

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          book: args.book,
          modules: modules.length,
          leaves: rows.length,
          equationTextLeaves: rows.filter((r) => r.fired.length > 0).length,
          keys: [...differ, ...agree],
        },
        null,
        2
      )
    );
    process.exitCode = 0;
    return;
  }

  const lines = [
    `Equation text in ${args.book}: ${modules.length} modules, ${rows.length} leaves in <m:math>.`,
    `math-label-map.json (inject, whole leaf) and glossary/equation-text.json (render, words in` +
      ` <m:mtext>) share ${keys.length} keys.`,
    `equation-text.json writes ${rows.filter((r) => r.fired.length > 0).length} leaves in all.`,
    '',
    `Keys whose values differ (${differ.length}):`,
  ];
  for (const k of differ) {
    lines.push(`  ${k.key}: map "${k.mapValue}", equation-text "${k.equationTextValue}"`);
    for (const [label, list] of [
      ['map writes', k.map],
      ['equation-text writes', k.equationText],
      ['still English', k.english],
    ]) {
      lines.push(`    ${label}: ${list.length}`);
      for (const o of list) lines.push(`      ${where(o)}  ${shown(o)}`);
    }
  }
  lines.push('', `Keys whose values agree (${agree.length}): map / equation-text / English leaves`);
  for (const k of agree)
    lines.push(
      `  ${k.key} ("${k.mapValue}"): ${k.map.length} / ${k.equationText.length} / ${k.english.length}`
    );
  console.log(lines.join('\n'));
  process.exitCode = 0;
}

main();
