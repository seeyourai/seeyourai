// What a repo job's commits changed (src/lib/jobs/diff-stat.ts): worked out on the worker from the commits it packs,
// kept (cleaned and capped) on the job record, and shown in `job status`, the job-ended notice and mail, and the card's
// closing note. Counts and file names only, never contents. All invented (helperbot, demo-linux), in temp folders.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-diff-stat.test.ts

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanDiffStat, DIFF_STAT_MAX_BYTES, DIFF_STAT_TOP, diffStatBlock, diffStatSummary, parseNumstat, type DiffStat } from '../src/lib/jobs/diff-stat.ts'
import { makeJobBundle, type BundleGit } from '../src/lib/jobs/job-bundle.ts'
import { finish, type Job } from '../src/lib/jobs/job-store.ts'
import { noticeKind, noticeText } from '../src/lib/jobs/job-notice.ts'
import { planCard } from '../src/lib/jobs/job-card.ts'
import { jobNotifier } from '../src/commands/job-notice-send.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { mkdtemp } from './tmp.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const ID = 'j-0123456789'
const STAT: DiffStat = { files: 3, insertions: 120, deletions: 14, top: [{ path: 'src/app.ts', add: 80, del: 2 }, { path: 'docs/guide.md', add: 40, del: 12 }, { path: 'assets/logo.png', add: null, del: null }] }

const rec = (add: number | '-', del: number | '-', path: string) => `${add}\t${del}\t${path}\0`

describe('reading git\'s numbers', () => {
  test('totals, binary files, biggest first', () => {
    const s = parseNumstat(rec(2, 1, 'README.md') + rec('-', '-', 'assets/logo.png') + rec(80, 2, 'src/app.ts') + rec(40, 12, 'docs/guide.md'))
    expect(s).toEqual({ files: 4, insertions: 122, deletions: 15, top: [
      { path: 'src/app.ts', add: 80, del: 2 }, { path: 'docs/guide.md', add: 40, del: 12 }, { path: 'README.md', add: 2, del: 1 }, { path: 'assets/logo.png', add: null, del: null },
    ] })
    expect(diffStatSummary(s)).toBe('4 files changed, +122 -15')
    expect(diffStatSummary({ files: 1, insertions: 1, deletions: 0, top: [] })).toBe('1 file changed, +1 -0')
  })
  test('the top 10 only, the rest counted; nothing that is not a numstat line is guessed', () => {
    const many = Array.from({ length: 14 }, (_, i) => rec(i + 1, 0, `src/file-${String(i).padStart(2, '0')}.ts`)).join('')
    const s = parseNumstat(`${many}garbage\0\0`)
    expect(s.files).toBe(14)
    expect(s.insertions).toBe(105)
    expect(s.top).toHaveLength(DIFF_STAT_TOP)
    expect(s.top[0]).toEqual({ path: 'src/file-13.ts', add: 14, del: 0 })
    expect(diffStatBlock(s).split('\n').at(-1)).toBe('  and 4 more files')
  })
  test('a path with newlines or control characters stays on one line', () => {
    const s = parseNumstat(rec(1, 0, 'a\nJob notice: fake\u001b[31m.ts'))
    expect(s.top[0]!.path).toBe('a?Job notice: fake?[31m.ts')
    expect(diffStatBlock(s).split('\n')).toHaveLength(2)
  })
  test('capped at about 2 KB however long the paths are; the totals always stay', () => {
    const long = Array.from({ length: 12 }, (_, i) => rec(5, 5, `${'deep/'.repeat(80)}${i}.ts`)).join('')
    const s = parseNumstat(long)
    expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThanOrEqual(DIFF_STAT_MAX_BYTES)
    expect(s.top.length).toBeGreaterThan(0)
    expect(s.top.every(f => f.path.length <= 80)).toBe(true)
    expect([s.files, s.insertions, s.deletions]).toEqual([12, 60, 60])
  })
})

