// How the dashboard starts `seeyourai update`. The update restarts the dashboard, so it
// must not be the dashboard's child: a service manager may end a job's children with it.
// So it is started as a job of its own, beside the dashboard's:
//
//   macOS   a one-shot LaunchAgent (its plist in <home>/.watchdog, not in LaunchAgents, so it
//           is never loaded again at login), under a label of its own per harness home.
//   Linux   systemd-run --user --collect: a transient unit, outside the dashboard's cgroup.
//   else    a detached process in its own session, as a last resort.

import { createHash } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execCapture, type ExecResult } from '../lib/system/proc.ts'
import { real } from '../lib/system/service-file.ts'
import { DAEMON_LABEL } from '../lib/system/daemon-unit.ts'
import { xmlEscape as xml } from '../lib/core/xml.ts'

export type JobExec = (cmd: string[]) => Promise<ExecResult>

export interface JobStart {
  /** How it was started, for the run record. */
  how: 'launchd' | 'systemd' | 'detached'
  /** Its pid, when known at once (a detached process). */
  pid?: number
  /** Its launchd label or systemd unit. */
  name?: string
}

/**
 * What the job's environment keeps of the dashboard's: enough to run git and bun as this account,
 * including through a proxy, with this account's XDG config (git reads ~/.config/git from it) and
 * npm registry settings (bun reads them), in its time zone and language.
 */
const KEEP = new Set(['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'SSH_AUTH_SOCK', 'LANG', 'TZ'])
const KEEP_PROXY = /^(https?|all|no)_proxy$/i
const KEEP_PREFIX = /^(LC_|SEEYOURAI_|XDG_|npm_config_|NPM_CONFIG_)/
export function jobEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string' && (KEEP.has(k) || KEEP_PROXY.test(k) || KEEP_PREFIX.test(k))) out[k] = v
  }
  return out
}

/** How the running update was started, as it can tell from its own environment. */
export function launchedHow(env: Record<string, string | undefined>): 'launchd' | 'systemd' | 'detached' {
  if (/^ai\.seeyour\.(update|worker-maintenance)\./.test(env.XPC_SERVICE_NAME ?? '')) return 'launchd'
  if ((env.INVOCATION_ID ?? '') !== '' && env.SEEYOURAI_UPDATE_JOB === '1') return 'systemd'
  return 'detached'
}

/** The job's plist, beside the home's update files. */
export const updateJobPlistPath = (home: string, purpose = 'update') => join(home, '.watchdog', `${purpose}-job.plist`)


/** This home's update job label: never the dashboard's, never another home's. */
export function updateJobLabel(home: string, purpose = 'update'): string {
  const label = `ai.seeyour.${purpose}.${createHash('sha256').update(real(home)).digest('hex').slice(0, 12)}`
  if (label === DAEMON_LABEL) throw new Error('update job label collides with the dashboard') // cannot happen; says so if it ever does
  return label
}

export function updateJobPlist(label: string, cmd: string[], env: Record<string, string | undefined>, logFile: string): string {
  const vars = Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(e[0]))
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<!-- One run of seeyourai update, started by the dashboard. Safe to delete once it has finished. -->',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key><string>${xml(label)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...cmd.map(a => `    <string>${xml(a)}</string>`),
    '  </array>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    ...vars.map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`),
    '  </dict>',
    `  <key>StandardOutPath</key><string>${xml(logFile)}</string>`,
    `  <key>StandardErrorPath</key><string>${xml(logFile)}</string>`,
    '  <key>ProcessType</key><string>Interactive</string>', // not held back as a daemon's child: the update runs installs and builds
    '  <key>RunAtLoad</key><true/>',
    '  <key>KeepAlive</key><false/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

export function systemdRunArgs(unit: string, cmd: string[], env: Record<string, string | undefined>, logFile: string): string[] {
  const vars = Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(e[0]) && !e[1].includes('\n'))
  return [
    'systemd-run', '--user', '--collect', '--quiet', `--unit=${unit}`,
    '--property', `StandardOutput=append:${logFile}`,
    '--property', `StandardError=append:${logFile}`,
    ...vars.map(([k, v]) => `--setenv=${k}=${v}`),
    '--', ...cmd,
  ]
}

function spawnDetached(cmd: string[], env: Record<string, string | undefined>, logFile: string): number {
  const fd = openSync(logFile, 'a')
  try {
    const p = Bun.spawn(cmd, { env, stdin: 'ignore', stdout: fd, stderr: fd, detached: true })
    p.unref()
    return p.pid
  } finally {
    closeSync(fd)
  }
}

/** Start the update as its own job; falls back to a detached process if the service manager will not. */
export async function startUpdateJob(
  cmd: string[],
  env: Record<string, string | undefined>,
  o: { home: string; id: string; logFile: string; purpose?: 'worker-maintenance'; platform?: NodeJS.Platform; exec?: JobExec; uid?: number; detached?: typeof spawnDetached; warn?: (line: string) => void },
): Promise<JobStart> {
  const platform = o.platform ?? process.platform
  const exec = o.exec ?? (c => execCapture(c))
  const warn = o.warn ?? (l => process.stderr.write(l + '\n'))
  const dir = join(o.home, '.watchdog')
  mkdirSync(dir, { recursive: true })
  writeFileSync(o.logFile, '') // each run's own output
  env = jobEnv(env)
  if (platform === 'darwin') {
    const label = updateJobLabel(o.home, o.purpose)
    const plist = updateJobPlistPath(o.home, o.purpose)
    const domain = `gui/${o.uid ?? process.getuid!()}`
    // It holds the environment: this account's only.
    writeFileSync(plist, updateJobPlist(label, cmd, env, o.logFile), { mode: 0o600 })
    chmodSync(plist, 0o600)
    // The last run's job, finished but still loaded: out of the way first.
    await exec(['launchctl', 'bootout', `${domain}/${label}`])
    const r = await exec(['launchctl', 'bootstrap', domain, plist])
    if (r.code === 0) return { how: 'launchd', name: label }
    warn(`update: launchctl bootstrap ${domain} ${plist} failed (${r.stderr || `exit ${r.code}`}); starting it detached instead`)
  } else if (platform === 'linux') {
    const unit = `seeyourai-${o.purpose ?? "update"}-${o.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`
    const r = await exec(systemdRunArgs(unit, cmd, env, o.logFile))
    if (r.code === 0) return { how: 'systemd', name: unit }
    warn(`update: systemd-run failed (${r.stderr || `exit ${r.code}`}); starting it detached instead`)
  }
  return { how: 'detached', pid: (o.detached ?? spawnDetached)(cmd, env, o.logFile) }
}

/**
 * A finished job's leftovers: its plist, and launchd's record of it (loaded, not running). The job
 * cannot do this itself: booting out its own label ends it before it exits, and its exit code is
 * lost. So the dashboard does it once nothing holds the update lock. A systemd-run unit is
 * --collect'ed by systemd itself.
 */
export async function cleanUpUpdateJob(home: string, o: { exec?: JobExec; uid?: number; platform?: NodeJS.Platform } = {}): Promise<boolean> {
  const plist = updateJobPlistPath(home)
  if ((o.platform ?? process.platform) !== 'darwin' || !existsSync(plist)) return false
  const exec = o.exec ?? (c => execCapture(c))
  await exec(['launchctl', 'bootout', `gui/${o.uid ?? process.getuid!()}/${updateJobLabel(home)}`]).catch(() => {})
  try { unlinkSync(plist) } catch { /* gone */ }
  return true
}
