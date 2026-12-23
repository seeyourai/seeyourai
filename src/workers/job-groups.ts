// What the jobs of a runner that died left running, and ending it at the next start. A job's program outlives a killed dashboard or
// worker service (it has a process group of its own, and on Linux the service's KillMode=process leaves it alone on purpose).
//
//   record(id, pid) : the job's program starts: write down its process group, in the same tick as the spawn
//   forget(id)      : the job is cleaned up: nothing of it is left to find
//   letGo(id)       : its run is over here, cleaned up or not: a record that is still there is a leftover from now on
//   endLeft(roots)  : end what the recorded jobs left running
//
// The rule: a recorded group is ended only as a whole, and only while some member of it still stands in one of our job folders
// (`roots`): never one process picked by where it stands (a shell, an editor or a terminal of the owner's may be in a job folder).
// A process that left its group is ended only when it carries the job's tag in its environment AND stands there. A group nobody
// recorded is left alone. What cannot be judged is left alone too, its record stays, and the job counts as one that may still run.
// So look before any folder is moved out of `roots` or removed: the rule goes by where a process stands.

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { inside } from './job-command.ts'
import { processTable, taggedProcesses, type Proc } from './job-sweep.ts'

/** The processes still in a process group, each with its working folder (null = not known). */
export type GroupMembers = (pgid: number) => Promise<{ pid: number; cwd: string | null }[]>

export interface JobGroups {
  record(id: string, pid: number): void
  forget(id: string): void
  letGo(id: string): void
  recorded(id: string): boolean
  /** End what the recorded jobs (or only job `only`) left running. Returns the jobs that may still run. `roots`: real paths of the folders that hold job folders. */
  endLeft(roots: readonly string[], only?: string): Promise<Set<string>>
}

export interface JobGroupsOpts {
  /** The folder of the records: `<job id>.pid`, each with one process group id. */
  dir: string
  /**
   * Hold a lock beside each record for as long as this process runs the job (the system drops it with its holder). A record whose
   * lock is held is a job that runs, here or in another process of this home, and never a leftover.
   */
  hold?: boolean
  log: (line: string) => void
  /** Tests: who is in a group (default: ps and lsof), how a group is ended, and the process table (none for made-up groups). */
  members?: GroupMembers
  kill?: (pgid: number) => void
  table?: () => Promise<Proc[]>
}

/** Start times are to the second, and a record is written just after its program starts. */
const SLACK_MS = 2_000
/** How long to wait for what was killed to be gone. */
const GONE_MS = 2_000

/** What a program printed; throws when it could not run, or ended in another way than 0 or one of `alsoOk`. */
const run = (cmd: string, args: string[], alsoOk: number[] = []): Promise<string> => new Promise((res, rej) => {
  execFile(cmd, args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => { if (err && !alsoOk.includes(err.code as number)) rej(err); else res(out) })
})
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** The members of one process group and where each stands (null = not known): `ps` for who, `lsof` for the folder (on Linux /proc, where lsof is often not installed). Throws when they could not be asked. */
export async function defaultGroupMembers(pgid: number): Promise<{ pid: number; cwd: string | null }[]> {
  const pids = (await run('ps', ['-A', '-o', 'pid=,pgid=']))
    .split('\n').map(l => l.trim().split(/\s+/).map(Number)).filter(([, g]) => g === pgid).map(([p]) => p!).filter(p => p > 1)
  if (!pids.length) return []
  if (process.platform === 'linux') {
    const at = await Promise.all(pids.map(async pid => {
      // ENOENT: it has ended (nothing but its exit code may be left of it).
      const cwd = await readlink(`/proc/${pid}/cwd`).catch(e => ((e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null))
      return cwd === undefined ? [] : [{ pid, cwd: cwd && cwd.replace(/ \(deleted\)$/, '') }]
    }))
    return at.flat()
  }
  const cwds = new Map<number, string>()
  let pid = 0
  // lsof ends with 1 when one of them is gone by now.
  for (const l of (await run('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn'], [1])).split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1))
    else if (l.startsWith('n')) cwds.set(pid, l.slice(1))
  }
  return pids.map(p => ({ pid: p, cwd: cwds.get(p) ?? null }))
}

/** Kill a target of process.kill (a pid, or minus a group); false = it was gone already. */
const killNow = (target: number): boolean => {
  try { process.kill(target, 'SIGKILL'); return true } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false; throw e }
}

