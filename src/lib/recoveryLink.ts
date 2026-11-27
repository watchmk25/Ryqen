// A Supabase recovery email links back to the site with the session in the URL
// fragment (`#access_token=...&type=recovery`). `detectSessionInUrl` is off, so
// the app reads the fragment itself and only exchanges it for a session when the
// person actually saves a new password.

export interface RecoveryTokens {
  accessToken: string
  refreshToken: string
}

export interface RecoveryLink {
  tokens: RecoveryTokens | null
  errorCode: string | null
}

function readHashParams(hash: string): URLSearchParams {
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash
  return new URLSearchParams(trimmed)
}

export function parseRecoveryLink(hash: string): RecoveryLink {
  if (!hash || hash === '#') return { tokens: null, errorCode: null }
  const params = readHashParams(hash)

  const errorCode = params.get('error_code') ?? params.get('error')
  if (errorCode) return { tokens: null, errorCode }

  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  const type = params.get('type')
  if (!accessToken || !refreshToken || type !== 'recovery') return { tokens: null, errorCode: null }

  return { tokens: { accessToken, refreshToken }, errorCode: null }
}

// A Google return and a used recovery link both arrive as `error=...` in the
// fragment. The auth server marks an expired or reused mail link with
// `error_code=otp_expired`; a declined provider sign-in does not, so the
// recovery wording only claims the ones it can name.
export function isRecoveryLinkReturn(hash: string): boolean {
  if (!hash || hash === '#') return false
  const params = readHashParams(hash)
  return (params.get('error_code') ?? '').toLowerCase() === 'otp_expired'
}

export function describeRecoveryLinkError(errorCode: string): string {
  const code = errorCode.toLowerCase()
  if (code.includes('expired') || code === 'otp_expired') {
    return 'That reset link has expired. Request a new one.'
  }
  if (code.includes('denied') || code === 'access_denied') {
    return 'That reset link was already used or declined. Request a new one.'
  }
  return 'That reset link is not valid. Request a new one.'
}
