-- Retire the sign-in account lookup as a client-callable function.
--
-- 20261126120000 gave anon and authenticated the right to ask whether an email
-- has an account. That made account enumeration a first-class feature: anyone
-- with the publishable key could test addresses in a loop, faster than the auth
-- server's own rate limits, and no sign-in screen needs the answer any more.
-- Sign-in now reports `invalid_credentials` as one message for both an unknown
-- address and a wrong password, and the reset request answers neutrally.
--
-- The function body is dropped rather than left in place: an unused SECURITY
-- DEFINER reader of auth.users is only a future foot-gun.

DROP FUNCTION IF EXISTS public.ryqen_account_status(text);
