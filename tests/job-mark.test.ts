// A job's mark (lib/jobs/job-mark.ts, sandbox-survivors.ts killMarked): every sandbox of a job carries a random mark, and a
// process that hid (a new session, a double fork, another folder, no environment) is still found by it and killed, at the
// job's end and when the worker starts. Never a process with another job's mark, an unsandboxed one, or one older than the job.
// The live tests need macOS's sandbox-exec to apply a profile; inside another sandbox (a job's own) it cannot, and they skip.

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dropJobMark, huntLeftoverMarks, huntMark, makeJobMark, marksRoot, type JobMark } from '../src/lib/jobs/job-mark.ts'
import { seatbeltProfile } from '../src/lib/jobs/job-sandbox.ts'
import { jobSettings } from '../src/lib/jobs/job-command.ts'
import { killMarked, type SandboxMark } from '../src/lib/jobs/sandbox-survivors.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-mark-${tag}-`))); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

/** sandbox-exec can apply a profile here (macOS, and not already inside a sandbox, where sandbox_apply is refused). */
const liveSeatbelt = process.platform === 'darwin'
  && Bun.spawnSync(['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)', '/usr/bin/true']).exitCode === 0
if (process.platform === 'darwin' && !liveSeatbelt) console.warn('job-mark.test: live Seatbelt tests skipped: sandbox-exec cannot apply a profile here (already inside a sandbox?)')

describe('the mark in each sandbox', () => {
  test('setup\'s profile closes the marks folder and opens only this job\'s mark, after everything else', () => {
    const mark = { root: '/private/var/demo/jobs/.marks', path: '/private/var/demo/jobs/.marks/j-abc123.0123456789abcdef0123456789abcdef' }
    const p = seatbeltProfile({ cwd: '/private/var/demo/jobs/j-abc123', readDeny: ['/private/var/demo'], writeDirs: ['/private/var/demo/jobs/j-abc123'], env: {}, execAny: true, mark }, { literals: [], subpaths: [] }).split('\n')
    expect(p.slice(-2)).toEqual([`(deny file-read* file-write* (subpath ${JSON.stringify(mark.root)}))`, `(allow file-read* (literal ${JSON.stringify(mark.path)}))`])
    // Without a mark: no such rules.
    expect(seatbeltProfile({ cwd: '/x', readDeny: [], writeDirs: ['/x'], env: {} }, { literals: [], subpaths: [] })).not.toContain('.marks')
  })

  test('Claude Code\'s settings: the marks folder on the deny-read list, the job\'s own mark read again', () => {
    const mark = { root: '/private/var/demo/jobs/.marks', path: '/private/var/demo/jobs/.marks/j-abc123.0123456789abcdef0123456789abcdef' }
    type S = { sandbox: { filesystem: { denyRead: string[]; allowRead?: string[]; allowWrite: string[] } } }
    const s = jobSettings({ jobDir: '/private/var/demo/jobs/j-abc123', privateDirs: [], mark }) as S
    expect(s.sandbox.filesystem.denyRead).toContain(mark.root)
    expect(s.sandbox.filesystem.allowRead).toEqual([mark.path])
    expect(s.sandbox.filesystem.allowWrite).toEqual(['/private/var/demo/jobs/j-abc123'])
    const closed = jobSettings({ jobDir: '/private/var/demo/jobs/j-abc123', privateDirs: [], closedRoots: ['/private/var/demo/jobs'], mark }) as S
    expect(closed.sandbox.filesystem.allowRead).toEqual(['/private/var/demo/jobs/j-abc123', mark.path])
  })
})

