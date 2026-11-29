---
inclusion: always
---

# Require explicit approval for deletions and database pushes

Never do either of the following until the user has approved that specific action in the current conversation. Stop and ask first. Earlier approval for a different action does not carry over.

## 1. Deleting files

Applies to any way of removing files or directories, including:
- `rm`, `rmdir`, `unlink`, `git rm`, `git clean`, `find ... -delete`
- Delete tools or scripts, or overwriting a file with empty content to remove it
- Moving files to Trash or to a location outside the project

Before asking, list the exact paths to be deleted and why. Wait for a clear "yes".

## 2. Database pushes and write queries

Applies to anything that changes a database, local or remote, including:
- `supabase db push`, `supabase db reset`, `supabase migration up`, `supabase functions deploy`
- Running migrations or SQL that does INSERT, UPDATE, DELETE, DROP, TRUNCATE, ALTER, CREATE, GRANT, REVOKE
- Changing RLS policies, triggers, functions or grants
- MCP or API tools that execute SQL or apply migrations

Before asking, show the exact SQL or command, the target (project/environment), and what it affects. Wait for a clear "yes".

Read-only queries (SELECT, `supabase db diff`, listing tables) do not need approval.

Writing a migration file to disk is allowed. Applying it is not until approved.
