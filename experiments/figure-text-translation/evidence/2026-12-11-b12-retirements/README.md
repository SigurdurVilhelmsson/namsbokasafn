# 2026-12-11, B12: the checks behind CuCN2⁻ and Oxistatra retired to OpenStax's images

[USER] ruled B12 on 2026-12-11: retire both translated copies, CuCN2⁻ in section 15.2 and Oxistatra in section
19.1, so those two pages show OpenStax's own images. Round 3's census of 2026-12-10 is where the two copies
surfaced (`../2026-12-10-round3-image-rulings/`, §2, `b8-bar-census/superseded/`). Figure register ㉒
(`experiments/figure-text-translation/REGISTER.md`) records the finding and, in its 2026-12-11 sub-bullet, the
ruling. Neither is on this branch or on `main` yet: ㉒ comes with #980's register branch, and the sub-bullet only
with #984's (`docs/register-2026-12-11-chemistry-publication-remaining`), which contains #980. The reference
resolves in full once #984 is merged. B12 was built on the branch `feat/chem-release-rulings-2026-12-10` in three commits:

- `2782b623e`: both copies retired, with `supersededArtwork` entries, and their mapping rows and `media/` copies
  removed;
- `75ef677cd`: chapters 15 and 19 re-injected;
- `75f49acba`: chapters 15 and 19 of `mt-preview` re-rendered.

This folder holds the checks run on that build.

| Section | What it checks |
|---|---|
| §1 `render-check/` | the re-render changed exactly the two `<img>` tags two blind predictions named |
| §2 `image-checks/` | every image reference on `75f49acba` resolves, every translated copy a page uses equals its `media/` copy, and which images no page names |
| §3 `vefur-checks/` | vefur's redirect check, the sync's dry run and a byte comparison with the deploy lane, at `75f49acba`, against the same checks at `2bcf7ac54` |
| §4 `d6/` | the production check D6 with B12's two names added (eight in all), tested on a planted throwaway database |
| §5 `build-logs/` | the retire, inject, render, glossary and index output |

Nothing was bought: 0 ISK. Two Claude Code agents made the predictions in §1; none of the other checks called a
model. Every instrument is read-only except the D6 test, which writes only to its own throwaway database copies.

**Redactions.** One local path is replaced in the copied files: `<audit>` stands for the private evidence folder
outside the repo (in `d6/v3-RESULT.txt` and `vefur-checks/sync-dry-run.txt`). In the command lines this README
and the `.txt` headers give, `<repos>` stands for the folder that holds the checkouts. The scripts take their paths
as arguments, except the database: `plant.cjs` and `d6-eight-v3.cmd` find it through the server's `lib/dbPath`,
which uses `SESSIONS_DB_PATH` when it is set. The logs end in `.log.txt` because the repo ignores `*.log`.

The `2bcf7ac54` checks (§2 and §3) ran on 2026-12-10 and stayed outside the repo. Their outputs are copied here with
the suffix `-2bcf7ac54`; the folder they ran from is not. `2bcf7ac54` is the commit on this branch where those
checks ran. No file under `books/` changes between it and `dfc23e454`,
B12's parent (`git diff --stat 2bcf7ac54 dfc23e454 -- books/` prints nothing), so every difference in efni's
content between the two runs is B12's. The vefur side of §3 is a separate premise, stated there.

## 1. `render-check/`: the re-render changed exactly what two blind predictions named

After `75ef677cd`, two agents predicted, independently, which `<img>` the re-render of chapters 15 and 19 would
change, and to what: the exact old and new open tag and its attributes, which pages, and that no page, slug map or
media file would be added or removed. The code route worked from the renderer's code; the analogy route from images
already rendered from OpenStax originals in the same context, round 3's three retirements among them. Each read the pages only through git at `75ef677cd`.

- **`predictions.jsonl`** is the workflow's journal, reduced. Each `started` row keeps `type`, `key` and `label`.
  Each `result` row keeps `type`, `key` and six fields of the prediction: `pages_changed`, `imgs`,
  `pages_added_or_pruned`, `slug_maps_change`, `media_files_added` and `media_files_removed`. Each `imgs` entry
  keeps only `page`, `old_open_tag`, `new_open_tag` and `new_attributes`, the fields the checker reads. Removed:
  the launch row, the run metadata (agent and session ids, `phase`, tool lists), and all of the agents' own text
  (the top-level `method`, `blind_spots` and `other_byte_changes`, and each image's `image`, `reasoning` and
  `wrapper_change`). No kept value was edited. A row's `key` is the workflow runner's key for that agent call; it
  pairs a result with its label and names nothing else.
- **`control.jsonl`** is the code route's prediction, reduced the same way, with Oxistatra's new height set to 207
  instead of 206.
