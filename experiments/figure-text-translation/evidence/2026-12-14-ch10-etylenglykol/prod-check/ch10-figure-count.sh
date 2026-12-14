#!/usr/bin/env bash
# Count-only production check before merging the chapter 10 picture PR (CNX_Chem_10_02_Question4_img).
# Read-only. Prints counts and never a row: no name, no edit text. Run on the production box as the deploy user.
#   1. Has anyone reviewed or edited this figure on production? (figure_review, figure_block_edit)
#      Control: the table totals ("all") and the database file actually opened.
#   2. Does production hold an uncommitted or unpushed copy of any file the branch changes?
#      Control: "tracked" is 1 on every line (the path exists in production's checkout).
set -u
B=CNX_Chem_10_02_Question4_img
R="${REPO:-$HOME/repos/namsbokasafn-efni}"
( cd "$R/server" && /usr/bin/node -e "
const db = new (require('better-sqlite3'))(require('./lib/dbPath')(), { readonly: true, fileMustExist: true });
const n = (t) => ({
  this_figure: db.prepare('SELECT count(*) AS n FROM ' + t + ' WHERE basename = ?').get('$B').n,
  all: db.prepare('SELECT count(*) AS n FROM ' + t).get().n,
});
console.log({ db_file: db.name, figure_review: n('figure_review'), figure_block_edit: n('figure_block_edit') });
" )
g="git -C $R"
for p in "figure-text/$B.is.json" figure-label-status.json "media/${B}_IS.svg" "05-publication/mt-preview/chapters/10/images/media/${B}_IS.svg"; do
  d="books/efnafraedi-2e/$p"
  echo "$p: tracked $($g ls-files -- "$d" | wc -l), uncommitted $($g status --porcelain -- "$d" | wc -l), unpushed $($g rev-list --count origin/main..HEAD -- "$d")"
done
