import { useEffect, useState } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  ScrollView,
  Platform,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { signIn, signUp, requestPasswordReset, applyRecoveredSession, googleSignInReady, startGoogleSignIn, adoptOAuthSession } from '../lib/supabase'
import { parseRecoveryLink, describeRecoveryLinkError, isRecoveryLinkReturn, type RecoveryTokens } from '../lib/recoveryLink'
import { parseOAuthReturn } from '../lib/oauthReturn'
import { describeGoogleStartFailure, describeGoogleReturn } from '../domain/googleSignIn'
import {
  describeAcceptedSignUp,
  describeEmailProblem,
  describePasswordProblem,
  describeResetRequest,
  describeSignInFailure,
  describeSignUpFailure,
  type SignInFailure,
  type SignUpFailure,
} from '../domain/authAccess'
import { C, T, d } from '../constants'

type Mode = 'signin' | 'signup' | 'reset' | 'newpassword'

interface Notice {
  tone: 'error' | 'success'
  text: string
  action?: { label: string; run: () => void }
}

const COPY: Record<Mode, { subtitle: string; primary: string }> = {
  signin: { subtitle: 'Welcome back, Hunter.', primary: 'Sign In' },
  signup: { subtitle: 'Begin your awakening.', primary: 'Create Account' },
  reset: { subtitle: 'We will email you a link to choose a new password.', primary: 'Send reset link' },
  newpassword: { subtitle: 'Choose a new password for your account.', primary: 'Save new password' },
}

// Strips the one-time auth parameters a mail link or Google leaves in the URL,
// so a reload does not re-apply them.
function clearAuthParams() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return
  const url = new URL(window.location.href)
  for (const key of [
    'error', 'error_code', 'error_description', 'state', 'code', 'type',
    'access_token', 'refresh_token', 'expires_in', 'expires_at', 'provider_token', 'token_type',
  ]) {
    url.searchParams.delete(key)
  }
  url.hash = ''
  window.history.replaceState(null, '', url.pathname + url.search)
}

function noticeFromSignInFailure(failure: SignInFailure): Notice {
  return { tone: 'error', text: failure.message }
}

function noticeFromSignUpFailure(failure: SignUpFailure, switchMode: (mode: Mode) => void): Notice {
  return {
    tone: 'error',
    text: failure.message,
    action: failure.offerSignIn ? { label: 'Sign in instead', run: () => switchMode('signin') } : undefined,
  }
}