- **`check_predictions.py`** (as run) compares the pages at `HEAD` with the working tree. For each predicted
  `<img>`, the exact old tag must occur once at `HEAD`, the exact new tag once in the tree, and the rest of the page
  must be identical. The changed-page set must equal the predicted set, and the attributes must match the tag.
- **`page_tokens_diff.py`** compares two pages token by token. `tokdiff-*.txt` are its output for the two pages,
  `75ef677cd` against `75f49acba`: one differing token in each, the `<img>`.

**The result.** Both routes hold on both pages, and the control fails on Oxistatra's page. On 2026-12-11 the
checker ran on #979's worktree, with the render uncommitted; that output was not kept (the result is in
`75f49acba`'s commit message). The outputs kept here are the re-runs of 2026-12-12, from these copies:
`check-predictions.txt` (`ALL HOLD`) and `check-control.txt` (`SOMETHING DIFFERS`, on 19.1's new tag). Their
worktree holds the whole publication tree of the commit: `git worktree add <worktree> 75ef677cd`, then
`git -C <worktree> checkout 75f49acba -- books/efnafraedi-2e/05-publication` and `git -C <worktree> reset -q`. So
the changed-page leg compares the prediction with everything the commit changed under `05-publication`
(checkout cannot delete a file; `git diff --name-status 75ef677cd 75f49acba` shows two pages modified, none
deleted). The checker exits 0 either way; its verdict is the last line. `page_tokens_diff.py` re-run on the two
commits reproduced both `tokdiff` files.

**Blind.** The render sat uncommitted in #979's worktree while the agents worked. `blindness_check.py`, written and
run on 2026-12-12, reads their transcripts (outside the repo) and prints counts only, naming each agent by its
route label from the workflow's journal (`blindness.txt`, run with the fragment `wt-release`):

- neither agent named that worktree;
- neither used Read, Grep or Glob on `05-publication`;
- one Bash call names `05-publication` with no git command: the analogy route writing its own notes file.

Their reads went through git at `75ef677cd` in the main checkout, which is on another branch (#978's) and holds no
B12 render. As a control, the same check with the main checkout's path (`<repos>/namsbokasafn-efni`) as the
fragment counts 25 and 34 calls (`blindness-control.txt`), so the check does see a path the agents used. It cannot
see a call that reached the worktree without naming it, through a glob or a recursive search from a parent folder.

**Blind spots.**

- This answers *did exactly the predicted things change*, never *is this right*. The choice of picture rests on
  the ruling, and the size on the image's own pixels: the renderer reads both from the file, so CuCN2⁻ is
  325 × 43 and Oxistatra 975 × 206.
- It reads HTML pages only.
- The two retired `_IS.svg` copies stay published under `05-publication/` until the post-release prune (§2).

## 2. `image-checks/`: every reference resolves, and every copy in use equals its media copy

All three were run over `75f49acba`'s `mt-preview` tree.

- **`image-refs.py`** (as run on 2026-12-10, copied from the `2bcf7ac54` checks) gives **`image-refs.json`**:
  251 pages, 1,148 `<img>`, none pointing at a missing file and none without width and height.
  `image-refs-2bcf7ac54.json` is the same check at `2bcf7ac54`. Re-run on 2026-12-12, the output equals
  `image-refs.json` by value.
- **`copies_equal.py`** gives **`copies-equal.txt`**: the 703 translated copies the pages reference are each
  byte-equal to their `media/` copy, and no page references B12's two retired copies. It was written on
  2026-12-12 to save an inline check of 2026-12-11 as a file; `copies-equal.txt` is its run of 2026-12-12, and the
  2026-12-11 output was not kept.
- **`unnamed_diff.py`**, written on 2026-12-12 the same way, gives **`unnamed-diff.txt`**. The two `.jpg` originals
  are now named by a page and the two retired copies are not. Published translated copies that no page names go
  from 20 at `2bcf7ac54` to 22, and none of them has a file of that name in `books/efnafraedi-2e/media/` at its
  commit (0 of 22, 0 of 20, read with `git ls-tree`): the post-release prune's list. Its control, the translated
  copies pages do name, finds a `media/` file for 703 of 703.

## 3. `vefur-checks/`: the redirect check, the dry run and the deploy lane, unchanged from `2bcf7ac54`

These ran in a throwaway vefur tree: `git archive` of vefur `6e3112d7d`, with a copy of the deploy lane's
`static/content/efnafraedi-2e` (checked identical to the lane, file by file; that check's output was not kept). The
deploy lane is a clone of vefur `main` whose `static/content` is copied from the server (vefur
`docs/guides/deployment.md`, "The deploy lane"), so it stands for what readers were served when it was last
copied. The checks ran against #979's worktree at `75f49acba`.

- **`renames.txt`** comes from vefur's `node scripts/check-content-renames.js --book efnafraedi-2e <lane copy>
  <efni mt-preview>`. It exits 0 (exit codes in this section as observed; not kept as files) and reports 26 renamed modules, 0 deleted, 22 rows checked, 0 stale, and every
  removed page with its redirect. It is byte-identical to `renames-2bcf7ac54.txt`.
- **`renames-control-pre453.txt`** is the same check with `--redirects` pointed at vefur `70606d53a`'s
  `src/lib/data/sectionRedirects.ts`. That commit is an ancestor of vefur #453's merge (`6e3112d7d`), so it holds
  the rows from before #453 added chemistry's 20 renames. The check exits 1 with 20 `STOP` lines and is
  byte-identical to the `2bcf7ac54` control.
- **`sync-dry-run.txt`** comes from vefur's `node scripts/sync-content.js --source <efni worktree> --dry-run
  efnafraedi-2e`. It exits 0 and writes nothing (`static/` hashed before and after on 2026-12-11; not kept). It deletes the same 29 files
  as at `2bcf7ac54`, whose `deleting` lines and totals are kept in `sync-dry-run-2bcf7ac54.extract.txt`. rsync's
  total size is 5 bytes smaller: the two edited `<img>` tags.
- **`bytes-vs-live.py`** (as run, copied from the `2bcf7ac54` checks) compares efni's pages and images with the
  deploy lane. Its output, `bytes-vs-live.json`, equals `bytes-vs-live-2bcf7ac54.json`.

The redirect check, its control and the byte comparison were re-run on 2026-12-12 from these copies and reproduced
byte for byte. The dry run was not re-run.

## 4. `d6/`: the production check with eight names

Before #979 merges, [USER] runs **`d6-eight-v3.cmd`** on production. It is a count-only query of the figure review
tables, so its output is counts, the database's file name and its journal mode: no row, text or editor name. It
counts the rows of the eight figures whose sidecar or copy the release removes. The sidecars of VapPress1,
HPerDcmp, Measure and AmmonDeriv go. The copies of all eight are retired except VapPress1's, which is re-fonted.
CHCl3, hydronium, CuCN2⁻ and Oxistatra never had a sidecar. A review or block edit for any of the eight would point
at a record or a copy that no longer exists. Its decision rule lives in the release's private decision list
(D6).

It was never tested on production. Two scripts test it on a planted copy instead:

- **`plant.cjs`** (2026-12-10) takes the release worktree's `server/` directory as its argument and plants figure
  rows into the throwaway, migrated `sessions.db` that `SESSIONS_DB_PATH` names.
- **`v3-test.cjs <efni checkout> <dir>`** (2026-12-11) expects `<dir>` to hold `d6-eight-v3.cmd` and `base.db`, a
  fresh copy of the database `plant.cjs` planted. It plants B12's two names plus two near misses (15.2's AgNH32
  and 19.1's BlastFurn) into `base.db` itself, so give it a fresh copy each run: a second run on the same file
  stops on a UNIQUE constraint. It then copies `base.db` to `rollback.db` and `wal.db` beside it and checks four
  things:
  - dropping each of the eight names lowers the count by exactly its planted rows;
  - on a rollback copy, the command pasted twice in one shell works both times;
  - on a WAL copy with a writer open and a row only in the `-wal` file, the row is counted;
  - after the writer closes, the count is the same.

`v3-RESULT.txt` is its output. On 2026-12-12 `v3-test.cjs` was re-run on a fresh copy of the planted database, and
its output matched, apart from the copies' paths. Both scripts use `require`, so they are `.cjs` here; they ran as
`.js` outside the repo. No database file is committed.

## 5. `build-logs/`: retire, inject and render

- `retire-dry.txt` and `retire-apply.txt` are `tools/retire-translated-figure.js` for the two figures.
- `inject-ch15.log.txt`, `inject-ch19.log.txt`, `render-ch15.log.txt` and `render-ch19.log.txt` are the re-inject
  and re-render.
- ch19's inject fails one module, m68844, on marker residue. `inject-ch19-before.log.txt` shows the same failure on
  the branch before B12, so it predates B12.
- `inject-ch19-m68844-noannot.log.txt` re-runs that module with `--no-annotate-en`. That run wrote the committed
  `03-translated` file byte for byte (compared on 2026-12-11; the log does not show the comparison).
- `glossary.log.txt` and `index.log.txt` are generate-glossary and generate-index, run after the render. That the
  glossary did not change, and that `index.json` changed only its `generated` timestamp, which was restored, rests
  on `75f49acba`'s commit message and on that commit changing only the two pages, not on these logs.
- The `chapter_generation_log` warning in the inject and render logs is the backup log of `tools/lib/safeWrite.js`
  failing to write. The worktree has a server database file (`pipeline-output/sessions.db`), but it is empty and
  unmigrated; with no file at all the logger stays silent. It is not a failure.
