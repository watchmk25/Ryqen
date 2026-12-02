import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compareSupabaseMigrationHistories } from '../scripts/supabaseMigrationDrift.mjs'

test('migration drift check reports local migrations that are missing remotely', () => {
  const result = compareSupabaseMigrationHistories([
    { version: '20260916120000', name: 'hardening', local: '20260916120000', remote: '20260916120000' },
    { version: '20260918120000', name: 'contract', local: '20260918120000', remote: null },
  ])

  assert.deepEqual(result, { localOnly: ['20260918120000_contract'], remoteOnly: [], matches: false })
})

for (const withLegacyCache of [false, true]) {
  const scenario = withLegacyCache ? 'ignores an existing cache' : 'creates no cache'
  test(`pooler fallback ${scenario} and keeps credentials out of output`, (t) => {
    const directory = mkdtempSync(fileURLToPath(new URL('./.drift-test-', import.meta.url)))
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const password = `synthetic-${randomUUID()}`
    const direct = `postgres://postgres:${password}@db.drifttest.supabase.co/postgres`
    const legacy = `postgres://postgres:${password}@legacy.invalid/postgres`
    const cacheName = 'ryqen-pooler-drifttest.txt'
    const cachePath = path.join(directory, cacheName)
    if (withLegacyCache) writeFileSync(cachePath, legacy)

    const stub = new URL('./fixtures/drift-database-stub.mjs', import.meta.url)
    const helper = new URL('../scripts/checkSupabaseMigrationDrift.mjs', import.meta.url)
    const result = spawnSync(process.execPath, ['--import', stub.href, fileURLToPath(helper)], {
      cwd: directory,
      env: { SystemRoot: process.env.SystemRoot, PATH: '', TEMP: directory, TMP: directory, TMPDIR: directory, SUPABASE_DB_URL: direct },
      encoding: 'utf8',
    })
    assert.ifError(result.error)
    for (const output of [result.stdout, result.stderr]) {
      assert.equal(output.includes(password), false, 'printed synthetic password')
      assert.equal(output.includes('postgres://'), false, 'printed database URL')
    }
    assert.equal(result.status, 0)
    assert.match(result.stderr, /direct connection failed[\s\S]*listed pooler migrations/)
    assert.match(result.stdout, /local and remote migration histories match/)
    assert.doesNotMatch(result.stderr, /legacy cache probed/)
    assert.deepEqual(readdirSync(directory), withLegacyCache ? [cacheName] : [])
    if (withLegacyCache) assert.ok(readFileSync(cachePath, 'utf8') === legacy, 'changed legacy cache')
  })
}

test('migration drift check accepts matching local and remote histories', () => {
  const result = compareSupabaseMigrationHistories([
    { version: '20260916120000', name: 'hardening', local: '20260916120000', remote: '20260916120000' },
    { version: '20260918120000', name: 'contract', local: '20260918120000', remote: '20260918120000' },
  ])

  assert.deepEqual(result, { localOnly: [], remoteOnly: [], matches: true })
})
