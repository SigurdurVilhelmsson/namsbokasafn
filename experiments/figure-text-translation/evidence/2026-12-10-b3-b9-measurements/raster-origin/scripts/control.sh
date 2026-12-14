#!/usr/bin/env bash
# control.sh <basename> <artwork> <outdir>
# Today's-settings control: figure-prepare.py -> ring census -> figure-compose.py (from the COMMITTED sidecar),
# exactly the argv/cwd/env tools/figure-run.js uses. Writes only under <outdir> and $TMPDIR.
set -u
B="$1"; ART="$2"; OUT="$3"
EXP=/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation
REPO=/home/siggi/dev/repos/namsbokasafn-efni
export TMPDIR=/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/b3-knob/tmp
export PYTHONDONTWRITEBYTECODE=1
export FIGTEXT_PYLIBS=$EXP/pylibs
mkdir -p "$OUT"
cd "$EXP" || exit 9
t0=$(date +%s)
python3 figure-prepare.py "$ART" --basename "$B" --out "$OUT" > "$OUT/prepare.stdout" 2> "$OUT/prepare.stderr"
echo "prepare exit=$? ($(( $(date +%s) - t0 )) s)"
python3 figure-rings.py census "$OUT/artwork.svg" --json > "$OUT/census.json" 2> "$OUT/census.stderr"
echo "census exit=$? candidates=$(python3 -I -c "import json,sys; d=json.load(open(sys.argv[1]))[0]; print(len(d.get('candidates') or []))" "$OUT/census.json")"
t1=$(date +%s)
python3 figure-compose.py --out "$OUT" --translations "$REPO/books/efnafraedi-2e/figure-text/$B.is.json" > "$OUT/compose.stdout" 2> "$OUT/compose.stderr"
echo "compose exit=$? ($(( $(date +%s) - t1 )) s)"
python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print('compose.json', 'ERROR '+d['error'] if 'error' in d else 'ok', {k:len(v) for k,v in d.items() if isinstance(v,list)})" "$OUT/compose.json"
if cmp -s "$OUT/translated.svg" "$REPO/books/efnafraedi-2e/media/${B}_IS.svg"; then echo "CMP: BYTE-IDENTICAL to committed media"; else echo "CMP: DIFFERS ($(stat -c %s "$OUT/translated.svg") vs $(stat -c %s "$REPO/books/efnafraedi-2e/media/${B}_IS.svg") bytes)"; fi
echo "DONE $B"
