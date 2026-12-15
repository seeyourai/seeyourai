// Keep OpenClaw's SDK inside the host's own state folder.
//
// OpenClaw's SDK resolves its state folder (agent SQLite database, config, caches) from
// OPENCLAW_STATE_DIR / OPENCLAW_HOME and falls back to ~/.openclaw. A computer that also
// runs OpenClaw must never have its real state opened by a connector, so the host points
// both at its own stateDir before any OpenClaw module loads. DO_NOT_TRACK turns off the
// SDK's telemetry. Its file log would go to /tmp/openclaw by default, so a minimal
// openclaw.json in the state folder keeps it there too, at warn level. Call this before
// the first import of a plugin or the SDK.
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function isolateOpenClaw(stateDir, env = process.env) {
  const dir = resolve(stateDir)
  const real = join(homedir(), '.openclaw')
  if (dir === real || dir.startsWith(`${real}/`)) throw new Error(`stateDir ${dir} is inside OpenClaw's own state folder; use a folder of the connector's own`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  env.OPENCLAW_STATE_DIR = dir
  env.OPENCLAW_HOME = dir
  env.DO_NOT_TRACK = '1'
  const logging = { file: join(dir, 'logs', 'openclaw.log'), level: 'warn' }
  writeFileSync(join(dir, 'openclaw.json'), `${JSON.stringify({ logging }, null, 2)}\n`, { mode: 0o600 })
  return dir
}
