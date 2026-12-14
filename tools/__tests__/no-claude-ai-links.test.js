/**
 * No tracked file outside `books/` may link to a page on claude.ai.
 *
 * The repository is public. A link to a private claude.ai page (an artifact, a Claude Code
 * session, a chat) publishes the page's id: on 2026-12-11 the tree held 95 such links, and all but
 * the five on ALLOWED were removed. This test keeps new ones out.
 *
 * It reads the STAGED copy of every tracked file outside the top-level `books/` (what a commit
 * would record), so locally a link is caught once it is staged, and CI catches anything committed.
 * A link is the host claude.ai, or a subdomain of it, followed by a path or preceded by a scheme;
 * the bare name in running text ("Open the page on claude.ai while signed in.") is not one. A dot
 * written as an HTML entity or as %2e still counts, because a browser decodes it. It does not see
 * a page id written without the host, which is not a link, nor a link percent-encoded inside
 * another link (a redirect's url= value).
 *
 * ALLOWED names each link that stays on purpose by its file and the sha256 of its exact text, so
 * this file holds no link itself and needs no exemption from its own scan. An entry whose link has
 * gone fails the test as well: delete it, so the same link cannot quietly come back.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { makeGitFixture, cleanupFixtures } from './helpers/git-fixture.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The links that stay on purpose. To keep another, add its file and the sha256 of the link's exact
 * text (`printf '%s' '<link>' | sha256sum`); a failing run prints the entry ready to paste.
 */
const ALLOWED = [
  // Three result files whose sha256 is recorded in another file: changing a byte breaks that record.
  {
    path: 'experiments/terminology-consistency/results/2026-10-10/verdicts-2026-10-10.json',
    sha256: 'c93d3b43dc8ee0a6a450566daf69fdb7dd8e13cc9691df571796e8aa4774c6f4',
    why: 'its sha256 is recorded in results/2026-10-11/ruling-set-before-stage1.json',
  },
  {
    path: 'experiments/terminology-consistency/results/2026-10-11/stage1-answers-2026-10-11.json',
    sha256: '9560fb48d1376ecc985e798bfa1c0c8d004a23958ce49a34444054ea8bcf9b6c',
    why: 'its sha256 is recorded in results/2026-10-11/ruling-set-after-stage1.json',
  },
  {
    path: 'experiments/terminology-consistency/results/2026-10-23/pending-answers-2026-10-23.json',
    sha256: '9560fb48d1376ecc985e798bfa1c0c8d004a23958ce49a34444054ea8bcf9b6c',
    why: 'its sha256 is recorded in results/2026-10-25/close-pending-edits-write-2026-10-25.json',
  },
  // The two values that wrote two of those files, kept so each script matches the file it wrote.
  {
    path: 'experiments/terminology-consistency/export_pending_answers.py',
    sha256: '9560fb48d1376ecc985e798bfa1c0c8d004a23958ce49a34444054ea8bcf9b6c',
    why: "the 'url' value, which wrote the link into pending-answers-2026-10-23.json",
  },
  {
    path: 'experiments/terminology-consistency/export_stage1_answers.py',
    sha256: '9560fb48d1376ecc985e798bfa1c0c8d004a23958ce49a34444054ea8bcf9b6c',
    why: 'PAGE_URL, which wrote the link into stage1-answers-2026-10-11.json',
  },
];

/** The scope: everything tracked, minus the top-level books/ (a nested books/ stays in scope). */
const SCOPE = ['--', '.', ':(exclude)books/'];

/**
 * The environment every git call here runs with: this process's, minus every `GIT_*` variable.
 * A git hook can export an absolute `GIT_INDEX_FILE`, which would point a call at another index
 * (helpers/git-fixture.js records the measured case).
 */
const gitEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

/**
 * @param {string} root repository to run in
 * @param {string[]} args
 * @param {string} [input] written to git's stdin
 * @returns {Buffer}
 */
