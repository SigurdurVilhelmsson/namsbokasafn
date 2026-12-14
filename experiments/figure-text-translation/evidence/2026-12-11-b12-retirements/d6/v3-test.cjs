// D6 v3 (eight names, B12): plant the two new names and their near misses into a copy of v2's planted throwaway DB,
// then (0) per-name control over all eight, (1) v3 on a rollback copy pasted twice, (2) a WAL copy with a writer
// open and one row only in the -wal file, (3) the same after the writer closes. Predictions are fixed below.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const [ROOT, T] = process.argv.slice(2);
const Database = require('node:module').createRequire(path.join(ROOT, 'server', 'index.js'))('better-sqlite3');
const v3 = fs.readFileSync(path.join(T, 'd6-eight-v3.cmd'), 'utf8').trim();
const base = path.join(T, 'base.db');
const db = new Database(base, { fileMustExist: true });
const book = db.prepare("SELECT id FROM registered_books WHERE slug = 'efnafraedi-2e'").get().id;
const rev = db.prepare('INSERT INTO figure_review (book_id, chapter, module_id, basename, state) VALUES (?, ?, ?, ?, ?)');
const edit = db.prepare('INSERT INTO figure_block_edit (book_id, basename, block_key, is_text) VALUES (?, ?, ?, ?)');
const before = ['figure_review', 'figure_block_edit'].map((t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
// New: a CuCN2 review with a stored suffix; two Oxistatra block edits. Near misses that must NOT count:
// 15.2's AgNH32 (review) and 19.1's BlastFurn (block edit).
rev.run(book, 15, 'm68813', 'CNX_Chem_15_02_CuCN2-_img-5555', 'flagged');
edit.run(book, 'CNX_Chem_19_01_Oxistatra', 'b1', 'x');
edit.run(book, 'CNX_Chem_19_01_Oxistatra', 'b2', 'x');
rev.run(book, 15, 'm68813', 'CNX_Chem_15_02_AgNH32_img', 'approved');
edit.run(book, 'CNX_Chem_19_01_BlastFurn', 'b1', 'x');
const NAMES = ['VapPress1', 'HPerDcmp', 'Chem_01_05_Measure', 'Chem_18_05_AmmonDeriv', 'Chem_07_06_CHCl3',
  'Chem_15_03_hydronium', 'Chem_15_02_CuCN2', 'Chem_19_01_Oxistatra'];
const PLANTED = { VapPress1: 1, HPerDcmp: 1, Chem_01_05_Measure: 1, Chem_18_05_AmmonDeriv: 1, Chem_07_06_CHCl3: 2,
  Chem_15_03_hydronium: 1, Chem_15_02_CuCN2: 1, Chem_19_01_Oxistatra: 2 };
const count = (names) => { const like = names.map((n) => `basename LIKE '%${n}%'`).join(' OR ');
  return ['figure_review', 'figure_block_edit'].reduce((s, t) => s + db.prepare(`SELECT count(*) AS n FROM ${t} WHERE ${like}`).get().n, 0); };
const all = count(NAMES);
const per = NAMES.map((n) => ({ n, drop: all - count(NAMES.filter((m) => m !== n)), planted: PLANTED[n] }));
console.log('== 0 per-name control', JSON.stringify({ before, all, per, ok: all === 10 && per.every((p) => p.drop === p.planted) }));
db.close();
const run = (cmd, file) => spawnSync('bash', ['-c', `cd ${ROOT} && ${cmd}; echo "EXIT1 $?"; ${cmd}; echo "EXIT2 $?"`],
  { encoding: 'utf8', env: { ...process.env, SESSIONS_DB_PATH: file } });
const pick = (out) => [...out.matchAll(/(\w+): ('?[^,\n']*'?)/g)].map((m) => `${m[1]}=${m[2]}`).join(' ');
const show = (label, r) => console.log(`== ${label}\n${pick(r.stdout)}\n${(r.stdout.match(/EXIT\d \d+/g) || []).join(' ')} ${r.stderr.trim().split('\n').filter(Boolean).slice(-1)[0] || ''}`);
fs.copyFileSync(base, path.join(T, 'rollback.db'));
fs.copyFileSync(base, path.join(T, 'wal.db'));
show('1 v3 rollback copy, pasted twice (expect review_eight 4, block_edit_eight 6, review_all 7, block_edit_all 8, books 6)', run(v3, path.join(T, 'rollback.db')));
const walPath = path.join(T, 'wal.db');
const w = new Database(walPath, { fileMustExist: true });
console.log('writer journal_mode ->', w.pragma('journal_mode = WAL', { simple: true }), '| autocheckpoint ->', w.pragma('wal_autocheckpoint = 0', { simple: true }));
w.prepare('INSERT INTO figure_review (book_id, chapter, module_id, basename, state) VALUES (?, ?, ?, ?, ?)').run(book, 19, 'm68842', 'CNX_Chem_19_01_Oxistatra', 'flagged');
console.log('wal file bytes while writer open:', fs.statSync(walPath + '-wal').size);
show('2 v3 WAL copy, writer open, one Oxistatra review only in the -wal file (expect review_eight 5, review_all 8)', run(v3, walPath));
w.close();
console.log('after writer close: -wal exists?', fs.existsSync(walPath + '-wal'), '-shm exists?', fs.existsSync(walPath + '-shm'));
show('3 v3 WAL copy, no writer open (expect review_eight 5, review_all 8)', run(v3, walPath));
