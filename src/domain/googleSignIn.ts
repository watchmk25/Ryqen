// Wording for Google sign-in. Both shapes arrive from the auth server: a start
// failure when the provider is not configured for the project, and a return
// error when Google or the person declines the consent screen.

import type { AuthFailureInput } from './authAccess'

const FALLBACK = "Couldn't sign in with Google. Try again, or use your email and password."

export function describeGoogleStartFailure(input: AuthFailureInput): string {
  const text = `${input.code ?? ''} ${input.message ?? ''}`.toLowerCase().replace(/_/g, ' ')

  if (text.includes('not enabled') || text.includes('unsupported provider')) {
    return 'Google sign-in is not switched on for Ryqen yet. Use your email and password.'
  }
  if (text.includes('network') || text.includes('failed to fetch')) {
    return "Couldn't reach Google. Check your connection and try again."
  }
  return FALLBACK
}

export function describeGoogleReturn(errorCode: string, description?: string | null): string {
  const text = `${errorCode ?? ''} ${description ?? ''}`.toLowerCase()

  if (text.includes('access_denied') || text.includes('denied')) {
    return 'Google sign-in was cancelled. Nothing changed on your account.'
  }
  if (text.includes('expired') || text.includes('timeout')) {
    return 'That Google sign-in took too long. Try again.'
  }
  return FALLBACK
}