const git = (root, args, input) =>
  execFileSync('git', ['-C', root, ...args], {
    env: gitEnv(),
    input,
    maxBuffer: 1 << 30,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

/**
 * Tracked paths in scope whose staged copy holds "claude" in any case: the files worth reading.
 * --no-color, because color.ui=always in a user's git config would wrap each path in colour codes.
 */
function candidates(root) {
  const r = spawnSync(
    'git',
    [
      '-C',
      root,
      'grep',
      '--cached',
      '--no-color',
      '-a',
      '-l',
      '-z',
      '-i',
      '-F',
      '-e',
      'claude',
      ...SCOPE,
    ],
    { env: gitEnv(), maxBuffer: 1 << 30 }
  );
  if (r.error) throw r.error;
  // git grep reports a file it cannot read on stderr and carries on with status 0 or 1, so the
  // status is trusted only when stderr holds nothing but advice (hint: lines).
  const stderr = r.stderr.toString('utf8');
  if ((r.status !== 0 && r.status !== 1) || /^(?!hint:).+/m.test(stderr))
    throw new Error(`git grep failed (status ${r.status}, signal ${r.signal}):\n${stderr}`);
  return r.status === 0 ? r.stdout.toString('utf8').split('\0').filter(Boolean) : [];
}

/** Path -> staged blob id, for every stage-0 file entry in scope. */
function stagedBlobs(root) {
  const ids = new Map();
  for (const rec of git(root, ['ls-files', '-s', '-z', ...SCOPE])
    .toString('utf8')
    .split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, oid, stage] = rec.slice(0, tab).split(' ');
    if (stage === '0' && mode !== '160000') ids.set(rec.slice(tab + 1), oid);
  }
  return ids;
}

/** The bytes of each blob, read in one `git cat-file --batch` call. */
function readBlobs(root, oids) {
  if (!oids.length) return [];
  const out = git(root, ['cat-file', '--batch'], oids.join('\n') + '\n');
  const blobs = [];
  let pos = 0;
  for (const oid of oids) {
    const eol = out.indexOf(10, pos);
    const header = out.toString('latin1', pos, eol);
    const [id, type, size] = header.split(' ');
    if (id !== oid || type !== 'blob')
      throw new Error(`cat-file: wanted blob ${oid}, got "${header}"`);
    blobs.push(out.subarray(eol + 1, eol + 1 + Number(size)));
    pos = eol + 1 + Number(size) + 1;
  }
  return blobs;
}

// The host, with its dot as written or encoded. The pattern starts with a literal word, so the
// engine scans for it instead of backtracking through long base64 runs in embedded images.
const DOT = String.raw`(?:\.|&#0*46;|&#x0*2e;|%2e|&period;)`;
const HOST = new RegExp(String.raw`claude${DOT}ai`, 'gi');
const LABEL = /[a-z0-9-]/i;
const SCHEME_BEFORE = /(?:https?:)?(?:\\?\/){2}$/i; // https://, http://, // and JSON's \/\/
const PATH_AT = /(?::\d{1,5})?(?:\\?\/[A-Za-z0-9\-._~:?#@!$&+,;=%]*)+/y;
const TRAILING = /[.,;:!?_]+$/;

/**
 * Every claude.ai link in a file's text.
 * @param {string} text the file, decoded as latin1 so every byte survives
 * @returns {{line: number, link: string}[]}
 */
function findClaudeLinks(text) {
  const found = [];
  let line = 1;
  let counted = 0;
  for (const m of text.matchAll(HOST)) {
    const at = m.index;
    const end = at + m[0].length;
    if (at > 0 && LABEL.test(text[at - 1])) continue; // a different name, ending in the host's
    if (LABEL.test(text[end] ?? '')) continue; // a longer name: the host plus more letters
    if (text[end] === '.' && LABEL.test(text[end + 1] ?? '')) continue; // a name under another
    let start = at; // walk back over subdomain labels
    while (text[start - 1] === '.') {
      let k = start - 1;
      while (k > 0 && LABEL.test(text[k - 1]) && start - k < 64) k--;
      if (k === start - 1) break;
      start = k;
    }
    const scheme = SCHEME_BEFORE.exec(text.slice(Math.max(0, start - 12), start));
    PATH_AT.lastIndex = end;
    const hasPath = PATH_AT.exec(text) !== null;
    if (!scheme && !hasPath) continue; // the bare name in running text
    const from = start - (scheme ? scheme[0].length : 0);
    const link = text.slice(from, hasPath ? PATH_AT.lastIndex : end).replace(TRAILING, '');
    for (
      let nl = text.indexOf('\n', counted);
      nl !== -1 && nl < at;
      nl = text.indexOf('\n', nl + 1)
    ) {
      line++;
      counted = nl + 1;
    }
    found.push({ line, link });
  }
  return found;
}

/** Every claude.ai link in the staged copy of each tracked file in scope. */
function scanRepo(root) {
  const ids = stagedBlobs(root);
  // git grep skips a file with an unresolved merge conflict, so it is read once its fix is staged.
  const paths = candidates(root);
  const blobs = readBlobs(
    root,
    paths.map((p) => ids.get(p))
  );
  return paths.flatMap((p, i) =>
    findClaudeLinks(blobs[i].toString('latin1')).map((f) => ({ path: p, ...f }))
  );
}

const sha256 = (s) => createHash('sha256').update(s, 'latin1').digest('hex');

/**
 * Match found links against an allowlist, one entry per occurrence.
 * @returns {{unlisted: object[], gone: object[]}}
 */
function compare(found, allowed) {
  const key = (p, h) => `${p}\0${h}`;
  const left = new Map();
  for (const a of allowed)
    left.set(key(a.path, a.sha256), (left.get(key(a.path, a.sha256)) ?? 0) + 1);
  const unlisted = [];
  for (const f of found) {
    const k = key(f.path, sha256(f.link));
    if ((left.get(k) ?? 0) > 0) left.set(k, left.get(k) - 1);
    else unlisted.push(f);
  }
  const gone = [];
  for (const a of allowed) {
    const k = key(a.path, a.sha256);
    if ((left.get(k) ?? 0) > 0) {
      left.set(k, left.get(k) - 1);
      gone.push(a);
    }
  }
  return { unlisted, gone };
}

/**
 * What a failing run prints for one unlisted link: where it is, and how to fix it.
 * @param {{path: string, line: number, link: string}} f the unlisted link
 * @param {{path: string, line: number, link: string}[]} found every link the scan found
 * @param {{path: string, sha256: string}[]} allowed
 */
function describeFinding(f, found, allowed) {
  const h = sha256(f.link);
  const stage = `stage the change (git add ${f.path}); this test reads the staged copy`;
  const kept = allowed.filter((a) => a.path === f.path && a.sha256 === h).length;
  if (kept > 0) {
    // Copies of one link are identical, so the count cannot tell which one is the extra.
    const lines = found.filter((g) => g.path === f.path && g.link === f.link).map((g) => g.line);
    return (
      `${f.path}:${f.line} ${f.link} -- this link is on lines ${lines.join(', ')} of the file, ` +
      `but ALLOWED keeps only ${kept}. Delete the copy that should not be there (it may be on ` +
      `another line than this one), then ${stage}`
    );
  }
  return (
    `${f.path}:${f.line} ${f.link} -- delete it, then ${stage}. To keep it on purpose instead, ` +
    `add { path: '${f.path}', sha256: '${h}', why: '...' } to ALLOWED in this test file`
  );
}

/**
 * What a failing run prints for the ALLOWED entries whose link has gone.
 * @param {{path: string, why: string}[]} gone
 * @param {object[]} allowed
 */
function describeGone(gone, allowed) {
  if (allowed.length > 0 && gone.length === allowed.length)
    return [
      'The scan found none of the links on ALLOWED. Check that git can read this clone (git fsck) ' +
        'before you delete any entry; delete them only if every one of those links was removed.',
    ];
  return gone.map((a) => `${a.path} (${a.why}): its link has gone, so delete this entry`);
}

let real;
const realScan = () => {
  if (!real) {
    const found = scanRepo(REPO);
    real = { found, ...compare(found, ALLOWED) };
  }
  return real;
};

describe('the tracked files outside books/ hold no claude.ai link beyond ALLOWED', () => {
  it('runs at the top of the repository, so the scope covers all of it', () => {
    const top = git(REPO, ['rev-parse', '--show-toplevel']).toString('utf8').trim();
    expect(fs.realpathSync(top)).toBe(fs.realpathSync(REPO));
  });

  it('every link it finds is on ALLOWED', () => {
    const { found, unlisted } = realScan();
    expect(unlisted.map((f) => describeFinding(f, found, ALLOWED))).toEqual([]);
  });

  it('every link on ALLOWED is still there (so the scan can see links at all)', () => {
    expect(describeGone(realScan().gone, ALLOWED)).toEqual([]);
  });
});

// Every example is built at run time, so this file holds no link for its own scan to find.
const H = ['claude', 'ai'].join('.');
const link = (id) => `https://${H}/artifact/${id}`;

describe('findClaudeLinks', () => {
  it.each([
    ['a written-out link', `see ${link('a')} here`, [link('a')]],
    ['a Markdown link, up to its parenthesis', `[x](${link('a')}#CNX_1)`, [`${link('a')}#CNX_1`]],
    ['a link without a scheme', `${H}/code/a`, [`${H}/code/a`]],
    ['the bare host after a scheme', `https://${H}`, [`https://${H}`]],
    ['a subdomain', `https://www.${H}/a`, [`https://www.${H}/a`]],
    ['an upper-case host', `${H.toUpperCase()}/A`, [`${H.toUpperCase()}/A`]],
    ['a link with JSON-escaped slashes', `"https:\\/\\/${H}\\/a"`, [`https:\\/\\/${H}\\/a`]],
    ['a dot as an HTML entity', `https://claude${'&#46;'}ai/a`, [`https://claude${'&#46;'}ai/a`]],
    ['a dot as %2e', `https://claude${'%2e'}ai/a`, [`https://claude${'%2e'}ai/a`]],
    ['sentence punctuation after a link', `The page is ${link('a')}.`, [link('a')]],
    ['the bare name in running text', `Open the page on ${H} while signed in.`, []],
    ['a different name ending in the host', `https://my${H}/a`, []],
    ['a longer name starting with the host', `https://${H}m.com/a`, []],
    ['a name under another domain', `https://${H}.example.com/a`, []],
  ])('%s', (_label, text, want) => {
    expect(findClaudeLinks(text).map((f) => f.link)).toEqual(want);
  });

  it('counts lines from 1', () => {
    expect(findClaudeLinks(`a\nb\n${link('x')}\n${link('y')}`).map((f) => f.line)).toEqual([3, 4]);
  });
});

describe('scanRepo', () => {
  afterEach(cleanupFixtures);

  it('reads the staged copy of tracked files outside the top-level books/, NUL bytes included', () => {
    const fx = makeGitFixture({
      'docs/a.md': `see ${link('tracked')}\n`,
      'docs/books/b.md': `${link('nested-books')}\n`,
      'books/c/d.md': `${link('in-books')}\n`,
      'notes/bare.md': `Open the page on ${H} while signed in.\n`,
      'notes/upper.md': `${H.toUpperCase()}/A\n`,
      'data/nul.bin': Buffer.concat([
        Buffer.from([0, 1, 2, 10]),
        Buffer.from(`${link('after-nul')}\n`),
      ]),
    });
    fx.write('untracked.md', `${link('untracked')}\n`);
    fx.write('staged.md', `${link('staged')}\n`);
    fx.git('add', 'staged.md');
    const got = scanRepo(fx.root).map((f) => `${f.path}:${f.line} ${f.link}`);
    expect(got.sort()).toEqual(
      [
        `data/nul.bin:2 ${link('after-nul')}`,
        `docs/a.md:1 ${link('tracked')}`,
        `docs/books/b.md:1 ${link('nested-books')}`,
        `notes/upper.md:1 ${H.toUpperCase()}/A`,
        `staged.md:1 ${link('staged')}`,
      ].sort()
    );
  });

  it('judges the staged copy, not the working copy', () => {
    const fx = makeGitFixture({
      'notes/kept.md': `${link('committed')}\n`,
      'notes/clean.md': 'nothing yet\n',
    });
    fx.write('notes/kept.md', 'link deleted, but not staged\n');
    fx.write('notes/clean.md', `${link('not-staged')}\n`);
    expect(scanRepo(fx.root).map((f) => `${f.path} ${f.link}`)).toEqual([
      `notes/kept.md ${link('committed')}`,
    ]);
  });

  it('ignores a GIT_DIR exported by a git hook, and scans the repository it was given', () => {
    const fx = makeGitFixture({ 'docs/a.md': `${link('fixture')}\n` });
    const outer = git(REPO, ['rev-parse', '--absolute-git-dir']).toString('utf8').trim();
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = outer;
    try {
      expect(scanRepo(fx.root).map((f) => f.link)).toEqual([link('fixture')]);
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });

  it('reads the paths plainly when the git config asks for colour', () => {
    const fx = makeGitFixture({ 'docs/a.md': `${link('coloured')}\n` });
    fx.git('config', 'color.ui', 'always');
    expect(scanRepo(fx.root).map((f) => f.link)).toEqual([link('coloured')]);
  });

  // Make a staged file unreadable by deleting its object, which a fresh fixture keeps loose.
  const loseBlob = (fx, rel) => {
    const oid = fx.git('rev-parse', `:${rel}`).trim();
    fs.rmSync(path.join(fx.root, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
  };

  it('fails when git cannot read a staged file, instead of skipping it', () => {
    const fx = makeGitFixture({ 'notes/lost.md': `${link('lost')}\n` });
    loseBlob(fx, 'notes/lost.md');
    expect(() => scanRepo(fx.root)).toThrow(/git grep failed[\s\S]*lost\.md/);
  });

  it('fails the same way when another file still matches', () => {
    const fx = makeGitFixture({
      'notes/lost.md': `${link('lost')}\n`,
      'notes/kept.md': `${link('kept')}\n`,
    });
    loseBlob(fx, 'notes/lost.md');
    expect(() => scanRepo(fx.root)).toThrow(/git grep failed[\s\S]*lost\.md/);
  });

  it('finds nothing in a repository that never names the host', () => {
    const fx = makeGitFixture({ 'docs/a.md': 'nothing to see\n' });
    expect(scanRepo(fx.root)).toEqual([]);
  });
});

describe('compare', () => {
  const entry = (p, l) => ({ path: p, sha256: sha256(l), why: 'test' });

  it('an entry allows one copy of its link; a second copy is reported', () => {
    const found = [
      { path: 'a.md', line: 1, link: link('kept') },
      { path: 'a.md', line: 2, link: link('kept') },
    ];
    expect(compare(found, [entry('a.md', link('kept'))]).unlisted.map((f) => f.line)).toEqual([2]);
  });

  it('an entry allows only its own link, not another link in the same file', () => {
    const got = compare(
      [{ path: 'a.md', line: 1, link: link('other') }],
      [entry('a.md', link('kept'))]
    );
    expect([got.unlisted.length, got.gone.length]).toEqual([1, 1]);
  });

  it('an entry whose link has gone is reported', () => {
    expect(compare([], [entry('a.md', link('kept'))]).gone).toHaveLength(1);
  });
});

describe('describeFinding', () => {
  it('names every line holding a link that a file has more copies of than ALLOWED keeps', () => {
    const found = [
      { path: 'a.py', line: 4, link: link('kept') },
      { path: 'a.py', line: 36, link: link('kept') },
    ];
    const allowed = [{ path: 'a.py', sha256: sha256(link('kept')), why: 'test' }];
    const [f] = compare(found, allowed).unlisted;
    expect(describeFinding(f, found, allowed)).toContain('lines 4, 36');
  });
});

describe('describeGone', () => {
  const allowed = [
    { path: 'a.md', sha256: 'x', why: 'one' },
    { path: 'b.md', sha256: 'y', why: 'two' },
  ];

  it('when every entry has gone, says to check the scan before deleting any', () => {
    expect(describeGone(allowed, allowed)).toEqual([expect.stringContaining('git fsck')]);
  });

  it('when some entries have gone, names each one', () => {
    expect(describeGone([allowed[1]], allowed)).toEqual([expect.stringContaining('b.md (two)')]);
  });
});
