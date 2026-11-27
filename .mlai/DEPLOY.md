# Deploying the web app

## Shape

The web app is a static Expo export. `vercel.json` (untracked) sets `framework: null`, builds with
`npx expo export --platform web --clear --output-dir dist`, and publishes `dist/`
(`dist/` is gitignored; the host builds from source). `public/` is copied into the export,
which is where `manifest.json`, `icons/` and `sw.js` come from.

## Projects

| Site | Vercel project | Supabase |
| --- | --- | --- |
| `ryqen.vercel.app` (production) | `ryqen` `prj_lidRZxk16uOSMvXLHf4MmKHy2WKg` | Nelvyn `gmguriqsrcedahhqnyrd` |
| `ryqen-staging.vercel.app` | `ryqen-staging` `prj_rZaU5B39N1PfbsfqZqFqkxnYZrT6` | staging `ipipwolopfqrhnefnvko` |

Both projects track `main`, so a push would deploy both — but that path does not work (see below).
Ship to staging first, promote to `ryqen` only after the user signs off.

Each project holds `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` for the
targets `production,preview`. Changing them requires a **new build**: Metro inlines
`EXPO_PUBLIC_*` at transform time, so an existing deployment keeps the old project ref.
Read the ref back from the deployed bundle
(`curl -s <site>/ | grep -o '/_expo/static/js/web/.*\.js'` then grep the JS for the ref),
not from the encrypted env entry, which the API returns as ciphertext.

## Deploying staging (works today)

Git-triggered builds fail: `react-dom` and `react-native-web` are in the working tree only, so a
build of the committed tree stops with "you're trying to use web support but don't have the required
dependencies". Deploy the locally built output instead:

1. Build with the staging env inlined:
   `EXPO_PUBLIC_SUPABASE_URL="$STAGING_SUPABASE_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$STAGING_SUPABASE_ANON_KEY" npx expo export --platform web --clear --output-dir dist`
2. Confirm the bundle holds the staging ref and no `gmguriqsrcedahhqnyrd`.
3. Upload `dist/` as a static deployment to the staging project
   (`POST /v13/deployments` with `project`, `target: production`, base64 `files`, and
   `projectSettings` with empty `buildCommand`/`outputDirectory` so no build runs). Assign
   with `target: production` aliases `ryqen-staging.vercel.app` automatically.
4. Re-verify the domain serves the new bundle hash, and that the deployed JS is byte-identical to
   the local `dist` file via SHA-256.

The workspace preview on port 3000 serves whatever is in `dist/`, so step 1 also makes the
preview show the staged build. The headless browser tool cannot reach external hosts: verify
hosted sites with `curl` and API calls, not with `mcp__mlai__browser`.

## Google sign-in

The login screen shows "Continue with Google" only on web; native builds hide it because
`expo-web-browser` is not a dependency.

- The provider must be enabled **per Supabase project**. Staging
  (`ipipwolopfqrhnefnvko`) has it on; Nelvyn has `external.google: false`, so promoting the
  button before enabling it there only produces the app's "not switched on" notice.
  Check with `curl -s "$SUPABASE_URL/auth/v1/settings" -H "apikey: [redacted]
- GoTrue silently replaces a `redirect_to` that is not in the project's Redirect URLs with the
  project **Site URL**. A Site URL still set to `http://localhost:3000` completes the Google
  consent and then lands on `ERR_CONNECTION_REFUSED`. Set Site URL and add the site origin under
  Redirect URLs (Dashboard → Authentication → URL Configuration) for each project.
- `/auth/v1/settings` and `/auth/v1/authorize` cannot prove the allow-list is right — both answer
  the same 302 either way. Only a real sign-in on the deployed origin confirms it.

## Migrations

`supabase/migrations` holds 17 files; staging has 20. The three focus-session migrations
(`20261008120000`, `20261008130000`, `20261008140000`) were applied from the reviewed ZIP and are
still absent from the repo, so `npm run supabase:migration-drift` compares 17 against staging's 20.
Add them to the repo before anyone reboots staging from the migration history.

`20261126120000_ryqen_account_status` and `20261126130000_ryqen_account_status_revoke` are in the
repo but not on Nelvyn, so drift stays red until they are applied there. They create the
account-lookup RPC and drop it again, so the net schema effect is nil.

## Required build-time env

- `EXPO_PUBLIC_SUPABASE_URL` — the public Supabase project URL.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — that project's anon or publishable key.

On web `src/lib/supabase.ts` uses the explicit URL when it is set, otherwise the page's own
origin. A deployed site has no proxy, so it must set `EXPO_PUBLIC_SUPABASE_URL` explicitly.

## Pitfalls measured in practice

- `--clear` is required when the `EXPO_PUBLIC_*` values change. Metro reuses the cached
  transform, so a new value is not inlined into the bundle and the site silently posts to
  the wrong host.
- Vercel refuses to publish files under `node_modules`. Expo emits package assets at
  `dist/assets/node_modules/…`, so a direct upload 404s every icon font; copy that tree to
  `dist/assets/vendor/` and rewrite the references in the built JS before uploading.
- Supabase (local kong and hosted) answers preflight with `access-control-allow-origin: *`,
  so the deployed origin can call the project directly; no rewrite proxy is needed.
- `npx supabase db push --db-url` needs the **pooler** on hosted projects: `db.<ref>.supabase.co`
  resolves IPv6-only and the CLI fails with `ECONNREFUSED`. Use
  `postgres://postgres.<ref>:<pw>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  (session mode, port 5432). Never write that URL to a file that outlives the command.
- A fresh hosted project has no `ensure_rls` event trigger, so the first migration can create
  it owned by `postgres`; a project that already has it aborts with SQLSTATE 42710.
- Users inserted into `auth.users` with SQL log in only if the token columns are empty
  strings, not NULL: `confirmation_token`, `recovery_token`, `email_change`,
  `email_change_token_new`, `email_change_token_current`, `phone_change`,
  `phone_change_token`. With NULLs GoTrue answers `500 unexpected_failure`
  ("Database error querying schema") while an unknown email still returns
  `400 invalid_credentials`.
- Hosted signups with the built-in SMTP are rate limited (`429 email rate limit exceeded`)
  and the address domain must be mailable; `example.com` is rejected as
  `email_address_invalid`. Staging test accounts are provisioned with SQL and then signed in
  through `/auth/v1/token?grant_type=password`. Staging has `mailer_autoconfirm: false`, so
  self-signup there needs the dashboard toggle before it is usable.
- A client must have `characters`, `hunter_profile` and `hunter_abilities` rows before the
  Today lifecycle runs: `ryqen_record_focus_session` answers `Character not found` otherwise.
  The app creates them on first load; an account provisioned by SQL needs the same upserts.
- `ryqen_reconcile_today_plan` needs an existing `daily_plans` row and `p_items` with
  `position` in 1..3; `position: 0` is rejected as an invalid snapshot.

## What a deploy needs that the repo cannot hold

A Vercel account token (`VERCEL_TOKEN` in Vault, or the Vercel connection) and the target
project's URL + anon key. Prefer the user's own hosted project so the site shows real data.
