#!/bin/zsh
# 2026-12-01 Delete test account 9072383333 (Kiro Test Store). No rollback: deleted rows are gone.
#   ./run.sh dry-run   runs 01 with preflight and postcheck, then ROLLS BACK
#   ./run.sh apply     commits 01 (asks for confirmation)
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
    q "$tmp"; rm -f "$tmp"; echo "Dry run finished. Nothing was deleted." ;;
  apply) confirm "This DELETES the 9072383333 account, its 3 orders and notifications for good."; q 01_apply.sql; echo "Deleted." ;;
  *) sed -n 2,4p "$0"; exit 1 ;;
esac
