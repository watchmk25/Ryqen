import {
  DEFAULT_HYDRATION_GOAL_ML,
  hydrationGoalMl,
  summarizeWaterLogs,
  type HydrationProfile,
  type WaterLogEntry,
} from '../domain/hydration'
import type { WaterLogStore } from '../data/waterLogStore'

export type WaterLogOperation = 'load' | 'log' | 'undo'

/**
 * error: the operation is known not to have changed stored data.
 * unconfirmed: the request may have reached the database; its outcome is unknown.
 * notice: nothing went wrong, but the tap could not be carried out.
 */
export type WaterLogFailureKind = 'error' | 'unconfirmed' | 'notice'

export interface WaterLogState {
  totalMl: number
  lastLogAt: string | null
  goalMl: number
}

export interface WaterLogFailure {
  operation: WaterLogOperation
  kind: WaterLogFailureKind
  message: string
  /** True when the failure also left the day's total unread, so a number on screen would be a guess. */
  totalUnknown: boolean
}

export type WaterLogOutcome =
  | { ok: true; state: WaterLogState; changed: boolean }
  | { ok: false; failure: WaterLogFailure; state: WaterLogState | null }

const LOAD_FAILED = "Couldn't load today's hydration, so today's total is unknown. Use Refresh to try again."
const INVALID_AMOUNT = 'Choose a valid water amount.'

const LOG_UNCONFIRMED =
  "Couldn't confirm the water was logged. The request may still have been saved, so check the total before adding more."
const LOG_UNCONFIRMED_NO_TOTAL =
  "Couldn't confirm the water was logged, and today's total couldn't be read. Refresh before adding more so the same water isn't counted twice."
const LOG_NOT_STORED = 'The water was not saved: the database stored no entry. Nothing was added.'
const LOG_SAVED_WITHOUT_TOTAL = "Water was saved, but today's total couldn't be refreshed. Use Refresh to see it."

const UNDO_LOOKUP_FAILED =
  "Couldn't read today's water entries, so nothing was removed. Use Refresh to try again."
const NOTHING_TO_UNDO = "There's no water logged today to undo."
const UNDO_UNCONFIRMED =
  "Couldn't confirm the undo. The entry may already be gone or may still be there; the total below is the latest saved total, so Refresh to re-check before undoing again."
const UNDO_UNCONFIRMED_NO_TOTAL =
  "Couldn't confirm the undo, and today's total couldn't be read. Refresh before undoing again so another entry isn't removed."
const UNDO_NOT_REMOVED =
  'The database reported that no entry was removed, so this undo changed nothing. The entry may have been removed elsewhere already, or it may not be visible to this account. The total below is the latest total read from the database.'
const UNDO_NOT_REMOVED_NO_TOTAL =
  "The database reported that no entry was removed, so this undo changed nothing. The entry may have been removed elsewhere already, or it may not be visible to this account. Today's total couldn't be read, so use Refresh to see it."
const UNDO_REMOVED_WITHOUT_TOTAL = "Water was removed, but today's total couldn't be refreshed. Use Refresh to see it."

/**
 * Serializes water operations within this session, reports totals only after
 * reading them back from the stored rows, and confirms writes by the rows the
 * database echoes back. There is no idempotency key on `water_logs`, so a
 * response lost in transit leaves the write ambiguous: the service reports
 * that honestly and never retries on the user's behalf.
 */
export class WaterLogService {
  private readonly store: WaterLogStore
  private queue: Promise<unknown> = Promise.resolve()
  private lastGoalMl: number | null = null

  constructor(store: WaterLogStore) {
    this.store = store
  }

  loadToday(userId: string, date: string): Promise<WaterLogOutcome> {
    return this.enqueue<WaterLogOutcome>(async () => {
      const state = await this.readState(userId, date)
      if (!state) return failure({ operation: 'load', kind: 'error', message: LOAD_FAILED, totalUnknown: true })
      return { ok: true, state, changed: false }
    })
  }

