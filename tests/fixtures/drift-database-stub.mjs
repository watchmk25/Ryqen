import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'

const direct = process.env.SUPABASE_DB_URL
const pooler = new URL(direct)
pooler.hostname = 'aws-0-us-east-1.pooler.supabase.com'
pooler.username = 'postgres.drifttest'
pooler.port = '5432'

childProcess.spawnSync = (command, args) => {
  if (!['npx', 'npx.cmd'].includes(command) || args.slice(0, 4).join(' ') !== 'supabase migration list --db-url') {
    throw new Error('Unexpected migration command')
  }
  if (args[4] === direct) {
    console.error('stub: direct connection failed')
    return { status: 1, stderr: direct }
  }
  if (args[4] !== pooler.href) throw new Error('Unexpected migration database')
  console.error('stub: listed pooler migrations')
  return { status: 0, stdout: JSON.stringify([{ local: '123', remote: '123' }]) }
}

childProcess.spawn = (command, [url]) => {
  if (command !== 'psql') throw new Error('Unexpected probe command')
  if (new URL(url).hostname === 'legacy.invalid') console.error('stub: legacy cache probed')
  const child = new EventEmitter()
  process.nextTick(() => child.emit('exit', url === pooler.href ? 0 : 1))
  return child
}

// Make the helper's named ESM imports use these stubs in this child process only.
syncBuiltinESMExports()
