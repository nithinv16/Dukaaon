# Hotfix 20261127_kyc_private: make KYC documents private

Status: PREPARED, NOT APPLIED. Nothing in this folder has been run against production.
Every production query behind these findings was read-only (`set transaction read only`)
and returned only counts, catalog metadata and object-name patterns.

## 1. Summary

The main finding is bigger than "the `profiles` bucket is public": **row level security
is disabled on `storage.objects`**. Supabase storage checks every non-public operation
by running SQL as the caller's role, and anon/authenticated have `arwd` on the table.
With RLS off, anyone holding the anon key (it ships in the app and the website) can:

- list every bucket, including private ones,
- download objects from private buckets (verified: anon got HTTP 200 for an object in
  the private `seller-kyc` bucket),
- overwrite or delete any object in any bucket.

So moving KYC files into a private bucket protects nothing until RLS is back on.
`postgres` cannot turn it back on, because the table is owned by `supabase_storage_admin`.

The fix has four DB steps plus one storage step, and an app release:

| Step | What | Who can run it |
|---|---|---|
| 01 | Storage policies for every bucket clients really write to (they do nothing until 02). `update_kyc_document` accepts only the caller's own private path. `seller-kyc` bucket limits. | postgres (`run.sh`) |
| 02 | `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` | table owner, most likely Supabase support |
| move | Copy the 11 KYC files from `profiles/KYC_doc/` to `seller-kyc/KYC_doc/` (same names) | service_role script (section 6) |
| 03 | Rewrite the 3 profile links from public URLs to `seller-kyc` paths (old values backed up) | postgres (`run.sh`) |
| delete | Remove the originals from bucket `profiles` | Storage API, **needs your approval** |
| 04 | anon: column-limited SELECT on `profiles`, no SELECT on view `user_profiles` | postgres (`run.sh`), after the app release |
| app | KYC screen uploads to `seller-kyc` and shows documents through signed URLs. `_layout` stops reading profiles without a session. | app release (OTA if enabled) |

## 2. Findings with evidence

All queries were run on 2026-11-27 with `supabase db query --linked --project-ref xcpznnkpjgyrpbvpnvit -o json -f <file>`
(file starts with `set transaction read only;`). The `pg_stat_statements` window starts at
`stats_reset = 2026-06-17 07:35 UTC` (dealloc 0, 3,641 of 5,000 entries, so nothing was evicted).

### 2.1 Storage RLS is off; private buckets are readable by anon

- `select relname, relrowsecurity, relacl from pg_class where relnamespace='storage'::regnamespace`:
  `objects` has `relrowsecurity = false`. Every other storage table (`buckets`,
  `s3_multipart_uploads`, `migrations`, …) has it on. ACL on `objects`:
  `anon=arwd`, `authenticated=arwd`, granted by `supabase_storage_admin`.
- Owner `supabase_storage_admin`. `postgres` is not a member (`pg_has_role` false) and not
  superuser. `supautils.policy_grants` lets postgres CREATE/DROP POLICY on `storage.objects`,
  but nothing allows `ALTER TABLE`. Supabase's own answer to "must be owner of table
  objects" is that RLS is on by default ([discussion #36611](https://github.com/orgs/supabase/discussions/36611)),
  so a project where it is off needs the owner role to fix it.
- End-to-end check with the anon key (no user JWT), printing only counts and status:
  - `POST /storage/v1/object/list/seller-kyc` (private) returned 1 entry.
  - `POST /storage/v1/object/list/profiles` prefix `KYC_doc/` returned 4 entries (3 user folders + placeholder).
  - `POST /storage/v1/object/list/delivery_partners` prefix `id_image/` returned 13 entries.
  - `GET /storage/v1/object/authenticated/seller-kyc/<stock image>` returned **200 image/jpeg**.
    The object is a stock photo ("Rural India inflation"), not personal data.
- Existing storage policies (8): 4 on bucket `profiles` (own folder `{uid}/…` or `retailer/{uid}/…`)
  and 4 on `company-assets`. No policy exists for any other bucket. They have no effect while RLS is off.
