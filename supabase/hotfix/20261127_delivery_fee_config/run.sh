#!/bin/zsh
# 2026-11-27 delivery fee rules in app_config + quote_delivery_fee. Usage:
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
  apply)    confirm "This COMMITS the delivery fee config, quote_delivery_fee and turns off the free-delivery nudge."; q 01_apply.sql && q 90_verify.sql ;;
  verify)   q 90_verify.sql ;;
  rollback) confirm "This REMOVES quote_delivery_fee and the config row, and turns the nudge back on."; q 99_rollback.sql ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
