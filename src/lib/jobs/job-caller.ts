// Is this request coming from inside a job? A job must never start a job, and a header or an
// environment value is something the job can simply leave out. So the daemon looks at the
// PROCESS that made the connection: it finds who owns the caller's loopback socket and asks
// whether that process (or one of its parents) stands in a process group of a running job on
// this computer (the group ids local jobs record in local-jobs/pids/).
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'

/** The caller's source port, noted by the daemon's listener for each request (a Request cannot carry it). */
const peerPorts = new WeakMap<Request, number>()
export const notePeerPort = (req: Request, port: number | undefined): void => { if (port) peerPorts.set(req, port) }
export const peerPortOf = (req: Request): number | undefined => peerPorts.get(req)

/** null = the tool failed or timed out (so the answer is unknown, never "nothing"). */
const run = (cmd: string, args: string[]): Promise<string | null> => new Promise(res => {
  // A non-zero exit with output is an answer (lsof exits 1 for "no match"); a timeout or a missing tool is not.
  execFile(cmd, args, { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => res(err && typeof (err as { code?: unknown }).code !== 'number' ? null : (out ?? '')))
})

/** The process groups of the jobs running on this computer now (the pid files of commands/local-jobs.ts). */
export async function runningJobGroups(seeyouraiHome: string): Promise<Set<number>> {
  const dir = join(seeyouraiHome, 'local-jobs', 'pids')
  const out = new Set<number>()
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const n = Number((await readFile(join(dir, f), 'utf8').catch(() => '')).trim())
    if (Number.isInteger(n) && n > 1) out.add(n)
  }
  return out
}

/** Is this address one of this machine's own (loopback, or any of its interfaces: LAN, tailnet)? A job can dial any of them. */
export function isOwnAddress(ip: string | undefined): boolean {
  if (!ip) return false
  const a = ip.replace(/^::ffff:/, '')
  if (a === '::1' || a.startsWith('127.')) return true
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.address === a) return true
  return false
}

export interface JobCallerDeps {
  /** The pid that owns the client end of a loopback connection from this port; null = not found or the tool failed. */
  pidOfPort?: (port: number) => Promise<number | null>
  /** pid -> { ppid, pgid }; null = gone or the tool failed. */
  procInfo?: (pid: number) => Promise<{ ppid: number; pgid: number } | null>
  groups?: (home: string) => Promise<Set<number>>
}

async function defaultPidOfPort(port: number): Promise<number | null> {
  // The client end: its LOCAL port is the caller's source port (the daemon's end has it as the remote one).
  const out = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn'])
  if (out === null) return null
  let pid = 0
  for (const l of out.split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1))
    else if (l.startsWith('n') && pid > 1 && new RegExp(`:${port}->`).test(l)) return pid
  }
  return null
}

async function defaultProcInfo(pid: number): Promise<{ ppid: number; pgid: number } | null> {
  const out = await run('ps', ['-o', 'ppid=,pgid=', '-p', String(pid)])
  const [ppid, pgid] = (out ?? '').trim().split(/\s+/).map(Number)
  return Number.isInteger(ppid) && Number.isInteger(pgid) ? { ppid: ppid!, pgid: pgid! } : null
}

/**
 * Is this request made from inside a job? 'job' = its process is in a running job's group; 'no' = traced
 * and it is not; 'unknown' = a job is running and the caller could not be traced. The caller refuses 'job'
 * AND 'unknown': it FAILS CLOSED, because a job can make the tools fail or time out. With no job running
 * there is nothing to be: 'no', and no process is looked at. Only for a caller on one of this machine's addresses.
 */
export async function callerKind(req: Request, home: string | undefined, d: JobCallerDeps = {}): Promise<'job' | 'no' | 'unknown'> {
  if (!home) return 'no'
  const groups = await (d.groups ?? runningJobGroups)(home)
  if (groups.size === 0) return 'no'
  const port = peerPortOf(req)
  if (!port) return 'unknown'
  let pid = await (d.pidOfPort ?? defaultPidOfPort)(port)
  if (!pid) return 'unknown'
  for (let hop = 0; pid > 1 && hop < 64; hop++) {
    const info = await (d.procInfo ?? defaultProcInfo)(pid)
    if (!info) return 'unknown'
    if (groups.has(info.pgid)) return 'job'
    pid = info.ppid
  }
  return 'no'
}

/** True for a job and for a caller that could not be traced while a job runs (the callers only refuse). */
export async function callerIsJob(req: Request, home: string | undefined, d: JobCallerDeps = {}): Promise<boolean> {
  return (await callerKind(req, home, d)) !== 'no'
}
