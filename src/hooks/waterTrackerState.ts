import type { WaterLogOutcome } from '../application/waterLogService'
import { DEFAULT_HYDRATION_GOAL_ML } from '../domain/hydration'

export type WaterTrackerNoticeKind = 'error' | 'unconfirmed' | 'notice'

export interface WaterTrackerNotice {
  kind: WaterTrackerNoticeKind
  message: string
}

export interface WaterTrackerState {
  /** Null means the day's total has not been confirmed by a successful read. */
  totalMl: number | null
  lastLogAt: string | null
  goalMl: number
  /** True while an operation is queued so repeated taps are ignored. */
  pending: boolean
  /** True once any read has been confirmed, so placeholder and real layouts differ. */
  loaded: boolean
  notice: WaterTrackerNotice | null
}

export const initialWaterTrackerState: WaterTrackerState = {
  totalMl: null,
  lastLogAt: null,
  goalMl: DEFAULT_HYDRATION_GOAL_ML,
  pending: false,
  loaded: false,
  notice: null,
}

export type WaterTrackerAction =
  | { type: 'operation_started' }
  | { type: 'outcome_applied'; outcome: WaterLogOutcome }
  | { type: 'operation_threw' }

const UNEXPECTED_FAILURE = "Couldn't update hydration, and today's total couldn't be confirmed. Refresh to check it."

export function waterTrackerReducer(state: WaterTrackerState, action: WaterTrackerAction): WaterTrackerState {
  switch (action.type) {
    case 'operation_started':
      return state.pending ? state : { ...state, pending: true }

    case 'operation_threw':
      // The tap may have reached the database before the client failed, so the
      // total is treated as unknown rather than left looking confirmed.
      return {
        ...state,
        pending: false,
        totalMl: null,
        lastLogAt: null,
        notice: { kind: 'unconfirmed', message: UNEXPECTED_FAILURE },
      }

    case 'outcome_applied': {
      const { outcome } = action

      if (outcome.ok) {
        return {
          ...state,
          pending: false,
          loaded: true,
          totalMl: outcome.state.totalMl,
          lastLogAt: outcome.state.lastLogAt,
          goalMl: outcome.state.goalMl,
          notice: null,
        }
      }

      const next: WaterTrackerState = {
        ...state,
        pending: false,
        notice: { kind: outcome.failure.kind, message: outcome.failure.message },
      }

      if (outcome.state) {
        next.loaded = true
        next.totalMl = outcome.state.totalMl
        next.lastLogAt = outcome.state.lastLogAt
        next.goalMl = outcome.state.goalMl
      }

      if (outcome.failure.totalUnknown) {
        next.totalMl = null
        next.lastLogAt = null
      }

      return next
    }
  }
}

export function isTotalKnown(state: WaterTrackerState): boolean {
  return state.totalMl !== null
}
