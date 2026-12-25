// What the keeper asks of Tailscale on this computer: is its app running and since when, how is it, switch it on.
//
// It is switched on with `tailscale up` and NO flags. By Tailscale's own help that "brings the network online without changing
// any settings": it writes WantRunning and nothing else. With any flag, even --timeout, it wants every other setting repeated and
// refuses otherwise; --reset would wipe them. A bare `up` can start a sign-in when Tailscale needs one, so it is only ever
// run while Tailscale says it is Stopped and has a key (`off` below). Up to 1.80 it can also put settings back to their defaults
// when the account it keeps has no name, so then it is not run either. `tailscale set` has no word for it, and
// `tailscale debug localapi` is "not a stable interface".

import { tailscaleCommand } from '../lib/system/tailscale.ts'
import { execGroup, type ExecResult, type ProcRow, readProcTable } from '../lib/core/proc.ts'

export type Run = (cmd: string[], o: { timeoutMs: number }) => Promise<ExecResult>

export interface TailscaleParts {
  /** The words that start its command; null = Tailscale is not here. */
  command: () => string[] | null
  run: Run
  processes: () => Promise<ProcRow[]>
}

/** The real ones. A test run never gets the real Tailscale of the computer it runs on. */
export const realParts: TailscaleParts = {
  command: () => process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : tailscaleCommand(),
  // With all it started: on a Mac the command is a script around the app's program, which would outlive the time limit.
  run: (cmd, o) => execGroup(cmd, o),
  processes: readProcTable,
}

/** One run of Tailscale's app (Mac) or of tailscaled. */
export interface AppRun { pid: number; startedAt: number }

// The Mac app's program is also its command line tool: the app is the one with no arguments.
const MAC_APP = /^\/(?:(?! \/).)*\/Tailscale\.app\/Contents\/MacOS\/Tailscale$/
// Tailscale's ssh server runs each session as `tailscaled be-child ...`: a new process, not a new start.
const DAEMON = /^(?:\/\S*\/)?tailscaled(?:\s+(?!be-child\b).*)?$/

/** The run going on now, or null when it is not running. One started by the system wins over one in a container. */
export function appRun(rows: readonly ProcRow[]): AppRun | null {
  const all = rows.filter(p => !p.stat.startsWith('Z') && Number.isFinite(p.start) && (MAC_APP.test(p.command.trim()) || DAEMON.test(p.command.trim())))
  const own = all.filter(p => p.ppid === 1)
  const newest = (own.length ? own : all).sort((a, b) => b.start - a.start)[0]
  return newest ? { pid: newest.pid, startedAt: newest.start } : null
}

/** `off`: signed in and switched off, so it can be switched on. `no-account`: switched off, and its account has no name (above). `unsure`: starting, waiting for approval, or no answer. */
export type Look = 'connected' | 'off' | 'no-account' | 'signed-out' | 'unsure'

export async function look(t: Pick<TailscaleParts, 'run'>, command: readonly string[]): Promise<Look> {
  const ask = async (args: string[]): Promise<Record<string, unknown> | null> => {
    const r = await t.run([...command, ...args], { timeoutMs: 10_000 })
    if (r.code !== 0) return null
    try { const v = JSON.parse(r.stdout) as unknown; return v && typeof v === 'object' ? v as Record<string, unknown> : null } catch { return null }
  }
  const prefs = await ask(['debug', 'prefs'])
  const status = prefs && await ask(['status', '--json', '--peers=false'])
  if (!prefs || !status) return 'unsure'
  const state = status.BackendState
  if (prefs.LoggedOut === true || state === 'NeedsLogin') return 'signed-out'
  if (prefs.WantRunning === true) return state === 'Running' ? 'connected' : 'unsure'
  const account = (prefs.Config as { UserProfile?: { LoginName?: unknown } } | null | undefined)?.UserProfile
  if (prefs.WantRunning !== false || prefs.LoggedOut !== false || state !== 'Stopped' || status.HaveNodeKey === false) return 'unsure'
  return account?.LoginName === '' ? 'no-account' : 'off'
}

/** How long `up` may take: it waits until Tailscale is connected. What it wrote stays when it is ended. */
const UP_MS = 30_000

/** Switches it on. `asked` = the change was taken; whether it connects is for `look` to say. */
export async function switchOn(t: Pick<TailscaleParts, 'run'>, command: readonly string[]): Promise<'asked' | 'refused' | 'no-permission'> {
  const r = await t.run([...command, 'up'], { timeoutMs: UP_MS })
  // Over 128: ended by the time limit above, while it waited.
  if (r.code === 0 || r.code > 128) return 'asked'
  return /access denied|permission denied|not permitted|--operator|must be root|requires? root/i.test(`${r.stderr}\n${r.stdout}`) ? 'no-permission' : 'refused'
}