- Storage triggers on `objects`: `protect_objects_delete` (direct SQL deletes are blocked; delete
  through the Storage API) and `update_objects_updated_at`.

### 2.2 What is in the buckets

Object names grouped by top-level prefix; UUIDs shown as `{uuid}`, digits as `#`.

| Bucket | public | Prefix | Objects | What it is |
|---|---|---|---|---|
| profiles | yes | `KYC_doc/{uuid}/id_proof/` | 5 | **identity proof** (3 users) |
| | | `KYC_doc/{uuid}/address_proof/` | 3 | **address proof** (3 users) |
| | | `KYC_doc/{uuid}/business_proof/` | 3 | **business proof** (3 users) |
| | | `KYC_doc/.emptyFolderPlaceholder` | 1 | placeholder |
| | | `profiles/profile_{uuid}_#.jpg`, `profiles/cover_{uuid}_#.jpg` | 5 | profile/cover photos (`profile_image_url` of 1 profile points here) |
| | | `seller_{uuid}/#.jpg` | 4 | wholesaler profile photos |
| | | `Retailer/…`, `retailer/profile_images/{uuid}/` | 3 | old profile photos |
| shop-images | yes | `shop_images/{uuid}_#.jpg` | 104 (+1 `temp_`) | shop photos; `profiles.shop_image` of 12 profiles points here |
| | | `kyc/shop_photo_#.jpg` | 36 | shop photos taken in old KYC screens (2025-02..04), **not identity documents** |
| | | `{uuid}/…`, root `photo_…` | 4 | shop photos |
| building_image | yes | `seller-kyc/shop_photo_#.jpg` | 40 | seller shop photos; `seller_details.image_url` of 5 sellers, shown on the website |
| delivery_partners | yes | `id_image/{uuid}/…` | 29 (+4 dev/test) | **delivery partner ID images** |
| | | `partner_image/`, `vehicle_image/` | 61 (+4) | partner and vehicle photos |
| seller-kyc | no | `building_image/Rural India inflation_#.jpg` | 1 | stock photo |
| product-images | yes | `product-images/master-products/`, `seller-inventory/`, `{uuid}/`, … | 4,759 | product photos |

Conclusion: bucket `profiles` also holds profile photos that the app shows through public
URLs, so making the whole bucket private would break them. The fix moves the KYC files to
the existing private bucket `seller-kyc` (same object names, `KYC_doc/{uid}/{type}/…`) and
keeps `profiles` public. `shop-images/kyc/` holds shop photos, so it stays as it is.

### 2.3 KYC links in the database

- `profiles` has 48 rows. Only **1** profile has `id_proof`/`address_proof`/`business_proof`
  set (3 links, all `…/object/public/profiles/KYC_doc/<own uid>/…`, all matching an existing object).
- `kyc_document_urls` is non-null on all 48 rows but every value is `{}`. The earlier note
  "~48 profiles have document links" counted this column; it was wrong.
- `kyc_documents` table (used by `services/credit/KYCService.ts`) does not exist.
- `delivery_partners.id_image_url`: 1 row, public URL into `delivery_partners/id_image/`.
- View `public.user_profiles` (owner postgres, not `security_invoker`) selects
  `phone_number, fcm_token, kyc_document_urls, …` from every profile; anon has SELECT on it.

### 2.4 `update_kyc_document` lets anyone rewrite anyone's KYC links

`pg_get_functiondef`: SECURITY DEFINER, owner postgres, ACL `{=X, anon=X, authenticated=X, service_role=X}`,
no `auth.uid()` check. Any anon caller can point any user's `id_proof` at any URL.
Calls since 2026-06-17: authenticated 3, nobody else.

### 2.5 Grants and policies on `profiles`

- Table ACL: `anon=arwdDxt` (table-level), **no column ACLs**, no PUBLIC entry. The earlier
  note "anon has column SELECT on id_proof" was really this table-level grant. A column-limited
  grant therefore needs `REVOKE SELECT ON profiles FROM anon` first (done in 04).
