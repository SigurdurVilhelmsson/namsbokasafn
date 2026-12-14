#!/usr/bin/env bash
# proof_run.sh <basename> <artwork> <outdir> [<config>]
# figure-prepare.py (with --config when given) -> ring census -> figure-compose.py from the COMMITTED sidecar,
# as b3-knob/bin/control.sh does (the argv, cwd and env tools/figure-run.js uses). Writes only under <outdir>
# and $TMPDIR (this build's scratch). Never writes books/.
set -u
B="$1"; ART="$2"; OUT="$3"; CFG="${4:-}"
EXP=/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation
REPO=/home/siggi/dev/repos/namsbokasafn-efni
export TMPDIR=/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/electrolys-build/scratch/tmp
export PYTHONDONTWRITEBYTECODE=1
export FIGTEXT_PYLIBS=$EXP/pylibs
mkdir -p "$OUT"
cd "$EXP" || exit 9
if [ -n "$CFG" ]; then
  python3 figure-prepare.py "$ART" --basename "$B" --out "$OUT" --config "$CFG" > "$OUT/prepare.stdout" 2> "$OUT/prepare.stderr"
else
  python3 figure-prepare.py "$ART" --basename "$B" --out "$OUT" > "$OUT/prepare.stdout" 2> "$OUT/prepare.stderr"
fi
echo "prepare exit=$?"
python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print('prepare.json', 'ERROR '+d['error'] if 'error' in d else 'ok', 'maskSupersample=' + json.dumps(d.get('maskSupersample')))" "$OUT/prepare.json"
python3 figure-rings.py census "$OUT/artwork.svg" --json > "$OUT/census.json" 2> "$OUT/census.stderr"
echo "census exit=$? candidates=$(python3 -I -c "import json,sys; d=json.load(open(sys.argv[1]))[0]; print(len(d.get('candidates') or []))" "$OUT/census.json")"
python3 figure-compose.py --out "$OUT" --translations "$REPO/books/efnafraedi-2e/figure-text/$B.is.json" > "$OUT/compose.stdout" 2> "$OUT/compose.stderr"
echo "compose exit=$?"
python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print('compose.json', 'ERROR '+d['error'] if 'error' in d else 'ok', {k:len(v) for k,v in d.items() if isinstance(v,list)})" "$OUT/compose.json"
if cmp -s "$OUT/translated.svg" "$REPO/books/efnafraedi-2e/media/${B}_IS.svg"; then echo "CMP: BYTE-IDENTICAL to committed media"; else echo "CMP: DIFFERS ($(stat -c %s "$OUT/translated.svg") vs $(stat -c %s "$REPO/books/efnafraedi-2e/media/${B}_IS.svg") bytes)"; fi
echo "DONE $B"
