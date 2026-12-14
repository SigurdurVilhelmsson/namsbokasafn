// Counts only, for the re-cut of chemistry's ch17 units m68822, m68823, m68824 (sync rulings 2026-12-13,
// decisions 2 and 3). Same scope as the m68741 count of 2026-12-12: every sessions.db table that has both a
// `book` and a `module_id` column, research tables excluded. Prints per-table counts for the three units and
// the whole book's total as the control. Reads no text, no user id, no name; opens the database read-only.
// Run ON production, from the server directory (better-sqlite3 resolves only there):
//   cd ~/repos/namsbokasafn-efni/server && /usr/bin/node ~/recut-count.cjs
const path = require('path');
const Database = require(path.join(process.cwd(), 'node_modules', 'better-sqlite3'));
const db = new Database(path.join(process.cwd(), '..', 'pipeline-output', 'sessions.db'), {
  readonly: true,
  fileMustExist: true,
});
const BOOK = 'efnafraedi-2e';
const UNITS = ['m68822', 'm68823', 'm68824'];
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'research%' ORDER BY name")
  .all()
  .map((r) => r.name);
const rows = [];
for (const t of tables) {
  const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
  if (!cols.includes('book') || !cols.includes('module_id')) continue;
  const book = db.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE book = ?`).get(BOOK).n;
  const per = UNITS.map(
    (u) => db.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE book = ? AND module_id = ?`).get(BOOK, u).n
  );
  rows.push({ table: t, wholeBook: book, m68822: per[0], m68823: per[1], m68824: per[2] });
}
db.close();
console.log(`tables with book + module_id (research excluded): ${rows.length}`);
console.table(rows);
const unitTotal = rows.reduce((s, r) => s + r.m68822 + r.m68823 + r.m68824, 0);
console.log(`rows for the three units, all tables: ${unitTotal}`);
process.exitCode = 0;