- Policies: `Anon can read profiles for auth` (SELECT, anon, `true`), `Authenticated users can read all profiles`
  (SELECT, `true`), `Authenticated users can update profiles` (UPDATE, `true`/`true`),
  `Authenticated users can insert profiles`, `Service role can access all profiles`. anon has no
  INSERT/UPDATE/DELETE policy, so its write privileges do nothing.
- Because every signed-in user can read every profile, hiding the columns from anon alone
  would not protect the documents. The documents are protected by storage instead: after this fix
  a stored value is a path in a private bucket, and only the owner (or service_role) can create a
  signed URL for it.

### 2.6 Who reads KYC columns (pg_stat_statements joined to pg_roles)

| Role | Profiles calls | Reads KYC columns explicitly | `select *` on profiles |
|---|---|---|---|
| authenticated | 4,132 | 21: `id, id_proof, address_proof, business_proof, kyc_status` by own id (14, `app/(main)/kyc/index.tsx:126`) and `kyc_status, id_proof, …` (7, `loans/index.tsx:260` / `profileLoader.ts:236`) | 1,095 |
| service_role (admin portal) | 581 | none explicitly; gets them through `profiles.*` (81 list, 52 with seller_details, 29 by role) | 165 |
| anon | 28 | 1: `select id_proof where id_proof is not null` (enumeration) | 5 |
| postgres | 678 | none | none |

### 2.7 Real anon queries on profiles (all 12 statements, 28 calls)

| Calls | Query | Assessment |
|---|---|---|
| 8 | `select id limit` | enumeration / health check |
| 5 | `select id, phone_number, role, business_details where id=` | **source not found** in the app, admin console, web-console-erp or website spec |
| 3 | `update fcm_token where phone_number=` | `services/firebase/messaging.ts:104` without a session; RLS already makes it a no-op |
| 2+1 | `select * … count` | enumeration (web-console-erp `E2E_QA_FINDINGS.md` documents such a probe) |
| 1 | `delete where id=` | probe; RLS blocks it |
| 1 | `select id, phone_number, role, latitude, longitude, location_address` | source not found |
| 1 | `select id_proof where not null` | enumeration |
| 1+1 | `update language where id=` (one with `RETURNING *`) | `contexts/LanguageContext.tsx:184/246` without a session; no-op |
| 1 | `select id, phone_number, role, status, created_at, updated_at, business_details, latitude, longitude, seller_details(*) where id=` | source not found |
| 1 | `select * where id= (single)` | `app/(main)/_layout.tsx:112-120` pre-session load |

No anon-executable SECURITY INVOKER function reading profiles has traffic
(`get_nearby_retailers`, `add_retailer_as_customer`, `update_customer_stats`: 0 calls).
The website does not read profiles (its spec reads `seller_details` only, and no anon query matches).

Columns anon keeps in step 04: `id, role, status, business_details, latitude, longitude,
location_address, language, created_at, updated_at` (everything seen above except `phone_number`).
Removed for anon: `phone_number, fcm_token, kyc_document_urls, id_proof, address_proof, business_proof,
shop_image, shop_image_url, profile_image_url, kyc_status, location_verified, location_updated_at,
referred_by, referral_code, referral_source, total_referrals, total_referral_earnings, wallet_balance`.

### 2.8 Real storage traffic (what policies must keep working)

Writes by role since 2026-06-17 (pg_stat_statements on `storage.objects`): authenticated 32 INSERTs
(31 upserts), anon 13 upserts, no authenticated/anon UPDATE, DELETE or list besides 8 anon
`storage.search` calls (6 of them mine). Objects created since reset:

| Bucket | Uploaded by | Count | Refused by the new policies |
|---|---|---|---|
| shop-images | authenticated (`shop_images/{uid}_#`, old builds) | 25 | 0 |
| profiles | authenticated | 4 | 3, all `KYC_doc/…` (intended) |
| building_image | authenticated | 3 | 0 |
| product-images | authenticated | 2 | 0 |
| delivery_partners | anon (delivery app before login) | 13 | 0 |

