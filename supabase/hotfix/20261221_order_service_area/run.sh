#!/bin/zsh
# 2026-12-21 Order service area: make the 100 km order check actually run for app users. Usage:
#   ./run.sh dry-run   runs 01 inside a transaction (preflight, self-test, postcheck), then ROLLS BACK
#   ./run.sh apply     commits 01 (asks for confirmation), then verify
#   ./run.sh verify    read-only checks
#   ./run.sh rollback  restores the old function, which never checks app orders (asks for confirmation)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
q() { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
case "${1:-}" in
  dry-run)
    tmp=$(mktemp)
    perl -pe 's/^COMMIT;\s*$/ROLLBACK;\n/' 01_apply.sql > "$tmp"
    grep -q '^ROLLBACK;' "$tmp" && ! grep -q '^COMMIT;' "$tmp" || { echo "dry-run guard failed"; rm -f "$tmp"; exit 1; }
    q "$tmp"; rm -f "$tmp"; echo "Dry run finished. Nothing was committed." ;;
  apply)    confirm "This COMMITS the 100 km order check for app users (far orders and orders without a shop location will be refused)."; q 01_apply.sql && q 90_verify.sql ;;
  verify)   q 90_verify.sql ;;
  rollback) confirm "This RESTORES the old function, which lets app users order from any distance."; q 99_rollback.sql ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
