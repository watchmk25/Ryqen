import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canEnterTodayAfterHunterInitialization,
  hasCompletedHunterOnboarding,
  shouldShowHunterOnboarding,
} from '../src/hooks/hunterOnboardingGate.ts'
import { ensureHunterInitialization } from '../src/hooks/hunterInitialization.ts'
import {
  describeAcceptedSignUp,
  describeResetRequest,
  describeSignInFailure,
  describeSignUpFailure,
  describeEmailProblem,
  describePasswordProblem,
} from '../src/domain/authAccess.ts'
import { parseRecoveryLink, describeRecoveryLinkError } from '../src/lib/recoveryLink.ts'

function createInitializationRepository({ character = null, hasProfile = false, hasAbilities = false, failures = {} } = {}) {
  const records = { character, hasProfile, hasAbilities }
  const calls = { character: 0, profile: 0, abilities: 0 }
  const ensure = (key, recordKey, value) => async () => {
    calls[key]++
    if (failures[key]) throw failures[key]
    records[recordKey] = value
  }

  return {
    records,
    calls,
    repository: {
      read: async () => ({ ...records }),
      ensureCharacter: ensure('character', 'character', { onboarding_complete: false }),
      ensureProfile: ensure('profile', 'hasProfile', true),
      ensureAbilities: ensure('abilities', 'hasAbilities', true),
    },
  }
}

test('an existing user with completed legacy onboarding is not gated again', () => {
  assert.equal(shouldShowHunterOnboarding({
    characterOnboardingComplete: true,
    profileOnboardingComplete: true,
  }), false)
})

test('completed onboarding ignores a legacy incomplete assessment on cold launch', () => {
  const persistedState = Object.freeze({
    characterOnboardingComplete: true,
    profileOnboardingComplete: true,
    assessmentComplete: false,
  })

  assert.equal(shouldShowHunterOnboarding(persistedState), false)
  assert.deepEqual(persistedState, {
    characterOnboardingComplete: true,
    profileOnboardingComplete: true,
    assessmentComplete: false,
  })
})

test('a completed hunter profile remains authoritative when an older character record is incomplete', () => {
  const storedFlags = Object.freeze({
    characterOnboardingComplete: false,
    profileOnboardingComplete: true,
  })

  assert.equal(hasCompletedHunterOnboarding(storedFlags), true)
  assert.equal(shouldShowHunterOnboarding(storedFlags), false)
  assert.deepEqual(storedFlags, {
    characterOnboardingComplete: false,
    profileOnboardingComplete: true,
  })
})

test('a genuinely new or incomplete user remains legacy-onboarding incomplete', () => {
  assert.equal(shouldShowHunterOnboarding({
    characterOnboardingComplete: false,
    profileOnboardingComplete: false,
  }), true)
})

test('legacy onboarding incompletion remains a profile-state fact, not a Today access decision', () => {
  const legacyState = Object.freeze({
    characterOnboardingComplete: false,
    profileOnboardingComplete: false,
  })

  assert.equal(shouldShowHunterOnboarding(legacyState), true)
  assert.deepEqual(legacyState, {
    characterOnboardingComplete: false,
    profileOnboardingComplete: false,
  })
  assert.equal(canEnterTodayAfterHunterInitialization(false, null), true)
})

test('Today waits for successful minimum Hunter initialization, not legacy completion', () => {
  assert.equal(canEnterTodayAfterHunterInitialization(true, null), false)
  assert.equal(canEnterTodayAfterHunterInitialization(false, new Error('initialization failed')), false)
  assert.equal(canEnterTodayAfterHunterInitialization(false, null), true)
})

test('minimum initialization confirms all required legacy records before Today can become ready', async () => {
  const fixture = createInitializationRepository()
  const character = await ensureHunterInitialization(fixture.repository)

  assert.deepEqual(character, { onboarding_complete: false })
  assert.deepEqual(fixture.records, {
    character: { onboarding_complete: false }, hasProfile: true, hasAbilities: true,
  })
  assert.deepEqual(fixture.calls, { character: 1, profile: 1, abilities: 1 })
})

for (const failedRecord of ['character', 'profile', 'abilities']) {
  test(`minimum initialization rejects a ${failedRecord} creation error`, async () => {
    const fixture = createInitializationRepository({ failures: { [failedRecord]: new Error(`${failedRecord} failed`) } })
    await assert.rejects(() => ensureHunterInitialization(fixture.repository), /failed/)
  })
}

test('retrying partial initialization creates only the missing required records', async () => {
  const fixture = createInitializationRepository({ character: { onboarding_complete: false } })
  await ensureHunterInitialization(fixture.repository)
  await ensureHunterInitialization(fixture.repository)

  assert.deepEqual(fixture.calls, { character: 0, profile: 1, abilities: 1 })
  assert.deepEqual(fixture.records, {
    character: { onboarding_complete: false }, hasProfile: true, hasAbilities: true,
  })
})

test('minimum initialization rejects an unconfirmed required record after ensure', async () => {
  const fixture = createInitializationRepository({ character: { onboarding_complete: false } })
  fixture.repository.ensureProfile = async () => {}

  await assert.rejects(() => ensureHunterInitialization(fixture.repository), /could not be confirmed/)
})