(Simulated by evaluating the policy expressions against these rows, read-only.)
Private buckets `home_screen_banners` and `ai_transition_video` are shown through signed URLs stored in
`banners` (2) and `ai_transition_video` (1). Signed-URL downloads check the token, not RLS, so they keep working.
Public-URL downloads (`/object/public/…`) do not check RLS either. No repo edge function uses storage.

Mobile app upload paths (repo code), all covered by step 01:
`kyc/index.tsx:185` profiles `KYC_doc/{uid}/{type}/…` (refused from 02 on; the new code uses seller-kyc),
`profile/index.tsx:640-735` profiles `profiles/profile_|cover_{uid}_#.jpg`,
`wholesaler/profile.tsx:484` profiles `seller_{uid}/#.jpg`,
`(auth)/retailer-kyc.tsx:221` shop-images `{uid}/shop_#.jpg` (old builds: `shop_images/{uid}_#.jpg`),
`components/kyc/DocumentUpload.tsx:178` building_image `seller-kyc/shop_photo_#.jpg`,
`stock/index.tsx:651` shared-stock-images `{uid}_#.jpg`,
`services/supabase/supabase.ts:580` product-images `{uid}/…`.

## 3. The fix

### Step 01 (`01_apply.sql`, one transaction, preflight + postcheck)

Storage policies (named `kyc20261127 …`, inert until step 02):

- `seller-kyc`, authenticated: INSERT/SELECT/UPDATE only on `KYC_doc/{auth.uid()}/{id_proof|address_proof|business_proof}/<file>`.
  No DELETE, nothing for anon. SELECT is what lets the owner create a signed URL.
