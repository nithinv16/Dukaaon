# 2026-11-29 Edge functions off the AWS root key; WhatsApp voice-note bucket

Done with the owner's approval on 2026-11-29.

Before: the Supabase secrets AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY held the
AWS ROOT account key (confirmed by matching the secret's SHA-256 digest). The
limited IAM user `dukaaon-ota-production-edge-functions` existed, but its key
had never been used.

Changes:
1. Inline policy `edge-function-ai-access` on that user: `policy_before.json` ->
   `policy_after.json`. Bedrock foundation-model ARNs now cover us-east-1,
   us-east-2 and us-west-2 (the `us.` cross-region inference profile can run the
   model in any of them); added Transcribe Start/GetTranscriptionJob and
   s3 Put/Get/DeleteObject on `dukaaon-whatsapp-voice-314146312458/whatsapp-voice/*`.
2. Bucket `dukaaon-whatsapp-voice-314146312458` (us-east-1): public access
   blocked, SSE-S3, objects under whatsapp-voice/ expire after 1 day.
3. A new access key for the user, tested locally against Bedrock (Sonnet 4.5),
   Translate, Comprehend, Textract, S3 and a full Transcribe job; it cannot use
   IAM, list buckets or write outside whatsapp-voice/.
4. Supabase secrets: AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY = the new key,
   WA_TRANSCRIBE_BUCKET = the bucket. Affects ai-chat, ai-translate, ai-ocr,
   whatsapp-webhook. In-app Dai answered after the switch.

Not changed: the root access key still exists (the owner's local AWS CLI uses
it). The user's older, never-used key is still there (max 2 keys per user).
Claude 3.5 Haiku (in ai-chat's allow-list) has reached end of life on Bedrock;
nothing in the app requests it.

Rollback: `./rollback.sh` puts the root key back in the Supabase secrets (from
~/.aws/credentials, never printed) and restores policy_before.json.
