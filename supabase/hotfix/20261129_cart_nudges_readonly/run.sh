#!/bin/zsh
# 2026-11-29 cart_nudges read-only for app users. Usage:
#   ./run.sh dry-run   runs 01 inside a transaction, then ROLLS BACK
#   ./run.sh apply     commits 01 (asks for confirmation), then verify
#   ./run.sh verify    read-only checks
#   ./run.sh rollback  undoes 01 (asks for confirmation)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
# The CLI resolves -f from the project root, so pass absolute paths.
q() { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
case "${1:-}" in
  dry-run)
    tmp=$(mktemp)
    perl -pe 's/^COMMIT;\s*$/ROLLBACK;\n/' 01_apply.sql > "$tmp"
    grep -q '^ROLLBACK;' "$tmp" && ! grep -q '^COMMIT;' "$tmp" || { echo "dry-run guard failed"; rm -f "$tmp"; exit 1; }
    q "$tmp"; rm -f "$tmp"; echo "Dry run finished. Nothing was committed." ;;
  apply)    confirm "This DROPS the three cart_nudges write policies and REVOKES write grants from anon and authenticated."; q 01_apply.sql && q 90_verify.sql ;;
  verify)   q 90_verify.sql ;;
  rollback) confirm "This RESTORES the three write policies and the write grants."; q 99_rollback.sql ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
