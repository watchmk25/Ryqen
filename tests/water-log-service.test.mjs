import assert from 'node:assert/strict'
import test from 'node:test'
import { WaterLogService } from '../src/application/waterLogService.ts'
import { createWaterLogStore } from '../src/data/waterLogStore.ts'
import {
  DEFAULT_HYDRATION_GOAL_ML,
  hydrationGoalMl,
  selectLatestWaterEntry,
  summarizeWaterLogs,
} from '../src/domain/hydration.ts'
import {
  initialWaterTrackerState,
  waterTrackerReducer,
} from '../src/hooks/waterTrackerState.ts'

const userId = 'user-1'
const date = '2026-11-25'

function entry(id, amountMl, loggedAt) {
  return { id, amountMl, loggedAt }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createFakeStore({ logs = [], profile = { weightKg: 70, activityLevel: 'intermediate' }, insertDelay = 0, latestDelay = 0 } = {}) {
  const state = {
    logs: logs.map((log) => ({ ...log })),
    profile,
    fail: { list: false, latest: false, insert: false, delete: false, profile: false },
    /** Simulates a write that reached the database even though the response was lost. */
    insertLandsThenThrows: false,
    deleteLandsThenThrows: false,
    insertEchoesNothing: false,
    calls: [],
    activeInserts: 0,
    maxActiveInserts: 0,
    insertSeq: 0,
  }

  function storedLog(amountMl) {
    state.insertSeq += 1
    return {
      id: `inserted-${state.insertSeq}`,
      amountMl,
      loggedAt: new Date(Date.UTC(2026, 10, 25, 9, 0, state.insertSeq)).toISOString(),
    }
  }

  return {
    state,
    async listDayLogs(callUserId, callDate) {
      state.calls.push(['list', callUserId, callDate])
      if (state.fail.list) throw new Error('list failed')
      return state.logs.map((log) => ({ ...log }))
    },
    async findLatestLog(callUserId, callDate) {
      state.calls.push(['latest', callUserId, callDate])
      if (state.fail.latest) throw new Error('latest failed')
      if (latestDelay) await delay(latestDelay)
      return selectLatestWaterEntry(state.logs)
    },
    async insertLog(callUserId, callDate, amountMl) {
      state.calls.push(['insert', callUserId, callDate, amountMl])
      state.activeInserts += 1
      state.maxActiveInserts = Math.max(state.maxActiveInserts, state.activeInserts)
      try {
        if (insertDelay) await delay(insertDelay)
        if (state.fail.insert && state.insertLandsThenThrows) {
          const log = storedLog(amountMl)
          state.logs.push(log)
          throw new Error('insert response lost')
        }
        if (state.fail.insert) throw new Error('insert failed')
        if (state.insertEchoesNothing) return null
        const log = storedLog(amountMl)
        state.logs.push(log)
        return { id: log.id }
      } finally {
        state.activeInserts -= 1
      }
    },
    async deleteLog(callUserId, logId) {
      state.calls.push(['delete', callUserId, logId])
      if (state.fail.delete && state.deleteLandsThenThrows) {
        state.logs = state.logs.filter((log) => log.id !== logId)
        throw new Error('delete response lost')
      }
      if (state.fail.delete) throw new Error('delete failed')
      const index = state.logs.findIndex((log) => log.id === logId)
      if (index === -1) return false
      state.logs.splice(index, 1)
      return true
    },
    async loadHydrationProfile() {
      state.calls.push(['profile'])
      if (state.fail.profile) throw new Error('profile failed')
      return state.profile
    },
  }
}

function createFakeClient({ rows = [], profileRows = [], error = null } = {}) {
  const calls = []
  const ownedRows = rows.map((row) => ({ ...row }))
  const state = { zeroRowWrites: false, writeError: null }

  function resolve(data) {
    if (error) return Promise.resolve({ data: null, error })
    return Promise.resolve({ data, error: null })
  }

  function readQuery(table) {
    const call = { table, operation: 'select', columns: null, filters: [], orders: [], limit: null }
    calls.push(call)
    const query = {
      select(columns) {
        call.columns = columns
        return query
      },
      eq(column, value) {
        call.filters.push([column, value])
        return query
      },
      order(column, options) {
        call.orders.push([column, options])
        return query
      },
      limit(count) {
        call.limit = count
        return query
      },
      then(onfulfilled, onrejected) {
        return resolve(table === 'water_logs' ? ownedRows : profileRows).then(onfulfilled, onrejected)
      },
    }
    return query
  }

  function writeQuery(table, operation, row) {
    const call = { table, operation, row, filters: [], columns: null }
    calls.push(call)
    const query = {
      eq(column, value) {
        call.filters.push([column, value])
        return query
      },
      select(columns) {
        call.columns = columns
        return query
      },
      then(onfulfilled, onrejected) {
        if (state.writeError) {
          return Promise.resolve({ data: null, error: { message: state.writeError } }).then(onfulfilled, onrejected)
        }
        if (state.zeroRowWrites) return resolve([]).then(onfulfilled, onrejected)

        if (operation === 'insert') {
          const saved = { id: `saved-${ownedRows.length + 1}`, logged_at: null, ...row }
          ownedRows.push(saved)
          return resolve([{ id: saved.id }]).then(onfulfilled, onrejected)
        }

        const logId = call.filters.find(([column]) => column === 'id')?.[1]
        const owner = call.filters.find(([column]) => column === 'user_id')?.[1]
        const index = ownedRows.findIndex((candidate) => {
          const owned = candidate.user_id === undefined || candidate.user_id === owner
          return candidate.id === logId && owned
        })
        // RLS filters rows the caller does not own without raising an error.
        if (index === -1) return resolve([]).then(onfulfilled, onrejected)
        const [removed] = ownedRows.splice(index, 1)
        return resolve([{ id: removed.id }]).then(onfulfilled, onrejected)
      },
    }
    return query
  }

  return {
    calls,
    rows: ownedRows,
    state,
    from(table) {
      return {
        select(columns) {
          return readQuery(table).select(columns)
        },
        insert(row) {
          return writeQuery(table, 'insert', row)
        },
        delete() {
          return writeQuery(table, 'delete', null)
        },
      }
    },
  }
}

test('hydration summary and goal come from stored rows and profile', () => {
  const entries = [
    entry('log-1', 250, '2026-11-25T07:00:00.000Z'),
    entry('log-2', 500, '2026-11-25T09:00:00.000Z'),
  ]

  assert.deepEqual(summarizeWaterLogs(entries), { totalMl: 750, lastLogAt: '2026-11-25T09:00:00.000Z' })
  assert.equal(summarizeWaterLogs([]).totalMl, 0)
  assert.equal(hydrationGoalMl(70, 'advanced'), 2660)
  assert.equal(hydrationGoalMl(70, 'beginner'), 2100)
  assert.equal(hydrationGoalMl(null, 'advanced'), DEFAULT_HYDRATION_GOAL_ML)
})

test('unsupported activity levels use the default multiplier and inherited names never leak in', () => {
  const intermediate = Math.round(70 * 33)

  assert.equal(hydrationGoalMl(70, 'intermediate'), intermediate)
  assert.equal(hydrationGoalMl(70, 'expert'), intermediate)
  assert.equal(hydrationGoalMl(70, 'Advanced'), intermediate)
  assert.equal(hydrationGoalMl(70, ''), intermediate)
  assert.equal(hydrationGoalMl(70, 'toString'), intermediate)
  assert.equal(hydrationGoalMl(70, 'constructor'), intermediate)
  assert.equal(hydrationGoalMl(70, '__proto__'), intermediate)
  assert.equal(hydrationGoalMl(70, 'hasOwnProperty'), intermediate)
})

test('a goal that rounds to zero or overflows falls back to the default', () => {
  assert.equal(hydrationGoalMl(0.01, 'beginner'), DEFAULT_HYDRATION_GOAL_ML)
  assert.equal(hydrationGoalMl(0.01, 'toString'), DEFAULT_HYDRATION_GOAL_ML)
  assert.equal(hydrationGoalMl(Number.MAX_VALUE, 'advanced'), DEFAULT_HYDRATION_GOAL_ML)
  assert.equal(hydrationGoalMl(1, 'beginner'), 30)
})

test('rows without a timestamp still count toward the total', () => {
  const entries = [
    entry('log-1', 250, null),
    entry('log-2', 500, '2026-11-25T09:00:00.000Z'),
  ]

  assert.deepEqual(summarizeWaterLogs(entries), { totalMl: 750, lastLogAt: '2026-11-25T09:00:00.000Z' })
  assert.deepEqual(summarizeWaterLogs([entry('log-1', 250, null)]), { totalMl: 250, lastLogAt: null })
})

test('undo prefers a timed entry over an untimed one and stays deterministic', () => {
  const timed = entry('log-2', 500, '2026-11-25T09:00:00.000Z')
  const untimed = entry('zzz-untimed', 250, null)

  assert.equal(selectLatestWaterEntry([untimed, timed]).id, 'log-2')
  assert.equal(selectLatestWaterEntry([entry('a-untimed', 250, null), entry('b-untimed', 150, null)]).id, 'b-untimed')
  assert.equal(selectLatestWaterEntry([entry('log-1', 250, '2026-11-25T09:00:00.000Z'), entry('log-2', 500, '2026-11-25T09:00:00.000Z')]).id, 'log-2')
  assert.equal(selectLatestWaterEntry([]), null)
})

test('loading today reports the stored total, latest time, and goal', async () => {
  const store = createFakeStore({
    logs: [
      entry('log-1', 250, '2026-11-25T07:00:00.000Z'),
      entry('log-2', 500, '2026-11-25T09:00:00.000Z'),
    ],
    profile: { weightKg: 70, activityLevel: 'advanced' },
  })

  const outcome = await new WaterLogService(store).loadToday(userId, date)

  assert.equal(outcome.ok, true)
  assert.deepEqual(outcome.state, {
    totalMl: 750,
    lastLogAt: '2026-11-25T09:00:00.000Z',
    goalMl: 2660,
  })
  assert.equal(outcome.changed, false)
})

test('a confirmed empty day is a zero total, not an unknown one', async () => {
  const outcome = await new WaterLogService(createFakeStore({ logs: [] })).loadToday(userId, date)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.state.totalMl, 0)
  assert.equal(outcome.state.lastLogAt, null)
})

