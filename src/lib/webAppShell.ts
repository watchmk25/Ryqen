import { Platform } from 'react-native'
import { C } from '../constants/theme'

type ShellTag = { tag: 'link' | 'meta'; attrs: Record<string, string> }

// Tags that make the web build installable and launch full screen, both from a
// standalone web export and from the Expo dev server.
const SHELL_TAGS: ShellTag[] = [
  { tag: 'link', attrs: { rel: 'manifest', href: '/manifest.json' } },
  { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/icons/icon-192.png' } },
  { tag: 'meta', attrs: { name: 'theme-color', content: C.bg } },
  { tag: 'meta', attrs: { name: 'color-scheme', content: 'dark' } },
  { tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' } },
  { tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' } },
  { tag: 'meta', attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' } },
  { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: 'Ryqen' } },
  { tag: 'meta', attrs: { name: 'description', content: 'Ryqen — what matters now, why it matters, and what to do next.' } },
]

export function installWebAppShell(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return

  const head = document.head
  for (const { tag, attrs } of SHELL_TAGS) {
    const selector = tag === 'link' ? `link[rel="${attrs.rel}"]` : `meta[name="${attrs.name}"]`
    if (head.querySelector(selector)) continue

    const element = document.createElement(tag)
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value)
    head.appendChild(element)
  }
}
