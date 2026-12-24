// On Linux, a systemd unit (a scope, so a cgroup) of its own for each program a job starts: its AI tool, its setup step, each check.
// systemd-oomd, the memory guard, always ends a whole cgroup. With every job in the dashboard's, one full computer ended them all.
//
//   const unit = await jobUnit('j-1a2b', log)      never fails: where there are no units, start() only starts
//   const child = unit.start(() => spawn(...))     starts it and moves it into the unit, in the same tick
//   unit.ranOut(child.signalCode)                  killed there, by nobody here: the computer ran out of memory
//
// The program is NOT started through systemd-run. That needs the user's bus in its environment, which a job must not get; it may
// expand a `$` in the arguments; and when it fails, the job fails. Here systemd-run opens the unit around a `sleep`, the worker writes
// the program's pid into the unit's cgroup.procs (all of it is this user's), and the sleep goes. The program's command,
// environment, descriptors, parent and process group are what they were, and whatever fails, it runs on in the service's unit.

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { execCapture } from '../lib/core/proc.ts'

export interface JobUnit {
  start<T extends { pid?: number | undefined }>(program: () => T): T
  /** Did the end of memory end it? `signal`: what its first process died of. Ask only about one that nobody here killed. */
  ranOut(signal: NodeJS.Signals | null): boolean
}
export type OpenJobUnit = (name: string, log?: (line: string) => void) => Promise<JobUnit>

/** Nobody here killed it; who did is not known for sure (the owner's own kill -9 looks the same). */
export const ranOutWords = (what: string): string => `${what} was killed, most likely because this computer ran out of memory`

/** No unit of its own: today's way. */
export const NO_UNIT: JobUnit = { start: program => program(), ranOut: () => false }

/** A unit that is open, held by a process that does nothing. `cgroup`: that process's /proc/<pid>/cgroup. */
export interface Held { cgroup: string; end(): void }
export interface UnitParts {
  platform: string
  uid: number
  env: Record<string, string | undefined>
  /** /proc/<pid>/cgroup. */
  cgroupOf(pid: number | 'self'): string
  /** The KillMode of a unit of the user's systemd; '' = it does not say. */
  killMode(unit: string, env: Record<string, string>): Promise<string>
  /** Run `argv` (HOLD in a new unit) until it has said its cgroup. Throws when it does not. */
  hold(argv: string[], env: Record<string, string>): Promise<Held>
  /** Move one process into a cgroup. Throws when it cannot. */
  move(cgroup: string, pid: number): void
  /** The processes it started. */
  children(pid: number): number[]
  now(): number
  /** Something harmless to try a unit with. */
  sample(): { pid?: number | undefined; end(): void }
}

const HOLD_MS = 10_000
/** After a try that failed for a reason that may pass (a computer short of memory answers late), the next one is this much later. */
export const AGAIN_MS = 5 * 60_000
/** A reason that does not pass while this worker runs. */
class Never extends Error {}
/** Ends by itself when the worker dies between opening a unit and using it. */
const HOLD = ['/bin/sh', '-c', 'cat /proc/self/cgroup; exec sleep 30']

/** The path on the one (v2) cgroup tree, or null. */
export const cgroupPath = (text: string): string | null => /^0::(\/.*)$/m.exec(text)?.[1] ?? null

/**
 * The command that opens unit `name`. `oomPolicy`: one process the kernel kills does not end the rest, as in the service (systemd 253 and
 * later know it for a scope). CPUWeight is nice 10 (job-priority.ts) said for a cgroup: nice counts only inside one, so each
 * job would else weigh as much as any app of the owner's. `bindTo`: stopped with that unit. `stopAfter`: when the computer shuts down, that
 * unit stops first, so the worker hears of it before its jobs die and leaves them for its next start (systemd stops in the reverse of Before=). Pure.
 */
export const unitArgv = (o: { name: string; slice?: string; bindTo?: string; stopAfter?: string; oomPolicy: boolean }): string[] => [
  'systemd-run', '--user', '--scope', '--quiet', '--collect', `--unit=${o.name}`,
  ...(o.slice ? [`--slice=${o.slice}`] : []),
  '-p', 'CPUWeight=11',
  ...(o.oomPolicy ? ['-p', 'OOMPolicy=continue'] : []),
  ...(o.bindTo ? ['-p', `BindsTo=${o.bindTo}`] : []),
  ...(o.stopAfter ? ['-p', `Before=${o.stopAfter}`] : []),
  '--', ...HOLD,
]

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).trim().split('\n')[0]!.slice(0, 200)