describe('making, hunting and removing marks', () => {
  test('a mark is a private folder with a random name, in the jobs folder\'s own .marks', async () => {
    const jobs = await temp('make')
    const a = await makeJobMark(marksRoot(jobs), 'j-abc123')
    const b = await makeJobMark(marksRoot(jobs), 'j-abc123')
    expect(a.root).toBe(join(jobs, '.marks'))
    expect(a.path).toMatch(new RegExp(`^${a.root}/j-abc123\\.[0-9a-f]{32}$`))
    expect(a.path).not.toBe(b.path)
    expect((await stat(a.path)).isDirectory()).toBe(true)
    expect((await stat(a.root)).mode & 0o777).toBe(0o700)
  })

  test('elsewhere than macOS nothing is hunted (the sandbox has its own pid namespace): the mark is just removed', async () => {
    const jobs = await temp('linux')
    const m = await makeJobMark(marksRoot(jobs), 'j-lin123')
    let calls = 0
    const kill = async () => { calls++; return 0 }
    expect(await huntMark(m, { platform: 'linux', kill })).toBe(0)
    await dropJobMark(m, () => {}, 'j-lin123', { platform: 'linux', kill })
    expect(calls).toBe(0)
    // The marks folder goes with its last mark: nothing is left in the jobs folder.
    expect(await readdir(jobs)).toEqual([])
  })

  test('at the end: hunted from when it was made, removed once that settled, kept (and said) when it did not', async () => {
    const jobs = await temp('drop')
    const m = await makeJobMark(marksRoot(jobs), 'j-drop12')
    const seen: Array<[SandboxMark, number]> = []
    const lines: string[] = []
    await dropJobMark(m, l => lines.push(l), 'j-drop12', { platform: 'darwin', kill: async () => null })
    expect(await readdir(m.root)).toEqual([m.path.split('/').at(-1)!])
    expect(lines.join('\n')).toContain('could not make sure')
    await dropJobMark(m, l => lines.push(l), 'j-drop12', { platform: 'darwin', kill: async (mk, since) => { seen.push([mk, since]); return 2 } })
    expect(seen).toEqual([[m, m.since]])
    expect(lines.at(-1)).toContain('2 processes still in its sandbox were killed')
    expect(await readdir(jobs)).toEqual([])
  })

  test('when the worker starts: every mark left is hunted from its own start and removed; a new one, a stranger name and an unsettled one stay', async () => {
    const jobs = await temp('left')
    const root = marksRoot(jobs)
    const old1 = await makeJobMark(root, 'j-old111')
    const old2 = await makeJobMark(root, 'j-old222')
    await mkdir(join(root, 'not-a-mark'))
    const before = Date.now() + 1
    const fresh: JobMark = await new Promise(r => setTimeout(() => r(makeJobMark(root, 'j-new333')), 5))
    const hunted: Array<{ path: string; since: number }> = []
    const lines: string[] = []
    await huntLeftoverMarks(root, l => lines.push(l), {
      platform: 'darwin', before,
      kill: async (mk, since) => { hunted.push({ path: mk.path, since }); return mk.path === old2.path ? null : 1 },
    })
    expect(hunted.map(h => h.path).sort()).toEqual([old1.path, old2.path].sort())
    for (const h of hunted) { expect(h.since).toBeGreaterThan(0); expect(h.since).toBeLessThan(before) }
    const left = (await readdir(root)).sort()
    expect(left).toEqual([old2.path, fresh.path, join(root, 'not-a-mark')].map(p => p.split('/').at(-1)!).sort())
    expect(lines.join('\n')).toContain('job j-old111: 1 process it left running in its sandbox was killed')
    expect(lines.join('\n')).toContain('job j-old222: a mark it left could not be hunted')
  })

  test('a mark outside its own marks folder is refused, never hunted', async () => {
    expect(await killMarked({ root: '/private/var/demo/.marks', path: '/private/var/demo/elsewhere' }, Date.now())).toBeNull()
  })
})

