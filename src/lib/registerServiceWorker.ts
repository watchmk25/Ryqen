import { Platform } from 'react-native'

// Registers the web shell cache so the installed app opens without a network
// round-trip. Development builds skip it: a cache in front of the dev server
// would serve stale bundles.
export function registerServiceWorker(): void {
  if (Platform.OS !== 'web' || __DEV__) return
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return
  if (!('serviceWorker' in navigator)) return

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
