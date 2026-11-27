# Ryqen conventions

## Testing

- Suite: `npm test` (Node's test runner with `--experimental-strip-types` and `tests/typescript-loader.mjs`).
  Register a new test file by importing it in `tests/run.mjs`.
- Type check: `npx tsc --noEmit`. Whitespace: `git diff --check`.
- Local Supabase integration tests are skipped unless `RYQEN_RUN_LOCAL_SUPABASE_INTEGRATION=1`; say so
  rather than treating them as passing.
- There is no React Native test renderer, jest or testing-library in the project. Cover screen
  behaviour by extracting a pure state/reducer module that the component drives
  (`src/hooks/todayErrorState.ts`, `src/hooks/waterTrackerState.ts`) and testing it in Node; state
  that rendering/animation is not mounted in tests.

## Water tracking

- `water_logs.logged_at` is nullable. Rows without a timestamp still count toward the day's total, are
  never displayed with an invented time, and are only chosen for undo when no row that day is timed.
- Writes are confirmed by the rows PostgREST echoes back (`insert/delete().select('id')`). A zero-row
  delete is reported as a notice, never as success: RLS filters foreign rows silently.
- Messages state only what the database reported. A zero-row undo says no entry was removed (the row
  may be gone already or invisible to this account), and claims a refreshed total only when the
  re-read actually succeeded.
- There is no idempotency key or unique constraint on `water_logs`, so a lost response leaves a write
  ambiguous; report it as unconfirmed and show the re-read total, never retry automatically.
- A missing profile row means the default goal; a failed profile query keeps the last loaded goal.
- `hydrationGoalMl` accepts only the explicit activity levels in a `switch` (never `x in obj`, which
  matches `toString`/`constructor`), and falls back to the default goal unless the computed goal is
  finite and greater than zero.

## Web build and the workspace preview

- Production web build: `npx expo export --platform web --output-dir dist` (`dist/` is gitignored).
  It must be rebuilt after source changes; the preview serves the built files, not the dev server.
- The web client talks to Supabase at its own origin, so whatever serves `dist/` must also forward
  `/auth/v1`, `/rest/v1`, `/storage/v1`, `/realtime/v1` to the API. The workspace's managed static
  preview does not proxy, so it cannot sign in: the preview runs from a small static + proxy server
  on port 3000 (job `preview-prod`, script in `/tmp/preview-prod.mjs`). Pointing
  `EXPO_PUBLIC_SUPABASE_URL` at a hosted project removes the need for that proxy.
- Installable web app: `public/manifest.json`, `public/icons/*`, `public/sw.js`. The shell `<link>` and
  `<meta>` tags are injected at runtime by `src/lib/webAppShell.ts` — do not add `public/index.html`,
  because the managed preview treats `public/` as a static root and would serve the template with no
  bundle (blank page). The service worker registers only in production builds and never intercepts
  backend paths.
- `Alert.alert` is a no-op in the web build. Use `showAlert` from `src/lib/alerts.ts` (native Alert,
  in-app modal on web) and keep `AppDialogHost` mounted in `App.tsx`.

## Migrations and a fresh database

- `npx supabase db push --db-url <url> --include-all` is the bootstrap path for an empty Supabase
  project. It connects as `postgres` and wraps each migration in one transaction: a failing migration
  leaves no objects and records no history row (measured on the first migration).
- `postgres` is not a superuser on Supabase projects but is a member of `supabase_privileged_role`,
  which can create event triggers in the Supabase image. Do not skip
  `CREATE EVENT TRIGGER "ensure_rls"` in `20260912114530_remote_schema.sql` on a superuser argument;
  a fresh project has no such trigger and the push creates it owned by `postgres`.
- The failure mode to pre-check is existence, not privilege: if `ensure_rls` already exists the push
  aborts with SQLSTATE 42710. Check `pg_event_trigger` before bootstrapping and resolve the duplicate
  rather than editing the applied migration.
- All 15 public tables enable RLS explicitly in the migrations, so the `ensure_rls` trigger is
  defence-in-depth for tables created later, not a requirement of the current schema (verified by
  applying the chain without it).
- The drift check compares local files with `SUPABASE_DB_URL` (Nelvyn). While staging runs a newer
  migration set than Nelvyn, `npm run supabase:migration-drift` exits 1 with "Remote missing local
  migrations"; run it with `SUPABASE_DB_URL="$STAGING_SUPABASE_DB_URL"` for the newer target.
- Hosted direct database hosts are IPv6-only from this workspace; the drift script falls back to the
  pooler, and `supabase db push` needs the pooler URL passed explicitly
  (`postgres.<ref>@aws-0-<region>.pooler.supabase.com:5432`).

## Guards (added after a mistake repeated)
- Before calling UI work done, render it in the browser at 390px and 1280px and check overflow, clipped text, overlap and contrast.
- Fix overflow, clipped text, overlap and low contrast that the browser check reports before calling UI work done.
- Before finishing, stop the servers and background commands you started; long-lived work goes in a job or the preview.
- Report a test, build or fix as passing only after running it in the same task; quote the command and its result, and write "Not verified:" otherwise.