test('completed onboarding is not blocked by missing ability data on cold launch', () => {
  const persistedState = Object.freeze({
    characterOnboardingComplete: true,
    profileOnboardingComplete: true,
    assessmentComplete: undefined,
  })

  assert.equal(shouldShowHunterOnboarding(persistedState), false)
  assert.deepEqual(persistedState, {
    characterOnboardingComplete: true,
    profileOnboardingComplete: true,
    assessmentComplete: undefined,
  })
})

// ─── Sign-in failure wording ──────────────────────────────────────────────────
// Supabase answers `invalid_credentials` for an unknown email and a wrong
// password alike, and the app keeps them indistinguishable: saying which one
// happened would answer "does this address have an account?" for anyone.

const INVALID_CREDENTIALS = { code: 'invalid_credentials', message: 'Invalid login credentials' }

test('an unknown email and a wrong password are told the same thing', () => {
  const unknown = describeSignInFailure(INVALID_CREDENTIALS, '  Nobody@Example.com ')
  const wrong = describeSignInFailure(INVALID_CREDENTIALS, 'hunter@example.com')

  assert.equal(unknown.kind, 'wrong-credentials')
  assert.equal(wrong.kind, 'wrong-credentials')
  assert.equal(unknown.message, 'Invalid credentials.')
  assert.equal(unknown.message, wrong.message)
})

test('a failed sign-in never says whether the address has an account', () => {
  const failure = describeSignInFailure(INVALID_CREDENTIALS, 'hunter@example.com')

  assert.equal(failure.offerCreateAccount, false)
  assert.equal(failure.message, 'Invalid credentials.')
  assert.doesNotMatch(failure.message, /email|password|account|registered/i)
})

test('the reset request answers the same way whether or not an account exists', () => {
  const copy = describeResetRequest('  Nobody@Example.com ')

  assert.match(copy, /^If nobody@example\.com has a Ryqen account, a reset link is on its way\./)
  assert.equal(describeResetRequest('hunter@example.com'), describeResetRequest('hunter@example.com'))
  assert.doesNotMatch(copy, /No Ryqen account|does not exist|not registered/i)
})

test('an unconfirmed account is reported as unconfirmed, not as a wrong password', () => {
  const failure = describeSignInFailure(
    { code: 'email_not_confirmed', message: 'Email not confirmed' },
    'hunter@example.com',
  )

  assert.equal(failure.kind, 'email-unconfirmed')
  assert.equal(failure.offerCreateAccount, false)
})

test('rate limiting is reported as throttling rather than as bad credentials', () => {
  const failure = describeSignInFailure({ code: 'over_request_rate_limit' }, 'hunter@example.com')

  assert.equal(failure.kind, 'rate-limited')
  assert.equal(failure.offerCreateAccount, false)
})

test('sign-up reports an existing account and offers sign-in instead', () => {
  const failure = describeSignUpFailure({ code: 'user_already_exists', message: 'User already registered' })

  assert.equal(failure.kind, 'account-exists')
  assert.equal(failure.offerSignIn, true)
})

test('sign-up reports a weak password without offering sign-in', () => {
  const failure = describeSignUpFailure({ code: 'weak_password', message: 'Password should be at least 6 characters' })

  assert.equal(failure.kind, 'weak-password')
  assert.equal(failure.offerSignIn, false)
})

test('sign-up reports an existing account even when the auth server answers without an error', () => {
  const duplicate = describeAcceptedSignUp({ hasSession: false, identityCount: 0 })

  assert.equal(duplicate?.kind, 'account-exists')
  assert.match(duplicate?.message ?? '', /already exists/i)
  assert.equal(duplicate?.offerSignIn, true)
})

test('sign-up treats a new account with an identity as accepted, not duplicate', () => {
  assert.equal(describeAcceptedSignUp({ hasSession: false, identityCount: 1 }), null)
  assert.equal(describeAcceptedSignUp({ hasSession: true, identityCount: 0 }), null)
})

test('field validation rejects an empty or malformed email and a short password', () => {
  assert.match(describeEmailProblem('') ?? '', /Enter your email/)
  assert.match(describeEmailProblem('hunter@') ?? '', /doesn't look like an email/)
  assert.equal(describeEmailProblem('hunter@example.com'), null)
  assert.match(describePasswordProblem('abc') ?? '', /at least 6 characters/)
  assert.equal(describePasswordProblem('abcdef'), null)
})

// ─── Recovery link ───────────────────────────────────────────────────────────

test('a recovery link exposes its session only for type=recovery', () => {
  const link = parseRecoveryLink('#access_token=at-123&refresh_token=rt-456&type=recovery&expires_in=3600')

  assert.deepEqual(link, { tokens: { accessToken: 'at-123', refreshToken: 'rt-456' }, errorCode: null })
  assert.deepEqual(parseRecoveryLink('#access_token=at-123&refresh_token=rt-456&type=signup'), {
    tokens: null,
    errorCode: null,
  })
  assert.deepEqual(parseRecoveryLink(''), { tokens: null, errorCode: null })
})

test('an expired recovery link is reported as expired instead of as a session', () => {
  const link = parseRecoveryLink('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid')

  assert.equal(link.tokens, null)
  assert.equal(link.errorCode, 'otp_expired')
  assert.match(describeRecoveryLinkError(link.errorCode), /expired/)
})
