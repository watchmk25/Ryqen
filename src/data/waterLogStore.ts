import { selectLatestWaterEntry, type HydrationProfile, type WaterLogEntry } from '../domain/hydration'

type DatabaseRow = Record<string, unknown>
type QueryResult = { data: unknown; error: { message: string } | null }

export interface WaterLogReadQuery {
  eq(column: string, value: string): WaterLogReadQuery
  order(column: string, options: { ascending: boolean }): WaterLogReadQuery
  limit(count: number): WaterLogReadQuery
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>
}

/** A write that asks PostgREST to echo the affected rows back for confirmation. */
export interface WaterLogWriteQuery {
  eq(column: string, value: string): WaterLogWriteQuery
  select(columns: string): WaterLogReadQuery
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>
}

export interface WaterLogTable {
  select(columns: string): WaterLogReadQuery
  insert(row: { user_id: string; amount_ml: number; date: string }): WaterLogWriteQuery
  delete(): WaterLogWriteQuery
}

export interface WaterLogClient {
  from(table: 'water_logs' | 'hunter_profile'): WaterLogTable
}

export interface WaterLogStore {
  listDayLogs(userId: string, date: string): Promise<WaterLogEntry[]>
  /** Latest entry by timestamp; untimed rows are only returned when nothing is timed. */
  findLatestLog(userId: string, date: string): Promise<WaterLogEntry | null>
  /** Resolves with the id PostgREST echoed back, or null when it stored no row. */
  insertLog(userId: string, date: string, amountMl: number): Promise<{ id: string } | null>
  /** True only when the delete echoed exactly the requested row back. */
  deleteLog(userId: string, logId: string): Promise<boolean>
  /** Null means the profile row is missing; a query failure rejects. */
  loadHydrationProfile(userId: string): Promise<HydrationProfile | null>
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`Invalid ${field} returned from Supabase`)
  return value
}

function requireNumber(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${field} returned from Supabase`)
  return parsed
}

function optionalTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  throw new Error('Invalid water_logs.logged_at returned from Supabase')
}

function mapEntry(row: DatabaseRow): WaterLogEntry {
  return {
    id: requireString(row.id, 'water_logs.id'),
    amountMl: requireNumber(row.amount_ml, 'water_logs.amount_ml'),
    loggedAt: optionalTimestamp(row.logged_at),
  }
}

function unwrap(result: QueryResult, operation: string): unknown {
  if (result.error) throw new Error(`${operation}: ${result.error.message}`)
  return result.data
}

function asRows(data: unknown): DatabaseRow[] {
  return Array.isArray(data) ? data.map((row) => row as DatabaseRow) : []
}

/** Owner-scoped water log access. Every read and write surfaces Supabase errors. */
export function createWaterLogStore(client: WaterLogClient): WaterLogStore {
  async function listDayLogs(userId: string, date: string): Promise<WaterLogEntry[]> {
    const result = await client
      .from('water_logs')
      .select('id,amount_ml,logged_at')
      .eq('user_id', userId)
      .eq('date', date)
      .order('logged_at', { ascending: false })
      .order('id', { ascending: false })
    return asRows(unwrap(result, 'List water logs')).map(mapEntry)
  }

  return {
    listDayLogs,

    async findLatestLog(userId, date) {
      return selectLatestWaterEntry(await listDayLogs(userId, date))
    },

    async insertLog(userId, date, amountMl) {
      const result = await client
        .from('water_logs')
        .insert({ user_id: userId, amount_ml: amountMl, date })
        .select('id')
      const rows = asRows(unwrap(result, 'Insert water log'))
      if (rows.length === 0) return null
      return { id: requireString(rows[0].id, 'water_logs.id') }
    },

    async deleteLog(userId, logId) {
      const result = await client
        .from('water_logs')
        .delete()
        .eq('id', logId)
        .eq('user_id', userId)
        .select('id')
      const rows = asRows(unwrap(result, 'Delete water log'))
      // RLS silently removes rows the caller does not own and a concurrent
      // device may have already deleted the row, so only an echoed id confirms it.
      return rows.some((row) => row.id === logId)
    },

    async loadHydrationProfile(userId) {
      const result = await client
        .from('hunter_profile')
        .select('weight_kg, activity_level')
        .eq('user_id', userId)
        .limit(1)
      const rows = asRows(unwrap(result, 'Load hydration profile'))
      if (rows.length === 0) return null
      const row = rows[0]
      const weight = typeof row.weight_kg === 'number' ? row.weight_kg : Number(row.weight_kg)
      return {
        weightKg: Number.isFinite(weight) && weight > 0 ? weight : null,
        activityLevel: typeof row.activity_level === 'string' ? row.activity_level : null,
      }
    },
  }
}
