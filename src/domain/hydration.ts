export interface WaterLogEntry {
  id: string
  amountMl: number
  /** `water_logs.logged_at` is nullable in the schema; untimed rows still count toward the total. */
  loggedAt: string | null
}

export interface HydrationSummary {
  totalMl: number
  lastLogAt: string | null
}

export interface HydrationProfile {
  weightKg: number | null
  activityLevel: string | null
}

export const DEFAULT_HYDRATION_GOAL_ML = 2500

/**
 * Only these activity levels are supported. A switch is used instead of an
 * object lookup so inherited `Object.prototype` names such as "toString" or
 * "constructor" can never be mistaken for a level.
 */
function activityMultiplier(activityLevel: string | null | undefined): number {
  switch (activityLevel) {
    case 'beginner':
      return 30
    case 'intermediate':
      return 33
    case 'advanced':
      return 38
    default:
      return 33
  }
}

export function hydrationGoalMl(weightKg: number | null | undefined, activityLevel: string | null | undefined): number {
  if (typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg <= 0) return DEFAULT_HYDRATION_GOAL_ML
  const goalMl = Math.round(weightKg * activityMultiplier(activityLevel))
  // A tiny weight can round the goal down to zero, which is not a usable goal.
  return Number.isFinite(goalMl) && goalMl > 0 ? goalMl : DEFAULT_HYDRATION_GOAL_ML
}

function loggedTime(entry: WaterLogEntry): number {
  if (entry.loggedAt === null) return Number.NaN
  return Date.parse(entry.loggedAt)
}

/**
 * Newest entry by timestamp, ties broken by id. Rows without a timestamp have
 * unknown timing, so they are only chosen when no timed row exists; among them
 * the highest id wins, keeping repeated undos deterministic.
 */
export function selectLatestWaterEntry(entries: WaterLogEntry[]): WaterLogEntry | null {
  let best: WaterLogEntry | null = null
  let bestTime = Number.NEGATIVE_INFINITY
  let untimed: WaterLogEntry | null = null

  for (const entry of entries) {
    const time = loggedTime(entry)
    if (!Number.isFinite(time)) {
      if (untimed === null || entry.id > untimed.id) untimed = entry
      continue
    }
    if (best === null) {
      best = entry
      bestTime = time
      continue
    }
    if (time > bestTime || (time === bestTime && entry.id > best.id)) {
      best = entry
      bestTime = time
    }
  }

  return best ?? untimed
}

/** Sum of every positive amount logged that day, whether or not it has a timestamp. */
export function summarizeWaterLogs(entries: WaterLogEntry[]): HydrationSummary {
  let totalMl = 0

  for (const entry of entries) {
    if (!Number.isFinite(entry.amountMl) || entry.amountMl <= 0) continue
    totalMl += entry.amountMl
  }

  const latest = selectLatestWaterEntry(entries)
  return { totalMl, lastLogAt: latest?.loggedAt ?? null }
}
