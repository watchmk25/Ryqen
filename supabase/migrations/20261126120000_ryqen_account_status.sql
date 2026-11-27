-- Ryqen sign-in account lookup.
--
-- Supabase answers `invalid_credentials` for both an unknown email and a wrong
-- password, so the sign-in screen cannot tell a visitor whether they should
-- create an account or reset their password. This function is the single place
-- that reads auth.users and it answers one boolean.
--
-- Trade-off, accepted for this product: anyone holding the publishable key can
-- ask whether an address has an account (account enumeration). Nothing else
-- about the account is exposed: no id, no status, no timestamps.

CREATE OR REPLACE FUNCTION public.ryqen_account_status(p_email text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF v_email = '' OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE lower(u.email) = v_email
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ryqen_account_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ryqen_account_status(text) TO anon, authenticated;