test('a failed log load reports an unknown total instead of inventing zero', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.list = true

  const outcome = await new WaterLogService(store).loadToday(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.state, null)
  assert.equal(outcome.failure.operation, 'load')
  assert.equal(outcome.failure.kind, 'error')
  assert.equal(outcome.failure.totalUnknown, true)
  assert.match(outcome.failure.message, /Couldn't load today's hydration/)
})

test('adding water reports the total confirmed by the stored rows', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })

  const outcome = await new WaterLogService(store).addWater(userId, date, 500)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.changed, true)
  assert.equal(outcome.state.totalMl, 750)
  assert.equal(outcome.state.lastLogAt, store.state.logs[1].loggedAt)
  assert.equal(outcome.state.goalMl, Math.round(70 * 33))
  assert.deepEqual(store.state.calls.map((call) => call[0]), ['insert', 'list', 'profile'])
})

test('a failed insert is reported as unconfirmed, never as a certain failure', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.insert = true

  const outcome = await new WaterLogService(store).addWater(userId, date, 500)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.operation, 'log')
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.failure.totalUnknown, false)
  assert.equal(outcome.state.totalMl, 250)
  assert.match(outcome.failure.message, /may still have been saved/)
  assert.doesNotMatch(outcome.failure.message, /wasn't saved|not saved|try again/i)
  assert.deepEqual(store.state.logs.map((log) => [log.id, log.amountMl]), [['log-1', 250]])
})

