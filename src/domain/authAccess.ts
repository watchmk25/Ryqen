// Deterministic wording for the auth screens. The repository decides *what*
// happened (the Supabase error code); this module decides what the person is
// told and which recovery action is offered next. Sign-in never says whether an
// address has an account: that answer is an enumeration oracle. Account creation
// does say it, because the person has just named that address and the auth
// server reports the duplicate anyway; the message points to sign-in and reset.

export interface AuthFailureInput {
  code?: string | null
  message?: string | null
}

export type SignInFailureKind =
  | 'wrong-credentials'
  | 'email-unconfirmed'
  | 'rate-limited'
  | 'unknown'

export interface SignInFailure {
  kind: SignInFailureKind
  message: string
  offerCreateAccount: boolean
  offerPasswordReset: boolean
}

export type SignUpFailureKind = 'account-exists' | 'weak-password' | 'rate-limited' | 'unknown'

export interface SignUpFailure {
  kind: SignUpFailureKind
  message: string
  offerSignIn: boolean
}

function normalize(email: string): string {
  return email.trim().toLowerCase()
}

function isInvalidCredentials(input: AuthFailureInput): boolean {
  const code = (input.code ?? '').toLowerCase()
  const message = (input.message ?? '').toLowerCase()
  return code === 'invalid_credentials' || message.includes('invalid login credentials')
}

function isRateLimited(input: AuthFailureInput): boolean {
  const code = (input.code ?? '').toLowerCase()
  return code.includes('rate_limit') || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit'
}

/**
 * Turns a failed password sign-in into the message and the one next step that
 * fits it. An unknown address and a wrong password produce the same wording on
 * purpose: telling them apart would let anyone holding the publishable key test
 * addresses for accounts, at whatever rate they like. The reset link is the way
 * through for both, and it answers the same way whether or not an account is
 * there.
 */
export function describeSignInFailure(input: AuthFailureInput, email: string): SignInFailure {
  const address = normalize(email)

  if ((input.code ?? '').toLowerCase() === 'email_not_confirmed') {
    return {
      kind: 'email-unconfirmed',
      message: `This email hasn't been confirmed yet. Open the confirmation link sent to ${address}, then sign in.`,
      offerCreateAccount: false,
      offerPasswordReset: false,
    }
  }

  if (isRateLimited(input)) {
    return {
      kind: 'rate-limited',
      message: 'Too many attempts in a short time. Wait a minute and try again.',
      offerCreateAccount: false,
      offerPasswordReset: false,
    }
  }

  if (isInvalidCredentials(input)) {
    return {
      kind: 'wrong-credentials',
      message: 'Invalid credentials.',
      offerCreateAccount: false,
      offerPasswordReset: true,
    }
  }

  return {
    kind: 'unknown',
    message: "Couldn't sign in. Check your connection and try again.",
    offerCreateAccount: false,
    offerPasswordReset: false,
  }
}

/** The reset request repeats one sentence whatever the database holds. */
export function describeResetRequest(email: string): string {
  return `If ${normalize(email)} has a Ryqen account, a reset link is on its way. Open it on this device to choose a new password.`
}

const ACCOUNT_EXISTS = 'An account already exists for this email. Sign in or reset the password instead.'

export function describeSignUpFailure(input: AuthFailureInput): SignUpFailure {
  const code = (input.code ?? '').toLowerCase()
  const message = (input.message ?? '').toLowerCase()

  if (code === 'user_already_exists' || message.includes('already registered')) {
    return {
      kind: 'account-exists',
      message: ACCOUNT_EXISTS,
      offerSignIn: true,
    }
  }

  if (code === 'weak_password' || message.includes('password should be')) {
    return {
      kind: 'weak-password',
      message: 'Use a stronger password: at least 6 characters.',
      offerSignIn: false,
    }
  }

  if (isRateLimited(input)) {
    return {
      kind: 'rate-limited',
      message: 'Too many attempts in a short time. Wait a minute and try again.',
      offerSignIn: false,
    }
  }

  return {
    kind: 'unknown',
    message: "Couldn't create the account. Check your connection and try again.",
    offerSignIn: false,
  }
}

export interface SignUpResponseInput {
  hasSession: boolean
  identityCount: number
}

/**
 * A duplicate sign-up does not always arrive as an error. With email
 * confirmation enabled the auth server refuses to confirm that the address is
 * taken and answers with an obfuscated user carrying no identities; with
 * confirmation disabled it answers `user_already_exists` instead (see
 * `describeSignUpFailure`). This reads the accepted-but-empty shape so the
 * person still sees the account-exists message rather than a false
 * "confirmation link sent". A brand new account always has one identity.
 */
export function describeAcceptedSignUp(input: SignUpResponseInput): SignUpFailure | null {
  if (input.hasSession) return null
  if (input.identityCount > 0) return null
  return { kind: 'account-exists', message: ACCOUNT_EXISTS, offerSignIn: true }
}

export function describeEmailProblem(email: string): string | null {
  const address = normalize(email)
  if (!address) return 'Enter your email to continue.'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return "That doesn't look like an email address."
  return null
}

export function describePasswordProblem(password: string): string | null {
  if (!password) return 'Enter your password to continue.'
  if (password.length < 6) return 'Use at least 6 characters for your password.'
  return null
}
