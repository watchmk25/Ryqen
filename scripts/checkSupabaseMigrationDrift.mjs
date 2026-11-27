import { spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareSupabaseMigrationHistories } from './supabaseMigrationDrift.mjs'

const command = process.platform === 'win32' ? 'npx.cmd' : 'npx'

// Direct Supabase database hosts resolve to IPv6 only; Supavisor answers on IPv4
// per region, so a machine without IPv6 has to be pointed at one of these.
const poolerRegions = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'sa-east-1',
  'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-central-2', 'eu-north-1',
  'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2',
]

function localDatabaseUrl() {
  const status = spawnSync(command, ['supabase', 'status', '-o', 'json', '--log-level', 'error'], { encoding: 'utf8' })
  if (status.error || status.status !== 0) return null
  try {
    const parsed = JSON.parse(status.stdout)
    return typeof parsed.DB_URL === 'string' && parsed.DB_URL.length > 0 ? parsed.DB_URL : null
  } catch {
    return null
  }
}

function migrationNames() {
  const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')
  const names = new Map()
  try {
    for (const file of readdirSync(directory)) {
      const match = /^(\d+)_(.+)\.sql$/.exec(file)
      if (match) names.set(match[1], match[2])
    }
  } catch {
    return names
  }
  return names
}

// `supabase migration list --output-format json` returns {local, remote, time}
// rows; the comparison needs a version and a label for each row.
function normalizeMigrations(rows) {
  const names = migrationNames()
  const applied = (value) => value != null && String(value).length > 0
  return rows.map((row) => {
    const version = String(applied(row.remote) ? row.remote : applied(row.local) ? row.local : (row.version ?? ''))
    return {
      version,
      name: names.get(version) ?? (row.name ?? ''),
      local: applied(row.local) ? row.local : null,
      remote: applied(row.remote) ? row.remote : null,
    }
  })
}

function readMigrations(databaseUrl) {
  const result = spawnSync(command, [
    'supabase', 'migration', 'list', '--db-url', databaseUrl, '--output-format', 'json', '--log-level', 'error',
  ], { encoding: 'utf8' })

  if (result.error || result.status !== 0) return { error: true }

  try {
    const parsed = JSON.parse(result.stdout)
    const rows = Array.isArray(parsed) ? parsed : parsed.migrations
    if (!Array.isArray(rows)) return { error: true }
    return { migrations: normalizeMigrations(rows) }
  } catch {
    return { error: true }
  }
}

function poolerCandidates(databaseUrl) {
  let url
  try {
    url = new URL(databaseUrl)
  } catch {
    return []
  }

  const match = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(url.hostname)
  if (!match) return []

  const ref = match[1]
  return poolerRegions.flatMap((region) => ['aws-0', 'aws-1'].map((cluster) => {
    const candidate = new URL(databaseUrl)
    candidate.hostname = `${cluster}-${region}.pooler.supabase.com`
    candidate.port = '5432'
    candidate.username = `postgres.${ref}`
    return candidate.toString()
  }))
}

function canConnect(databaseUrl) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('psql', [databaseUrl, '-A', '-t', '-c', 'select 1'], { stdio: 'ignore' })
    } catch {
      resolve(false)
      return
    }
    const timer = setTimeout(() => {
      child.kill()
      resolve(false)
    }, 12000)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

function cacheFile(databaseUrl) {
  try {
    const ref = new URL(databaseUrl).hostname.split('.')[1] ?? 'project'
    return path.join(os.tmpdir(), `ryqen-pooler-${ref}.txt`)
  } catch {
    return null
  }
}

async function resolvePooler(databaseUrl) {
  const cached = cacheFile(databaseUrl)
  if (cached) {
    try {
      const remembered = readFileSync(cached, 'utf8').trim()
      if (remembered && await canConnect(remembered)) return remembered
    } catch {
      // no cached pooler yet
    }
  }

  const candidates = poolerCandidates(databaseUrl)
  for (let index = 0; index < candidates.length; index += 8) {
    const batch = candidates.slice(index, index + 8)
    const reachable = await Promise.all(batch.map(async (candidate) => ({
      candidate,
      ok: await canConnect(candidate),
    })))
    const hit = reachable.find((entry) => entry.ok)
    if (hit) {
      if (cached) {
        try {
          writeFileSync(cached, `${hit.candidate}\n`)
        } catch {
          // caching is an optimisation only
        }
      }
      return hit.candidate
    }
  }

  return null
}

const remoteDatabaseUrl = process.env.SUPABASE_DB_URL
let databaseUrl = remoteDatabaseUrl || localDatabaseUrl()

if (!databaseUrl) {
  console.error('SUPABASE_DB_URL is required for this read-only remote migration drift check, and no local Supabase stack was found to compare against.')
  process.exitCode = 2
} else {
  if (!remoteDatabaseUrl) {
    console.log('SUPABASE_DB_URL is not set; comparing local migrations against the local Supabase database.')
  }

  let outcome = readMigrations(databaseUrl)

  if (outcome.error && remoteDatabaseUrl) {
    const poolerUrl = await resolvePooler(remoteDatabaseUrl)
    if (poolerUrl) {
      console.log('Direct database host is unreachable from here; comparing through the Supabase pooler.')
      databaseUrl = poolerUrl
      outcome = readMigrations(databaseUrl)
    }
  }

  if (outcome.error) {
    console.error('Could not read Supabase migration histories. Confirm SUPABASE_DB_URL and connectivity.')
    process.exitCode = 2
  } else {
    const comparison = compareSupabaseMigrationHistories(outcome.migrations)
    if (comparison.matches) {
      console.log(remoteDatabaseUrl
        ? 'Supabase local and remote migration histories match.'
        : 'Supabase local migrations match the local database history.')
    } else {
      if (comparison.localOnly.length > 0) {
        console.error(`Remote missing local migrations: ${comparison.localOnly.join(', ')}`)
      }
      if (comparison.remoteOnly.length > 0) {
        console.error(`Local missing remote migrations: ${comparison.remoteOnly.join(', ')}`)
      }
      process.exitCode = 1
    }
  }
}
