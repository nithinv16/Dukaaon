#!/bin/zsh
# 2026-11-30 WhatsApp Dai: cart summary + cash-on-delivery order functions. Usage:
#   ./run.sh dry-run   runs 01 inside a transaction (self-test included), then ROLLS BACK
#   ./run.sh apply     commits 01 (asks for confirmation), then verify
#   ./run.sh verify    read-only checks
#   ./run.sh rollback  undoes 01 (asks for confirmation)
#   ./run.sh dry-run-03 | apply-03 | rollback-03   same for 03_price_pending.sql
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
# The CLI resolves -f from the project root, so pass absolute paths.
q() { supabase db query --linked --project-ref "$REF" -f "${1:A}"; }
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
case "${1:-}" in
  dry-run|dry-run-03)
    src=01_apply.sql; [[ "$1" == dry-run-03 ]] && src=03_price_pending.sql
    tmp=$(mktemp)
    perl -pe 's/^COMMIT;\s*$/ROLLBACK;\n/' "$src" > "$tmp"
    grep -q '^ROLLBACK;' "$tmp" && ! grep -q '^COMMIT;' "$tmp" || { echo "dry-run guard failed"; rm -f "$tmp"; exit 1; }
    q "$tmp"; rm -f "$tmp"; echo "Dry run finished. Nothing was committed." ;;
  apply)    confirm "This COMMITS quote_delivery_fee_for_user, whatsapp_checkout_preview, whatsapp_place_cod_order and rewrites quote_delivery_fee as a wrapper."; q 01_apply.sql && q 90_verify.sql ;;
  verify)   q 90_verify.sql ;;
  apply-03)    confirm "This COMMITS the price-on-delivery change to whatsapp_checkout_preview and whatsapp_place_cod_order."; q 03_price_pending.sql && q 90_verify.sql ;;
  rollback-03) confirm "This RESTORES the 01_apply.sql versions of the two WhatsApp functions."; q 99_rollback_03.sql ;;
  rollback) confirm "This RESTORES the old quote_delivery_fee and DROPS the three WhatsApp functions."; q 99_rollback.sql ;;
  *) sed -n 2,7p "$0"; exit 1 ;;
esac
