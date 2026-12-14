// Plant figure rows in a throwaway migrated sessions.db (SESSIONS_DB_PATH). Pass the release worktree's server/ directory as the argument.
const serverRequire = require('node:module').createRequire(require('node:path').join(process.argv[2], 'index.js'));
const Database = serverRequire('better-sqlite3');
const db = new Database(serverRequire('./lib/dbPath')(), { fileMustExist: true });
const book = db.prepare("SELECT id FROM registered_books WHERE slug = 'efnafraedi-2e'").get().id;
const rev = db.prepare('INSERT INTO figure_review (book_id, chapter, module_id, basename, state) VALUES (?, ?, ?, ?, ?)');
const edit = db.prepare('INSERT INTO figure_block_edit (book_id, basename, block_key, is_text) VALUES (?, ?, ?, ?)');
// One of the six each: Measure, AmmonDeriv (with a stored suffix), hydronium 15.3; negatives: hydronium 14.4, argon
rev.run(book, 1, 'm68674', 'CNX_Chem_01_05_Measure', 'mt-preview');
rev.run(book, 18, 'm68859', 'CNX_Chem_18_05_AmmonDeriv_img-1234', 'flagged');
rev.run(book, 15, 'm68808', 'CNX_Chem_15_03_hydronium_img', 'approved');
rev.run(book, 14, 'm68804', 'CNX_Chem_14_04_hydronium', 'approved');
rev.run(book, 3, 'm68683', 'CNX_Chem_03_01_argon_img-9025', 'flagged');
// One of the six each: VapPress1, HPerDcmp, CHCl3 (two blocks); negative: hydronium 14.4
edit.run(book, 'CNX_Chem_10_03_VapPress1', 'b1', 'x');
edit.run(book, 'CNX_Chem_12_04_HPerDcmp', 'b1', 'x');
edit.run(book, 'CNX_Chem_07_06_CHCl3_img', 'b1', 'x');
edit.run(book, 'CNX_Chem_07_06_CHCl3_img', 'b2', 'x');
edit.run(book, 'CNX_Chem_14_04_hydronium', 'b1', 'x');
// Per-name control: drop each name from the clause; the count must fall by exactly that name's rows
const NAMES = ['VapPress1', 'HPerDcmp', 'Chem_01_05_Measure', 'Chem_18_05_AmmonDeriv', 'Chem_07_06_CHCl3', 'Chem_15_03_hydronium'];
const PLANTED = { VapPress1: 1, HPerDcmp: 1, Chem_01_05_Measure: 1, Chem_18_05_AmmonDeriv: 1, Chem_07_06_CHCl3: 2, Chem_15_03_hydronium: 1 };
const count = (names) => { const like = names.map((n) => `basename LIKE '%${n}%'`).join(' OR ');
  return ['figure_review', 'figure_block_edit'].reduce((s, t) => s + db.prepare(`SELECT count(*) AS n FROM ${t} WHERE ${like}`).get().n, 0); };
const all = count(NAMES);
const per = NAMES.map((n) => ({ n, drop: all - count(NAMES.filter((m) => m !== n)), planted: PLANTED[n] }));
console.log(JSON.stringify({ book, all, per, ok: all === 7 && per.every((p) => p.drop === p.planted) }));
