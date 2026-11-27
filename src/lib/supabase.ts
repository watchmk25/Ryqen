import "react-native-url-polyfill/auto"
import { Platform } from "react-native"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { createClient } from "@supabase/supabase-js"
const supabaseUrl =
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  (Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "")
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
})
export async function signIn(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data
}
export async function signUp(email: string, password: string) {
  const { data, error } = await supabase.auth.signUp({ email, password })
  if (error) throw error
  return data
}
export async function signOut() {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

function recoveryRedirectTo(): string | undefined {
  if (Platform.OS !== "web" || typeof window === "undefined") return undefined
  return window.location.origin
}

export async function requestPasswordReset(email: string) {
  const redirectTo = recoveryRedirectTo()
  const { error } = await supabase.auth.resetPasswordForEmail(
    email.trim().toLowerCase(),
    redirectTo ? { redirectTo } : undefined,
  )
  if (error) throw error
}

export async function applyRecoveredSession(accessToken: string, refreshToken: string, password: string) {
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (sessionError) throw sessionError
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw error
}

// Google sign-in runs on the web build only: the deployed app and the phone's
// browser both use it, and it needs no extra native module. The redirect target
// is the page's own origin, which must be listed in the project's Redirect URLs.
//
// The client builds the authorize URL locally, so a project without the Google
// provider would only fail after a full-page navigation, leaving the person on a
// raw JSON error. The public auth settings say whether the provider is on.
let googleEnabledAt = 0
let googleEnabled = false

export async function googleSignInReady(): Promise<boolean> {
  if (googleEnabledAt && Date.now() - googleEnabledAt < 5 * 60 * 1000) return googleEnabled
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey } })
    if (!response.ok) return false
    const settings = await response.json()
    googleEnabled = settings?.external?.google === true
    googleEnabledAt = Date.now()
    return googleEnabled
  } catch {
    return false
  }
}

export async function startGoogleSignIn() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: recoveryRedirectTo(),
      queryParams: { prompt: "select_account" },
    },
  })
  if (error) throw error
}

export async function adoptOAuthSession(accessToken: string, refreshToken: string) {
  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (error) throw error
}
