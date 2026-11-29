#!/bin/zsh
# Wave 1 runner. Usage:
#   ./run.sh preflight     read-only: confirm production still matches the snapshot
#   ./run.sh dry-run       executes 01, 02 and 03, each in a transaction that is ROLLED BACK
#   ./run.sh apply         executes 01 then 02 for real (asks for confirmation)
#   ./run.sh verify        read-only checks plus anon REST probes (counts only)
#   ./run.sh rollback      restores the pre-wave-1 state exactly (asks for confirmation)
#   ./run.sh apply-admin   OPT-IN step 3, admin portal lockdown (asks for confirmation)
#   ./run.sh rollback-admin  undoes step 3
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
q()  { supabase db query --linked --project-ref "$REF" -f "$1"; }
qs() { supabase db query --linked --project-ref "$REF" "$1"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }

case "${1:-}" in
  preflight)
    qs "set transaction read only; select count(*) filter (where policyname='Authenticated users can update orders') as snapshot_policy_present, count(*) filter (where policyname like 'hotfix\_%') as hotfix_policies_present from pg_policies where schemaname='public';" ;;
  dry-run)
    for f in 01_lockdown.sql 02_otp_quota.sql 03_admin_lockdown.sql; do
      tmp=$(mktemp); sed -E 's/^COMMIT;[[:space:]]*$/ROLLBACK;/' "$f" > "$tmp"
      grep -q '^ROLLBACK;' "$tmp" || { echo "dry-run guard failed for $f"; exit 1; }
      echo "== dry-run $f (rolled back)"; q "$tmp"; rm -f "$tmp"
    done
    echo "Dry run finished. Nothing was committed."; ./run.sh preflight ;;
  apply)
    confirm "This COMMITS wave 1 to production."
    q 01_lockdown.sql && q 02_otp_quota.sql && ./run.sh verify ;;
  verify)
    q 90_verify.sql
    URL=$(grep '^EXPO_PUBLIC_SUPABASE_URL=' ../../../.env | cut -d= -f2- | tr -d '"')
    KEY=$(grep '^EXPO_PUBLIC_SUPABASE_ANON_KEY=' ../../../.env | cut -d= -f2- | tr -d '"')
    for t in profiles seller_details user_profiles customer_order_tracking seller_notifications; do
      cr=$(curl -s -o /dev/null -D - -I "$URL/rest/v1/$t?select=*" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Prefer: count=exact" | tr -d '\r' | awk -F': ' 'tolower($1)=="content-range"{print $2}')
      echo "anon /$t -> ${cr:-no access}   (expect */0 or no access)"
    done ;;
  apply-admin)
    confirm "This COMMITS the admin portal lockdown. Confirm the portal does not use the anon key for admin tables."
    q 03_admin_lockdown.sql ;;
  rollback-admin)
    confirm "This RESTORES anon access to admin tables."
    q 98_rollback_admin.sql ;;
  rollback)
    confirm "This RESTORES the insecure pre-wave-1 state."
    q 99_rollback.sql ;;
  *) sed -n 2,9p "$0"; exit 1 ;;
esac