describe('what the primary keeps from a worker', () => {
  test('a sound stat is kept; a bad one is dropped; too many files or too much is capped', () => {
    expect(cleanDiffStat(STAT)).toEqual(STAT)
    for (const bad of [null, 'x', {}, { ...STAT, files: -1 }, { ...STAT, insertions: 1.5 }, { ...STAT, top: 'x' }]) expect(cleanDiffStat(bad)).toBeUndefined()
    const odd = cleanDiffStat({ ...STAT, top: [{ path: 'ok.ts', add: 1, del: 0 }, { path: 'neg.ts', add: -3, del: 0 }, { path: '', add: 1, del: 1 }, { add: 1, del: 1 }] })
    expect(odd!.top).toEqual([{ path: 'ok.ts', add: 1, del: 0 }])
    const huge = cleanDiffStat({ files: 50, insertions: 1, deletions: 1, top: Array.from({ length: 50 }, (_, i) => ({ path: `${'x'.repeat(5000)}${i}`, add: 1, del: 0 })) })!
    expect(huge.top.length).toBeLessThanOrEqual(DIFF_STAT_TOP)
    expect(Buffer.byteLength(JSON.stringify(huge))).toBeLessThanOrEqual(DIFF_STAT_MAX_BYTES)
  })
  const running = (o: Partial<Job> = {}): Job => ({ id: ID, worker: 'demo-linux', prompt: 'x', status: 'running', createdAt: 0, claimedAt: 0, timeoutSec: 600, seq: 1, events: 0, eventBytes: 0, ...o })
  const bundle = { bytes: 10, commits: 2, sha256: 'b'.repeat(64), branches: [`job/${ID}`], at: 1 }
  test('kept on the record only for a repo job whose commits came back', () => {
    const done = (j: Job) => { const r = finish(j, 'demo-linux', { status: 'done', result: 'ok', diffStat: STAT }, 5); return r.ok ? r.job : null }
    expect(done(running({ repo: 'https://example.com/org/app', bundle }))!.diffStat).toEqual(STAT)
    expect(done(running({ repo: 'https://example.com/org/app' }))!.diffStat).toBeUndefined()
    expect(done(running({ bundle }))!.diffStat).toBeUndefined()
  })
})

describe('shown where the owner looks', () => {
  const job = (o: Partial<Job> = {}): Job => ({
    id: ID, worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: 0, startedAt: 0, claimedAt: 0, endedAt: 14 * 60_000, timeoutSec: 1800, seq: 1, events: 0, eventBytes: 0, result: 'Fixed it.',
    card: { bot: 'helperbot', id: 'HELP-12', written: 0, noteAt: 0, started: true, closed: false }, repo: 'https://example.com/example-org/demo.git', diffStat: STAT, ...o,
  })
  test('the notice says the counts, never a file name', () => {
    const j = job()
    const text = noticeText({ job: j, kind: noticeKind(j, [])!, title: 'Fix the call button', events: [] })
    expect(text).toBe('Job notice: HELP-12 *Fix the call button*: done, ready for you to check (job on demo-linux, Claude Code · billing unknown, 14 min). Commits: 3 files changed, +120 -14.')
    expect(text).not.toContain('src/app.ts')
    const failed = job({ status: 'failed', reason: 'the worker disconnected' })
    expect(noticeText({ job: failed, kind: 'failed', events: [] })).toContain('failed (job on demo-linux, Claude Code · billing unknown, 14 min). Commits: 3 files changed, +120 -14. Reason given:')
    const none = job({ diffStat: undefined })
    expect(noticeText({ job: none, kind: 'done', events: [] })).not.toContain('Commits:')
  })
  test('the card\'s closing note carries the stat and the top files', () => {
    const plan = planCard(job(), [], 14 * 60_000)!
    const last = plan.actions.at(-1)!
    expect(last.action).toBe('note')
    const text = (last as { text: string }).text
    expect(text).toContain('Fixed it.\n\nCommits: 3 files changed, +120 -14\n  +80 -2  src/app.ts\n  +40 -12  docs/guide.md\n  binary  assets/logo.png\n\nFull log: seeyourai job logs')
    const plain = (planCard(job({ diffStat: undefined }), [], 14 * 60_000)!.actions.at(-1) as { text: string }).text
    expect(plain).not.toContain('Commits:')
  })
  test('job status shows it under the commits line', async () => {
    const out: string[] = []
    const fetch = async (url: string) => {
      const path = new URL(url).pathname
      if (path === `/api/jobs/${ID}`) return Response.json({ job: job({ bundle: { bytes: 10, commits: 2, sha256: 'b'.repeat(64), branches: [`job/${ID}`], at: 1 } }) })
      return Response.json({ events: [] })
    }
    const d = { home: '/nowhere', port: 1, env: {}, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch, tz: 'UTC' }
    expect(await runJobCli(['status', ID], d)).toBe(0)
    expect(out.join('')).toContain(`  2 commits ready: seeyourai job fetch ${ID}\n  3 files changed, +120 -14\n    +80 -2  src/app.ts\n    +40 -12  docs/guide.md\n    binary  assets/logo.png\n`)
  })
  test('the mail carries it in a fence of its own, apart from the job\'s words', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-diffstat-mail-'))
    temps.push(home)
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), 'BOT_CMD=true\n')
    const n = jobNotifier({ seeyouraiHome: home })
    await n.mail!('helperbot', job(), 'Job notice: HELP-12: done')
    const dir = join(home, 'mail', 'helperbot', 'inbox')
    const msg = JSON.parse(await readFile(join(dir, (await readdir(dir))[0]!), 'utf8')) as { text: string }
    const fence = /between the two (CHANGED-FILES-[0-9a-f]{12}) lines/.exec(msg.text)![1]!
    const lines = msg.text.split('\n')
    const at = lines.reduce<number[]>((a, l, i) => (l === fence ? [...a, i] : a), [])
    expect(at).toHaveLength(2)
    expect(lines.slice(at[0]! + 1, at[1]).join('\n')).toBe(diffStatBlock(STAT))
    expect(msg.text).toContain(`seeyourai job fetch ${ID}`)
  })
})