  addWater(userId: string, date: string, amountMl: number): Promise<WaterLogOutcome> {
    return this.enqueue<WaterLogOutcome>(async () => {
      if (!Number.isFinite(amountMl) || amountMl <= 0) {
        return failure({ operation: 'log', kind: 'error', message: INVALID_AMOUNT })
      }

      let stored: { id: string } | null
      try {
        stored = await this.store.insertLog(userId, date, amountMl)
      } catch (error) {
        // The request may have reached the database even though its response did
        // not arrive, so report an unknown outcome and show whatever the rows now say.
        const state = await this.readState(userId, date)
        return failure({
          operation: 'log',
          kind: 'unconfirmed',
          message: state ? LOG_UNCONFIRMED : LOG_UNCONFIRMED_NO_TOTAL,
          totalUnknown: state === null,
          state,
        })
      }

      const state = await this.readState(userId, date)
      if (stored === null) {
        // PostgREST echoed no stored row, so this request is known not to have saved.
        return failure({
          operation: 'log',
          kind: 'error',
          message: LOG_NOT_STORED,
          totalUnknown: state === null,
          state,
        })
      }
      if (!state) {
        return failure({
          operation: 'log',
          kind: 'error',
          message: LOG_SAVED_WITHOUT_TOTAL,
          totalUnknown: true,
        })
      }
      return { ok: true, state, changed: true }
    }).catch(() => failure({ operation: 'log', kind: 'unconfirmed', message: LOG_UNCONFIRMED_NO_TOTAL, totalUnknown: true }))
  }

  undoLast(userId: string, date: string): Promise<WaterLogOutcome> {
    return this.enqueue<WaterLogOutcome>(async () => {
      let latest: WaterLogEntry | null
      try {
        latest = await this.store.findLatestLog(userId, date)
      } catch {
        return failure({ operation: 'undo', kind: 'error', message: UNDO_LOOKUP_FAILED })
      }
      if (!latest) {
        const state = await this.readState(userId, date)
        return failure({
          operation: 'undo',
          kind: 'notice',
          message: NOTHING_TO_UNDO,
          totalUnknown: state === null,
          state,
        })
      }

      let removed: boolean
      try {
        removed = await this.store.deleteLog(userId, latest.id)
      } catch {
        const state = await this.readState(userId, date)
        return failure({
          operation: 'undo',
          kind: 'unconfirmed',
          message: state ? UNDO_UNCONFIRMED : UNDO_UNCONFIRMED_NO_TOTAL,
          totalUnknown: state === null,
          state,
        })
      }

      const state = await this.readState(userId, date)
      if (!removed) {
        // RLS silently filters rows the caller does not own, and another device
        // may have removed the row first; either way this request deleted nothing,
        // so the wording says what the database reported, not that the entry is gone.
        return failure({
          operation: 'undo',
          kind: 'notice',
          message: state ? UNDO_NOT_REMOVED : UNDO_NOT_REMOVED_NO_TOTAL,
          totalUnknown: state === null,
          state,
        })
      }
      if (!state) {
        return failure({
          operation: 'undo',
          kind: 'error',
          message: UNDO_REMOVED_WITHOUT_TOTAL,
          totalUnknown: true,
        })
      }
      return { ok: true, state, changed: true }
    }).catch(() => failure({ operation: 'undo', kind: 'unconfirmed', message: UNDO_UNCONFIRMED_NO_TOTAL, totalUnknown: true }))
  }

  private async readState(userId: string, date: string): Promise<WaterLogState | null> {
    let entries: WaterLogEntry[]
    try {
      entries = await this.store.listDayLogs(userId, date)
    } catch {
      return null
    }
    return { ...summarizeWaterLogs(entries), goalMl: await this.loadGoal(userId) }
  }

  /**
   * A missing profile row is a confirmed default; a failed profile query keeps
   * the last successfully loaded goal instead of silently downgrading it.
   */
  private async loadGoal(userId: string): Promise<number> {
    let profile: HydrationProfile | null
    try {
      profile = await this.store.loadHydrationProfile(userId)
    } catch {
      return this.lastGoalMl ?? DEFAULT_HYDRATION_GOAL_ML
    }
    const goalMl = hydrationGoalMl(profile?.weightKg, profile?.activityLevel)
    this.lastGoalMl = goalMl
    return goalMl
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
}

function failure(input: {
  operation: WaterLogOperation
  kind: WaterLogFailureKind
  message: string
  totalUnknown?: boolean
  state?: WaterLogState | null
}): WaterLogOutcome {
  return {
    ok: false,
    failure: {
      operation: input.operation,
      kind: input.kind,
      message: input.message,
      totalUnknown: input.totalUnknown ?? false,
    },
    state: input.state ?? null,
  }
}