test('an insert whose response was lost but whose row landed shows the stored total', async () => {
  const store = createFakeStore({ logs: [] })
  store.state.fail.insert = true
  store.state.insertLandsThenThrows = true

  const outcome = await new WaterLogService(store).addWater(userId, date, 500)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.state.totalMl, 500)
  assert.equal(store.state.logs.length, 1)
  assert.match(outcome.failure.message, /may still have been saved/)
})

test('an ambiguous insert with an unreadable total reports both facts', async () => {
  const store = createFakeStore({ logs: [] })
  store.state.fail.insert = true
  store.state.fail.list = true

  const outcome = await new WaterLogService(store).addWater(userId, date, 250)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.failure.totalUnknown, true)
  assert.equal(outcome.state, null)
  assert.match(outcome.failure.message, /couldn't be read/)
  assert.match(outcome.failure.message, /Refresh/)
})

test('a confirmed save whose total cannot be refreshed is reported as saved, not confirmed', async () => {
  const store = createFakeStore({ logs: [] })
  store.state.fail.list = true

  const outcome = await new WaterLogService(store).addWater(userId, date, 250)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.operation, 'log')
  assert.equal(outcome.failure.kind, 'error')
  assert.equal(outcome.failure.totalUnknown, true)
  assert.equal(outcome.state, null)
  assert.match(outcome.failure.message, /saved, but today's total couldn't be refreshed/)
  assert.equal(store.state.logs.length, 1)
})

