// A job's own temp folder: TMPDIR, TMP and TEMP point inside the job's folder, which the sandbox already lets it write.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildJobCommand, inside, JOB_TMP_NAME, jobSettings, jobTmpDir, withJobTmp } from '../src/lib/jobs/job-command.ts'
import { sdkJobEnv } from '../src/lib/jobs/job-sdk.ts'
import { makeJobTmpDir } from '../src/lib/jobs/workspace.ts'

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
