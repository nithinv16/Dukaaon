#!/bin/zsh
# Upload the Dai Agent banner, sign a one-year link, insert the banner row.
#   ./run.sh apply     (asks for the project ref)
#   ./run.sh rollback  (hides the banner)
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
BASE="https://$REF.supabase.co/storage/v1"
OBJ="home_screen_banners/Dai%20Agent/dai-agent-banner.jpg"
IMG="${PWD:h:h:h}/docs/design/banners/dai-agent-banner.jpg"
confirm() { print -n "$1 Type the project ref to continue: "; read ans; [[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }; }
case "${1:-}" in
  apply)
    confirm "This UPLOADS the banner image and INSERTS the Dai Agent banner (first slide, always on)."
    SR=$(supabase projects api-keys --project-ref $REF -o json | python3 -c "import sys,json; print(next(k['api_key'] for k in json.load(sys.stdin) if k['name']=='service_role'))")
    curl -sf -X POST "$BASE/object/$OBJ" -H "Authorization: Bearer $SR" -H "Content-Type: image/jpeg" -H "x-upsert: true" --data-binary "@$IMG" >/dev/null
    URL=$(curl -sf -X POST "$BASE/object/sign/$OBJ" -H "Authorization: Bearer $SR" -H "Content-Type: application/json" -d '{"expiresIn": 31536000}' \
      | python3 -c "import sys,json; d=json.load(sys.stdin); p=d.get('signedURL') or d['signedUrl']; p=p.replace(' ','%20'); print('$BASE'+(p if p.startswith('/') else '/'+p))")
    unset SR
    [[ $(curl -s -o /dev/null -w '%{http_code}' "$URL") == 200 ]] || { echo "signed link does not load"; exit 1; }
    tmp=$(mktemp); python3 - "$URL" "$tmp" <<'PY'
import sys
s=open('01_apply.sql').read().replace('<SIGNED_LINK>', sys.argv[1].replace("'", "''"))
open(sys.argv[2],'w').write(s)
PY
    supabase db query --linked --project-ref $REF -f "$tmp"; rm -f "$tmp"
    echo "Banner live. The image link expires in one year: re-sign before then." ;;
  rollback) confirm "This HIDES the Dai Agent banner."; supabase db query --linked --project-ref $REF -f "${PWD}/99_rollback.sql" ;;
  *) sed -n 2,4p "$0"; exit 1 ;;
esac