- `product-images, shop-images, building_image, shared-stock-images, profiles, delivery_partners`, authenticated:
  INSERT anywhere in the bucket (old builds use several path layouts), except `profiles/KYC_doc/…`.
  SELECT/UPDATE only where `owner_id = auth.uid()` (needed by upsert, and stops overwriting other people's files).
- `delivery_partners`, anon: INSERT into `id_image/`, `partner_image/`, `vehicle_image/`.
  SELECT only on anon rows created in the last minute. Storage's upload is `INSERT … RETURNING *`,
  which needs a SELECT policy on the new row, but anon must not be able to list the bucket.
- Existing profiles/company-assets policies are kept.

`update_kyc_document(uuid,text,text)`, same signature: the caller must be `p_user_id` (or service_role).
The value must match `^KYC_doc/{p_user_id}/{type}/[A-Za-z0-9._-]+\.(jpe?g|png|webp)$` and exist in `seller-kyc`.
New error codes: `KYC_NOT_OWNER`, `KYC_APP_UPDATE_REQUIRED` (public URL from an old build), `KYC_FILE_NOT_FOUND`,
`KYC_INVALID_TYPE`, `KYC_PROFILE_NOT_FOUND`, `KYC_ERROR`. EXECUTE revoked from PUBLIC and anon.

`seller-kyc` bucket: `file_size_limit` 10 MB, `allowed_mime_types` jpeg/png/webp (the app uploads JPEG).

### Step 02 (`02_enable_storage_rls.sql`)

Enables RLS on `storage.objects`. `./run.sh dry-run 02` shows whether postgres may do it; expect
`42501 must be owner of table objects`. In that case open a Supabase support ticket for project
`xcpznnkpjgyrpbvpnvit` and ask them to run the file (or just
`ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`) **after** step 01 is committed.
Ask them also whether they know when and how it was disabled.

### Move the files (not SQL; do not run without approval)

Run once with the service_role key from a trusted machine (not in the app or the repo):

```js
// node move-kyc.mjs   (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in env)
import { createClient } from '@supabase/supabase-js';
const s = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const names = [];
const walk = async (prefix) => {
  const { data, error } = await s.storage.from('profiles').list(prefix, { limit: 1000 });
  if (error) throw error;
  for (const e of data) {
    if (e.id === null) await walk(`${prefix}/${e.name}`);           // folder
    else if (!e.name.startsWith('.')) names.push(`${prefix}/${e.name}`); // skip placeholder
  }
};
await walk('KYC_doc');
console.log('files to copy:', names.length);                       // expect 11 (+ any uploaded after step 01)
for (const n of names) {
  const { error } = await s.storage.from('profiles').copy(n, n, { destinationBucket: 'seller-kyc' });
  if (error) throw new Error(`copy failed (${error.message})`);
}
console.log('copied', names.length);
```

Copy, do not move, so step 03 can be rolled back. Check with `./run.sh verify`:
`move_kyc_objects_in_seller_kyc` = the number copied.

### Step 03 (`03_rewrite_kyc_links.sql`)

Backs up the 3 old values into `hotfix_20261127.kyc_links_backup` (new schema, not exposed by the API,
no grants to anon/authenticated). Then it sets each column to the object name, e.g. `KYC_doc/<uid>/id_proof/<file>`.
Preflight aborts if any link has no copy in `seller-kyc`. `client_min_messages` is lowered because the
profiles update trigger `handle_profile_update` RAISEs a NOTICE containing the phone number.

### Delete the originals (needs your approval)

After 03 is verified and the app release is out: remove the 12 objects under `profiles/KYC_doc/`
(11 files + placeholder) with `s.storage.from('profiles').remove(names)` (service_role).
Direct SQL deletes are blocked by `storage.protect_delete`. Public URLs may stay in the CDN cache
for up to the object's cache max-age (default 1 hour) after deletion.

### Step 04 (`04_anon_profile_columns.sql`)

`REVOKE SELECT ON profiles FROM anon; GRANT SELECT (id, role, status, business_details, latitude,
longitude, location_address, language, created_at, updated_at) ON profiles TO anon;
REVOKE SELECT ON user_profiles FROM anon;`. The anon RLS policy stays. Apply after the app release
that fixes `_layout.tsx`; `select=*` as anon returns 42501 afterwards.

## 4. What breaks and what keeps working, per client

| Client | After 01 | After 02 (storage RLS on) | After move + 03 | After 04 |
|---|---|---|---|---|
| **Mobile app, current production build** | KYC upload fails: the file still lands in public `profiles` (RLS still off) but the RPC refuses the public URL, so the user sees the generic "upload failed" text. Everything else unchanged. | KYC upload refused by storage (no orphan files any more). All other uploads keep working (0 of the 44 non-KYC uploads since June (31 signed-in, 13 anon) would be refused). Public images unchanged. | The 1 user with documents sees broken KYC thumbnails (value is now a path). `!!id_proof` checks (loans gate `loans/index.tsx:270`, profile completeness `profile/index.tsx:312`) keep working. | Pre-session `_layout` `select('*')` as anon fails (1 call since June); same result as today when no profile is found. anon `fcm_token`/`language` updates log an error instead of silently doing nothing. |
| **Mobile app, new build** (section 5) | KYC works (uploads to seller-kyc, RPC accepts the path). | KYC works; signed URLs work for the owner. | Shows documents through signed URLs. | No anon profile reads. |
| **Older installed builds** (before Aug 2026) | Same as current build. | Shop photos (`shop_images/{uid}_#`), profile photos (`retailer/profile_images/{uid}/`), product images keep working. KYC refused. | Same as current build. | Same as current build. |
| **Public website** (anon) | No change. | No change: reads public URLs and tables; no storage writes. | No change. | No change: it does not read profiles (no matching anon traffic). |
| **Admin portal** (service_role, `dukaaon-admin-console`) | No change (bypasses RLS). | No change. | Its KYC card renders only `kyc_document_urls` (all `{}`), so it never showed retailer documents and still does not. To review documents it needs signed URLs (section 5). Until then admins can open them in the Supabase dashboard, Storage → seller-kyc. | No change. |
| **Delivery app** | No change. | Pre-login anon uploads to `delivery_partners/{id,partner,vehicle}_image/` keep working (anon insert + read-back policies). Authenticated uploads keep working. Any anon list/download of private buckets would break (none seen). | No change. | No change (it reads `delivery_partners`, not profiles). |
| **Edge functions / cron** | No change (service_role/postgres; no repo function uses storage). | No change for service_role. Deployed functions that are not in the repo (`smart-service`, `super-endpoint`, `send-notifications`) are unverified. | No change. | No change. |
| **web-console-erp** | No change. | Its storage calls target buckets `documents` and `backups`, which do not exist (already failing). If it uploads to product-images as a signed-in user, the generic policy allows it. | No change. | No change if it uses authenticated. |
| **Unknown anon caller** of `select id, phone_number, role, business_details` (5 calls) | – | – | – | **Fails with 42501** (needs `phone_number`). |

## 5. Required app code changes (not made; app code was out of scope)

1. `app/(main)/kyc/index.tsx`
   - `uploadDocument` (~line 180-210): upload to `supabase.storage.from('seller-kyc')` with the same
     `filePath` (`KYC_doc/${user.id}/${docType}/${fileName}`). Drop `getPublicUrl`. Pass
     `p_document_url: filePath` to `update_kyc_document`.
   - `fetchKYCDocuments` (~line 120-160) and the preview (`<Image source={{ uri: doc.image }}>`, ~line 328):
     keep the stored path in state. For values that do not start with `http`, get display URLs with
     `supabase.storage.from('seller-kyc').createSignedUrls(paths, 600)`. Values starting with `http`
     (legacy, until step 03) are shown as they are. Do not persist signed URLs in caches.
   - Map the new RPC codes (`KYC_APP_UPDATE_REQUIRED`, `KYC_FILE_NOT_FOUND`, `KYC_NOT_OWNER`) to plain
     messages, translated like the other KYC_TEXTS.
2. `app/(main)/_layout.tsx:104-125`: when there is no session, do not read profiles as anon. Send the
   user to login (with no session the app cannot do anything else anyway), or select only anon-allowed
   columns. Required before step 04.
3. Optional cleanup: `services/firebase/messaging.ts:97-105` and `contexts/LanguageContext.tsx:184,246`
   should skip the profiles update when there is no session.
4. No change needed: `services/auth/profileLoader.ts:236`, `app/(main)/loans/index.tsx:260-270`,
   `app/(main)/profile/index.tsx:312-314` (they only test for a value). `app/(auth)/retailer-kyc.tsx` and
   `components/kyc/DocumentUpload.tsx` upload shop photos to public buckets, which is intended.
   `app/(auth)/seller-kyc.tsx` uploads no identity documents.
5. Admin console (`dukaaon-admin-console/app/users/[id]/page.tsx:593-620`): add a server route that
   calls `createSignedUrl('seller-kyc', path, 300)` with the service role for `id_proof`,
   `address_proof` and `business_proof`, and link to that instead of `kyc_document_urls`.
6. Dead code to know about: `services/credit/KYCService.ts` uses table `kyc_documents` (does not exist);
   `services/supabase/supabase.ts:522` uses bucket `id_verification` (does not exist).

## 6. Order of steps

The DB steps do not depend on the app release. Going first costs only KYC uploads from current builds
until the release (3 KYC uploads since 2026-06-17).

1. Approve this plan. Ask Supabase support now whether they will run step 02 (it can take days).
2. `./run.sh dry-run 01`, then `./run.sh apply 01`.
3. Immediately: `./run.sh dry-run 02`. If postgres is refused, support runs `02_enable_storage_rls.sql`.
   Keep the gap between 01 and 02 short (in the gap, current builds create unlinked KYC files in the public bucket).
4. Smoke tests right after 02 (section 7).
5. Copy the files (section 3), `./run.sh dry-run 03`, `./run.sh apply 03`.
6. Ship the app change (OTA if the installed build has updates enabled, otherwise a store build).
   The new code works before and after every DB step.
7. After you approve it: delete the originals from `profiles/KYC_doc/`.
8. After the `_layout` fix is out (and the unknown anon caller in 2.7 is identified): `./run.sh dry-run 04`, `./run.sh apply 04`.

## 7. Verification

`./run.sh verify` (read-only, one row). Expected after everything:
`s01_new_storage_policies=8, s01_anon_can_call_kyc_rpc=false, s01_kyc_rpc_hardened=true,
s01_seller_kyc_public=false, s02_storage_rls_enabled=true, move_kyc_objects_left_in_public_bucket=0,
s03_public_doc_links=0, s03_paths_without_file=0, s04_anon_table_select=false, s04_anon_id_proof=false,
s04_anon_phone=false, s04_anon_business_details=true, s04_anon_user_profiles=false`.

Baseline on 2026-11-27 (before anything): 0 new policies, anon can call the RPC, RLS off,
12 KYC objects in `profiles`, 0 in `seller-kyc`, 3 public document links, anon has table SELECT.

Smoke tests after 02 (anon key, print only status/counts):
- `POST /storage/v1/object/list/seller-kyc` → `[]`; `…/list/profiles` prefix `KYC_doc/` → `[]`.
- `GET /storage/v1/object/authenticated/seller-kyc/<stock image>` with the anon key → 400/404, not 200.
- Public product/shop images still load on the app and website.
- In the app: seller product image upload, retailer shop photo, profile photo, delivery partner registration
  photos, KYC upload in the new build (and refused in the old build).

Offline checks already done: every file parses with pglast 8.9 (libpg_query), including all
DO/PL/pgSQL bodies. The preflight conditions of 01 and 04 were evaluated read-only against production
and pass. The 3 links map to existing objects in the owner's folder. The RPC path regex was tested
on valid, public-URL, wrong-type, `..` and wrong-user values. The rollback's function body has the
same md5 as the live body (`45e431b0…`). No script has been dry-run on production (that needs your approval).

## 8. Rollback

- `./run.sh rollback 01` (`99_rollback.sql`): drops the 8 policies and restores the original
  `update_kyc_document` body and ACL and the `seller-kyc` settings from the live snapshot. It refuses
  to run while storage RLS is on.
- `./run.sh rollback 02` (`99_rollback_02.sql`): disables storage RLS again. That reopens every bucket,
  so use it only in an emergency, and prefer adding a narrow policy instead. It also needs the owner role.
- `./run.sh rollback 03` (`99_rollback_03.sql`): restores the old URLs from the backup table, only where
  the column still holds the step-03 path. It works only while the originals still exist.
- `./run.sh rollback 04` (`99_rollback_04.sql`): restores anon table-level SELECT on profiles and SELECT
  on user_profiles.

## 9. Open questions for the owner

1. Can Supabase support (or the dashboard) enable RLS on `storage.objects`, and do they know when it was disabled?
2. Is it acceptable that current builds cannot submit KYC from step 01 until the app release?
3. Is OTA enabled in the installed production build? A Nov 2026 note says the working tree had updates `ENABLED=false`.
   The answer decides whether the KYC change reaches users in hours or needs a store release.
4. Which client sends anon `select id, phone_number, role, business_details where id=` (5 calls) and the two
   other unexplained anon profile reads? If it is a real client, step 04 breaks it.
5. Should anon keep `business_details` (owner name, address, GST of every retailer)? Step 04 keeps it
   because the unexplained queries read it.
6. How do admins review retailer KYC today, given that the admin console only shows `kyc_document_urls`?
7. Delivery partner ID images (`delivery_partners/id_image/`, ~33 objects) are in a public bucket, and anon can read
   `delivery_partners.id_image_url` (policy "Allow phone number lookup for login" USING true). After step 02
   they can no longer be listed, but anyone with a URL can still open them. Fixing that needs the delivery
   app's source. Separate hotfix?
8. Approve deleting the 12 originals in `profiles/KYC_doc/` once 03 is verified.
9. Not changed here, but related: every signed-in user can read every profile (policy USING true), anon holds
   `TRUNCATE`/`REFERENCES`/`TRIGGER` on profiles (unreachable through PostgREST), and while RLS is off anyone can
   delete or overwrite any file in any bucket (another reason to do step 02 soon).