export function createJobGroups(o: JobGroupsOpts): JobGroups {
  const file = (id: string) => join(o.dir, `${id}.pid`)
  const lockFile = (id: string) => join(o.dir, `${id}.lock`)
  const held = new Map<string, () => void>()
  const said = new Set<string>()
  // A made-up group has no processes to look at.
  const real = !o.members
  const table = o.table ?? (real ? processTable : null)

  /** End what is left of one job; true = something was. Throws when that cannot be judged or done. */
  const endOne = async (id: string, pgid: number, roots: readonly string[]): Promise<boolean> => {
    const at = (await stat(file(id))).mtimeMs
    let ended = false
    const members = await (o.members ?? defaultGroupMembers)(pgid)
    // This very process in it: the number was used again.
    if (members.length && !members.some(m => m.pid === process.pid)) {
      const all = table && members.some(m => m.pid === pgid) ? await table() : null
      const lead = all?.find(p => p.pid === pgid)
      // Not in a list that could be read: it has ended by now, and the others are its own.
      if (all && (!all.length || (lead && !Number.isFinite(lead.started)))) throw new Error(`when process ${pgid} began could not be read`)
      // The system never gives a new process the number of a group that is still there, so a first process that began after the record is another one.
      const another = lead !== undefined && lead.started > at + SLACK_MS
      if (members.some(m => m.cwd !== null && roots.some(r => inside(m.cwd!, r)))) {
        if (another) throw new Error(`process ${pgid} in a job folder began after the job did, so it may be somebody else's`)
        if (o.kill) o.kill(pgid)
        else if (killNow(-pgid)) for (const until = Date.now() + GONE_MS; Date.now() < until; await pause(20)) try { process.kill(-pgid, 0) } catch { break }
        ended = true
      } else if (!another && members.some(m => m.cwd === null)) throw new Error(`the folder of a process in group ${pgid} is not known`)
      else if (!another && lead) throw new Error(`its process group ${pgid} is still there, but stands in none of the job folders`)
    }
    // What left the group, by the job's tag. One that stands elsewhere may be the same job, run for another home.
    for (let look = 0; real; look++) {
      const t = await taggedProcesses(id, roots, at - SLACK_MS)
      if (!t) throw new Error('the processes could not be listed')
      if (!t.inside.length && !t.elsewhere.length) break
      if (look === 10) throw new Error(`a process of it (${[...t.inside, ...t.elsewhere][0]}) is still there${t.inside.length ? '' : ', and stands in none of the job folders'}`)
      for (const pid of t.inside) ended = killNow(pid) || ended
      await pause(100) // what was just killed takes a moment to go
    }
    return ended
  }

  const letGo = (id: string) => { held.get(id)?.(); held.delete(id) }
  const remove = (id: string) => { for (const f of [file(id), ...(o.hold ? [lockFile(id)] : [])]) rmSync(f, { force: true }) }

  return {
    // Synchronous, called in the same tick as the spawn: a killed runner leaves no program it did not record, and the job cannot make
    // a request before its group is recorded (the daemon refuses a caller in a recorded group, workers/job-caller.ts).
    record(id, pid) {
      mkdirSync(o.dir, { recursive: true, mode: 0o700 })
      if (o.hold && !held.has(id)) { const release = tryMachineLock(lockFile(id)); if (release) held.set(id, release) }
      writeFileSync(file(id), `${pid}\n`, { mode: 0o600 })
    },
    forget(id) { try { remove(id) } catch { /* the next start looks at it */ } letGo(id) },
    letGo,
    recorded: id => existsSync(file(id)),
    async endLeft(roots, only) {
      const mayRun = new Set<string>()
      for (const f of await readdir(o.dir).catch(() => [] as string[])) {
        if (!f.endsWith('.pid')) continue
        const id = f.slice(0, -4)
        if (only !== undefined && id !== only) continue
        let release: (() => void) | null = null
        try {
          if (o.hold && !(release = tryMachineLock(lockFile(id)))) { mayRun.add(id); continue }
          const pgid = Number((await readFile(file(id), 'utf8').catch(() => '')).trim())
          if (Number.isInteger(pgid) && pgid > 1 && pgid !== process.pid && await endOne(id, pgid, roots)) o.log(`killed what job ${id} left running`)
          remove(id)
        } catch (e) {
          // Its record stays: the next look, or the next start, tries again.
          mayRun.add(id)
          const line = `job ${id}: cannot tell whether what it started still runs: ${e instanceof Error ? e.message : String(e)}`
          if (!said.has(line)) { said.add(line); o.log(line) }
        } finally { release?.() }
      }
      return mayRun
    },
  }
}
