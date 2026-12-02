import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import test from 'node:test'

const runLocalIntegration = process.env.RYQEN_RUN_LOCAL_SUPABASE_INTEGRATION === '1'
const databaseContainer = process.env.RYQEN_LOCAL_SUPABASE_DB_CONTAINER ?? 'supabase_db_Ryqen'

function runSql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', databaseContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' },
  )
}

function startSql(sql, readyMarker = null) {
  let resolveReady
  let rejectReady
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  const child = spawn('docker', [
    'exec', '-i', databaseContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
  ])
  let output = ''
  let readySeen = false
  child.stdout.on('data', (chunk) => {
    output += chunk.toString()
    if (readyMarker && !readySeen && output.includes(readyMarker)) {
      readySeen = true
      resolveReady()
    }
  })
  child.stderr.on('data', (chunk) => {
    output += chunk.toString()
  })
  const completed = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (readyMarker && !readySeen) rejectReady(new Error(`SQL process exited before ${readyMarker}: ${output}`))
      if (code === 0) resolve(output)
      else reject(new Error(`SQL process exited with ${code}: ${output}`))
    })
  })
  child.stdin.end(sql)
  return { ready, completed }
}

function runSqlAsync(sql) {
  return startSql(sql).completed
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function waitForDatabaseMarker(sql, marker, timeoutMilliseconds = 10000) {
  const deadline = Date.now() + timeoutMilliseconds
  while (Date.now() < deadline) {
    if (runSql(sql).includes(marker)) return
    await wait(25)
  }
  throw new Error(`Timed out waiting for database marker: ${marker}`)
}

async function waitForDatabase(timeoutMilliseconds = 120000) {
  const deadline = Date.now() + timeoutMilliseconds
  let lastError = null
  while (Date.now() < deadline) {
    try {
      execFileSync('docker', ['exec', databaseContainer, 'pg_isready', '-U', 'postgres', '-q'], { stdio: 'ignore' })
      return
    } catch (error) {
      lastError = error
      await wait(500)
    }
  }
  throw new Error(`Local Supabase database did not become ready: ${lastError?.message ?? 'timeout'}`)
}

if (runLocalIntegration) await waitForDatabase()

test('local Supabase lifecycle hardening enforces client boundaries and preserves RPC workflows', { skip: !runLocalIntegration }, () => {
  const userA = '10000000-0000-0000-0000-000000000001'
  const userB = '10000000-0000-0000-0000-000000000002'
  const planA = '20000000-0000-0000-0000-000000000001'
  const planB = '20000000-0000-0000-0000-000000000002'
  const historicalPlan = '20000000-0000-0000-0000-000000000003'
  const actionA = '30000000-0000-0000-0000-000000000001'
  const actionB = '30000000-0000-0000-0000-000000000002'
  const actionDefer = '30000000-0000-0000-0000-000000000003'
  const actionSkip = '30000000-0000-0000-0000-000000000004'
  const actionReconsider = '30000000-0000-0000-0000-000000000005'
  const actionReplace = '30000000-0000-0000-0000-000000000006'
  const overnightAction = '30000000-0000-0000-0000-000000000007'
  const blockedTaskAction = '30000000-0000-0000-0000-000000000008'
  const pausedProjectAction = '30000000-0000-0000-0000-000000000009'
  const pausedGoalAction = '30000000-0000-0000-0000-000000000010'
  const actionPause = '30000000-0000-0000-0000-000000000011'
  const actionNoTarget = '30000000-0000-0000-0000-000000000012'
  const actionCancelPending = '30000000-0000-0000-0000-000000000013'
  const actionCancelActive = '30000000-0000-0000-0000-000000000014'
  const actionCancelledExpired = '30000000-0000-0000-0000-000000000015'
  const actionCancelledB = '30000000-0000-0000-0000-000000000016'
  const blockedTask = '60000000-0000-0000-0000-000000000001'
  const pausedProject = '60000000-0000-0000-0000-000000000002'
  const pausedGoal = '60000000-0000-0000-0000-000000000003'
  const itemA = '40000000-0000-0000-0000-000000000001'
  const itemB = '40000000-0000-0000-0000-000000000002'
  const itemDefer = '40000000-0000-0000-0000-000000000003'
  const itemSkip = '40000000-0000-0000-0000-000000000004'
  const itemReconsider = '40000000-0000-0000-0000-000000000005'
  const itemReplace = '40000000-0000-0000-0000-000000000006'
  const overnightItem = '40000000-0000-0000-0000-000000000007'
  const itemPause = '40000000-0000-0000-0000-000000000008'
  const itemNoTarget = '40000000-0000-0000-0000-000000000009'
  const itemCancelPending = '40000000-0000-0000-0000-000000000010'
  const itemCancelActive = '40000000-0000-0000-0000-000000000011'
  const otherActivity = '50000000-0000-0000-0000-000000000001'

  const output = runSql(`
BEGIN;

INSERT INTO auth.users (id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES
  ('${userA}', 'authenticated', 'authenticated', 'lifecycle-a@example.test', 'not-used', '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('${userB}', 'authenticated', 'authenticated', 'lifecycle-b@example.test', 'not-used', '{}'::jsonb, '{}'::jsonb, now(), now());

INSERT INTO public.daily_plans (id, user_id, plan_date, status, context_snapshot, generated_at)
VALUES
  ('${planA}', '${userA}', current_date, 'active', '{}'::jsonb, now()),
  ('${planB}', '${userB}', current_date, 'active', '{}'::jsonb, now()),
  ('${historicalPlan}', '${userA}', current_date - 1, 'active', '{}'::jsonb, now());

INSERT INTO public.goals (id, user_id, title, status, importance)
VALUES ('${pausedGoal}', '${userA}', 'Paused goal', 'paused', 3);
INSERT INTO public.projects (id, user_id, title, status, importance)
VALUES ('${pausedProject}', '${userA}', 'Paused project', 'paused', 3);
INSERT INTO public.tasks (id, user_id, title, status, importance, urgency)
VALUES ('${blockedTask}', '${userA}', 'Blocked task', 'blocked', 3, 3);

INSERT INTO public.actions (id, user_id, title, status, importance, estimated_minutes)
VALUES
  ('${actionA}', '${userA}', 'Start and complete', 'pending', 3, 15),
  ('${actionB}', '${userB}', 'Other user action', 'pending', 3, 15),
  ('${actionDefer}', '${userA}', 'Defer', 'pending', 3, 15),
  ('${actionSkip}', '${userA}', 'Skip', 'pending', 3, 15),
  ('${actionReconsider}', '${userA}', 'Reconsider', 'deferred', 3, 15),
  ('${actionReplace}', '${userA}', 'Replacement candidate', 'pending', 3, 15),
  ('${overnightAction}', '${userA}', 'Overnight work', 'in_progress', 3, 15),
  ('${blockedTaskAction}', '${userA}', 'Blocked parent', 'pending', 3, 15),
  ('${pausedProjectAction}', '${userA}', 'Paused project parent', 'pending', 3, 15),
  ('${pausedGoalAction}', '${userA}', 'Paused goal parent', 'pending', 3, 15),
  ('${actionPause}', '${userA}', 'Pause and resume', 'pending', 3, 15),
  ('${actionNoTarget}', '${userA}', 'No timing target', 'pending', 3, 15),
  ('${actionCancelPending}', '${userA}', 'Cancel pending', 'pending', 3, 15),
  ('${actionCancelActive}', '${userA}', 'Cancel active', 'in_progress', 3, 15),
  ('${actionCancelledExpired}', '${userA}', 'Expired cancellation', 'cancelled', 3, 15),
  ('${actionCancelledB}', '${userB}', 'Other user cancellation', 'cancelled', 3, 15);

UPDATE public.actions
SET started_at = now() - interval '120 seconds'
WHERE id = '${actionCancelActive}';
UPDATE public.actions
SET cancelled_at = now() - interval '31 days'
WHERE id = '${actionCancelledExpired}';
UPDATE public.actions
SET cancelled_at = now()
WHERE id = '${actionCancelledB}';

DO $$
BEGIN
  BEGIN
    INSERT INTO public.actions (user_id, title, status, importance, estimated_minutes, due_time)
    VALUES ('${userA}', 'Invalid database time-only deadline', 'pending', 3, 15, '09:00'::time);
    RAISE EXCEPTION 'database accepted a due time without a due date';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$$;

UPDATE public.actions SET task_id = '${blockedTask}' WHERE id = '${blockedTaskAction}';
UPDATE public.actions SET project_id = '${pausedProject}' WHERE id = '${pausedProjectAction}';
UPDATE public.actions SET goal_id = '${pausedGoal}' WHERE id = '${pausedGoalAction}';

INSERT INTO public.plan_items (id, daily_plan_id, action_id, position, priority_score, rationale, estimated_minutes, status)
VALUES
  ('${itemA}', '${planA}', '${actionA}', 1, 1, 'Lifecycle', 15, 'pending'),
  ('${itemB}', '${planB}', '${actionB}', 1, 1, 'Other user', 15, 'pending'),
  ('${itemDefer}', '${planA}', '${actionDefer}', 2, 1, 'Lifecycle', 15, 'pending'),
  ('${itemSkip}', '${planA}', '${actionSkip}', 3, 1, 'Lifecycle', 15, 'pending'),
  ('${itemReconsider}', '${planA}', '${actionReconsider}', 4, 1, 'Lifecycle', 15, 'deferred'),
  ('${itemReplace}', '${planA}', '${actionReplace}', 5, 1, 'Old recommendation', 15, 'pending'),
  ('${itemPause}', '${planA}', '${actionPause}', 6, 1, 'Pause lifecycle', 15, 'pending'),
  ('${itemNoTarget}', '${planA}', '${actionNoTarget}', 7, 1, 'No timing target', NULL, 'pending'),
  ('${itemCancelPending}', '${planA}', '${actionCancelPending}', 8, 1, 'Cancel lifecycle', 15, 'pending'),
  ('${itemCancelActive}', '${planA}', '${actionCancelActive}', 9, 1, 'Cancel lifecycle', 15, 'in_progress'),
  ('${overnightItem}', '${historicalPlan}', '${overnightAction}', 1, 1, 'Historical lifecycle anchor', 15, 'in_progress');

INSERT INTO public.activities (id, user_id, action_id, type)
VALUES ('${otherActivity}', '${userB}', '${actionB}', 'action_started');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userA}', true);
DO $$
BEGIN
  IF (public.ryqen_today_backend_contract() ->> 'contract_version')::integer IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'Today backend contract returned an unexpected version';
  END IF;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.actions WHERE id = '${actionB}') THEN
    RAISE EXCEPTION 'cross-user Action SELECT leaked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.plan_items WHERE id = '${itemB}') THEN
    RAISE EXCEPTION 'cross-user Plan Item SELECT leaked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.activities WHERE id = '${otherActivity}') THEN
    RAISE EXCEPTION 'cross-user Activity SELECT leaked';
  END IF;
  BEGIN
    INSERT INTO public.actions (user_id, title, status, importance, estimated_minutes)
    VALUES ('${userA}', 'Bypass', 'pending', 3, 15);
    RAISE EXCEPTION 'direct Action INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.actions SET status = 'completed' WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action status UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.actions SET started_at = now() WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action started_at UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.actions SET accumulated_active_seconds = 1 WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action accumulated timing UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.actions SET cancelled_at = now() WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action cancellation timestamp UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.actions SET user_id = '${userB}' WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action user_id UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.actions WHERE id = '${actionA}';
    RAISE EXCEPTION 'direct Action DELETE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.plan_items (daily_plan_id, action_id, position, priority_score, estimated_minutes, status)
    VALUES ('${planA}', '${actionA}', 6, 1, 15, 'completed');
    RAISE EXCEPTION 'direct Plan Item INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.plan_items SET status = 'completed' WHERE id = '${itemA}';
    RAISE EXCEPTION 'direct Plan Item UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.plan_items WHERE id = '${itemA}';
    RAISE EXCEPTION 'direct Plan Item DELETE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.activities (user_id, type) VALUES ('${userA}', 'action_started');
    RAISE EXCEPTION 'direct Activity INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.activities SET metadata = '{"forged": true}'::jsonb WHERE id = '${otherActivity}';
    RAISE EXCEPTION 'direct Activity UPDATE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.activities WHERE id = '${otherActivity}';
    RAISE EXCEPTION 'direct Activity DELETE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.daily_plans WHERE id = '${planA}';
    RAISE EXCEPTION 'direct Daily Plan DELETE unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

UPDATE public.actions SET title = 'Ordinary edit remains allowed' WHERE id = '${actionA}';
UPDATE public.actions SET due_date = current_date + 1, due_time = '10:00'::time WHERE id = '${actionA}';
DO $$
BEGIN
  BEGIN
    PERFORM public.ryqen_start_today_action('${planB}', '${actionB}');
    RAISE EXCEPTION 'cross-user lifecycle RPC unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_pause_today_action('${planB}', '${actionB}');
    RAISE EXCEPTION 'cross-user Pause RPC unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_resume_today_action('${planB}', '${actionB}');
    RAISE EXCEPTION 'cross-user Resume RPC unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_capture_action(' ', 3::smallint, NULL::timestamptz, 30);
    RAISE EXCEPTION 'invalid capture title unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A title is required to capture work' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_capture_action('Invalid effort', 3::smallint, NULL::timestamptz, 0);
    RAISE EXCEPTION 'invalid capture effort unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Estimated duration must be between 1 and 480 minutes' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_capture_action('Time without date', 3::smallint, NULL::date, '09:00'::time, 30);
    RAISE EXCEPTION 'time without date unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A due time requires a due date' THEN RAISE; END IF;
  END;
END;
$$;
SELECT public.ryqen_capture_action('Date-only capture', 3::smallint, current_date + 2, NULL::time, 30);
SELECT public.ryqen_capture_action('Timed capture', 3::smallint, current_date + 3, '14:30'::time, 30);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.actions
    WHERE user_id = '${userA}' AND title = 'Date-only capture'
      AND due_date = current_date + 2 AND due_time IS NULL AND due_at IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.actions
    WHERE user_id = '${userA}' AND title = 'Timed capture'
      AND due_date = current_date + 3 AND due_time = '14:30'::time AND due_at IS NULL
  ) THEN
    RAISE EXCEPTION 'date-first capture did not persist authoritative temporal fields';
  END IF;
END;
$$;
SELECT public.ryqen_start_today_action('${planA}', '${actionA}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 'in_progress'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemA}') IS DISTINCT FROM 'in_progress'
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionA}') <> 2 THEN
    RAISE EXCEPTION 'Start RPC did not atomically create the expected lifecycle state';
  END IF;
  BEGIN
    PERFORM public.ryqen_start_today_action('${planA}', '${actionA}');
    RAISE EXCEPTION 'invalid repeat Start unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Start requires a pending action and pending plan item' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.activities WHERE action_id = '${actionA}') <> 2 THEN
    RAISE EXCEPTION 'failed Start created duplicate activity';
  END IF;
END;
$$;
RESET ROLE;
UPDATE public.actions SET started_at = now() - interval '120 seconds' WHERE id = '${actionA}';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userA}', true);
SELECT public.ryqen_pause_today_action('${planA}', '${actionA}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 'paused'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemA}') IS DISTINCT FROM 'paused'
    OR (SELECT accumulated_active_seconds FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 120
    OR (SELECT started_at FROM public.actions WHERE id = '${actionA}') IS NOT NULL
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionA}' AND type = 'action_paused') <> 1 THEN
    RAISE EXCEPTION 'Pause RPC did not atomically create the expected lifecycle state';
  END IF;
  BEGIN
    PERFORM public.ryqen_pause_today_action('${planA}', '${actionA}');
    RAISE EXCEPTION 'invalid repeat Pause unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Pause requires an in-progress action and plan item' THEN RAISE; END IF;
  END;
  IF (SELECT accumulated_active_seconds FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 120 THEN
    RAISE EXCEPTION 'repeat Pause double-counted active time';
  END IF;
END;
$$;
SELECT public.ryqen_resume_today_action('${planA}', '${actionA}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 'in_progress'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemA}') IS DISTINCT FROM 'in_progress'
    OR (SELECT started_at FROM public.actions WHERE id = '${actionA}') IS NULL
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionA}' AND type = 'action_resumed') <> 1 THEN
    RAISE EXCEPTION 'Resume RPC did not atomically create the expected lifecycle state';
  END IF;
  BEGIN
    PERFORM public.ryqen_resume_today_action('${planA}', '${actionA}');
    RAISE EXCEPTION 'invalid repeat Resume unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Resume requires a paused action and plan item' THEN RAISE; END IF;
  END;
END;
$$;
RESET ROLE;
UPDATE public.actions SET started_at = now() - interval '60 seconds' WHERE id = '${actionA}';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userA}', true);
SELECT public.ryqen_complete_today_action('${planA}', '${actionA}');
DO $$
BEGIN
  IF (SELECT accumulated_active_seconds FROM public.actions WHERE id = '${actionA}') IS DISTINCT FROM 180
    OR (SELECT started_at FROM public.actions WHERE id = '${actionA}') IS NOT NULL
    OR (SELECT metadata FROM public.activities WHERE action_id = '${actionA}' AND type = 'action_completed')
      IS DISTINCT FROM jsonb_build_object('plan_item_id', '${itemA}'::uuid, 'target_minutes', 15, 'active_seconds', 180, 'delta_seconds', -720) THEN
    RAISE EXCEPTION 'Complete did not persist authoritative timing metadata';
  END IF;
END;
$$;
SELECT public.ryqen_start_today_action('${planA}', '${actionNoTarget}');
RESET ROLE;
UPDATE public.actions SET started_at = now() - interval '120 seconds' WHERE id = '${actionNoTarget}';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userA}', true);
SELECT public.ryqen_complete_today_action('${planA}', '${actionNoTarget}');
DO $$
DECLARE
  v_metadata jsonb;
BEGIN
  SELECT metadata INTO STRICT v_metadata
  FROM public.activities
  WHERE action_id = '${actionNoTarget}' AND type = 'action_completed';

  IF v_metadata IS DISTINCT FROM jsonb_build_object('plan_item_id', '${itemNoTarget}'::uuid, 'active_seconds', 120)
    OR v_metadata ? 'target_minutes'
    OR v_metadata ? 'delta_seconds' THEN
    RAISE EXCEPTION 'Complete fabricated timing target metadata';
  END IF;
END;
$$;
SELECT public.ryqen_defer_today_action('${planA}', '${actionDefer}');
SELECT public.ryqen_start_today_action('${planA}', '${actionPause}');
SELECT public.ryqen_pause_today_action('${planA}', '${actionPause}');
SELECT public.ryqen_cancel_action('${actionCancelPending}', '${planA}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionCancelPending}') IS DISTINCT FROM 'cancelled'
    OR (SELECT cancelled_at FROM public.actions WHERE id = '${actionCancelPending}') IS NULL
    OR (SELECT status FROM public.plan_items WHERE id = '${itemCancelPending}') IS DISTINCT FROM 'cancelled'
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionCancelPending}' AND type = 'action_cancelled') <> 1 THEN
    RAISE EXCEPTION 'Cancel RPC did not atomically cancel pending work';
  END IF;
  BEGIN
    PERFORM public.ryqen_cancel_action('${actionCancelPending}', '${planA}');
    RAISE EXCEPTION 'repeat Cancel unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Cancel requires a pending, in-progress, paused, or deferred action' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.activities WHERE action_id = '${actionCancelPending}' AND type = 'action_cancelled') <> 1 THEN
    RAISE EXCEPTION 'repeat Cancel created duplicate activity';
  END IF;
END;
$$;
SELECT public.ryqen_restore_cancelled_action('${actionCancelPending}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionCancelPending}') IS DISTINCT FROM 'pending'
    OR (SELECT cancelled_at FROM public.actions WHERE id = '${actionCancelPending}') IS NOT NULL
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionCancelPending}' AND type = 'action_restored') <> 1 THEN
    RAISE EXCEPTION 'Restore did not preserve the Action';
  END IF;
  BEGIN
    PERFORM public.ryqen_restore_cancelled_action('${actionCancelledExpired}');
    RAISE EXCEPTION 'expired cancelled Action was restored' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Cancelled action restore window has expired' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_cancel_action('${actionB}', '${planB}');
    RAISE EXCEPTION 'cross-user Cancel unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_restore_cancelled_action('${actionCancelledB}');
    RAISE EXCEPTION 'cross-user Restore unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
END;
$$;
SELECT public.ryqen_cancel_action('${actionCancelActive}', '${planA}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${actionCancelActive}') IS DISTINCT FROM 'cancelled'
    OR (SELECT started_at FROM public.actions WHERE id = '${actionCancelActive}') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.actions WHERE id = '${actionCancelActive}' AND accumulated_active_seconds >= 60)
    OR (SELECT status FROM public.plan_items WHERE id = '${itemCancelActive}') IS DISTINCT FROM 'cancelled'
    OR (SELECT count(*) FROM public.activities WHERE action_id = '${actionCancelActive}' AND type = 'action_cancelled') <> 1 THEN
    RAISE EXCEPTION 'Cancel did not flush active time atomically';
  END IF;
END;
$$;
DO $$
BEGIN
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${actionA}', 'position', 1, 'priority_score', 1, 'rationale', 'Invalid', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'completed Action reconciliation unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Planner action is not eligible for a pending plan item' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${actionDefer}', 'position', 1, 'priority_score', 1, 'rationale', 'Invalid', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'deferred Action reconciliation unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Planner action is not eligible for a pending plan item' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${actionB}', 'position', 1, 'priority_score', 1, 'rationale', 'Cross user', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'cross-user Action reconciliation unexpectedly succeeded';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${blockedTaskAction}', 'position', 1, 'priority_score', 1, 'rationale', 'Invalid', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'blocked Task reconciliation unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Planner action is not eligible for a pending plan item' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${pausedProjectAction}', 'position', 1, 'priority_score', 1, 'rationale', 'Invalid', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'paused Project reconciliation unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Planner action is not eligible for a pending plan item' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.ryqen_reconcile_today_plan(
      '${planA}', current_date,
      jsonb_build_array(jsonb_build_object('action_id', '${pausedGoalAction}', 'position', 1, 'priority_score', 1, 'rationale', 'Invalid', 'estimated_minutes', 15))
    );
    RAISE EXCEPTION 'paused Goal reconciliation unexpectedly succeeded' USING ERRCODE = 'P0004';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Planner action is not eligible for a pending plan item' THEN RAISE; END IF;
  END;
  IF EXISTS (
    SELECT 1 FROM public.plan_items
    WHERE daily_plan_id = '${planA}'
      AND action_id IN ('${blockedTaskAction}', '${pausedProjectAction}', '${pausedGoalAction}')
  ) THEN
    RAISE EXCEPTION 'ineligible parent Action created a Plan Item';
  END IF;
END;
$$;
SELECT public.ryqen_skip_today_plan_item('${planA}', '${actionSkip}');
SELECT public.ryqen_reconsider_today_action('${planA}', '${actionReconsider}');
SELECT public.ryqen_capture_action('  Captured safely  ', 4::smallint, NULL::timestamptz, 30);
SELECT public.ryqen_reconcile_today_plan(
  '${planA}',
  current_date,
  jsonb_build_array(jsonb_build_object(
    'action_id', '${actionReconsider}',
    'position', 1,
    'priority_score', 9,
    'rationale', 'Planner snapshot',
    'estimated_minutes', 15,
    'status', 'completed'
  ))
);
DO $$
BEGIN
  IF (SELECT status FROM public.plan_items WHERE id = '${itemReconsider}') IS DISTINCT FROM 'pending'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemReplace}') IS DISTINCT FROM 'replaced'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemA}') IS DISTINCT FROM 'completed'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemSkip}') IS DISTINCT FROM 'skipped'
    OR (SELECT status FROM public.actions WHERE id = '${actionSkip}') IS DISTINCT FROM 'pending'
    OR (SELECT status FROM public.actions WHERE id = '${actionPause}') IS DISTINCT FROM 'paused'
    OR (SELECT status FROM public.plan_items WHERE id = '${itemPause}') IS DISTINCT FROM 'paused'
    OR (SELECT count(*) FROM public.actions WHERE title = 'Captured safely' AND user_id = '${userA}' AND status = 'pending') <> 1 THEN
    RAISE EXCEPTION 'RPC lifecycle or planner reconciliation invariant failed';
  END IF;
END;
$$;
SELECT public.ryqen_reconcile_today_plan(
  '${planA}',
  current_date,
  jsonb_build_array(
    jsonb_build_object(
      'action_id', '${actionReconsider}',
      'position', 1,
      'priority_score', 9,
      'rationale', 'Planner snapshot',
      'estimated_minutes', 15
    ),
    jsonb_build_object(
      'action_id', '${actionReplace}',
      'position', 2,
      'priority_score', 8,
      'rationale', 'Restored replacement',
      'estimated_minutes', 15
    )
  )
);
DO $$
BEGIN
  IF (SELECT status FROM public.plan_items WHERE id = '${itemReplace}') IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'valid replaced Plan Item was not restored to pending';
  END IF;
END;
$$;
SELECT public.ryqen_complete_today_action('${historicalPlan}', '${overnightAction}');
DO $$
BEGIN
  IF (SELECT status FROM public.actions WHERE id = '${overnightAction}') IS DISTINCT FROM 'completed'
    OR (SELECT status FROM public.plan_items WHERE id = '${overnightItem}') IS DISTINCT FROM 'completed'
    OR (SELECT plan_date FROM public.daily_plans WHERE id = '${historicalPlan}') IS DISTINCT FROM current_date - 1 THEN
    RAISE EXCEPTION 'cross-day historical lifecycle anchor was not preserved';
  END IF;
END;
$$;
SELECT public.ryqen_reconcile_today_plan(
  '${planA}', current_date,
  jsonb_build_array(jsonb_build_object('action_id', '${actionCancelPending}', 'position', 1, 'priority_score', 9, 'rationale', 'Restored cancellation', 'estimated_minutes', 15))
);
DO $$
BEGIN
  IF (SELECT status FROM public.plan_items WHERE id = '${itemCancelPending}') IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Restore did not reconcile its valid cancelled snapshot back to pending';
  END IF;
END;
$$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    UPDATE public.actions SET title = 'anonymous bypass' WHERE id = '${actionA}';
    RAISE EXCEPTION 'anonymous direct Action mutation unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_start_today_action('${planA}', '${actionA}');
    RAISE EXCEPTION 'anonymous lifecycle RPC unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.ryqen_today_backend_contract();
    RAISE EXCEPTION 'anonymous Today backend contract RPC unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;

RESET ROLE;
DO $$
BEGIN
  BEGIN
    PERFORM public.ryqen_today_backend_contract();
    RAISE EXCEPTION 'unauthenticated Today backend contract RPC unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
DO $$
DECLARE
  v_function regprocedure;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.ryqen_start_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_pause_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_resume_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_complete_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_defer_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_skip_today_plan_item(uuid,uuid)'::regprocedure,
    'public.ryqen_reconsider_today_action(uuid,uuid)'::regprocedure,
    'public.ryqen_cancel_action(uuid,uuid)'::regprocedure,
    'public.ryqen_restore_cancelled_action(uuid)'::regprocedure,
    'public.ryqen_capture_action(text,smallint,timestamp with time zone)'::regprocedure,
    'public.ryqen_capture_action(text,smallint,timestamp with time zone,integer)'::regprocedure,
    'public.ryqen_capture_action(text,smallint,date,time without time zone,integer)'::regprocedure,
    'public.ryqen_reconcile_today_plan(uuid,date,jsonb)'::regprocedure,
    'public.ryqen_today_backend_contract()'::regprocedure
  ]
  LOOP
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_function)
      OR NOT has_function_privilege('authenticated', v_function, 'EXECUTE')
      OR has_function_privilege('anon', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'function privilege or security mode verification failed for %', v_function;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.actions', 'INSERT')
    OR has_table_privilege('authenticated', 'public.actions', 'DELETE')
    OR has_column_privilege('authenticated', 'public.actions', 'status', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.actions', 'started_at', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.actions', 'accumulated_active_seconds', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.actions', 'cancelled_at', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.actions', 'user_id', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.plan_items', 'INSERT')
    OR has_table_privilege('authenticated', 'public.plan_items', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.plan_items', 'DELETE')
    OR has_table_privilege('authenticated', 'public.activities', 'INSERT')
    OR has_table_privilege('authenticated', 'public.activities', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.activities', 'DELETE')
    OR has_table_privilege('authenticated', 'public.daily_plans', 'DELETE') THEN
    RAISE EXCEPTION 'direct mutation privilege remains';
  END IF;
END;
$$;

ROLLBACK;
`)

  assert.match(output, /ROLLBACK/)
})

test('local Supabase reconciliation and lifecycle mutations share the Action → Daily Plan → Plan Item lock order', { skip: !runLocalIntegration }, async () => {
  const userId = '10000000-0000-0000-0000-000000000010'
  const planId = '20000000-0000-0000-0000-000000000010'
  const actionId = '30000000-0000-0000-0000-000000000010'

  // These sessions can run on opposite sides of midnight.
  const planDate = '2026-01-15'

  const cleanup = () => runSql(`
DELETE FROM public.daily_plans WHERE id = '${planId}';
DELETE FROM public.actions WHERE id = '${actionId}';
DELETE FROM auth.users WHERE id = '${userId}';
`)

  cleanup()
  try {
    runSql(`
INSERT INTO auth.users (id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('${userId}', 'authenticated', 'authenticated', 'lock-order@example.test', 'not-used', '{}'::jsonb, '{}'::jsonb, now(), now());
INSERT INTO public.daily_plans (id, user_id, plan_date, status, context_snapshot, generated_at)
VALUES ('${planId}', '${userId}', DATE '${planDate}', 'active', '{}'::jsonb, now());
INSERT INTO public.actions (id, user_id, title, status, importance, estimated_minutes)
VALUES ('${actionId}', '${userId}', 'Concurrent lifecycle work', 'pending', 3, 15);
INSERT INTO public.plan_items (daily_plan_id, action_id, position, priority_score, rationale, estimated_minutes, status)
VALUES ('${planId}', '${actionId}', 1, 1, 'Concurrent planner snapshot', 15, 'pending');
`)

    // Hold the plan first. Reconciliation starts first and therefore takes
    // the Action lock before queueing for this plan. Skip then waits on that
    // Action lock. With the former Plan → Action reconciliation order this
    // exact interleaving produced a PostgreSQL deadlock after the plan lock
    // was released; with the shared order both operations complete.
    const planLock = startSql(`
BEGIN;
SELECT 'plan_lock_held' FROM public.daily_plans WHERE id = '${planId}' FOR UPDATE;
SELECT pg_sleep(5);
COMMIT;
`, 'plan_lock_held')
    await planLock.ready

    const reconcile = runSqlAsync(`
BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '20s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userId}', true);
SELECT public.ryqen_reconcile_today_plan(
  '${planId}', DATE '${planDate}',
  jsonb_build_array(jsonb_build_object(
    'action_id', '${actionId}',
    'position', 1,
    'priority_score', 1,
    'rationale', 'Concurrent planner snapshot',
    'estimated_minutes', 15
  ))
);
COMMIT;
`)
    await waitForDatabaseMarker(`
SELECT CASE WHEN EXISTS (
  SELECT 1
  FROM pg_stat_activity
  WHERE query LIKE '%ryqen_reconcile_today_plan%'
    AND wait_event_type = 'Lock'
) THEN 'reconciliation_waiting_for_plan' ELSE 'not_ready' END;
`, 'reconciliation_waiting_for_plan')
    const skip = runSqlAsync(`
BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '20s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '${userId}', true);
SELECT public.ryqen_skip_today_plan_item('${planId}', '${actionId}');
COMMIT;
`)

    await Promise.all([planLock.completed, reconcile, skip])
    const result = runSql(`
SELECT (SELECT status FROM public.actions WHERE id = '${actionId}') AS action_status,
       (SELECT status FROM public.plan_items WHERE daily_plan_id = '${planId}' AND action_id = '${actionId}') AS plan_item_status;
`)
    assert.match(result, /pending\s+\| skipped/)
  } finally {
    cleanup()
  }
})
