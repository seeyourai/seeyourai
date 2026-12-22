// A job's own temp folder: TMPDIR, TMP and TEMP point inside the job's folder, which the sandbox already lets it write.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildJobCommand, commandTmpRoot, inside, JOB_TMP_NAME, jobEnvFile, jobEnvScript, jobSettings, jobTmpDir, withJobTmp } from '../src/workers/job-command.ts'
import { sdkJobEnv } from '../src/workers/job-sdk.ts'
import { makeJobDir, makeJobTmpDir, workerJobsRoot } from '../src/workers/workspace.ts'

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
        const tmp = join(commandTmpRoot(root), id)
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

  test("the commands' temp folder is closed to other users, and short enough to hold a unix socket", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'job-private-')))
    try {
      const dir = await makeJobDir(root, 'j-0123456789', commandTmpRoot(workerJobsRoot(root)))
      expect([statSync(dir).mode & 0o777, statSync(join(dir, '..')).mode & 0o777]).toEqual([0o700, 0o700])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    // A socket path holds 104 bytes on macOS. With the longest user name macOS makes easily (20), half is left for what a test adds.
    const longest = join(commandTmpRoot(workerJobsRoot(`/home/${'u'.repeat(20)}/.seeyourai`)), 'j-0123456789')
    expect(Buffer.byteLength(longest)).toBeLessThanOrEqual(70)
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
