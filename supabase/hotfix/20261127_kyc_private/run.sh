#!/bin/zsh
# 2026-11-27 KYC documents private. Steps (order and preconditions: PLAN.md):
#   01  storage policies (inert until 02), hardened update_kyc_document, seller-kyc limits
#   02  enable RLS on storage.objects (needs the table owner; likely Supabase support)
#   03  rewrite profiles KYC links to seller-kyc paths (after the files are copied)
#   04  anon: column-limited SELECT on profiles, no SELECT on user_profiles (after the app release)
# Usage:
#   ./run.sh dry-run <step>    runs the step inside a transaction, then ROLLS BACK
#   ./run.sh apply <step>      commits the step (asks for confirmation), then verify
#   ./run.sh rollback <step>   undoes the step (asks for confirmation)
#   ./run.sh verify            read-only state report (90_verify.sql)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
# The CLI resolves -f from the project root, so pass absolute paths.
q() { supabase db query --linked --project-ref "$REF" -o json -f "${1:A}" | tr -d '\r'; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
apply_file() {
  case "$1" in
    01) print 01_apply.sql ;;
    02) print 02_enable_storage_rls.sql ;;
    03) print 03_rewrite_kyc_links.sql ;;
    04) print 04_anon_profile_columns.sql ;;
    *) echo "unknown step '$1' (use 01, 02, 03 or 04)" >&2; exit 1 ;;
  esac
}
rollback_file() {
  case "$1" in
    01) print 99_rollback.sql ;;
    02) print 99_rollback_02.sql ;;
    03) print 99_rollback_03.sql ;;
    04) print 99_rollback_04.sql ;;
    *) echo "unknown step '$1' (use 01, 02, 03 or 04)" >&2; exit 1 ;;
  esac
}
mode="${1:-}"; step="${2:-}"
case "$mode" in
  dry-run)
    f=$(apply_file "$step")
    tmp=$(mktemp)
    perl -pe 's/^COMMIT;\s*$/ROLLBACK;\n/' "$f" > "$tmp"
    grep -q '^ROLLBACK;' "$tmp" && ! grep -q '^COMMIT;' "$tmp" || { echo "dry-run guard failed"; rm -f "$tmp"; exit 1; }
    q "$tmp"; rm -f "$tmp"; echo "Dry run of step $step finished. Nothing was committed." ;;
  apply)
    f=$(apply_file "$step")
    confirm "This COMMITS $f on production."
    q "$f" && q 90_verify.sql ;;
  rollback)
    f=$(rollback_file "$step")
    [[ "$step" == 02 ]] && echo "WARNING: this disables RLS on storage.objects and re-opens every bucket."
    confirm "This runs $f on production."
    q "$f" && q 90_verify.sql ;;
  verify) q 90_verify.sql ;;
  *) sed -n 2,11p "$0"; exit 1 ;;
esac