test('undo removes the latest entry and returns the remaining stored total', async () => {
  const store = createFakeStore({
    logs: [
      entry('log-1', 250, '2026-11-25T07:00:00.000Z'),
      entry('log-2', 500, '2026-11-25T09:00:00.000Z'),
    ],
  })

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.changed, true)
  assert.equal(outcome.state.totalMl, 250)
  assert.deepEqual(store.state.logs.map((log) => log.id), ['log-1'])
  assert.deepEqual(store.state.calls.filter((call) => call[0] === 'delete'), [['delete', userId, 'log-2']])
})

test('undo can remove an untimed entry when nothing is timed', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, null)] })

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.state.totalMl, 0)
  assert.deepEqual(store.state.calls.filter((call) => call[0] === 'delete'), [['delete', userId, 'log-1']])
})

test('a zero-row insert is reported as a confirmed non-save, not an ambiguous one', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.insertEchoesNothing = true

  const outcome = await new WaterLogService(store).addWater(userId, date, 500)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'error')
  assert.equal(outcome.failure.totalUnknown, false)
  assert.equal(outcome.state.totalMl, 250)
  assert.match(outcome.failure.message, /not saved/)
  assert.doesNotMatch(outcome.failure.message, /may still/)
  assert.equal(store.state.logs.length, 1)
})

test('a failed latest-entry lookup deletes nothing and reports an error', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.latest = true

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.state, null)
  assert.equal(outcome.failure.operation, 'undo')
  assert.equal(outcome.failure.kind, 'error')
  assert.equal(outcome.failure.totalUnknown, false)
  assert.match(outcome.failure.message, /Couldn't read today's water entries/)
  assert.equal(store.state.calls.filter((call) => call[0] === 'delete').length, 0)
  assert.equal(store.state.logs.length, 1)
})

test('a failed delete is reported as unconfirmed with the refreshed total', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.delete = true

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.state.totalMl, 250)
  assert.match(outcome.failure.message, /Couldn't confirm the undo/)
  assert.equal(store.state.logs.length, 1)
})

test('a delete whose response was lost still shows the total the rows now have', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.delete = true
  store.state.deleteLandsThenThrows = true

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.state.totalMl, 0)
  assert.match(outcome.failure.message, /may already be gone/)
  assert.doesNotMatch(outcome.failure.message, /wasn't removed|nothing was removed/i)
})

test('a zero-row delete is a notice, not a success, and does not claim the entry is gone', async () => {
  const store = createFakeStore({ logs: [] })
  // The entry disappeared between the lookup and the delete, as a concurrent
  // device or an RLS-filtered row would look.
  store.findLatestLog = async () => entry('log-gone', 250, '2026-11-25T09:00:00.000Z')

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.changed, undefined)
  assert.equal(outcome.failure.kind, 'notice')
  assert.equal(outcome.failure.totalUnknown, false)
  assert.match(outcome.failure.message, /no entry was removed/)
  assert.match(outcome.failure.message, /latest total read from the database/)
  assert.doesNotMatch(outcome.failure.message, /no longer in your water log|is gone|was removed from/i)
  assert.equal(outcome.state.totalMl, 0)
})

test('a zero-row delete followed by a successful refresh reports the latest total', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 500, '2026-11-25T11:00:00.000Z')] })
  store.findLatestLog = async () => entry('log-gone', 250, '2026-11-25T09:00:00.000Z')

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'notice')
  assert.equal(outcome.failure.totalUnknown, false)
  assert.equal(outcome.state.totalMl, 500)
  assert.equal(store.state.logs.length, 1)
  assert.equal(store.state.calls.filter((call) => call[0] === 'delete').length, 1)
})

test('a zero-row delete whose total refresh fails does not claim the total was refreshed', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 500, '2026-11-25T11:00:00.000Z')] })
  store.findLatestLog = async () => entry('log-gone', 250, '2026-11-25T09:00:00.000Z')
  store.state.fail.list = true

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.changed, undefined)
  assert.equal(outcome.failure.kind, 'notice')
  assert.equal(outcome.failure.totalUnknown, true)
  assert.equal(outcome.state, null)
  assert.match(outcome.failure.message, /no entry was removed/)
  assert.match(outcome.failure.message, /couldn't be read/)
  assert.doesNotMatch(outcome.failure.message, /refreshed|latest total read/i)
  assert.equal(store.state.logs.length, 1)
})