export function LoginScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [recoveryTokens, setRecoveryTokens] = useState<RecoveryTokens | null>(null)

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return

    const link = parseRecoveryLink(window.location.hash)
    if (link.errorCode && isRecoveryLinkReturn(window.location.hash)) {
      setNotice({ tone: 'error', text: describeRecoveryLinkError(link.errorCode) })
      clearAuthParams()
      return
    }
    if (link.tokens) {
      setRecoveryTokens(link.tokens)
      setMode('newpassword')
      setNotice(null)
      clearAuthParams()
      return
    }

    const returned = parseOAuthReturn(window.location.hash, window.location.search)
    if (!returned.errorCode && !returned.tokens) return

    clearAuthParams()
    if (returned.errorCode || !returned.tokens) {
      setNotice({ tone: 'error', text: describeGoogleReturn(returned.errorCode ?? '', returned.errorDescription) })
      return
    }
    setLoading(true)
    adoptOAuthSession(returned.tokens.accessToken, returned.tokens.refreshToken)
      .catch((error: any) => {
        setNotice({ tone: 'error', text: describeGoogleStartFailure({ code: error?.code, message: error?.message }) })
      })
      .finally(() => setLoading(false))
  }, [])

  function switchMode(next: Mode) {
    setMode(next)
    setNotice(null)
    setPassword('')
    setNewPassword('')
    setConfirmPassword('')
  }

  async function handleSignIn() {
    const emailProblem = describeEmailProblem(email)
    if (emailProblem) { setNotice({ tone: 'error', text: emailProblem }); return }
    const passwordProblem = describePasswordProblem(password)
    if (passwordProblem) { setNotice({ tone: 'error', text: passwordProblem }); return }

    setLoading(true)
    setNotice(null)
    try {
      await signIn(email, password)
    } catch (error: any) {
      const failure = describeSignInFailure({ code: error?.code, message: error?.message }, email)
      setNotice(noticeFromSignInFailure(failure))
    } finally {
      setLoading(false)
    }
  }

  async function handleSignUp() {
    const emailProblem = describeEmailProblem(email)
    if (emailProblem) { setNotice({ tone: 'error', text: emailProblem }); return }
    const passwordProblem = describePasswordProblem(password)
    if (passwordProblem) { setNotice({ tone: 'error', text: passwordProblem }); return }

    setLoading(true)
    setNotice(null)
    try {
      const data = await signUp(email, password)
      const existing = describeAcceptedSignUp({
        hasSession: Boolean(data?.session),
        identityCount: data?.user?.identities?.length ?? 0,
      })
      if (existing) {
        setNotice(noticeFromSignUpFailure(existing, switchMode))
        return
      }
      if (!data?.session) {
        setNotice({
          tone: 'success',
          text: `Confirmation link sent to ${email.trim().toLowerCase()}. Open it, then sign in.`,
        })
      }
    } catch (error: any) {
      const failure = describeSignUpFailure({ code: error?.code, message: error?.message })
      setNotice(noticeFromSignUpFailure(failure, switchMode))
    } finally {
      setLoading(false)
    }
  }

  async function handleGoogle() {
    if (loading || googleBusy) return
    setNotice(null)
    setGoogleBusy(true)
    try {
      if (!(await googleSignInReady())) {
        setNotice({ tone: 'error', text: describeGoogleStartFailure({ code: 'provider_not_enabled' }) })
        setGoogleBusy(false)
        return
      }
      await startGoogleSignIn()
    } catch (error: any) {
      setNotice({ tone: 'error', text: describeGoogleStartFailure({ code: error?.code, message: error?.message }) })
      setGoogleBusy(false)
    }
  }

  async function handleResetRequest() {
    const emailProblem = describeEmailProblem(email)
    if (emailProblem) { setNotice({ tone: 'error', text: emailProblem }); return }

    setLoading(true)
    setNotice(null)
    try {
      await requestPasswordReset(email)
      setNotice({ tone: 'success', text: describeResetRequest(email) })
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || "Couldn't send the reset email. Try again." })
    } finally {
      setLoading(false)
    }
  }

  async function handleSaveNewPassword() {
    const problem = describePasswordProblem(newPassword)
    if (problem) { setNotice({ tone: 'error', text: problem }); return }
    if (newPassword !== confirmPassword) {
      setNotice({ tone: 'error', text: "The two passwords don't match." })
      return
    }
    if (!recoveryTokens) {
      setNotice({ tone: 'error', text: 'Request a new reset link from the sign-in screen.' })
      return
    }

    setLoading(true)
    setNotice(null)
    try {
      await applyRecoveredSession(recoveryTokens.accessToken, recoveryTokens.refreshToken, newPassword)
      setRecoveryTokens(null)
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || "Couldn't save the new password. Request a new reset link." })
    } finally {
      setLoading(false)
    }
  }

  function submit() {
    if (loading) return
    if (mode === 'signin') void handleSignIn()
    else if (mode === 'signup') void handleSignUp()
    else if (mode === 'reset') void handleResetRequest()
    else void handleSaveNewPassword()
  }

  const copy = COPY[mode]
  const showsEmail = mode === 'signin' || mode === 'signup' || mode === 'reset'
  // Google sign-in uses a browser redirect; the native build has no in-app
  // browser module, so the option stays out of it rather than failing there.
  const googleAvailable = Platform.OS === 'web'

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.screenContent}
      keyboardShouldPersistTaps="handled"
    >
      <View style={d.authContainer}>
        <View style={d.authTop}>
          <Text style={d.authLogo}>RYQEN</Text>
          <Text style={[T.footnote, styles.subtitle]}>{copy.subtitle}</Text>
        </View>

        <View style={d.authForm}>
          {googleAvailable ? (
            <>
              <TouchableOpacity
                style={[styles.googleButton, (loading || googleBusy) && styles.btnBusy]}
                onPress={handleGoogle}
                disabled={loading || googleBusy}
                accessibilityRole="button"
                accessibilityLabel="Continue with Google"
                accessibilityState={{ disabled: loading || googleBusy, busy: googleBusy }}
              >
                {googleBusy ? (
                  <ActivityIndicator color={C.t1} />
                ) : (
                  <>
                    <Ionicons name="logo-google" size={18} color={C.t1} />
                    <Text style={styles.googleLabel}>Continue with Google</Text>
                  </>
                )}
              </TouchableOpacity>
              <View style={styles.divider}>
                <View style={styles.dividerLine} />
                <Text style={[T.footnote, styles.dividerText]}>or</Text>
                <View style={styles.dividerLine} />
              </View>
            </>
          ) : null}

          {showsEmail ? (
            <TextInput
              style={d.authInput}
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              placeholderTextColor={C.t3}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              accessibilityLabel="Email"
              returnKeyType="next"
            />
          ) : null}

          {mode === 'signin' || mode === 'signup' ? (
            <PasswordField
              value={password}
              onChangeText={setPassword}
              placeholder="Password"
              onSubmitEditing={submit}
            />
          ) : null}

          {mode === 'newpassword' ? (
            <>
              <PasswordField
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="New password"
                textContentType="newPassword"
              />
              <PasswordField
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Confirm new password"
                onSubmitEditing={submit}
              />
            </>
          ) : null}

          <TouchableOpacity
            style={[d.authBtn, loading && styles.btnBusy]}
            onPress={submit}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel={copy.primary}
            accessibilityState={{ disabled: loading, busy: loading }}
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={d.authBtnText}>{copy.primary}</Text>}
          </TouchableOpacity>

          {notice ? (
            <NoticeBox notice={notice} />
          ) : null}

          {mode === 'signin' ? (
            <TouchableOpacity
              style={styles.forgotLink}
              onPress={() => switchMode('reset')}
              accessibilityRole="button"
              accessibilityLabel="Forgot password?"
            >
              <Text style={[T.footnote, styles.textLinkLabel]}>Forgot password?</Text>
            </TouchableOpacity>
          ) : null}

          {mode === 'signin' ? (
            <TouchableOpacity style={d.authSwitch} onPress={() => switchMode('signup')} accessibilityRole="button">
              <Text style={T.footnote}>
                New to Ryqen?{' '}
                <Text style={styles.accentWord}>Create Account</Text>
              </Text>
            </TouchableOpacity>
          ) : null}

          {mode !== 'signin' ? (
            <TouchableOpacity style={d.authSwitch} onPress={() => switchMode('signin')} accessibilityRole="button">
              <Text style={T.footnote}>
                {mode === 'signup' ? 'Already have an account? ' : 'Remembered it? '}
                <Text style={styles.accentWord}>{mode === 'signup' ? 'Sign In' : 'Back to sign in'}</Text>
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </ScrollView>
  )
}

