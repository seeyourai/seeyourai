// Ending a job leaves nothing of it running, even a process that double-forked and called setsid().
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-sweep.test.ts

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trackJob } from '../src/workers/job-sweep.ts'
import { mkdtemp } from './tmp.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterAll } = needs('ps')

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const cleanup: number[] = []
// Every process a test started, and its group (a shell's `sleep` child lives in the shell's group), is ended by pid.
afterAll(() => { for (const p of cleanup) for (const t of [-p, p]) { try { process.kill(t, 'SIGKILL') } catch { /* gone */ } } })

const ESCAPE = 'use POSIX; fork and exit; POSIX::setsid(); fork and exit; open(F, ">", $ARGV[0]); print F $$; close F; exec "sleep", "300"'

/** Start a stand-in for a job: a detached shell (its own group) in `dir` that starts an escapee; returns both pids. */
async function startJob(dir: string, pidFile: string) {
  const root = Bun.spawn(['/bin/sh', '-c', `perl -e '${ESCAPE}' ${pidFile}; exec sleep 300`], { cwd: dir, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  cleanup.push(root.pid)
  let escapee = 0
  for (let i = 0; i < 100 && !escapee; i++) {
    escapee = Number(await readFile(pidFile, 'utf8').catch(() => 0))
    if (!escapee) await Bun.sleep(50)
  }
  cleanup.push(escapee)
  return { root, escapee }
}

describe('sweeping a job', () => {
  test('a setsid() escapee standing in the job folder is killed after the group is, and counted', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sweep-'))
    const dir = join(base, 'j-abc123'); await mkdir(dir)
    const { root, escapee } = await startJob(dir, join(base, 'escapee.pid'))
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-abc123', pollMs: 50 })
    await Bun.sleep(150)
    expect(alive(escapee)).toBe(true)
    try { process.kill(-root.pid, 'SIGKILL') } catch { /* gone */ }
    await root.exited
    expect(alive(escapee)).toBe(true) // the group kill alone does not reach it
    expect(await sw.sweep()).toBeGreaterThanOrEqual(1)
    for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
    expect(alive(escapee)).toBe(false)
  })

  test('a job that ended normally (its first process exited) is swept the same', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sweep-'))
    const dir = join(base, 'j-def456'); await mkdir(dir)
    const pidFile = join(base, 'escapee.pid')
    const root = Bun.spawn(['/bin/sh', '-c', `perl -e '${ESCAPE}' ${pidFile}; exit 0`], { cwd: dir, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-def456', pollMs: 50 })
    expect(await root.exited).toBe(0)
    let escapee = 0
    for (let i = 0; i < 100 && !escapee; i++) { escapee = Number(await readFile(pidFile, 'utf8').catch(() => 0)); if (!escapee) await Bun.sleep(50) }
    cleanup.push(escapee)
    expect(alive(escapee)).toBe(true)
    await sw.sweep()
    for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
    expect(alive(escapee)).toBe(false)
  })

  test('a process outside the job, standing elsewhere, survives', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sweep-'))
    const dir = join(base, 'j-ghi789'); await mkdir(dir)
    const elsewhere = join(base, 'elsewhere'); await mkdir(elsewhere)
    const other = Bun.spawn(['sleep', '300'], { cwd: elsewhere, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    cleanup.push(other.pid)
    const { root, escapee } = await startJob(dir, join(base, 'escapee.pid'))
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-ghi789', pollMs: 50 })
    await Bun.sleep(150) // the job runs a while: the tracker has seen its first process
    try { process.kill(-root.pid, 'SIGKILL') } catch { /* gone */ }
    await root.exited
    await sw.sweep()
    for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
    expect(alive(escapee)).toBe(false)
    expect(alive(other.pid)).toBe(true)
  })

  test('processes that began BEFORE the job survive: a shell standing in the folder, a hard-linked file held open, a tag in an argv', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sweep-'))
    const dir = join(base, 'j-jkl012'); await mkdir(dir)
    const outside = join(base, 'outside'); await mkdir(outside)
    await Bun.write(join(outside, 'victim.log'), 'x\n')
    // Three owner processes, all older than the job: a shell that has cd'd into the job folder, one holding victim.log open, one with the tag in its argv.
    const shell = Bun.spawn(['/bin/sh', '-c', 'sleep 300; :'], { cwd: dir, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const holder = Bun.spawn(['/bin/sh', '-c', `exec 3<"${join(outside, 'victim.log')}"; sleep 300; :`], { cwd: outside, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const grep = Bun.spawn(['/bin/sh', '-c', 'sleep 300; :', 'SEEYOURAI_JOB=j-jkl012'], { cwd: outside, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    cleanup.push(shell.pid, holder.pid, grep.pid)
    await Bun.sleep(1200) // ps shows a start time to the second: the job begins in a later second
    const { root, escapee } = await startJob(dir, join(base, 'escapee.pid'))
    await Bun.$`ln ${join(outside, 'victim.log')} ${join(dir, 'hl')}`.quiet() // the job hard-links the file into its folder
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-jkl012', pollMs: 50 })
    await Bun.sleep(150) // the job runs a while: the tracker has seen its first process
    try { process.kill(-root.pid, 'SIGKILL') } catch { /* gone */ }
    await root.exited
    await sw.sweep()
    for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
    expect(alive(escapee)).toBe(false)
    expect([alive(shell.pid), alive(holder.pid), alive(grep.pid)]).toEqual([true, true, true])
  })

  test('a process that began after the job and opened a file outside it survives when the job hard-links that file in', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sweep-'))
    const dir = join(base, 'j-mno345'); await mkdir(dir)
    const outside = join(base, 'outside'); await mkdir(outside)
    await Bun.write(join(outside, 'v2.log'), 'x\n')
    const { root, escapee } = await startJob(dir, join(base, 'escapee.pid'))
    const sw = trackJob({ rootPid: root.pid, dir, id: 'j-mno345', pollMs: 50 })
    await Bun.sleep(150)
    const later = Bun.spawn(['/bin/sh', '-c', `exec 3<"${join(outside, 'v2.log')}"; sleep 300; :`], { cwd: outside, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    cleanup.push(later.pid)
    await Bun.sleep(300)
    await Bun.$`ln ${join(outside, 'v2.log')} ${join(dir, 'hl')}`.quiet()
    try { process.kill(-root.pid, 'SIGKILL') } catch { /* gone */ }
    await root.exited
    await sw.sweep()
    for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
    expect(alive(escapee)).toBe(false)
    expect(alive(later.pid)).toBe(true)
  })

  test('under a French locale ps still parses: the escapee is killed', async () => {
    const saved = { LC_ALL: process.env.LC_ALL, LANG: process.env.LANG }
    process.env.LC_ALL = 'fr_FR.UTF-8'; process.env.LANG = 'fr_FR.UTF-8'
    try {
      const base = await mkdtemp(join(tmpdir(), 'sweep-'))
      const dir = join(base, 'j-pqr678'); await mkdir(dir)
      const lines: string[] = []
      const { root, escapee } = await startJob(dir, join(base, 'escapee.pid'))
      const sw = trackJob({ rootPid: root.pid, dir, id: 'j-pqr678', pollMs: 50, log: l => lines.push(l) })
      await Bun.sleep(150)
      try { process.kill(-root.pid, 'SIGKILL') } catch { /* gone */ }
      await root.exited
      await sw.sweep()
      for (let i = 0; i < 30 && alive(escapee); i++) await Bun.sleep(50)
      expect(alive(escapee)).toBe(false)
      expect(lines).toEqual([])
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
  })
  test('a job that always has one more process, or a list that cannot be read, is never said to be gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sweep-')), started = Date.now()
    let next = 900_000
    const row = (pid: number, ppid: number) => ({ pid, ppid, started, key: `${pid}@${started}` })
    const killed: number[] = []
    const more = trackJob({ rootPid: next, dir, id: 'j-mno345', pollMs: 60_000, kill: pid => { killed.push(pid) }, table: async () => [row(next, 1), row(++next, next - 1)] })
    expect(await more.sweep()).toBeNull()
    expect(killed.length).toBeGreaterThan(0)
    expect(await trackJob({ rootPid: 900_000, dir, id: 'j-mno345', pollMs: 60_000, table: async () => { throw new Error('no ps') } }).sweep()).toBeNull()
  })
})
