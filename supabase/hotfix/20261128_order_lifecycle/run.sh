#!/bin/zsh
# 2026-11-28 order lifecycle (batch status RPCs, cancel cascade, fee move, batch total). Usage:
#   ./run.sh report          read-only counts of the stale rows (00_preflight_report.sql)
#   ./run.sh dry-run         runs 01 + 80_selftest.sql in one transaction, then ROLLS BACK
#   ./run.sh apply           commits 01 (asks for confirmation), then verify
#   ./run.sh selftest        runs 80_selftest.sql against the applied hotfix, then ROLLS BACK
#   ./run.sh verify          read-only checks (90_verify.sql)
#   ./run.sh repair-dry-run  runs 02_repair_existing.sql, then ROLLS BACK
#   ./run.sh repair          saves the 02 preview (ids + statuses), commits 02 (asks), then verify
#   ./run.sh rollback        undoes 01 (asks for confirmation)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
# The CLI resolves -f from the project root, so pass absolute paths.
q() { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
qj() { supabase db query --linked --project-ref "$REF" -o json -f "${1:A}"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
# Refuse to send a file that could commit.
guard_rollback() { grep -q '^ROLLBACK;' "$1" && ! grep -qi '^COMMIT;' "$1" || { echo "dry-run guard failed"; rm -f "$1"; exit 1; }; }
case "${1:-}" in
  report)   qj 00_preflight_report.sql ;;
  dry-run)
    tmp=$(mktemp)
    { perl -ne 'print unless /^COMMIT;\s*$/' 01_apply.sql; cat 80_selftest.sql; print 'ROLLBACK;'; } > "$tmp"
    guard_rollback "$tmp"
    q "$tmp"; rm -f "$tmp"; echo "Dry run (apply + self-test) finished. Nothing was committed." ;;
  apply)    confirm "This COMMITS the new batch status functions and the two order triggers."; q 01_apply.sql && qj 90_verify.sql ;;
  selftest)
    tmp=$(mktemp)
    { print 'BEGIN;'; cat 80_selftest.sql; print 'ROLLBACK;'; } > "$tmp"
    guard_rollback "$tmp"
    q "$tmp"; rm -f "$tmp"; echo "Self-test finished. Nothing was committed." ;;
  verify)   qj 90_verify.sql ;;
  repair-dry-run)
    tmp=$(mktemp)
    perl -pe 's/^COMMIT;\s*$/ROLLBACK;\n/' 02_repair_existing.sql > "$tmp"
    guard_rollback "$tmp"
    q "$tmp"; rm -f "$tmp"; echo "Repair dry run finished. Nothing was committed." ;;
  repair)
    backup="repair_backup_$(date +%Y%m%d_%H%M%S).json"
    qj 02_repair_preview.sql > "$backup"; echo "Saved the rows to be changed to $backup"
    confirm "This COMMITS the cancellation of open masters/batches whose orders are all cancelled."
    q 02_repair_existing.sql && qj 90_verify.sql ;;
  rollback) confirm "This REMOVES the two order triggers and restores the old batch status functions."; q 99_rollback.sql ;;
  *) sed -n 2,10p "$0"; exit 1 ;;
esac
