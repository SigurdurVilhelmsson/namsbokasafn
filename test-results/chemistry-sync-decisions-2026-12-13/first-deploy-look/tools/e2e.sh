#!/usr/bin/env bash
# The vefur e2e suite in one look tree, on live's content (static/content holds the copy fetched
# from live). Playwright's own webServer builds the tree and serves it on 4173, as in CI; CI=1 so a
# busy port fails instead of being reused. No retries, so a flaky test shows as a failure.
# usage: e2e.sh <tree: before|first> [workers]
set -u
LOOK="$(cd "$(dirname "$0")/.." && pwd)"
tree="$1"; workers="${2:-3}"
cd "$LOOK/$tree" || exit 2
if ss -ltn | grep -q ':4173 '; then echo "port 4173 is busy; refusing" >&2; exit 2; fi
echo "tree $tree at $(git rev-parse --short HEAD), $(date -u +%FT%TZ)"
CI=1 PLAYWRIGHT_JSON_OUTPUT_NAME="$LOOK/out/e2e-$tree.json" \
	npx playwright test --retries=0 --workers="$workers" --reporter=list,json
rc=$?
echo "exit $rc, $(date -u +%FT%TZ)"
exit $rc