test('undo with no entries reports a notice without deleting anything', async () => {
  const store = createFakeStore({ logs: [] })

  const outcome = await new WaterLogService(store).undoLast(userId, date)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'notice')
  assert.match(outcome.failure.message, /no water logged today to undo/)
  assert.equal(outcome.state.totalMl, 0)
  assert.equal(store.state.calls.filter((call) => call[0] === 'delete').length, 0)
})

test('non-positive amounts are rejected before any write', async () => {
  const store = createFakeStore()

  const outcome = await new WaterLogService(store).addWater(userId, date, 0)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'error')
  assert.match(outcome.failure.message, /valid water amount/)
  assert.equal(store.state.calls.length, 0)
})

test('a profile query failure before any goal was loaded falls back to the default', async () => {
  const store = createFakeStore({ logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')] })
  store.state.fail.profile = true

  const outcome = await new WaterLogService(store).loadToday(userId, date)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.state.totalMl, 250)
  assert.equal(outcome.state.goalMl, DEFAULT_HYDRATION_GOAL_ML)
})

test('a later profile failure keeps the goal that already loaded', async () => {
  const store = createFakeStore({
    logs: [entry('log-1', 250, '2026-11-25T07:00:00.000Z')],
    profile: { weightKg: 70, activityLevel: 'advanced' },
  })
  const service = new WaterLogService(store)

  const first = await service.loadToday(userId, date)
  assert.equal(first.state.goalMl, 2660)

  store.state.fail.profile = true
  const second = await service.addWater(userId, date, 250)

  assert.equal(second.ok, true)
  assert.equal(second.state.totalMl, 500)
  assert.equal(second.state.goalMl, 2660)
})

test('a missing profile row yields the default goal rather than a failure', async () => {
  const store = createFakeStore({ logs: [], profile: null })

  const outcome = await new WaterLogService(store).loadToday(userId, date)

  assert.equal(outcome.ok, true)
  assert.equal(outcome.state.goalMl, DEFAULT_HYDRATION_GOAL_ML)
})

test('repeated add taps are serialized and each total reflects stored rows', async () => {
  const store = createFakeStore({ logs: [], insertDelay: 5 })
  const service = new WaterLogService(store)

  const outcomes = await Promise.all([
    service.addWater(userId, date, 150),
    service.addWater(userId, date, 250),
  ])

  assert.equal(store.state.maxActiveInserts, 1)
  assert.deepEqual(outcomes.map((outcome) => outcome.ok), [true, true])
  assert.deepEqual(outcomes.map((outcome) => outcome.state.totalMl), [150, 400])
  assert.equal(store.state.logs.length, 2)
})

test('repeated undo taps remove different entries instead of the same one', async () => {
  const store = createFakeStore({
    logs: [
      entry('log-1', 250, '2026-11-25T07:00:00.000Z'),
      entry('log-2', 500, '2026-11-25T08:00:00.000Z'),
      entry('log-3', 700, '2026-11-25T09:00:00.000Z'),
    ],
    latestDelay: 5,
  })
  const service = new WaterLogService(store)

  const outcomes = await Promise.all([service.undoLast(userId, date), service.undoLast(userId, date)])

  assert.deepEqual(
    store.state.calls.filter((call) => call[0] === 'delete').map((call) => call[2]),
    ['log-3', 'log-2'],
  )
  assert.deepEqual(outcomes.map((outcome) => outcome.state.totalMl), [750, 250])
  assert.deepEqual(store.state.logs.map((log) => log.id), ['log-1'])
})

test('water log store scopes every query to the owner and date', async () => {
  const client = createFakeClient({
    rows: [
      { id: 'log-1', amount_ml: 250, logged_at: '2026-11-25T07:00:00.000Z' },
      { id: 'log-2', amount_ml: 500, logged_at: '2026-11-25T09:00:00.000Z' },
    ],
    profileRows: [{ weight_kg: 80, activity_level: 'advanced' }],
  })
  const store = createWaterLogStore(client)

  const entries = await store.listDayLogs(userId, date)
  assert.deepEqual(entries, [
    { id: 'log-1', amountMl: 250, loggedAt: '2026-11-25T07:00:00.000Z' },
    { id: 'log-2', amountMl: 500, loggedAt: '2026-11-25T09:00:00.000Z' },
  ])
  assert.deepEqual(client.calls[0], {
    table: 'water_logs',
    operation: 'select',
    columns: 'id,amount_ml,logged_at',
    filters: [['user_id', userId], ['date', date]],
    orders: [['logged_at', { ascending: false }], ['id', { ascending: false }]],
    limit: null,
  })

  await store.findLatestLog(userId, date)
  assert.equal(client.calls[1].table, 'water_logs')

  const inserted = await store.insertLog(userId, date, 500)
  assert.equal(inserted.id, 'saved-3')
  assert.deepEqual(client.calls[2], {
    table: 'water_logs',
    operation: 'insert',
    row: { user_id: userId, amount_ml: 500, date },
    filters: [],
    columns: 'id',
  })

  assert.equal(await store.deleteLog(userId, 'log-2'), true)
  assert.deepEqual(client.calls[3].filters, [['id', 'log-2'], ['user_id', userId]])
  assert.equal(client.calls[3].columns, 'id')

  assert.deepEqual(await store.loadHydrationProfile(userId), { weightKg: 80, activityLevel: 'advanced' })
})

test('a null logged_at does not break loading the day', async () => {
  const client = createFakeClient({
    rows: [
      { id: 'log-1', amount_ml: 250, logged_at: null },
      { id: 'log-2', amount_ml: 500, logged_at: '2026-11-25T09:00:00.000Z' },
    ],
  })
  const store = createWaterLogStore(client)

  const entries = await store.listDayLogs(userId, date)
  assert.deepEqual(entries, [
    { id: 'log-1', amountMl: 250, loggedAt: null },
    { id: 'log-2', amountMl: 500, loggedAt: '2026-11-25T09:00:00.000Z' },
  ])
  assert.deepEqual(summarizeWaterLogs(entries), { totalMl: 750, lastLogAt: '2026-11-25T09:00:00.000Z' })

  // PostgREST returns NULLS FIRST for a descending order, so the untimed row
  // arrives first; the store must still choose the timed one for undo.
  const latest = await store.findLatestLog(userId, date)
  assert.equal(latest.id, 'log-2')
})

test('deleteLog reports false when Supabase deletes no row', async () => {
  const client = createFakeClient({ rows: [{ id: 'log-1', amount_ml: 250, logged_at: null }] })
  const store = createWaterLogStore(client)

  assert.equal(await store.deleteLog(userId, 'missing-row'), false)

  client.state.zeroRowWrites = true
  assert.equal(await store.deleteLog(userId, 'log-1'), false)
})

test('deleteLog refuses to confirm a row owned by someone else', async () => {
  const client = createFakeClient({ rows: [{ id: 'log-1', amount_ml: 250, logged_at: null, user_id: 'user-2' }] })
  const store = createWaterLogStore(client)

  assert.equal(await store.deleteLog(userId, 'log-1'), false)
  assert.equal(client.rows.length, 1)
})

test('insertLog reports a null result when PostgREST confirms no stored row', async () => {
  const client = createFakeClient()
  client.state.zeroRowWrites = true
  const store = createWaterLogStore(client)

  assert.equal(await store.insertLog(userId, date, 250), null)
})

test('water log store rejects when Supabase returns an error', async () => {
  const store = createWaterLogStore(createFakeClient({ error: { message: 'permission denied' } }))

  await assert.rejects(store.listDayLogs(userId, date), /List water logs: permission denied/)
  await assert.rejects(store.findLatestLog(userId, date), /List water logs: permission denied/)
  await assert.rejects(store.insertLog(userId, date, 250), /Insert water log: permission denied/)
  await assert.rejects(store.deleteLog(userId, 'log-1'), /Delete water log: permission denied/)
  await assert.rejects(store.loadHydrationProfile(userId), /Load hydration profile: permission denied/)
})

test('a store-level write error is reported by the service without inventing success', async () => {
  const client = createFakeClient({ rows: [] })
  client.state.writeError = 'permission denied'
  const service = new WaterLogService(createWaterLogStore(client))

  const outcome = await service.addWater(userId, date, 250)

  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.kind, 'unconfirmed')
  assert.equal(outcome.state.totalMl, 0)
})