describe('live: what hid is killed by its mark, and nothing else (macOS sandbox-exec)', () => {
  const marked = async (tag: string) => {
    const jobs = await temp(tag)
    const root = marksRoot(jobs)
    const a = await makeJobMark(root, 'j-ours11')
    const b = await makeJobMark(root, 'j-sibl22')
    const prof = (m: SandboxMark) => seatbeltProfile({ cwd: jobs, readDeny: [], writeDirs: [jobs], env: {}, execAny: true, mark: m }, { literals: [], subpaths: [] })
    return { jobs, a, b, prof }
  }
  // Each says it is ready from inside its sandbox, then becomes the sleep (same pid): no waiting on a clock.
  const ready = (secs: number) => ['/bin/sh', '-c', `echo ready; exec /bin/sleep ${secs}`]
  const waitReady = async (p: { stdout: ReadableStream<Uint8Array> }) => { const rd = p.stdout.getReader(); const v = await rd.read(); rd.releaseLock(); return new TextDecoder().decode(v.value) }
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

  test.skipIf(!liveSeatbelt)('a setsid double-forked escapee (folder left, environment dropped) is killed; a sibling with another mark and an unsandboxed process live', async () => {
    const { a, b, prof } = await marked('escape')
    const since = Date.now()
    // Fork, new session, fork again, the middle one exits: the escapee is a child of launchd in its own session, at /, with no
    // environment, and says its pid. Gives up by itself after 30 s, whatever happens here.
    const escape = `use POSIX; exit if fork; POSIX::setsid(); exit if fork; chdir "/"; %ENV=(); $|=1; print "$$\\n"; close STDOUT; sleep 30`
    const ours = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof(a), '/usr/bin/perl', '-e', escape], { stdout: 'pipe' })
    const sibling = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof(b), ...ready(6021)], { stdout: 'pipe' })
    const plain = Bun.spawn(ready(6022), { stdout: 'pipe' })
    try {
      const pid = Number((await new Response(ours.stdout).text()).trim())
      expect(pid).toBeGreaterThan(1)
      expect(alive(pid)).toBe(true)
      for (const p of [sibling, plain]) expect(await waitReady(p)).toContain('ready')
      expect(await killMarked(a, since)).toBe(1)
      for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(10)
      expect(alive(pid)).toBe(false)
      expect([sibling.exitCode, plain.exitCode]).toEqual([null, null])
      // The sibling has its own mark: it is found by that one only.
      expect(await killMarked(b, since)).toBe(1)
      expect(await sibling.exited).not.toBe(0)
      expect(plain.exitCode).toBeNull()
    } finally { for (const p of [ours, sibling, plain]) p.kill('SIGKILL') }
  }, 30_000)

  test.skipIf(!liveSeatbelt)('a process with the mark that started before the job is never touched', async () => {
    const { a, prof } = await marked('older')
    const p = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof(a), ...ready(6023)], { stdout: 'pipe' })
    try {
      expect(await waitReady(p)).toContain('ready')
      expect(await killMarked(a, Date.now() + 10_000)).toBe(0)
      expect(p.exitCode).toBeNull()
      expect(await killMarked(a, Date.now() - 60_000)).toBe(1)
      expect(await p.exited).not.toBe(0)
    } finally { p.kill('SIGKILL') }
  })

  // A process under a sandbox that CAN read the marks folder is not the job's: only one that cannot read it is. Its own process only.
  const bystanders: { kill: (s?: number) => void }[] = []
  afterEach(() => { for (const p of bystanders.splice(0)) p.kill(9) })
  test.skipIf(!liveSeatbelt)('a bystander in a sandbox that may read the mark and the marks folder survives', async () => {
    const { a } = await marked('bystander')
    const since = Date.now()
    const p = Bun.spawn(['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)', ...ready(6024)], { stdout: 'pipe' })
    bystanders.push(p)
    expect(await waitReady(p)).toContain('ready')
    expect(await killMarked(a, since)).toBe(0)
    expect(p.exitCode).toBeNull()
    expect(alive(p.pid)).toBe(true)
  })
})

describe('a job on macOS whose kill helper cannot be built', () => {
  test('fails before the agent starts, with a clear error, and leaves no mark or folder', async () => {
    const { runJob } = await import('../src/commands/worker-agent.ts')
    const home = await temp('nohelper')
    const finished: { status: string; result?: string }[] = []
    const link = { report: async () => ({ cancel: false }), finish: async (r: { status: string; result?: string }) => { finished.push(r) } }
    await runJob({ id: 'j-nohelp01', jobKey: 'fake', prompt: 'x', timeoutSec: 30 } as never, link as never, {
      home, userHome: home, env: {}, botDirs: [], bins: { claude: '/opt/claude' }, tailnet: {} as never, platform: 'darwin',
      jobSandbox: async () => ({ ok: true }), killHelperReady: async () => false,
    } as never, () => {})
    expect(finished).toHaveLength(1)
    expect(finished[0]!.status).toBe('failed')
    expect(finished[0]!.result).toContain('could not build the helper')
    expect(await readdir(join(home, 'jobs')).catch(() => [] as string[])).not.toContain('.marks')
  })
})

describe('a Grok job on macOS', () => {
  test('at its end the processes still writing its folder are killed (its profile cannot carry the mark)', async () => {
    const { runJob } = await import('../src/commands/worker-agent.ts')
    const { chmod, writeFile } = await import('node:fs/promises')
    const home = await temp('grok')
    const bin = join(home, 'fake-grok')
    await writeFile(bin, '#!/bin/sh\necho done\nexit 0\n')
    await chmod(bin, 0o755)
    const finished: { status: string; result?: string }[] = []
    const link = { report: async () => ({ cancel: false }), finish: async (r: { status: string; result?: string }) => { finished.push(r) } }
    const calls: { dir: string; since: number }[] = []
    const lines: string[] = []
    await runJob({ id: 'j-grokjob1', jobKey: 'fake', prompt: 'x', timeoutSec: 30, harness: 'grok' } as never, link as never, {
      home, userHome: home, env: { PATH: '/usr/bin:/bin' }, botDirs: [], bins: { grok: bin }, tailnet: {} as never, platform: 'darwin',
      killHelperReady: async () => true,
      killWriters: async (dir: string, since: number) => { calls.push({ dir, since }); return 2 },
    } as never, l => lines.push(l))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.dir).toContain('j-grokjob1')
    expect(calls[0]!.since).toBeGreaterThan(Date.now() - 60_000)
    expect(lines.join('\n')).toContain('2 Grok processes still writing the job')
  })
})