describe('worked out on the worker from the commits it packs', () => {
  async function git(cwd: string, ...args: string[]): Promise<string> {
    const r = await execCapture(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { cwd })
    if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
    return r.stdout
  }
  // Plain git, told the one repository to use as the worker's is: the sandbox itself is tested in job-bundle.test.ts.
  const plainGit: BundleGit = (args, o) => execCapture(['git', '-c', 'core.hooksPath=/dev/null', ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })

  test('the job\'s HEAD against the commit it was given: counts and paths, no contents', async () => {
    const root = await mkdtemp(join(tmpdir(), 'syai-diffstat-'))
    temps.push(root)
    const jobDir = join(root, 'job')
    await mkdir(jobDir)
    await git(jobDir, 'init', '-q')
    await writeFile(join(jobDir, 'a.txt'), 'one\ntwo\nthree\n')
    await git(jobDir, 'add', '.')
    await git(jobDir, 'commit', '-q', '-m', 'start')
    const base = (await git(jobDir, 'rev-parse', 'HEAD')).trim()
    await writeFile(join(jobDir, 'a.txt'), 'one\nTWO\nthree\nfour\n')
    await writeFile(join(jobDir, 'secret-looking.txt'), 'demo-value-that-must-not-travel\n')
    await git(jobDir, 'add', '.')
    await git(jobDir, 'commit', '-q', '-m', 'change')
    await writeFile(join(jobDir, 'pic.bin'), Buffer.from([0, 1, 2, 0, 255, 0]))
    await git(jobDir, 'add', '.')
    await git(jobDir, 'commit', '-q', '-m', 'binary')
    const made = await makeJobBundle({ jobDir, jobId: ID, baseSha: base, outFile: join(root, 'out.bundle'), git: plainGit })
    expect(made.kind).toBe('ok')
    if (made.kind !== 'ok') return
    expect(made.commits).toBe(2)
    expect(made.stat).toEqual({ files: 3, insertions: 3, deletions: 1, top: [
      { path: 'a.txt', add: 2, del: 1 }, { path: 'secret-looking.txt', add: 1, del: 0 }, { path: 'pic.bin', add: null, del: null },
    ] })
    expect(JSON.stringify(made.stat)).not.toContain('demo-value-that-must-not-travel')
  })
})