test('a missing hydration profile yields no weight and the default goal', async () => {
  const store = createWaterLogStore(createFakeClient())
  assert.equal(await store.loadHydrationProfile(userId), null)

  const zeroWeight = createWaterLogStore(createFakeClient({ profileRows: [{ weight_kg: 0, activity_level: 'advanced' }] }))
  assert.deepEqual(await zeroWeight.loadHydrationProfile(userId), { weightKg: null, activityLevel: 'advanced' })
  assert.equal(hydrationGoalMl(null, null), DEFAULT_HYDRATION_GOAL_ML)
})

test('a confirmed zero total and an unknown total look different', () => {
  const zero = waterTrackerReducer(initialWaterTrackerState, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 0, lastLogAt: null, goalMl: 2500 }, changed: false },
  })
  assert.equal(zero.totalMl, 0)
  assert.equal(zero.loaded, true)

  const unknown = waterTrackerReducer(initialWaterTrackerState, {
    type: 'outcome_applied',
    outcome: {
      ok: false,
      state: null,
      failure: {
        operation: 'load',
        kind: 'error',
        message: "Couldn't load today's hydration",
        totalUnknown: true,
      },
    },
  })
  assert.equal(unknown.totalMl, null)
  assert.equal(unknown.loaded, false)
})

test('the component state ignores a second tap while an operation is pending', () => {
  const started = waterTrackerReducer(initialWaterTrackerState, { type: 'operation_started' })
  assert.equal(started.pending, true)

  const repeated = waterTrackerReducer(started, { type: 'operation_started' })
  assert.equal(repeated, started, 'repeated taps must not restart the operation')
})

