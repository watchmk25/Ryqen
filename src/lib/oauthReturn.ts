// Google sign-in hands the session back in the URL fragment, the same way the
// recovery mail does. `detectSessionInUrl` is off, so the app reads that
// fragment itself; a `type=recovery` link belongs to `parseRecoveryLink` and is
// left alone here.

export interface OAuthTokens {
  accessToken: string
  refreshToken: string
}

export interface OAuthReturn {
  tokens: OAuthTokens | null
  errorCode: string | null
  errorDescription: string | null
}

function mergedParams(hash: string, search: string): URLSearchParams {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  new URLSearchParams(fragment).forEach((value, key) => params.set(key, value))
  return params
}

export function parseOAuthReturn(hash: string, search = ''): OAuthReturn {
  const empty: OAuthReturn = { tokens: null, errorCode: null, errorDescription: null }
  const params = mergedParams(hash ?? '', search ?? '')

  const errorCode = params.get('error_code') ?? params.get('error')
  if (errorCode) {
    return { tokens: null, errorCode, errorDescription: params.get('error_description') }
  }

  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (!accessToken || !refreshToken || params.get('type') === 'recovery') return empty

  return { tokens: { accessToken, refreshToken }, errorCode: null, errorDescription: null }
}
