#!/bin/zsh
# ./run.sh dry-run | apply | rollback
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
q() { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
case "${1:-}" in
  dry-run) tmp=$(mktemp); { perl -ne 'print unless /^COMMIT;\s*$/' 01_apply.sql; cat 80_selftest.sql; print 'ROLLBACK;'; } > "$tmp"
           grep -q '^COMMIT;' "$tmp" && { echo "guard failed"; exit 1; }; q "$tmp"; rm -f "$tmp"; echo "Dry run finished. Nothing was committed." ;;
  apply)   confirm "This COMMITS trg_master_paid_create_batch."; q 01_apply.sql ;;
  rollback) confirm "This REMOVES trg_master_paid_create_batch."; q 99_rollback.sql ;;
  *) sed -n 2p "$0"; exit 1 ;;
esac