test('loading is released on failure, thrown operations, and success', () => {
  const started = waterTrackerReducer(initialWaterTrackerState, { type: 'operation_started' })

  const failed = waterTrackerReducer(started, {
    type: 'outcome_applied',
    outcome: {
      ok: false,
      state: { totalMl: 250, lastLogAt: null, goalMl: 2500 },
      failure: { operation: 'log', kind: 'unconfirmed', message: 'may still have been saved', totalUnknown: false },
    },
  })
  assert.equal(failed.pending, false)
  assert.equal(failed.notice.kind, 'unconfirmed')
  assert.equal(failed.totalMl, 250)

  const threw = waterTrackerReducer(started, { type: 'operation_threw' })
  assert.equal(threw.pending, false)
  assert.equal(threw.totalMl, null)
  assert.equal(threw.notice.kind, 'unconfirmed')

  const succeeded = waterTrackerReducer(started, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 500, lastLogAt: null, goalMl: 2500 }, changed: true },
  })
  assert.equal(succeeded.pending, false)
  assert.equal(succeeded.notice, null)
  assert.equal(succeeded.totalMl, 500)
})

test('an unconfirmed failure with an unreadable total clears the shown number', () => {
  const known = waterTrackerReducer(initialWaterTrackerState, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 500, lastLogAt: null, goalMl: 2500 }, changed: true },
  })

  const ambiguous = waterTrackerReducer(known, {
    type: 'outcome_applied',
    outcome: {
      ok: false,
      state: null,
      failure: { operation: 'undo', kind: 'unconfirmed', message: 'may already be gone', totalUnknown: true },
    },
  })

  assert.equal(ambiguous.totalMl, null)
  assert.equal(ambiguous.notice.kind, 'unconfirmed')
})

test('a refresh restores a known total and clears the previous notice', () => {
  const failed = waterTrackerReducer(initialWaterTrackerState, {
    type: 'outcome_applied',
    outcome: {
      ok: false,
      state: null,
      failure: { operation: 'load', kind: 'error', message: 'load failed', totalUnknown: true },
    },
  })
  assert.equal(failed.totalMl, null)

  const refreshed = waterTrackerReducer(failed, {
    type: 'operation_started',
  })
  const loaded = waterTrackerReducer(refreshed, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 750, lastLogAt: null, goalMl: 2500 }, changed: false },
  })

  assert.equal(loaded.pending, false)
  assert.equal(loaded.totalMl, 750)
  assert.equal(loaded.notice, null)
  assert.equal(loaded.loaded, true)
})

test('a goal change is applied even when the total does not move', () => {
  const base = waterTrackerReducer(initialWaterTrackerState, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 750, lastLogAt: null, goalMl: 2500 }, changed: false },
  })

  const regoaled = waterTrackerReducer(base, {
    type: 'outcome_applied',
    outcome: { ok: true, state: { totalMl: 750, lastLogAt: null, goalMl: 2660 }, changed: false },
  })

  assert.equal(regoaled.totalMl, 750)
  assert.equal(regoaled.goalMl, 2660)
})
