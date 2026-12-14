#!/bin/bash
# deploy.sh — Pull latest code to production server
#
# Handles the common case where generated files (structure JSONs,
# translation-errors.json, publication HTML) have been modified
# locally by the editorial server and block a clean pull.
#
# The editorial server is STOPPED from just before the stash (step 2) until step 6, and the backup cron is
# held off by a shared lock for the whole run (register §C254 D1). sudo asks for a password at the stop, so
# run this from an interactive shell; over a non-interactive ssh it stops at the stop, before anything moves.
#
# Usage: ./scripts/deploy.sh

set -euo pipefail

# The whole script is one function, called on the LAST line (register §C254 follow-up). Bash reads a running
# script from the file as it goes, and step 3 rewrites this file whenever a deploy changes it: without the
# function, the rest of that run would execute the NEW file from the OLD byte offset (seen on prod 2026-11-23,
# `line 192: terms:: command not found`). Bash parses a function whole before running it, and the last line
# (`main "$@"; exit $?`) is read in full before main starts, so nothing after the pull is read from the file.
# The body is deliberately NOT indented: scripts/verification/deploy-stash/check.mjs finds the steps by their
# `# N. ` headings at the start of a line. This protects every deploy AFTER the one that installs it.
main() {
echo "=== Deploy: namsbokasafn-efni ==="

# 0. Pin Node runtime to the system version BEFORE any npm runs.
#
# Why: /usr/bin/npm is a shell script whose shebang is `#!/usr/bin/env node`.
# It picks up whichever `node` is first in PATH. If the interactive shell
# has nvm with a newer Node active (e.g. Node 24), `/usr/bin/npm` runs
# under that Node. Under better-sqlite3 12 that resolved a binding for the
# wrong NODE_MODULE_VERSION; systemd then ran the service under
# `/usr/bin/node` and the binary failed to load with
# "Module did not self-register" (the 2026-05-10 incident).
#
# ⚠️ Corrected 2026-07-28 (better-sqlite3 12 → 13, PR #341): this used to say
# "prebuild-install fetches a binary". v12 did download one from GitHub
# releases at install time; v13 dropped prebuild-install and BUNDLES the
# prebuilt binaries in its tarball (`prebuilds/linux-x64.node`), so there is
# no install-time fetch to get wrong any more.
#
# ⚠️ Corrected 2026-12-07 (measured on better-sqlite3 13.2.0): this used to
# say the pin still matters because "npm auto-runs node-gyp ... and the loaded
# binding must match the Node systemd will run". npm does still run node-gyp
# (step 5), but the binding need not match: the bundled prebuild is an N-API
# addon (it exports napi_register_module_v1 and no node_register_module_vNN;
# binding.gyp sets NAPI_VERSION=10), so one binary serves every Node that
# offers N-API 10. One installed tree, with no build/ directory at all,
# opened a database under Node 22, 24 and 26 (NODE_MODULE_VERSION 127, 137
# and 147). The running service maps that prebuild, not anything in build/.
#
# The pin stays for what it still does: npm, node-gyp and the .nvmrc check
# below all run on the binary systemd uses, regardless of nvm state in the
# calling shell. An addon that is not N-API would need exactly that again.
export PATH="/usr/bin:$PATH"

# Sanity check: the active Node major must match .nvmrc. If a future
# upgrade lands a newer Node system-wide, .nvmrc must be updated in the
# same commit so this check catches accidental version skew.
if [ -f .nvmrc ]; then
  EXPECTED_MAJOR=$(tr -d 'v \n' < .nvmrc | cut -d. -f1)
  ACTUAL_MAJOR=$(node --version | tr -d 'v' | cut -d. -f1)
  if [ "$EXPECTED_MAJOR" != "$ACTUAL_MAJOR" ]; then
    echo "ERROR: Node version mismatch."
    echo "  .nvmrc expects:  v${EXPECTED_MAJOR}.x"
    echo "  /usr/bin/node:   v${ACTUAL_MAJOR}.x"
    echo "  Either install matching Node system-wide, or update .nvmrc"
    echo "  and the systemd ExecStart together."
    exit 1
  fi
fi

# 1. Back up the database before anything else
if [ -f scripts/backup-db.sh ]; then
  echo "Backing up database..."
  bash scripts/backup-db.sh
fi

# Register §C254 D1: the service is stopped for the git steps (step 2) and started again by step 6, or by the
# EXIT trap in step 2 if the deploy fails. Both go through these two functions, so that
# scripts/verification/deploy-stash/check.mjs can stand in for systemd (it runs steps 2-4 only).
stop_service() { sudo systemctl stop ritstjorn; }
start_service() { sudo systemctl start ritstjorn; }

# 2. Stash any local changes (editorial edits, generated files)
#
# Register §C254 D1: KEEP THE OTHER TWO WRITERS OUT OF STEPS 2-4. Before this, a server write or a backup
# tick's index lock between the stash and the pop stranded every local change in the stash.
# - The backup cron (scripts/git-backup.sh) takes this same lock before it touches the tree, so while the
#   deploy holds it no tick stages, commits or exports, and a tick already running finishes first: the
#   deploy waits for it, up to WRITERS_LOCK_WAIT_SECONDS. The lock lives on fd 9 until the script exits;
#   each command that can leave a process behind (git's auto gc after a fetch or a rebase, npm) runs with
#   fd 9 closed (`9>&-`), so nothing else keeps it. Shared with scripts/git-backup.sh and check.mjs: change
#   all three together.
# - The running server is stopped just before the stash (below), so it cannot write a page or an applied
#   text between the stash and the pop. Step 6 starts it again; the EXIT trap starts it if the deploy fails,
#   UNLESS this deploy's stash is still not back in the tree (D2): then it stays stopped, so nothing writes
#   over the changes, and the trap prints where they are and how to put them back.
WRITERS_LOCK="$(git rev-parse --show-toplevel)/pipeline-output/.deploy-backup.lock"
WRITERS_LOCK_WAIT="${WRITERS_LOCK_WAIT_SECONDS:-300}"
mkdir -p "$(dirname "$WRITERS_LOCK")"
exec 9>"$WRITERS_LOCK"
if ! flock -n 9; then
  echo "Waiting for the writers' lock (a backup tick, or another deploy, holds it)..."
  if ! flock -w "$WRITERS_LOCK_WAIT" 9; then
    echo "ERROR: the writers' lock (${WRITERS_LOCK}) was still held after ${WRITERS_LOCK_WAIT}s."
    echo "  Is a backup tick stuck (pipeline-output/backup.log), or another deploy running? Nothing was changed."
    exit 1
  fi
fi
#
# Register §C254 D4/D5. Fetch FIRST: the network is the likeliest thing to fail, and a fetch that fails
# here has moved nothing. Step 3 then rebases onto what was fetched, with no network call after the
# stash. And if anything fails between the stash and the pop, the EXIT trap below puts prod back:
# it aborts a rebase that stopped on a conflict (prod's branch returns to its pre-deploy tip), then
# pops the stash. Before this, a failed pull or a stopped rebase exited with the changes in a stash
# that no later deploy restores. Found by scripts/verification/deploy-stash/check.mjs.
# Refuse a checkout that is ALREADY mid-rebase (an earlier deploy's stopped rebase, or someone resolving one
# by hand), before anything is stashed and before the trap below exists: the trap aborts a stopped rebase,
# and here that would throw away the work in progress and pop the stash onto the wrong base (#793 review).
if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then
  echo "ERROR: a rebase is already in progress in this checkout (an earlier deploy's, or one being resolved by hand)."
  echo "  Finish it (git rebase --continue) or abort it (git rebase --abort) first, then deploy again."
  echo "  Nothing was changed."
  exit 1
fi
# Register §C254 D2: refuse a tree that an earlier deploy's pop left conflicted. That deploy left the
# service stopped on purpose, and nothing here may stash over the conflict or start the service on it.
if [ -n "$(git ls-files -u)" ]; then
  echo "ERROR: the tree holds unresolved conflicts (most likely an earlier deploy's stash pop)."
  echo "  Resolve them (git status), drop that deploy's stash entry, start ritstjorn, then deploy again."
  echo "  Nothing was changed."
  exit 1
fi
echo "Fetching from origin..."
git fetch origin main 9>&-
STASHED=0
POPPED=0
STASH_MSG=""
STASH_SHA=""
LEFT_IN_STASH=0
SERVICE_STOPPED=0
# Register §C254 D2: put the stash back, retrying a pop that was refused outright (another git process
# holding the index lock for a moment). A pop that conflicted is not retried: trying again cannot help.
pop_back() {
  local try
  for try in 1 2 3; do
    if git stash pop; then return 0; fi
    if [ -n "$(git ls-files -u)" ]; then return 1; fi
    if [ "$try" -lt 3 ]; then
      echo "Putting the local changes back failed (try ${try} of 3); trying again in 2s..."
      sleep 2
    fi
  done
  return 1
}
# Where this deploy's changes are, and the command that puts them back (D2).
print_stash_left() {
  local ref
  ref="$(git stash list --format='%gd %H' | awk -v sha="$STASH_SHA" '$2 == sha { print $1 }')"
  echo "WARNING: the local changes are NOT back in the tree. They are in the stash entry ${ref:-?} (${STASH_MSG}, commit ${STASH_SHA})."
  if [ -n "$(git ls-files -u)" ]; then
    echo "  They went back with conflicts in: $(git diff --name-only --diff-filter=U | tr '\n' ' ')"
    echo "  Resolve each file (edit it, then git add it), then drop the entry: git stash drop ${ref:-<the entry>}"
  else
    echo "  To put them back: git stash pop ${ref:-<the entry>}"
  fi
  if [ "$SERVICE_STOPPED" -eq 1 ]; then
    echo "  ritstjorn is left STOPPED, so nothing writes over them. Once they are back: sudo systemctl start ritstjorn"
  fi
}
restore_after_failure() {
  local rc=$?
  [ "$rc" -eq 0 ] && return 0
  if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then
    echo "The rebase stopped on a conflict: aborting it, so prod's branch is as it was before the deploy."
    git rebase --abort || echo "WARNING: git rebase --abort failed. Resolve the rebase by hand (git status)."
  fi
  if [ "$STASHED" -eq 1 ] && [ "$POPPED" -eq 0 ]; then
    echo "The deploy failed after stashing local changes: putting them back."
    if pop_back; then
      echo "Local changes restored. Nothing was deployed."
    else
      LEFT_IN_STASH=1
    fi
  fi
  # D1 + D2: start the service again, unless this deploy's stash is still not back in the tree.
  if [ "$LEFT_IN_STASH" -eq 1 ]; then
    print_stash_left
  elif [ "$SERVICE_STOPPED" -eq 1 ]; then
    echo "Starting ritstjorn again (the deploy failed)."
    if ! start_service; then
      echo "WARNING: could not start ritstjorn. Start it by hand: sudo systemctl start ritstjorn"
    fi
  fi
  return "$rc"
}
trap restore_after_failure EXIT
echo "Stopping ritstjorn for the git steps (step 6 starts it again)..."
stop_service
SERVICE_STOPPED=1
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Stashing local changes..."
  STASH_MSG="deploy-$(date +%Y%m%d-%H%M%S)"
  git stash push -m "$STASH_MSG"
  STASH_SHA="$(git rev-parse "stash@{0}")"
  STASHED=1
fi

# 3. Rebase onto what step 2 fetched
# Register the "ours" merge driver (see .gitattributes) so the perpetually-dirty
# books/*/translation-errors.json manifest never conflicts on the rebase.
# Idempotent; lives in .git/config (not committed), so re-assert it every deploy.
git config merge.ours.driver true
echo "Rebasing onto origin/main as fetched..."
git rebase FETCH_HEAD 9>&-

# 3a. Record which code this deploy pulled (G1.2, spec §5.12). Research events stamp it; without it the server
# falls back to HEAD, which also carries content commits. Never fails the deploy.
bash scripts/record-deployed-commit.sh FETCH_HEAD pipeline-output/.deployed-commit || echo "WARNING: could not record the deployed commit; research events will say git-head until the next deploy."

# 4. Re-apply local changes (if any)
# Register §C254 D2: a pop that still fails after its retries STOPS the deploy here, before the install and
# the restart, where it can be seen. (It used to warn and carry on to a normal restart and "Deploy complete".)
# The new code is checked out; the EXIT trap prints where the changes are and leaves the service stopped.
if [ "$STASHED" -eq 1 ]; then
  echo "Re-applying local changes..."
  POPPED=1 # from here on the EXIT trap must not pop again, whatever this pop does
  if pop_back; then
    echo "Local changes re-applied successfully."
  else
    LEFT_IN_STASH=1
    echo "ERROR: re-applying the local changes failed (step 4). The deploy stops here, before the install and the restart."
    exit 1
  fi
fi

# 5. Install any new dependencies (root + server)
# Use /usr/bin/npm explicitly so the install uses the system npm. The PATH
# pin in step 0 above ensures npm itself runs under /usr/bin/node, which
# is also what systemd uses for the service. Both pins together closed the
# binary-ABI drift that broke prod on 2026-05-10 (better-sqlite3 12; since
# 13 the addon is N-API and cannot drift that way, see step 0).
SYSTEM_NPM=/usr/bin/npm
if [ ! -x "$SYSTEM_NPM" ]; then
  echo "ERROR: $SYSTEM_NPM not found. Aborting deploy."
  echo "  The deploy needs to use the same Node as the systemd unit"
  echo "  (which uses /usr/bin/node). Install Node 20 system-wide, or"
  echo "  update both this path and the systemd unit to match."
  exit 1
fi

echo "Installing dependencies (root)..."
# --ignore-scripts skips the husky 'prepare' hook (husky is a dev-dep that
# isn't present in production installs). Root has no native modules, so
# skipping scripts is safe.
#
# --no-audit: `npm ci`'s audit report is ADVISORY OUTPUT ONLY — it never
# changes what is installed and never affects the exit code — but it makes
# every deploy POST to registry.npmjs.org/-/npm/v1/security/audits/quick and
# BLOCK on the answer. Measured on prod 2026-09-04: that one call was 41 s of a
# 41 s install, and an A/B on the same box, same lockfile, same minute gave
# 59,479 ms -> 1,911 ms with an IDENTICAL installed tree (md5 over every
# installed package.json matched exactly). The same endpoint 503'd the CI audit
# job that morning and hung this very deploy. The audit GATE is not lost: it
# lives in .github/workflows/security.yml, which runs `npm audit
# --audit-level=high` in both trees. --no-fund suppresses the funding notice.
$SYSTEM_NPM ci --omit=dev --ignore-scripts --no-audit --no-fund 9>&-

echo "Installing server dependencies..."
# No --ignore-scripts here, though on this box (linux-x64, glibc) nothing
# depends on the one script it would skip. npm runs `node-gyp rebuild` for
# better-sqlite3 because the package ships a binding.gyp, even though its
# package.json has no install script and sets "gypfile": false and the lock
# records no hasInstallScript. That step compiles nothing: binding.gyp asks
# lib/binding.js whether a prebuild exists and, finding one, makes every
# target type none, so build/Release holds only an empty obj.target. The
# binding the service loads is the bundled `prebuilds/linux-x64.node`.
#
# ⚠️ Corrected 2026-07-28 (better-sqlite3 12 → 13, PR #341): this used to say
# the postinstall "(prebuild-install) fetches the native .node binary". v13
# bundles its prebuilt binaries in the tarball instead — nothing is fetched,
# and the loaded binding is `prebuilds/linux-x64.node`, not `build/Release`.
#
# ⚠️ Corrected 2026-12-07 (measured on better-sqlite3 13.2.0): this used to
# say the node-gyp step "is what leaves a loadable SQLite binding in
# node_modules. Skipping it and the server crashes on start", and that the
# step "must not be skipped". Neither holds:
#   - prod's running service maps prebuilds/linux-x64.node (read from
#     /proc/<pid>/maps). Its build/ was written by that morning's deploy,
#     1 s after the package was unpacked, and holds no object file;
#   - a scratch `npm ci --omit=dev --ignore-scripts` of server/'s manifests
#     (npm 10.9.7) leaves no build/ at all, and better-sqlite3 still loads
#     and queries an in-memory database. That was require + query, not a
#     full server boot.
# While the step runs it still needs python3 + make (present here,
# build-essential installed), and g++ only where no bundled prebuild
# matches the machine. An install with them absent was not measured.
#
# --no-audit --no-fund: see the root install above. This is where it was
# measured, and where it hurt.
( cd server && $SYSTEM_NPM ci --omit=dev --no-audit --no-fund ) 9>&-

# 6. Restart the service (stopped since step 2; `restart` starts a stopped unit)
echo "Restarting ritstjorn..."
sudo systemctl restart ritstjorn
SERVICE_STOPPED=0 # the EXIT trap must not start it again

# 7. Wait for the service to become healthy (up to 30 s)
echo "Waiting for ritstjorn to become healthy..."
for i in $(seq 1 30); do
  if HEALTH_BODY="$(curl -sf http://localhost:3000/api/health 2>/dev/null)"; then
    echo "=== Deploy complete. Server healthy after ${i}s. ==="
    # Print the verdict rather than discarding it. Nothing else polls
    # /api/health — no monitor, no UI — so this is the only routine surface
    # where a stale backup heartbeat (content, register C11(b); or off-box
    # sessions.db) becomes visible to a human — and, below, where a glossary
    # refusal (register C14) becomes visible too. It gates nothing:
    # "degraded" is a legitimate post-deploy state, e.g. before the first
    # backup cycle, and a glossary refusal must never fail a deploy.
    # The program is inside double quotes, so bash would run a backtick or a
    # dollar sign in it, JavaScript comments included: use neither.
    echo "$HEALTH_BODY" | node -e "
      let d='';process.stdin.on('data',c=>d+=c);
      process.stdin.on('end',()=>{
        try{
          const h=JSON.parse(d);
          const bad=Object.entries(h.checks||{}).filter(([,c])=>!c.ok).map(([n])=>n);
          console.log('Health: '+h.status+(bad.length?' — not ok: '+bad.join(', '):''));
          // checks.schema (G1.1, spec §5.20; PR1 review C18). A never-throw
          // migration that fails (053 onward) warns once in the journal and the
          // server boots anyway, so name what is absent here rather than send
          // the operator to curl by hand. Schema names or the error code only:
          // that is all checks.schema carries (server/lib/schemaHealth.js).
          const sc=h.checks&&h.checks.schema;
          if(sc&&typeof sc==='object'&&!sc.ok){
            const names=Array.isArray(sc.missing)?sc.missing.filter(m=>typeof m==='string'):[];
            if(names.length)console.log('  schema missing: '+names.join(', '));
            else if(typeof sc.error==='string')console.log('  schema could not be read: '+sc.error);
            console.log('  → read the migration warnings from [053] onward in the server journal (journalctl -u ritstjorn), then restart (sudo systemctl restart ritstjorn); a failed migration re-attempts on every start');
          }
          // A glossary refusal keeps checks.glossary_export.ok TRUE (register
          // C14, decision D2) — the guard working as intended, not a fault —
          // so it would never appear in the 'not ok' line above. Nothing
          // polls /api/health and this printout is the only routine surface,
          // so print every refusal here regardless of ok, and flag the ones
          // a human has not yet resolved (decision D6, stale_refusals).
          //
          // detail is deliberately UNAVAILABLE here: /api/health is
          // unauthenticated and server/lib/glossaryExportHealth.js projects
          // each book to {outcome, since} only, because detail can embed an
          // absolute server filesystem path. Read
          // pipeline-output/.glossary-export-status.json on the box for that.
          const ge=h.checks&&h.checks.glossary_export;
          const books=(ge&&typeof ge==='object'&&ge.books&&typeof ge.books==='object')?ge.books:{};
          const staleSet=new Set(ge&&Array.isArray(ge.stale_refusals)?ge.stale_refusals:[]);
          const refusals=Object.entries(books).filter(([,o])=>
            o&&typeof o.outcome==='string'&&o.outcome.indexOf('refused-')===0);
          // A book that ERRORED (not merely refused) is the quieter, worse
          // case: it always flips ge.ok false (errors>0), but with zero
          // refusals the block below used to print NOTHING at all — no ran,
          // no slug — which is exactly the state 'ran' exists to make
          // legible (fix round 1, finding 1). Gate on ge.ok===false too, not
          // refusals.length alone, and list errored books explicitly.
          const errored=Object.entries(books).filter(([,o])=>
            o&&typeof o.outcome==='string'&&o.outcome==='error');
          const recordErrors=(ge&&Array.isArray(ge.record_errors))?ge.record_errors:[];
          if(refusals.length||recordErrors.length||(ge&&ge.ok===false)){
            // <1m: 'just now' (a same-run refusal/error must not print
            // '0.0h', which reads as a broken field). <1h: minutes.
            // <1d: hours. >=1d: days, so a week-old refusal stays readable.
            const ageStr=(iso)=>{
              const t=typeof iso==='string'?Date.parse(iso):NaN;
              if(!isFinite(t))return 'unknown age';
              const ms=Date.now()-t;
              if(ms<60000)return 'just now';
              if(ms<3600000)return Math.round(ms/60000)+'m';
              if(ms<86400000)return (ms/3600000).toFixed(1)+'h';
              return (ms/86400000).toFixed(1)+'d';
            };
            const ranLabel=(()=>{
              const t=ge&&typeof ge.ran==='string'?Date.parse(ge.ran):NaN;
              if(!isFinite(t))return '';
              const a=ageStr(ge.ran);
              return ' (ran '+(a==='just now'?a:a+' ago')+')';
            })();
            console.log('glossary export: '+(ge&&ge.ok?'ok':'not ok')+ranLabel);
            for(const [slug,o] of refusals){
              const stale=staleSet.has(slug);
              const tag=stale?'⚠ STALE':'⚠';
              // OUTCOME-SPECIFIC, and the command it prints must be one
            // parseArgs actually ACCEPTS. The string this replaces was
            // wrong three ways at once (whole-branch adversarial review,
            // 2026-08-05): it fired for every refused-* outcome though
            // --adopt resolves only refused-producer; refused-shrink
            // needs --force and refused-no-mapping is fixed by NO FLAG
            // AT ALL (a book_subject_mapping row); and the form it
            // printed, 'run --adopt <slug>', exits 1 with 'unrecognised
            // argument' — --adopt takes no value. The live instance is
            // stjornufraedi, which sits at refused-no-mapping, so the
            // only surface a human routinely reads would have sent them
            // in a circle. Pinned by
            // scripts/__tests__/deploy-health-readout.test.mjs, which
            // round-trips the printed command through parseArgs itself
            // so this can never drift from the parser again.
            const EXPORTER='node server/scripts/export-terminology.js';
            const remedy=(outcome,slug)=>{
              if(outcome==='refused-producer')
                return 'the committed file was written by another producer, so writing would SWAP producers; --adopt migrates it (--force may ALSO be needed if the adoption then trips the shrink gate) — run: '+EXPORTER+' --book '+slug+' --adopt';
              if(outcome==='refused-shrink')
                return 'this needs --force, NOT --adopt; read both term counts in the status file before deciding — run: '+EXPORTER+' --book '+slug+' --force';
              if(outcome==='refused-growth')
                return 'the export would ADD terms far faster than a normal refresh; this is the §C119 guard, and it needs --force, NOT --adopt. READ THE NEW TERMS FIRST — an unreviewed explosion is how 768 headwords, 119 of them harmful, reached one book — run: '+EXPORTER+' --book '+slug+' --force';
              if(outcome==='refused-absent-baseline')
                // §C249: the same outcome covers a committed file that holds NO TERMS (stamped, but
                // terms: [] or no terms key). The health payload strips detail, so this line
                // cannot tell the two apart and names both; the status file on the box says which.
                return 'this book has no committed glossary, or its committed file holds no terms, so there is nothing to compare against and the producer and size gates cannot judge it — populating it is unreviewed by construction. --force does NOT substitute here (it answers whether a shrink is intended). Decide what this book’s glossary should be, then run: '+EXPORTER+' --book '+slug+' --adopt';
              if(outcome==='refused-layer-change')
                return 'a book-layer change is HELD: the export has not been tested against the premise pins. On a dev box run scripts/check-held-glossary.sh '+slug+' — it tests the held export and prints the release command';
              if(outcome==='refused-no-mapping')
                // ⚠ The tail used to promise '…after which it exports on the
                // next tick'. Since §C21 that is FALSE, and the false half was
                // the dangerous half: adding the row was the step that armed
                // an ungated write. It now lands on refused-absent-baseline
                // instead, which is correct and is a separate decision.
                return 'NO flag fixes this: add a book_subject_mapping row for '+slug+' (see migration 032). That alone does NOT make it export — a book with no committed glossary then refuses as refused-absent-baseline, which is correct: its first export is a separate, deliberate decision';
              return 'unrecognised refusal — read the status file on the box';
            };
            // A HOLD gets its remedy at ANY age: it is the one refusal that is routine and
            // waits on a person. Every other refusal keeps the stale-only rule.
            const advice=stale?' — unattended past the threshold; '+remedy(o.outcome,slug)
              :o.outcome==='refused-layer-change'?' — '+remedy(o.outcome,slug):'';
              console.log('  '+tag+' '+slug+': '+o.outcome+' ('+ageStr(o.since)+')'+advice);
            }
            for(const slug of recordErrors){
              console.log('  ⚠ '+slug+': book glossary record not written — read pipeline-output/.glossary-export-status.json on the box');
            }
            for(const [slug,o] of errored){
              // An ERROR, not a refusal — --adopt does not fix this. detail
              // stays unavailable here (see above); read the status file.
              console.log('  ✗ '+slug+': error ('+ageStr(o.since)+') — NOT fixed by --adopt; see the status file on the box');
            }
          }
        }catch{console.log('Health: (unparseable response)')}
      })
    " || true
    exit 0
  fi
  sleep 1
done
echo "=== Deploy complete. WARNING: Server did not become healthy in 30s ==="
echo "  Check logs: journalctl -u ritstjorn -n 50 --no-pager"
exit 1
}
main "$@"; exit $?