const REAL: UnitParts = {
  platform: process.platform, uid: process.getuid?.() ?? 0, env: process.env, now: Date.now,
  cgroupOf: pid => readFileSync(`/proc/${pid}/cgroup`, 'utf8'),
  killMode: async (unit, env) => {
    const r = await execCapture(['systemctl', '--user', 'show', '-p', 'KillMode', unit], { env, timeoutMs: HOLD_MS })
    return r.code === 0 ? /^KillMode=(.+)$/m.exec(r.stdout)?.[1] ?? '' : ''
  },
  hold: (argv, env) => new Promise((res, rej) => {
    const p = spawn(argv[0]!, argv.slice(1), { cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] })
    const end = () => { try { p.kill('SIGKILL') } catch { /* gone */ } }
    let out = '', err = ''
    const late = setTimeout(() => { end(); rej(new Error('systemd-run did not answer in time')) }, HOLD_MS)
    p.stdout.setEncoding('utf8').on('data', (t: string) => {
      out += t
      if (/^0::.*\n/m.test(out)) { clearTimeout(late); res({ cgroup: out, end }) }
    })
    p.stderr.setEncoding('utf8').on('data', (t: string) => { err += t })
    p.on('error', e => { clearTimeout(late); rej((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Never('there is no systemd-run') : e) })
    p.on('close', code => { clearTimeout(late); rej(new Error(err.trim() || `systemd-run exited ${code ?? 'abnormally'}`)) })
  }),
  // r+: never makes a file, when the unit has gone.
  move: (cgroup, pid) => writeFileSync(`/sys/fs/cgroup${cgroup}/cgroup.procs`, String(pid), { flag: 'r+' }),
  children: pid => { try { return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').split(' ').map(Number).filter(n => n > 1) } catch { return [] } },
  sample: () => {
    const p = spawn('/bin/sh', ['-c', 'exec sleep 30'], { cwd: '/', env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore' })
    p.on('error', () => {})
    return { pid: p.pid, end: () => { try { p.kill('SIGKILL') } catch { /* gone */ } } }
  },
}

/** The units of one worker. Whether they work here is found out by opening one and moving a process into it: once, or again later when the reason may pass. */
export function createJobUnits(over: Partial<UnitParts> = {}): OpenJobUnit {
  const d = { ...REAL, ...over }
  /** For systemd-run and systemctl only, never for a job. */
  const env: Record<string, string> = {
    PATH: d.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C', XDG_RUNTIME_DIR: d.env.XDG_RUNTIME_DIR || `/run/user/${d.uid}`,
    ...(d.env.DBUS_SESSION_BUS_ADDRESS ? { DBUS_SESSION_BUS_ADDRESS: d.env.DBUS_SESSION_BUS_ADDRESS } : {}),
  }
  type How = Omit<Parameters<typeof unitArgv>[0], 'name'>

  const open = async (name: string, how: How): Promise<{ unit: JobUnit; failed: () => string | null }> => {
    const full = `seeyourai-${name.replace(/[^A-Za-z0-9-]/g, '-')}-${randomBytes(4).toString('hex')}.scope`
    const held = await d.hold(unitArgv({ ...how, name: full }), env)
    const at = cgroupPath(held.cgroup)
    if (!at?.endsWith(`/${full}`)) { held.end(); throw new Error('systemd-run did not start a unit of its own') }
    let why: string | null = 'nothing was started in it'
    const all = (pid: number) => {
      // After a process is in, what it starts is too: only what it had started before is left to move.
      for (const c of d.children(pid)) { try { d.move(at, c) } catch { /* it has ended */ } all(c) }
    }
    return {
      failed: () => why,
      unit: {
        start: program => {
          try {
            const child = program()
            if (child.pid) try { d.move(at, child.pid); why = null; all(child.pid) } catch (e) { why = words(e) }
            return child
          } finally { held.end() }
        },
        ranOut: signal => why === null && signal === 'SIGKILL',
      },
    }
  }

  const find = async (): Promise<How> => {
    if (d.platform !== 'linux') throw new Never('it has no systemd')
    const own = cgroupPath(d.cgroupOf('self'))?.split('/') ?? []
    const manager = own.indexOf(`user@${d.uid}.service`)
    if (manager < 0) throw new Never('the worker does not run under a systemd user manager')
    const below = own.slice(manager + 1)
    const slice = below.findLast(n => n.endsWith('.slice'))
    const mine = below.findLast(n => /\.(service|scope)$/.test(n))
    // Stopping a unit with another KillMode ends all in it, the jobs too: so it still does.
    const mode = mine ? await d.killMode(mine, env) : 'none'
    if (!mode) throw new Error(`systemd does not say how it stops ${mine}`)
    const how = { ...(slice ? { slice } : {}), ...(!mine ? {} : mode !== 'process' && mode !== 'none' ? { bindTo: mine } : { stopAfter: mine }) }
    let why: unknown
    for (const oomPolicy of [true, false]) {
      try {
        const { unit, failed } = await open('try', { ...how, oomPolicy })
        const s = unit.start(d.sample)
        try {
          if (failed()) throw new Error(failed()!)
          if (!/\/seeyourai-try-[0-9a-f]+\.scope$/.test(cgroupPath(d.cgroupOf(s.pid!)) ?? '')) throw new Error('a process could not be moved into a unit')
        } finally { s.end() }
        return { ...how, oomPolicy }
      } catch (e) { if (e instanceof Never) throw e; why ??= e }
    }
    throw why
  }

  let found: Promise<How | null> | null = null
  /** When to look again after a failed try; null: do not. */
  let again: number | null = null
  let told = ''
  return async (name, log) => {
    if (again !== null && d.now() >= again) { again = null; found = null }
    const how = await (found ??= find().then(h => { told = ''; return h }, e => {
      const lasts = e instanceof Never
      if (!lasts) again = d.now() + AGAIN_MS
      // Each reason once, not at every try.
      if (told !== words(e)) log?.(`jobs get no systemd unit of their own ${lasts ? 'on this computer' : 'for now'} (${words(e)}): they run in the unit of this service, as before`)
      told = words(e)
      return null
    }))
    if (!how) return NO_UNIT
    try {
      const { unit, failed } = await open(name, how)
      return {
        ...unit,
        start: program => {
          const child = unit.start(program)
          if (child.pid && failed()) log?.(`${name}: it runs in the unit of this service, not in its own: ${failed()}`)
          return child
        },
      }
    } catch (e) {
      log?.(`${name}: it runs in the unit of this service, not in its own: ${words(e)}`)
      return NO_UNIT
    }
  }
}

let ours: OpenJobUnit | null = null
/** This worker's own. Tests get none, unless they make them (createJobUnits). */
export const jobUnit: OpenJobUnit = async (name, log) =>
  process.env.SEEYOURAI_TEST_SANDBOX === '1' ? NO_UNIT : (ours ??= createJobUnits())(name, log)
