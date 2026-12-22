// What uses each added Claude account of this computer now, so its owner does not take one off the list under a running clone
// or job (ai-setup/claude-account-routes.ts). A clone's account is in its record. A job reads its account when it starts, in
// whichever process runs jobs here, so runJob leaves a note beside the job's other run files and takes it away at the end.

import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { pidAlive } from '../lib/core/proc.ts'
import { cloneJobReader, instanceOfJob } from './clone-jobs.ts'
import { cloneTitle } from './instance-title.ts'
import { isFinal } from './job-store.ts'
import { runDir } from './worker-kit.ts'

const noteFile = (home: string, job: string): string => join(runDir(home), `${job}.account`)

/** Notes that a job runs on an added account; the returned call takes the note away. */
export async function noteJobAccount(home: string, job: string, account: string): Promise<() => Promise<void>> {
  await mkdir(runDir(home), { recursive: true, mode: 0o700 })
  await writeFileAtomic(noteFile(home, job), JSON.stringify({ account, pid: process.pid }), { mode: 0o600 })
  return () => rm(noteFile(home, job), { force: true })
}

/** Account id -> what uses it, in words for the owner. An account nothing uses is not in it. */
export async function claudeAccountUsers(home: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  const add = (id: string, words: string) => { (out[id] ??= []).push(words) }
  for (const j of await cloneJobReader(home)()) {
    const id = j.clone?.claudeAccount?.id
    const i = id && !isFinal(j.status) ? instanceOfJob(j) : null
    if (i) add(id!, `clone ${i.id} of ${i.agent} (${cloneTitle(i).slice(0, 60)})`)
  }
  const names = await readdir(runDir(home)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return [] as string[]; throw e })
  for (const n of names) {
    const job = /^(j-[a-z0-9]+)\.account$/.exec(n)?.[1]
    if (!job) continue
    const note = await readFile(join(runDir(home), n), 'utf8').then(t => JSON.parse(t) as { account?: unknown; pid?: unknown }).catch(() => null)
    // The runner is gone (a crash): so is its job.
    if (typeof note?.account === 'string' && typeof note.pid === 'number' && pidAlive(note.pid)) add(note.account, `job ${job}`)
  }
  return out
}
