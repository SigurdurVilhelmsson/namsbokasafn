/**
 * §C307 A2, item 7 ([USER] 2026-12-25): a refusal tells the reader in Icelandic why, on every page.
 *
 * Two halves. fetchJson (public/js/htmlUtils.js) builds the error a page shows, and read `error` first, which in a
 * refusal is a code or a short English label. And most of the server's 403 answers carried an English `message`, so
 * reading that first would have shown an English sentence instead.
 *
 * The census below reads every 403 in the server's code, as code (through ESLint), so a refusal added later is seen without
 * being listed here: it needs an Icelandic text, or a line in REFERENCES saying where its text is.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const require = createRequire(import.meta.url);
const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { needsRole, NEEDS_HEAD_EDITOR_OF_BOOK } = require('../lib/refusalTexts');
const {
  requireRole,
  requireHeadEditor,
  requireHeadEditorFor,
  bookAccessVerdict,
  ROLES,
} = require('../middleware/requireRole');
const { BOOK_CLOSED_MESSAGE } = require('../lib/editorScope');

// ── reading the code ────────────────────────────────────────────────────────────────────────────────────────

/** Every node of a source, each with its ancestors, nearest last. ESLint parses it, with its public API. */
function* nodesOf(source) {
  const linter = new Linter();
  linter.verify(source, [{ languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs' } }]);
  const code = linter.getSourceCode();
  if (!code) throw new Error(`not parsed: ${source.slice(0, 80)}`);
  function* walk(node, ancestors) {
    yield [node, ancestors];
    for (const key of code.visitorKeys[node.type]) {
      for (const child of [].concat(node[key])) if (child) yield* walk(child, [...ancestors, node]);
    }
  }
  yield* walk(code.ast, []);
}
const nameOf = (key) => key?.name ?? key?.value;
const propertyOf = (object, name) =>
  object?.type === 'ObjectExpression'
    ? object.properties.find((p) => p.type === 'Property' && nameOf(p.key) === name)?.value
    : undefined;

/** The texts an expression can come to: a string's own, both arms of a condition, or `@code` for a reference. */
function textsOf(node, source) {
  if (node?.type === 'Literal') return [String(node.value)];
  if (node?.type === 'TemplateLiteral') {
    const holes = node.expressions.map((e) => '${' + source.slice(...e.range) + '}');
    return [node.quasis.map((q, i) => q.value.cooked + (holes[i] ?? '')).join('')];
  }
  if (node?.type === 'ConditionalExpression') {
    return [...textsOf(node.consequent, source), ...textsOf(node.alternate, source)];
  }
  return ['@' + (node ? source.slice(...node.range).replace(/\s+/g, ' ') : 'none')];
}

/** Each 403 in a source: its line, and the texts its answer can carry (`message`, or `error` where it has none). */
function refusalsIn(source) {
  const found = [];
  for (const [node, ancestors] of nodesOf(source)) {
    if (node.type !== 'Literal' || node.value !== 403) continue;
    const answer = (body) => propertyOf(body, 'message') ?? propertyOf(body, 'error');
    let text;
    const statusCall = ancestors.findLastIndex(
      (a) => a.type === 'CallExpression' && nameOf(a.callee.property) === 'status'
    );
    const parent = ancestors.at(-1);
    if (statusCall > 0) {
      text = answer(ancestors[statusCall - 2]?.arguments?.[0]); // res.status(403).json({…})
    } else if (parent.type === 'Property' && nameOf(parent.key) === 'status') {
      text = answer(propertyOf(ancestors.at(-2), 'body')); // { status: 403, body: {…} }
    } else if (parent.type === 'CallExpression') {
      text = parent.arguments[parent.arguments.indexOf(node) + 1]; // refuse(code, 403, text)
    } else if (parent.type === 'Property') {
      text = { type: 'Literal', value: `@${nameOf(parent.key)}` }; // CODE: 403, a status by refusal code
    }
    found.push({ line: node.loc.start.line, texts: textsOf(text, source) });
  }
  return found;
}

const codeFiles = ['routes', 'middleware', 'lib', 'services']
  .flatMap((dir) => fs.readdirSync(path.join(SERVER, dir)).map((f) => `${dir}/${f}`))
  .filter((f) => f.endsWith('.js'))
  .concat('index.js');
const read = (file) => fs.readFileSync(path.join(SERVER, file), 'utf8');

/** The text thrown with `code` in a service: codedError(CODE, 'text'), or CODE: 'text' in its table. */
function thrownWith(file, code) {
  const source = read(file);
  for (const [node, ancestors] of nodesOf(source)) {
    const parent = ancestors.at(-1);
    if (node.type === 'Literal' && node.value === code && parent.type === 'CallExpression') {
      return textsOf(parent.arguments[parent.arguments.indexOf(node) + 1], source)[0];
    }
    if (node.type === 'Property' && nameOf(node.key) === code)
      return textsOf(node.value, source)[0];
  }
  return 'none';
}

/** Where the text of a refusal is, when its answer names it instead of holding it. Keyed by file and code. */
const REFERENCES = {
  'lib/editorScope.js @BOOK_CLOSED_MESSAGE': () => [BOOK_CLOSED_MESSAGE],
  'middleware/requireRole.js @needsRole(minimumRole)': () => Object.values(ROLES).map(needsRole),
  'middleware/requireRole.js @needsRole(ROLES.HEAD_EDITOR)': () => [needsRole(ROLES.HEAD_EDITOR)],
  'middleware/requireRole.js @needsRole(ROLES.EDITOR)': () => [needsRole(ROLES.EDITOR)],
  'middleware/requireRole.js @NEEDS_HEAD_EDITOR_OF_BOOK': () => [NEEDS_HEAD_EDITOR_OF_BOOK],
  'routes/activity.js @NEEDS_HEAD_EDITOR_OF_BOOK': () => [NEEDS_HEAD_EDITOR_OF_BOOK],
  'routes/research.js @CONSENT_MESSAGES.visitor': () => [
    thrownWith('routes/research.js', 'visitor'),
  ],
  // revokeAcceptance's FORBIDDEN. The key names no code, so a test below holds it to one refusal.
  'routes/segment-editor.js @err.message': () => [
    thrownWith('services/acceptanceService.js', 'FORBIDDEN'),
  ],
  'routes/segment-editor.js @SELF_APPROVAL': () => [
    thrownWith('services/segmentEditorService.js', 'SELF_APPROVAL'),
  ],
};

const ICELANDIC = /[áðéíóúýþæö]/i;
const ENGLISH =
  /\b(the|is|are|this|that|only|for|of|not|can|may|requires?|required|your?|have|no)\b/i;
const isIcelandic = (text) => ICELANDIC.test(text) && !ENGLISH.test(text);

describe('the server’s refusals (403)', () => {
  const refusals = codeFiles.flatMap((file) =>
    refusalsIn(read(file)).map((r) => ({ ...r, file, at: `${file}:${r.line}` }))
  );

  it('are found by the census: the guards, the routes and the services', () => {
    const files = new Set(refusals.map((r) => r.file));
    for (const file of [
      'middleware/requireRole.js',
      'lib/activityScope.js',
      'routes/notifications.js',
      'services/terminologyService.js',
    ]) {
      expect([...files]).toContain(file);
    }
  });

  it('are every 403 written in the code: a plain search of the same files finds no more', () => {
    const written = codeFiles.flatMap((file) =>
      read(file)
        .split('\n')
        .flatMap((line, i) =>
          /^(?!\s*(\*|\/\/|\/\*)).*\b403\b/.test(line) ? [`${file}:${i + 1}`] : []
        )
    );
    expect(refusals.map((r) => r.at)).toEqual(written);
  });

  it('each carry an Icelandic text', () => {
    const bad = refusals.flatMap(({ file, at, texts }) =>
      texts
        .flatMap((text) => {
          if (!text.startsWith('@')) return [text];
          const known = REFERENCES[`${file} ${text}`];
          return known ? known() : [`${text} (not in REFERENCES)`];
        })
        .filter((text) => !isIcelandic(text))
        .map((text) => `${at}: ${text}`)
    );
    expect(bad).toEqual([]);
  });

  // "(efnafraedi-2e)" is the system's name for a book, not one an editor knows ([USER] 2026-12-25).
  const namesTheBook = (text) => /\$\{[^}]*\b(book|slug)|^@.*\b(book|slug)\b/i.test(text);
  it('none names the book by its system name', () => {
    const naming = refusals.filter((r) => r.texts.some(namesTheBook));
    expect(naming.map((r) => `${r.at}: ${r.texts}`)).toEqual([]);
  });

  it('control: the search for a system name sees one in a text and in a helper’s argument', () => {
    const shapes = {
      'res.status(403).json({ message: `Þú mátt þetta ekki (${book}).` });': true,
      'res.status(403).json({ message: `Þú mátt þetta ekki (${req.params.bookSlug}).` });': true,
      'res.status(403).json({ message: needsHeadEditorOf(book) });': true,
      'res.status(403).json({ message: `Þú mátt þetta ekki (${label(chapter)}).` });': false,
      "res.status(403).json({ message: 'Tilgreindu bók (?book=).' });": false,
    };
    for (const [source, names] of Object.entries(shapes)) {
      expect([source, refusalsIn(source)[0].texts.some(namesTheBook)]).toEqual([source, names]);
    }
  });

  it('a text that is only err.message belongs to one refusal, the one REFERENCES names', () => {
    const passedOn = refusals.filter((r) => r.texts.includes('@err.message'));
    expect(passedOn.map((r) => r.file)).toEqual(['routes/segment-editor.js']);
  });

  it('control: the census sees an English text in each shape it reads', () => {
    const shapes = [
      "res.status(403).json({ error: 'X', message: 'Only the reviewer can do this' });",
      "res.status(403).json({ error: 'Not your lock' });",
      "const v = { status: 403, body: { error: 'X', message: `Access for ${b} is required` } };",
      "throw refuse('X', 403, 'Only the proposer may correct it');",
      "res.status(e ? 403 : 400).json({ message: e ? 'Þú mátt þetta ekki' : 'This is not yours' });",
    ];
    for (const source of shapes) {
      const [{ texts }] = refusalsIn(source);
      expect([source, texts.every(isIcelandic)]).toEqual([source, false]);
    }
    expect(refusalsIn("res.status(403).json({ message: 'Þú mátt þetta ekki' });")[0].texts).toEqual(
      ['Þú mátt þetta ekki']
    );
  });
});

describe('the guards say what the reader needs', () => {
  /** The guard's answer to `user`. */
  function answer(guard, user, params = {}) {
    let body = null;
    const res = { status: () => res, json: (b) => (body = b) };
    guard({ user, params }, res, () => {});
    return body;
  }
  const editor = { id: 'e', role: ROLES.EDITOR, books: [] };

  it('a role, by its name on the site', () => {
    expect(answer(requireRole(ROLES.ADMIN), editor).message).toBe(
      'Þú þarft að vera stjórnandi til að gera þetta.'
    );
    expect(answer(requireRole(ROLES.HEAD_EDITOR), editor).message).toBe(
      'Þú þarft að vera aðalritstjóri til að gera þetta.'
    );
    expect(bookAccessVerdict({ role: ROLES.VIEWER }, 'efnafraedi-2e', 1).body.message).toBe(
      'Þú þarft að vera yfirlesari til að gera þetta.'
    );
  });

  it('the book, when that is what is missing, and not by its system name', () => {
    const own = 'Þú þarft að vera aðalritstjóri þessarar bókar til að gera þetta.';
    const headOfAnother = { ...editor, role: ROLES.HEAD_EDITOR, books: ['liffraedi-2e'] };
    const byParam = answer(requireHeadEditor(), headOfAnother, { book: 'efnafraedi-2e' });
    const byResolver = answer(
      requireHeadEditorFor(() => 'efnafraedi-2e'),
      headOfAnother
    );
    expect([byParam.message, byResolver.message]).toEqual([own, own]);
  });

  it('and keep the codes other code reads', () => {
    expect(answer(requireRole(ROLES.ADMIN), editor)).toMatchObject({
      error: 'Insufficient permissions',
      requiredRole: 'admin',
      yourRole: 'editor',
    });
  });
});

describe('fetchJson: the text a page shows', () => {
  /** What fetchJson says for an answer of `status` with `body` (undefined: no JSON). */
  async function said(status, body) {
    const context = vm.createContext({
      fetch: async () => ({
        ok: false,
        status,
        json: async () => {
          if (body === undefined) throw new SyntaxError('no JSON');
          return body;
        },
      }),
    });
    const source = fs.readFileSync(path.join(SERVER, 'public', 'js', 'htmlUtils.js'), 'utf8');
    const start = source.indexOf('async function fetchJson(');
    const end = source.indexOf('\n}\n', start) + 2;
    return vm.runInContext(
      `${source.slice(start, end)}; fetchJson('/x').catch((e) => e.message)`,
      context
    );
  }
  const both = { error: 'BOOK_CLOSED', message: 'Þessi bók er ekki opin.' };

  it('for a refusal, the server’s sentence', async () => {
    expect(await said(403, both)).toBe(both.message);
  });

  it('for a refusal that has only `error`, that', async () => {
    expect(await said(403, { error: 'Þú átt ekki þessa læsingu' })).toBe(
      'Þú átt ekki þessa læsingu'
    );
  });

  // Most of the server's 500 answers carry the raw exception as `message`, beside a short `error`.
  it.each([500, 400, 409])(
    'for any other failure (%i), `error` first, as before',
    async (status) => {
      expect(await said(status, { error: 'Failed to list', message: 'SQLITE_BUSY' })).toBe(
        'Failed to list'
      );
    }
  );

  it('for an answer that is no JSON, the status', async () => {
    expect(await said(403, undefined)).toBe('Netþjónninn svaraði HTTP 403');
  });
});
