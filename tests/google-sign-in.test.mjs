import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOAuthReturn } from '../src/lib/oauthReturn.ts'
import { isRecoveryLinkReturn } from '../src/lib/recoveryLink.ts'
import { describeGoogleStartFailure, describeGoogleReturn } from '../src/domain/googleSignIn.ts'

test('a Google return carries the session from the URL fragment', () => {
  const returned = parseOAuthReturn(
    '#access_token=at-1&refresh_token=rt-1&expires_in=3600&provider_token=gp&token_type=bearer',
  )

  assert.deepEqual(returned.tokens, { accessToken: 'at-1', refreshToken: 'rt-1' })
  assert.equal(returned.errorCode, null)
})

test('a declined consent screen is reported instead of producing a session', () => {
  const fromHash = parseOAuthReturn('#error=access_denied&error_description=User+denied+access&state=x')
  const fromQuery = parseOAuthReturn('', '?error=access_denied&error_code=access_denied')

  assert.equal(fromHash.tokens, null)
  assert.equal(fromHash.errorCode, 'access_denied')
  assert.equal(fromHash.errorDescription, 'User denied access')
  assert.equal(fromQuery.errorCode, 'access_denied')
})

test('a recovery fragment stays with the recovery flow', () => {
  const returned = parseOAuthReturn('#access_token=at&refresh_token=rt&type=recovery')

  assert.equal(returned.tokens, null)
  assert.equal(returned.errorCode, null)
})

test('only an expired mail link is claimed by the recovery wording', () => {
  assert.equal(isRecoveryLinkReturn('#error=access_denied&error_code=otp_expired'), true)
  assert.equal(isRecoveryLinkReturn('#error=access_denied&error_code=access_denied'), false)
  assert.equal(isRecoveryLinkReturn('#error=access_denied'), false)
})

test('an empty or unrelated URL yields nothing', () => {
  assert.equal(parseOAuthReturn('').tokens, null)
  assert.equal(parseOAuthReturn('#').tokens, null)
  assert.equal(parseOAuthReturn('#access_token=at').tokens, null)
})

test('Google wording names an unconfigured provider, a cancellation and a generic failure', () => {
  assert.match(
    describeGoogleStartFailure({ code: 'validation_failed', message: 'Unsupported provider: provider is not enabled' }),
    /not switched on/i,
  )
  assert.match(describeGoogleStartFailure({ code: 'provider_not_enabled' }), /not switched on/i)
  assert.match(describeGoogleReturn('access_denied', 'User denied access'), /cancelled/i)
  assert.match(describeGoogleReturn('server_error'), /try again/i)
})
