#!/bin/zsh
# 2026-11-18 ux_payments hotfix runner. Usage:
#   ./run.sh preflight   read-only: confirm production still matches the snapshot
#   ./run.sh dry-run     executes 01 and calls the new function once, then ROLLS BACK
#   ./run.sh apply       executes 01 for real (asks for confirmation), then verify
#   ./run.sh verify      read-only checks and monitoring counts
#   ./run.sh rollback    restores the 2026-11-18 live body exactly (asks for confirmation)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
# The CLI resolves -f from the project root, not the current directory, so
# always pass an absolute path.
q()  { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
qs() { supabase db query --linked --project-ref "$REF" "$1"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }

case "${1:-}" in
  preflight)
    qs "set transaction read only; select md5(prosrc) = '4b071474fa4d97cfa4de3b697ff097e6' as snapshot_body_present, prosrc like '%hotfix 20261118_ux_payments%' as hotfix_present, pg_get_function_result(oid) as returns from pg_proc where oid = 'public.cleanup_pending_orders()'::regprocedure;" ;;
  dry-run)
    tmp=$(mktemp)
    # Replace the final COMMIT with a call of the new function (proves it runs
    # against real data) followed by ROLLBACK.
    perl -pe 's/^COMMIT;\s*$/SELECT * FROM public.cleanup_pending_orders();\nROLLBACK;\n/' 01_cleanup_keep_bound_orders.sql > "$tmp"
    grep -q '^ROLLBACK;' "$tmp" || { echo "dry-run guard failed"; rm -f "$tmp"; exit 1; }
    grep -q '^COMMIT;' "$tmp" && { echo "dry-run guard failed: COMMIT still present"; rm -f "$tmp"; exit 1; }
    echo "== dry-run 01_cleanup_keep_bound_orders.sql (rolled back)"; q "$tmp"; rm -f "$tmp"
    echo "Dry run finished. Nothing was committed."; ./run.sh preflight ;;
  apply)
    confirm "This COMMITS the new cleanup_pending_orders() to production."
    q 01_cleanup_keep_bound_orders.sql && ./run.sh verify ;;
  verify)
    q 90_verify.sql ;;
  rollback)
    confirm "This RESTORES the old cleanup that deletes bound orders after 15 minutes."
    q 99_rollback.sql ;;
  *) sed -n 2,7p "$0"; exit 1 ;;
esac
