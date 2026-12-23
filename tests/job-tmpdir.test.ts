// A job's own temp folder: TMPDIR, TMP and TEMP point inside the job's folder, which the sandbox already lets it write.
import { describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { buildJobCommand, inside, JOB_TMP_NAME, jobEnvFile, jobEnvScript, jobSettings, jobTmpDir, withJobTmp } from '../src/workers/job-command.ts'
import { closedCommandTmp, commandTmpParent, commandTmpRoot, fallbackTmpRoot, keepCommandTmp, listCommandTmps, makeCommandTmp, removeCommandTmp } from '../src/workers/job-tmp.ts'
import { grokClosedGlobs } from '../src/workers/grok-home.ts'
import { sdkJobEnv } from '../src/workers/job-sdk.ts'
import { makeJobTmpDir, workerJobsRoot } from '../src/workers/workspace.ts'

const ambient = { HOME: '/home/demo', PATH: '/usr/bin:/bin', TMPDIR: '/var/folders/demo/T/', TMP: '/tmp', TEMP: '/tmp', SECRET_TOKEN: 'x' }
const JOB = '/w/jobs/j-demo1'

describe('job temp folder', () => {
  test('is inside the job folder', () => {
    expect(jobTmpDir(JOB)).toBe(`${JOB}/${JOB_TMP_NAME}`)
    expect(inside(jobTmpDir(JOB), JOB)).toBe(true)
  })

  test('every harness gets TMPDIR, TMP and TEMP set to it, and nothing else changes', () => {
    const tmp = jobTmpDir(JOB)
    for (const harness of ['claude', 'antigravity', 'codex'] as const) {
      const env = buildJobCommand({ harness, bin: '/bin/x', prompt: 'p', settingsFile: '/s', ambient, tmpDir: tmp }).env
      expect([env.TMPDIR, env.TMP, env.TEMP]).toEqual([tmp, tmp, tmp])
      expect(env.SECRET_TOKEN).toBeUndefined()
      expect(env.HOME).toBe('/home/demo')
    }
    const grok = buildJobCommand({ harness: 'grok', bin: '/bin/grok', prompt: 'p', settingsFile: '/s', ambient, tmpDir: tmp, grok: { home: '/w/grok/j-demo1.grok', profile: 'p' } }).env
    expect(grok.TMPDIR).toBe(tmp)
    const ollama = buildJobCommand({ harness: 'ollama', bin: '/bin/claude', prompt: 'p', settingsFile: '/s', ambient, model: 'demo', ollama: { url: 'http://127.0.0.1:11434', configDir: '/w/run/o' }, tmpDir: tmp }).env
    expect(ollama.TEMP).toBe(tmp)
    expect(withJobTmp(sdkJobEnv(ambient), tmp).TMP).toBe(tmp)
  })

  test('without one, the ambient TMPDIR passes as before and TMP/TEMP are not passed', () => {
    const env = buildJobCommand({ harness: 'claude', bin: 'claude', prompt: 'p', settingsFile: '/s', ambient }).env
    expect(env.TMPDIR).toBe('/var/folders/demo/T/')
    expect(env.TMP).toBeUndefined()
    expect(env.TEMP).toBeUndefined()
  })

  test('the sandbox opens nothing new: writes are still the job folder only', () => {
    const st = jobSettings({ jobDir: JOB, privateDirs: ['/w/bots'] }) as { sandbox: { filesystem: { allowWrite: string[] } } }
    expect(st.sandbox.filesystem.allowWrite).toEqual([JOB])
  })

  test('Claude Code is told to run the job\'s env file before each command, on every road to it', () => {
    const tmp = jobTmpDir(JOB)
    const file = `${tmp}/job-env.sh`
    expect(jobEnvFile(tmp)).toBe(file)
    const base = { bin: '/bin/claude', prompt: 'p', settingsFile: '/s', ambient: { ...ambient, CLAUDE_ENV_FILE: '/home/demo/own.sh' }, tmpDir: tmp }
    const claude = buildJobCommand({ ...base, harness: 'claude' }).env
    const ollama = buildJobCommand({ ...base, harness: 'ollama', model: 'demo', ollama: { url: 'http://127.0.0.1:11434', configDir: '/w/run/o' } }).env
    for (const env of [claude, ollama, withJobTmp(sdkJobEnv(ambient), tmp)]) expect([env.CLAUDE_ENV_FILE, env.CLAUDE_CODE_TMPDIR]).toEqual([file, tmp])
    // Without a temp folder there is no file to run, and the worker's own is never passed on.
    expect(buildJobCommand({ ...base, harness: 'claude', tmpDir: undefined }).env.CLAUDE_ENV_FILE).toBeUndefined()
  })

  for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh']) test.if(existsSync(shell))(`${shell}: the env file wins over the shared folder, and two jobs do not meet`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "job env's-")))
    try {
      const seen: string[] = []
      for (const id of ['j-demo1', 'j-demo2']) {
        const job = join(root, id)
        mkdirSync(job)
        const tmp = join(commandTmpRoot(join(root, 'jobs'), root), id)
        mkdirSync(tmp, { recursive: true })
        const file = jobEnvFile(await makeJobTmpDir(job, tmp))
        // What Claude Code's sandbox sets for a command, then the file's text and the command in one shell.
        const shared = join(root, 'shared')
        const r = Bun.spawnSync([shell, '-c', `${readFileSync(file, 'utf8')}\necho ${id} > "$TMPDIR/t.txt"; printf '%s\\n' "$TMPDIR" "$TMP" "$TEMP" "$TMPPREFIX"`], { env: { PATH: '/usr/bin:/bin', TMPDIR: shared, TMPPREFIX: `${shared}/zsh` } })
        expect(r.stdout.toString().trim().split('\n')).toEqual([tmp, tmp, tmp, join(tmp, 'zsh')])
        seen.push(join(tmp, 't.txt'))
      }
      expect(seen.map(f => readFileSync(f, 'utf8').trim())).toEqual(['j-demo1', 'j-demo2'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  for (const platform of ['darwin', 'linux']) test(`${platform}: the job cannot write its env file, and can read it`, () => {
    const file = jobEnvFile(jobTmpDir(JOB))
    const st = jobSettings({ jobDir: JOB, privateDirs: ['/w/bots'], closedRoots: ['/w/jobs'], platform }) as { permissions: { deny: string[] }; sandbox: { filesystem: { denyWrite: string[]; denyRead: string[]; allowRead: string[] } } }
    expect(st.sandbox.filesystem.denyWrite).toContain(file)
    expect(st.permissions.deny).toEqual(expect.arrayContaining([`Edit(/${file})`, `Write(/${file})`]))
    expect(st.sandbox.filesystem.denyRead).toEqual(['/w/bots', '/w/jobs'])
    expect(st.sandbox.filesystem.allowRead).toEqual([JOB])
    expect(st.permissions.deny.some(r => r.startsWith('Read(') && r.includes(JOB))).toBe(false)
  })

  for (const platform of ['darwin', 'linux']) test(`${platform}: the commands' temp folder is opened, and no other job's is`, () => {
    const root = commandTmpRoot('/w/jobs')
    const own = `${root}/j-demo1`
    type S = { permissions: { allow: string[]; deny: string[] }; sandbox: { filesystem: { allowWrite: string[]; denyRead: string[]; allowRead: string[] } } }
    const o = { jobDir: JOB, privateDirs: ['/w/bots', `${root}/j-demo2`], closedRoots: ['/w/jobs'], platform }
    const st = jobSettings({ ...o, commandTmp: own }) as S
    expect(st.sandbox.filesystem.allowWrite).toEqual([JOB, own])
    expect(st.sandbox.filesystem.allowRead).toEqual([JOB, own])
    expect(st.permissions.allow).toEqual(expect.arrayContaining([`Read(/${own}/**)`, `Edit(/${own}/**)`, `Write(/${own}/**)`]))
    // What is closed is the same as without it.
    const without = jobSettings(o) as S
    expect(st.sandbox.filesystem.denyRead).toEqual(without.sandbox.filesystem.denyRead)
    expect(st.permissions.deny).toEqual(without.permissions.deny)
    expect(st.sandbox.filesystem.denyRead).toEqual(['/w/bots', `${root}/j-demo2`, '/w/jobs'])
  })

  test("the commands' temp folder is outside the seeyourai home, and short enough to hold a unix socket", () => {
    const home = `/w/${'u'.repeat(20)}/.seeyourai`
    const longest = join(commandTmpRoot(workerJobsRoot(home)), 'j-0123456789')
    expect(inside(longest, home)).toBe(false)
    expect(inside(longest, process.platform === 'darwin' ? '/private/tmp' : '/tmp')).toBe(true)
    // A socket path holds 104 bytes on macOS: most of it is left for what a test adds.
    expect(Buffer.byteLength(longest)).toBeLessThanOrEqual(70)
    expect(commandTmpRoot(workerJobsRoot(home))).not.toBe(commandTmpRoot(join(home, 'local-jobs', 'run-0')))
  })

  test('the worker makes it fresh, git-ignored, and never follows a link the repo put there', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'job-tmpdir-')))
    try {
      const job = join(root, 'job')
      const outside = join(root, 'outside')
      mkdirSync(job); mkdirSync(outside)
      writeFileSync(join(outside, 'keep.txt'), 'demo')
      symlinkSync(outside, join(job, JOB_TMP_NAME))
      const dir = await makeJobTmpDir(job)
      expect(dir).toBe(jobTmpDir(job))
      expect(lstatSync(dir).isDirectory()).toBe(true)
      expect(lstatSync(dir).isSymbolicLink()).toBe(false)
      expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('*\n')
      expect(readFileSync(jobEnvFile(dir), 'utf8')).toBe(jobEnvScript(dir))
      // The link's target is untouched.
      expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('demo')
      expect(existsSync(join(outside, '.gitignore'))).toBe(false)

      // In a repo checkout, what a test leaves there never shows up for a commit.
      const git = (...a: string[]) => Bun.spawnSync(['git', '-C', job, ...a], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
      expect(git('init', '-q').exitCode).toBe(0)
      writeFileSync(join(dir, 'test-output.txt'), 'x')
      expect(git('status', '--porcelain', '--untracked-files=all').stdout.toString()).toBe('')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("the folders above a job's temp folder", () => {
  const ID = 'j-0123456789'
  function scene() {
    const top = realpathSync(mkdtempSync(join(tmpdir(), 'jt-')))
    const home = join(top, 'home'); const jobsRoot = join(home, 'jobs'); const base = join(top, 'b'); const elsewhere = join(top, 'elsewhere')
    for (const d of [jobsRoot, base, elsewhere]) mkdirSync(d, { recursive: true })
    const log: string[] = []
    return { home, jobsRoot, base, elsewhere, log, o: { home, id: ID, jobsRoot, base, log: (l: string) => { log.push(l) } } }
  }
  const mode = (p: string) => statSync(p).mode & 0o7777

  test('are made 0700 and the job folder new, and one jobs root has one folder under any name', async () => {
    const t = scene()
    const dir = await makeCommandTmp(t.o)
    expect(dir).toBe(join(commandTmpRoot(t.jobsRoot, t.base), ID))
    for (const d of [dir, dirname(dir), dirname(dirname(dir))]) expect(mode(d) & 0o777).toBe(0o700)
    symlinkSync(t.home, join(t.elsewhere, 'link'))
    expect(commandTmpRoot(join(t.elsewhere, 'link', 'jobs'), t.base)).toBe(dirname(dir))
    await expect(makeCommandTmp(t.o)).rejects.toThrow() // never reused
    expect(t.log).toEqual([])
  })

  test('a job may start in the moment another one ends and takes the empty folder above them away', async () => {
    const t = scene()
    const failed: string[] = []
    // Each of these comes and goes by itself; in between the folder above them is empty again and again.
    await Promise.all(['j-aaaaaaaaaa', 'j-bbbbbbbbbb', 'j-cccccccccc'].map(async id => {
      for (let i = 0; i < 150; i++) {
        const dir = await makeCommandTmp({ ...t.o, id }).catch((e: Error) => { failed.push(e.message); return null })
        if (dir && dirname(dir) !== commandTmpRoot(t.jobsRoot, t.base)) failed.push(`not there: ${dir}`)
        await removeCommandTmp({ ...t.o, id, botDirs: [] })
      }
    }))
    expect(failed).toEqual([])
  }, 30_000)

  for (const level of ['parent', 'root'] as const) for (const bad of ['link', 'wrong mode', 'file'] as const) test(`${level} is a ${bad}: the old place, one line, and nothing of it changed`, async () => {
    const t = scene()
    const at = level === 'parent' ? commandTmpParent(t.base) : commandTmpRoot(t.jobsRoot, t.base)
    mkdirSync(dirname(at), { recursive: true, mode: 0o700 })
    if (bad === 'link') symlinkSync(t.elsewhere, at)
    else if (bad === 'file') writeFileSync(at, 'demo', { mode: 0o700 })
    else { mkdirSync(at); chmodSync(at, 0o755) }
    const before = lstatSync(at)
    expect(await makeCommandTmp(t.o)).toBe(join(fallbackTmpRoot(t.jobsRoot), ID))
    expect(t.log).toHaveLength(1)
    expect([lstatSync(at).mode, lstatSync(at).ino]).toEqual([before.mode, before.ino])
    expect(readdirSync(t.elsewhere)).toEqual([])
    // Nothing behind it is listed or removed either.
    if (bad === 'link') {
      const planted = level === 'parent' ? join(t.elsewhere, basename(commandTmpRoot(t.jobsRoot, t.base)), 'j-aaaaaaaaaa') : join(t.elsewhere, 'j-aaaaaaaaaa')
      mkdirSync(planted, { recursive: true, mode: 0o700 })
      expect((await listCommandTmps(t.jobsRoot, t.base)).map(x => x.id)).toEqual([ID])
      await removeCommandTmp({ ...t.o, id: 'j-aaaaaaaaaa', botDirs: [] })
      expect(existsSync(planted)).toBe(true)
    }
  })

  test("another user's parent is not used", async () => {
    const t = scene()
    const uid = spyOn(process, 'getuid').mockReturnValue(424242)
    try {
      mkdirSync(commandTmpParent(t.base), { mode: 0o700 }) // owned by whoever runs the test, not by 424242
      expect(await makeCommandTmp(t.o)).toBe(join(fallbackTmpRoot(t.jobsRoot), ID))
      expect(t.log.join()).toContain('belongs to another user')
      expect(readdirSync(commandTmpParent(t.base))).toEqual([])
    } finally {
      uid.mockRestore()
    }
  })

  test('a running job keeps its folder: new times, made again when gone, a link never followed', async () => {
    const t = scene()
    const dir = await makeCommandTmp(t.o)
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    const until = async (ok: () => boolean) => { for (let i = 0; i < 500 && !ok(); i++) await Bun.sleep(5); expect(ok()).toBe(true) }
    const stop = keepCommandTmp(dir, t.jobsRoot, { base: t.base, everyMs: 5 })
    try {
      utimesSync(dir, old, old)
      await until(() => statSync(dir).mtimeMs > old.getTime() + 1000)
      rmSync(commandTmpParent(t.base), { recursive: true })
      await until(() => existsSync(dir))
      expect(mode(dir) & 0o777).toBe(0o700)
      const target = join(t.elsewhere, 'kept'); writeFileSync(target, 'demo'); utimesSync(target, old, old)
      rmSync(dir, { recursive: true }); symlinkSync(target, dir)
      await Bun.sleep(30)
      expect(statSync(target).mtimeMs).toBe(old.getTime())
    } finally {
      stop()
    }
  })

  test('the parent is there before it is closed to a job, whatever its tool, so nobody else can take the name later', async () => {
    const t = scene()
    const parent = commandTmpParent(t.base)
    expect(await closedCommandTmp(t.jobsRoot, t.base)).toEqual([parent])
    expect(lstatSync(parent).isDirectory()).toBe(true)
    expect(mode(parent)).toBe(0o700)
    expect(await makeCommandTmp(t.o)).toBe(join(commandTmpRoot(t.jobsRoot, t.base), ID))
  })

  test('a planted link is never closed: the sandbox would close what it leads to', async () => {
    const t = scene()
    symlinkSync('/', commandTmpParent(t.base))
    expect(await closedCommandTmp(t.jobsRoot, t.base)).toEqual([])
    // Another user's folder can become a link at any time.
    const other = scene()
    const uid = spyOn(process, 'getuid').mockReturnValue(424242)
    try {
      mkdirSync(commandTmpParent(other.base), { mode: 0o700 })
      expect(await closedCommandTmp(other.jobsRoot, other.base)).toEqual([])
    } finally {
      uid.mockRestore()
    }
    // Ours with the wrong mode is not used, and closed all the same.
    const open = scene()
    mkdirSync(commandTmpParent(open.base))
    chmodSync(commandTmpParent(open.base), 0o755)
    expect(await closedCommandTmp(open.jobsRoot, open.base)).toEqual([commandTmpParent(open.base)])
  })

  test('are closed whole to a job of every tool that has a sandbox', () => {
    const parent = commandTmpParent('/b')
    const own = `${commandTmpRoot('/w/jobs', '/b')}/j-demo1`
    const st = jobSettings({ jobDir: JOB, privateDirs: [], closedRoots: [parent], commandTmp: own }) as { sandbox: { filesystem: { denyRead: string[]; allowRead: string[]; allowWrite: string[] } } }
    expect(st.sandbox.filesystem.denyRead).toEqual([parent])
    expect(st.sandbox.filesystem.allowRead).toEqual([JOB, own])
    expect(st.sandbox.filesystem.allowWrite).toEqual([JOB, own])
    // A Grok job has no folder there: the parent and all in it.
    expect(grokClosedGlobs({ closedRoots: [parent], own: [JOB] })).toEqual([parent, `${parent}/**`])
  })
})
