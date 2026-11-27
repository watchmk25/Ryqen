import { Alert, Platform } from 'react-native'

export type AlertAction = {
  text: string
  style?: 'default' | 'cancel' | 'destructive'
  onPress?: () => void
}

export type AlertRequest = {
  title: string
  message?: string
  actions: AlertAction[]
}

type Listener = (request: AlertRequest | null) => void

let current: AlertRequest | null = null
const listeners = new Set<Listener>()

function emit() {
  listeners.forEach((listener) => listener(current))
}

// Alert.alert is a no-op in the web build, so on web the request is handed to
// AppDialogHost, which renders the same title/message/actions as a modal.
export function showAlert(title: string, message?: string, actions?: AlertAction[]): void {
  if (Platform.OS !== 'web') {
    Alert.alert(title, message, actions)
    return
  }
  current = {
    title,
    message,
    actions: actions && actions.length > 0 ? actions : [{ text: 'OK' }],
  }
  emit()
}

export function subscribeToAlert(listener: Listener): () => void {
  listeners.add(listener)
  listener(current)
  return () => {
    listeners.delete(listener)
  }
}

export function dismissAlert(): void {
  current = null
  emit()
}

export function selectAlertAction(index: number): void {
  const request = current
  const action = request?.actions[index]
  current = null
  emit()
  action?.onPress?.()
}
