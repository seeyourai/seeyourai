// The Claude Code session a job is kept in, so its owner can take it over (take-over.ts): each program of the job goes on with the
// one before by `--resume`. Claude Code writes it in its folder for the job's working folder (job-command.ts claudeProjectDir), which
// is this job's alone, closed to every other job, and outside the checkout: so it is in no commit, no bundle, no kept checkout, no
// package and none of the files a job brings back. It is deleted when the job ends, and after a crash with the worker's other leftovers.

import { randomUUID } from 'node:crypto'
import { lstat, open, readdir, realpath, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { escapeCwd } from '../lib/core/transcript.ts'
import { JOB_ID_RE } from './job-store.ts'

const SESSION_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** Where Claude Code may keep more of one session, by its id, beside its transcript. */
const BESIDE = ['file-history', 'session-env', 'tasks'] as const

/** The Claude Code config folder a job's program runs with. */
export const jobConfigDir = (env: Record<string, string | undefined>, userHome: string = homedir()): string => env.CLAUDE_CONFIG_DIR || join(env.HOME || userHome, '.claude')

export interface JobSession {
  /** How the next program is started: a new session, or the one so far. */
  args(): Promise<{ id: string; resume: boolean }>
  /** Delete all of it. */
  remove(): Promise<void>
}

/** Remove a folder of ours, never what a link there leads to. */
const removeDir = async (dir: string): Promise<boolean> => {
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) return false
  await rm(dir, { recursive: true, force: true })
  return true
}

const removeBeside = async (configDir: string, ids: string[]): Promise<void> => {
  for (const id of ids) if (SESSION_RE.test(id)) for (const b of BESIDE) await rm(join(configDir, b, id), { recursive: true, force: true }).catch(() => {})
}

/** `dir`: Claude Code's folder for this job's working folder, empty or not there when the job began (the caller has looked). */
export function createJobSession(o: { configDir: string; dir: string }): JobSession {
  const ids: string[] = []
  /** Does the transcript hold a message yet? A program stopped at its very start leaves none, and there is nothing to resume. */
  const holds = async (id: string): Promise<boolean> => {
    const f = await open(join(o.dir, `${id}.jsonl`), 'r').catch(() => null)
    if (!f) return false
    try {
      let left = ''
      for await (const chunk of f.createReadStream({ encoding: 'utf8', highWaterMark: 64 * 1024 })) {
        left += chunk as string
        if (/"type":\s*"(?:user|assistant)"/.test(left)) return true
        left = left.slice(-40)
      }
      return false
    } catch { return false } finally { await f.close().catch(() => {}) }
  }
  return {
    async args() {
      const had = ids.at(-1)
      if (had && await holds(had)) return { id: had, resume: true }
      const id = randomUUID()
      ids.push(id)
      return { id, resume: false }
    },
    async remove() {
      await removeDir(o.dir)
      await removeBeside(o.configDir, ids)
    },
  }
}

/** After a crash: remove the sessions of the jobs that had their folders in this jobs root. Nothing may be running there. Returns the job ids. */
export async function sweepJobSessions(configDir: string, jobsRoot: string): Promise<string[]> {
  const projects = join(configDir, 'projects')
  const gone: string[] = []
  const names = await readdir(projects).catch(() => [] as string[])
  if (!names.length) return gone
  for (const root of new Set([await realpath(jobsRoot).catch(() => jobsRoot), jobsRoot])) {
    const mine = `${escapeCwd(root)}-`
    for (const n of names) {
      const id = n.slice(mine.length)
      if (!n.startsWith(mine) || !JOB_ID_RE.test(id)) continue
      const kept = (await readdir(join(projects, n)).catch(() => [] as string[])).map(f => f.replace(/\.jsonl$/, ''))
      if (!(await removeDir(join(projects, n)).catch(() => false))) continue
      await removeBeside(configDir, kept)
      gone.push(id)
    }
  }
  return gone
}
