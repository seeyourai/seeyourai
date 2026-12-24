// The shell of the owner's terminal on this worker: a login shell in a terminal (PTY) of its own, and the end of everything
// that was started in it. Bun's own PTY (Bun.spawn `terminal`), as commands/terminal-ws.ts uses: no native addon.
//
// THE END. The shell leads a session of its own (setsid), and a process stays in the session it was started in unless it makes
// a new one itself. So the end is: close the terminal (the system hangs up what is in front), then HUP and KILL every process of
// that session, looked up again and again until none is left. What made a session of its own (tmux, a service it started) is
// not this terminal's any more and goes on. A process of another user (`sudo ...`) may ignore the hang-up, and this user may not
// kill it: such a one is counted and said.

import { readdir, readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { userInfo } from 'node:os'
import { attachArgs } from '../lib/system/tmux-attach.ts'

export interface Shell {
  write(d: string): void
  resize(cols: number, rows: number): void
  /** Resolves when the shell itself has ended. */
  exited: Promise<unknown>
  /** End it and everything still in its session; how many could not be ended. */
  end(): Promise<number>
}
export type OpenShell = (o: { cols: number; rows: number; home: string; onOutput: (bytes: Uint8Array) => void }) => Promise<Shell>

/** The ones a person's shell needs to find its way; nothing else of the service's environment (its keys and settings) goes in. */
const KEPT = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'SSH_AUTH_SOCK', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] as const

export function shellEnv(env: Record<string, string | undefined>, who: { user: string; home: string; shell: string }): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of KEPT) if (env[k]) out[k] = env[k]!
  // A service often has no locale; without one, every letter outside ASCII is shown as "_".
  if (!/utf-?8/i.test(`${out.LC_ALL ?? ''}${out.LC_CTYPE ?? ''}${out.LANG ?? ''}`)) out.LANG = 'en_US.UTF-8'
  return { ...out, PATH: out.PATH ?? '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', HOME: who.home, USER: who.user, LOGNAME: who.user, SHELL: who.shell, TERM: 'xterm-256color' }
}

/** The shell this user has as theirs. */
export function loginShell(env: Record<string, string | undefined> = process.env): string {
  const own = (() => { try { return userInfo().shell } catch { return null } })()
  return [own, env.SHELL].find((s): s is string => !!s && isAbsolute(s)) ?? '/bin/sh'
}

type Lookup = { all: () => Promise<number[]>; sessionOf: (pid: number) => Promise<number> | number }
let mac: Lookup | null = null

/** The processes of this computer and the session each is in: asked of the system itself, with no program started for it. */
async function lookup(): Promise<Lookup> {
  if (process.platform === 'linux') {
    return {
      all: async () => (await readdir('/proc')).filter(n => /^\d+$/.test(n)).map(Number),
      // After the name, which may itself hold spaces and brackets: state, parent, group, session.
      sessionOf: async pid => {
        const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')
        const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        // A dead one nobody has collected yet (Z, X) is ended.
        return f[0] === 'Z' || f[0] === 'X' ? -1 : Number(f[3] ?? -1)
      },
    }
  }
  if (mac) return mac
  const { dlopen, FFIType: T, ptr } = await import('bun:ffi')
  const c = dlopen('/usr/lib/libSystem.B.dylib', {
    proc_listallpids: { args: [T.ptr, T.i32], returns: T.i32 },
    getsid: { args: [T.i32], returns: T.i32 },
  }).symbols
  return mac = {
    all: async () => {
      const buf = new Int32Array(100_000)
      const n = c.proc_listallpids(ptr(buf), buf.byteLength)
      if (n <= 0) throw new Error('the system does not list its processes')
      return [...buf.subarray(0, n)].filter(p => p > 0)
    },
    sessionOf: pid => c.getsid(pid),
  }
}

/** The live processes of session `sid`. */
export async function sessionMembers(sid: number): Promise<number[]> {
  const l = await lookup()
  const out: number[] = []
  for (const pid of await l.all()) if (pid !== process.pid && await l.sessionOf(pid) === sid) out.push(pid)
  return out
}

/** Does this process lead a session of its own? */
export const leadsSession = async (pid: number): Promise<boolean> => (await (await lookup()).sessionOf(pid)) === pid

/**
 * End every process of session `sid`: HUP first, KILL after `graceMs`, and again until none is left (a process may start another
 * while this looks). Returns how many are still there after `tries` rounds: another user's, which this one may not kill.
 */
export async function endSession(sid: number, o: { graceMs?: number; tries?: number } = {}): Promise<number> {
  // Never this process's own session, nor "every process" (kill's meaning of 0 and -1).
  if (!Number.isInteger(sid) || sid <= 1 || await (await lookup()).sessionOf(process.pid) === sid) return 0
  const signal = (pid: number, s: NodeJS.Signals) => { try { process.kill(pid, s) } catch { /* gone, or not this user's */ } }
  let left = await sessionMembers(sid)
  for (const pid of left) { signal(pid, 'SIGHUP'); signal(pid, 'SIGCONT') }
  const until = performance.now() + (o.graceMs ?? 500)
  while (left.length && performance.now() < until) { await Bun.sleep(25); left = await sessionMembers(sid) }
  for (let i = 0; left.length && i < (o.tries ?? 40); i++) {
    for (const pid of left) signal(pid, 'SIGKILL')
    await Bun.sleep(25)
    left = await sessionMembers(sid)
  }
  return left.length
}

export const openShell: OpenShell = o => inTerminal([loginShell(), '-l'], {}, o)

/**
 * The live session of an agent here, in the same kind of terminal: a tmux client on it, as the agent's own Terminal page has
 * (commands/terminal-ws.ts), so its window follows the person's in the same way. The end above ends that client and what it may have
 * become (tmux's `detach -E`); the session is the tmux server's, not this terminal's, and goes on. No shell is under the client:
 * detached, there is nothing left to type into. Keys are dropped while the agent sleeps: its pane is the watchdog's then.
 */
export const attachTo = (s: { session: string; asleep: () => boolean }): OpenShell => async o => {
  const { TMUX_TMPDIR } = process.env
  const client = await inTerminal(attachArgs(s.session), TMUX_TMPDIR ? { TMUX_TMPDIR } : {}, o)
  return { ...client, write: d => { if (!s.asleep()) client.write(d) } }
}

async function inTerminal(argv: string[], more: Record<string, string>, o: Parameters<OpenShell>[0]): Promise<Shell> {
  const p = Bun.spawn(argv, {
    cwd: o.home,
    env: { ...shellEnv(process.env, { user: userInfo().username, home: o.home, shell: loginShell() }), ...more },
    terminal: { cols: o.cols, rows: o.rows, name: 'xterm-256color', data: (_t, bytes) => o.onOutput(bytes) },
  })
  const kill = () => { try { p.terminal?.close() } catch { /* closed */ } try { p.kill('SIGKILL') } catch { /* gone */ } }
  // The end goes by the session: a shell that shares this program's would take the dashboard with it, or be left running.
  if (!await leadsSession(p.pid).catch(() => false)) {
    if (p.exitCode === null) { kill(); throw new Error('the shell did not get a session of its own') }
  }
  let ending: Promise<number> | null = null
  return {
    write: d => { p.terminal?.write(d) },
    resize: (cols, rows) => { p.terminal?.resize(cols, rows) },
    exited: p.exited,
    end: () => ending ??= (async () => {
      try { p.terminal?.close() } catch { /* closed */ }
      try { return await endSession(p.pid) } finally { kill() }
    })(),
  }
}