function PasswordField({
  value,
  onChangeText,
  placeholder,
  textContentType,
  onSubmitEditing,
}: {
  value: string
  onChangeText: (next: string) => void
  placeholder: string
  textContentType?: 'password' | 'newPassword'
  onSubmitEditing?: () => void
}) {
  const [visible, setVisible] = useState(false)

  return (
    <View style={styles.passwordRow}>
      <TextInput
        style={[d.authInput, styles.passwordInput]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={C.t3}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        textContentType={textContentType}
        accessibilityLabel={placeholder}
        onSubmitEditing={onSubmitEditing}
        returnKeyType="go"
      />
      <TouchableOpacity
        style={styles.eyeButton}
        onPress={() => setVisible((shown) => !shown)}
        accessibilityRole="button"
        accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        accessibilityState={{ selected: visible }}
        testID="password-visibility"
      >
        <Ionicons name={visible ? 'eye-off' : 'eye'} size={22} color={visible ? C.accent : C.t2} />
      </TouchableOpacity>
    </View>
  )
}

function NoticeBox({ notice }: { notice: Notice }) {
  const tone = notice.tone === 'error' ? C.danger : C.success
  return (
    <View
      style={[styles.notice, { borderLeftColor: tone }]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
    >
      <View style={styles.noticeRow}>
        <Ionicons name={notice.tone === 'error' ? 'alert-circle' : 'checkmark-circle'} size={18} color={tone} />
        <Text style={[T.footnote, styles.noticeText]}>{notice.text}</Text>
      </View>
      {notice.action ? (
        <TouchableOpacity style={styles.noticeAction} onPress={notice.action.run} accessibilityRole="button">
          <Text style={styles.noticeActionText}>{notice.action.label}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  screenContent: { flexGrow: 1 },
  subtitle: { textAlign: 'center', marginTop: 8 },
  passwordRow: { justifyContent: 'center' },
  passwordInput: { paddingRight: 56 },
  eyeButton: {
    position: 'absolute',
    right: 6,
    top: 0,
    bottom: 0,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnBusy: { opacity: 0.6 },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.sep,
    backgroundColor: C.surface2,
  },
  googleLabel: { color: C.t1, fontSize: 16, fontWeight: '600' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dividerLine: { flex: 1, height: 1, backgroundColor: C.sep },
  dividerText: { color: C.t2 },
  forgotLink: {
    alignSelf: 'flex-end',
    paddingVertical: 10,
    paddingHorizontal: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  textLinkLabel: { color: C.accent, fontWeight: '600' },
  accentWord: { color: C.accent, fontWeight: '600' },
  notice: {
    backgroundColor: C.surface2,
    borderRadius: 12,
    borderLeftWidth: 3,
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 10,
  },
  noticeRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  noticeText: { color: C.t1, flex: 1 },
  noticeAction: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: C.sep,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
  },
  noticeActionText: { color: C.t1, fontSize: 15, fontWeight: '600' },
})
