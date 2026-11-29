#!/bin/zsh
# Undo the 2026-11-29 key switch: root key back into Supabase, old IAM policy back.
set -euo pipefail
cd "${0:A:h}"
REF=xcpznnkpjgyrpbvpnvit
print -n "This puts the AWS ROOT key back into the Supabase secrets. Type the project ref to continue: "; read ans
[[ "$ans" == "$REF" ]] || { echo "Aborted."; exit 1; }
python3 - "$REF" <<'PY'
import subprocess, sys, configparser, os
c = configparser.ConfigParser(); c.read(os.path.expanduser("~/.aws/credentials"))
k = c["default"]
r = subprocess.run(["supabase", "secrets", "set", "--project-ref", sys.argv[1],
                    f"AWS_ACCESS_KEY_ID={k['aws_access_key_id']}",
                    f"AWS_SECRET_ACCESS_KEY={k['aws_secret_access_key']}"], capture_output=True, text=True)
print("supabase secrets set exit", r.returncode)
PY
aws iam put-user-policy --user-name dukaaon-ota-production-edge-functions \
  --policy-name edge-function-ai-access --policy-document "file://${PWD}/policy_before.json"
echo "Rolled back. The bucket and the new access key are left in place."
