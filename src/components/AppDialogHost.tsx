import { useEffect, useState } from 'react'
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { C, T } from '../constants'
import { dismissAlert, selectAlertAction, subscribeToAlert, type AlertRequest } from '../lib/alerts'

export function AppDialogHost() {
  const [request, setRequest] = useState<AlertRequest | null>(null)

  useEffect(() => subscribeToAlert(setRequest), [])

  if (!request) return null

  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismissAlert}>
      <View style={s.overlay}>
        <View style={s.card} accessibilityRole="alert" accessibilityViewIsModal>
          <Text style={s.title}>{request.title}</Text>
          {request.message ? <Text style={s.message}>{request.message}</Text> : null}
          <View style={s.actions}>
            {request.actions.map((action, index) => (
              <TouchableOpacity
                key={`${action.text}-${index}`}
                style={s.action}
                onPress={() => selectAlertAction(index)}
                accessibilityRole="button"
              >
                <Text style={[s.actionText, action.style === 'destructive' && { color: C.danger }, action.style === 'cancel' && { color: C.t2 }]}>
                  {action.text}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: C.surface,
    borderRadius: 16,
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.sep,
  },
  title: { ...T.headline, textAlign: 'center' },
  message: { ...T.subhead, color: C.t2, textAlign: 'center', lineHeight: 21, marginTop: 8 },
  actions: { marginTop: 16 },
  action: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.sep,
  },
  actionText: { fontSize: 16, fontWeight: '600', color: C.accent },
})
