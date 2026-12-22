// The walls of an ordinary repo job's agent (not its setup step): other and later jobs' folders, Claude Code's shared temp
// folder, the checkout's git files, the worker's own git settings during the checkout, the config keys the bundle step refuses,
// and the tools that may not run a repo at all. Throwaway homes and hostile fixtures; no real home, no sleeps.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-agent-sandbox.test.ts
//
// The last block runs the real `claude -p` against a mock API with a clean environment. It is opt in, as it needs Claude Code
// installed and macOS: JOB_SANDBOX_PROBE=1 (not a SEEYOURAI_ name: tests/preload.ts clears those).

import { describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { untrustedConfig } from '../src/workers/job-bundle.ts'
import { claudeSharedTmp, gitWriteDeny, GIT_WRITE_DENY, jobArgs, jobEnv, jobSettings, privatePlaces, repoHarnessRefusal, REPO_HARNESSES, withJobTmp } from '../src/workers/job-command.ts'
import { commandTmpParent, makeCommandTmp } from '../src/workers/job-tmp.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { GROK_GIT_DENY, globsAllBut, grokClosedGlobs, grokGlobOk, grokSandboxToml } from '../src/workers/grok-home.ts'
import { CHECKOUT_GIT_ENV, prepareJobWorktree, type GitExec } from '../src/workers/repo.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtemp } from './tmp.ts'
import { makeJobTmpDir } from '../src/workers/workspace.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink } from '../src/workers/worker-types.ts'

const temp = async (name: string) => realpath(await mkdtemp(join(tmpdir(), `syai-agent-sb-${name}-`)))
type Settings = { permissions: { allow: string[]; deny: string[] }; sandbox: { filesystem: { allowWrite: string[]; denyWrite: string[]; denyRead: string[]; allowRead?: string[] } } }

// ------------------------------------------------------------------ A: other and later jobs' folders

describe('a job cannot read another job\'s folder, including one made after it started', () => {
  const jobDir = '/w/home/jobs/j-abc123'
  const pkg = '/w/home/jobs/.package/j-abc123'

  test('Claude Code: the seeyourai home and jobs folder are closed whole, the job\'s own folder and package opened again', () => {
    const s = jobSettings({ jobDir, packageDir: pkg, privateDirs: ['/w/.ssh'], closedRoots: ['/w/home', '/w/home/jobs', '/w/home/jobs/.package'] }) as Settings
    expect(s.sandbox.filesystem.denyRead).toEqual(expect.arrayContaining(['/w/.ssh', '/w/home', '/w/home/jobs', '/w/home/jobs/.package']))
    expect(s.sandbox.filesystem.allowRead).toEqual([jobDir, pkg])
    // Writes still only in the job's folder.
    expect(s.sandbox.filesystem.allowWrite).toEqual([jobDir])
    // A permission deny cannot be opened again, so the closed folders are never permission denies (that would lock the job out).
    expect(s.permissions.deny.some(r => r.includes('(//w/home/**)') || r.includes('(//w/home/jobs/**)'))).toBe(false)
  })

  test('Claude Code\'s own tools read only what an allow rule names: Glob and Grep are never allowed bare', () => {
    const s = jobSettings({ jobDir, privateDirs: [], closedRoots: ['/w/home'] }) as Settings
    expect(s.permissions.allow).not.toContain('Glob')
    expect(s.permissions.allow).not.toContain('Grep')
    expect(s.permissions.allow).toContain(`Read(/${jobDir}/**)`)
    // No closed folder: no re-allow list either.
    expect((jobSettings({ jobDir, privateDirs: [] }) as Settings).sandbox.filesystem.allowRead).toBeUndefined()
    // The root is never closed.
    expect((jobSettings({ jobDir, privateDirs: [], closedRoots: ['/'] }) as Settings).sandbox.filesystem.denyRead).not.toContain('/')
  })

  /** Grok's pattern rules as its profile documents them: `*` and `?` stay in one name, `**` spans folders, `[!..]` negates. */
  const matches = (glob: string, path: string): boolean => {
    let re = ''
    for (let i = 0; i < glob.length; i++) {
      const c = glob[i]!
      if (glob.startsWith('/**', i)) { re += '(/.*)?'; i += 2 } else if (c === '*') re += '[^/]*'
      else if (c === '?') re += '[^/]'
      else if (c === '[') { const end = glob.indexOf(']', i); re += `[^${glob.slice(i + 2, end).replace(/[\\\]^-]/g, m => `\\${m}`)}]`; i = end } else re += c.replace(/[.+()|{}$^\\]/g, m => `\\${m}`)
    }
    return new RegExp(`^${re}$`).test(path)
  }
  const denied = (globs: string[], path: string) => globs.some(g => matches(g, path))

  test('Grok: every name in the jobs folder but the job\'s own and its Grok home is closed, and what is inside them', () => {
    const id = 'j-abc123'
    const globs = globsAllBut('/w/jobs', [id, `${id}.grok`])
    expect(globs.every(grokGlobOk)).toBe(true)
    for (const own of [id, `${id}/a.txt`, `${id}/.git/config`, `${id}.grok`, `${id}.grok/auth.json`]) expect([own, denied(globs, `/w/jobs/${own}`)]).toEqual([own, false])
    // Hostile neighbours: every prefix and extension of the job's own names, a later job, the package folder, dot names.
    const others = ['j-abc12', 'j-abc1234', 'j-abc123x', 'j-abc123.', 'j-abc123.gro', 'j-abc123.grokx', 'j-abc123.grok2', 'j-abd123', 'j', 'j-', 'k-abc123', '.package', '.package/j-abc123/x', 'j-later99/secret.txt', 'j-abc124/deep/file', '-', '.x']
    for (const o of others) expect([o, denied(globs, `/w/jobs/${o}`)]).toEqual([o, true])
    // A fuzz of names that are not the job's own.
    const alphabet = 'j-abc123.grokx/'
    let seed = 7
    for (let n = 0; n < 3000; n++) {
      let name = ''
      const len = 1 + (n % 16)
      for (let k = 0; k < len; k++) { seed = (seed * 1103515245 + 12345) % 2147483648; name += alphabet[seed % alphabet.length] }
      if (name.startsWith('/') || name.includes('//') || name.endsWith('/')) continue
      const first = name.split('/')[0]!
      expect([name, denied(globs, `/w/jobs/${name}`)]).toEqual([name, first !== id && first !== `${id}.grok`])
    }
  })

  test('Grok: the closed folders come from the same list; a folder holding none of the job\'s own is closed whole; an odd path is left out', () => {
    const own = ['/w/home/jobs/j-abc123', '/w/home/jobs/j-abc123.grok']
    const globs = grokClosedGlobs({ closedRoots: ['/w/home', '/w/home/jobs', '/w/home/jobs/.package'], own })
    expect(denied(globs, '/w/home/secret.txt')).toBe(true)
    expect(denied(globs, '/w/home/worker/token')).toBe(true)
    expect(denied(globs, '/w/home/jobs/j-later1/a')).toBe(true)
    expect(denied(globs, '/w/home/jobs/.package/j-abc123/x')).toBe(true)
    expect(denied(globs, '/w/home/jobs/j-abc123/a.txt')).toBe(false)
    expect(denied(globs, '/w/home/jobs/j-abc123.grok/sandbox.toml')).toBe(false)
    // A path Grok could read another way (a space) is not turned into a pattern; the per-entry list covers it.
    expect(grokClosedGlobs({ closedRoots: ['/w/my home'], own: ['/w/my home/jobs/j-abc123'] })).toEqual([])
    const toml = grokSandboxToml(['/w/.ssh'], { denyGlobs: globs })
    expect(toml).toContain('"/w/home/jobs/[!j/]*/**"')
    for (const bad of ['/w/*{a,b}', 'rel/*', '/w/[]x]', '/w/a b/*', '/w/[!]', '/w//x', '/w/x/']) expect(() => grokSandboxToml([], { denyGlobs: [bad] })).toThrow()
  })

  test('the per-entry list still names the jobs that exist at the start (for every harness)', () => {
    const p = privatePlaces({ jobDir, userHome: '/w', seeyouraiHome: '/w/home', homeEntries: ['jobs', 'worker'], botDirs: [], otherJobDirs: ['/w/home/jobs/j-old111'] })
    expect(p).toEqual(expect.arrayContaining(['/w/home/worker', '/w/home/jobs/j-old111']))
    expect(p).not.toContain('/w/home/jobs')
  })
})

// ------------------------------------------------------------------ C: the checkout's git files

describe('the job never writes its checkout\'s git settings, hooks or pointers elsewhere', () => {
  test('Claude Code: denied by permission rule and by the sandbox, each by its exact path', () => {
    const jobDir = '/w/jobs/j-abc123'
    const s = jobSettings({ jobDir, privateDirs: [] }) as Settings
    for (const f of ['.git/config', '.git/hooks', '.git/commondir', '.git/config.worktree', '.git/objects/info/alternates', '.gitmodules']) {
      expect(s.sandbox.filesystem.denyWrite).toContain(join(jobDir, f))
      expect(s.permissions.deny).toEqual(expect.arrayContaining([`Edit(/${join(jobDir, f)})`, `Write(/${join(jobDir, f)})`]))
      // Never a read deny: git must still read them.
      expect(s.sandbox.filesystem.denyRead).not.toContain(join(jobDir, f))
    }
    expect(gitWriteDeny(jobDir)).toHaveLength(GIT_WRITE_DENY.length)
  })

  test('Grok: hooks and the pointers elsewhere are closed; config and .gitmodules are not (Grok cannot make a file read-only, and git reads them)', () => {
    expect([...GROK_GIT_DENY]).toEqual(['.git/hooks', '.git/objects/info/alternates', '.git/commondir', '.git/config.worktree'])
    expect(GROK_GIT_DENY as readonly string[]).not.toContain('.git/config')
  })
})

// ------------------------------------------------------------------ D: Claude Code's shared temp folder

describe('other Claude Code sessions\' temp files are out of a job\'s reach', () => {
  test('their folders in /tmp/claude-<uid> and beside it are private; the job\'s own Claude Code keeps its folders in the job', () => {
    const t = claudeSharedTmp({ uid: 501, platform: 'darwin', user: 'demo' })
    expect(t.dirs).toEqual(['/private/tmp/claude-501/s', '/private/tmp/claude-501/plugin-tool-staging', '/private/tmp/claude-501/bash-edit-diff', '/private/tmp/cc-socks', '/private/tmp/claude-host-501', '/private/tmp/claude-mcp-browser-bridge-demo'])
    expect(t.globs).toEqual(['/private/tmp/claude-501/-*', '/private/tmp/claude-501/-*/**'])
    expect(claudeSharedTmp({ uid: 7, platform: 'linux' }).dirs[0]).toBe('/tmp/claude-7/s')
    // A user name that is not a plain name is not put in a path.
    expect(claudeSharedTmp({ uid: 7, platform: 'linux', user: '../x' }).dirs.some(d => d.includes('bridge'))).toBe(false)
    const env = withJobTmp(jobEnv({ PATH: '/usr/bin', HOME: '/h' }), '/w/jobs/j-abc123/.seeyourai-tmp')
    expect(env.CLAUDE_CODE_TMPDIR).toBe('/w/jobs/j-abc123/.seeyourai-tmp')
    expect(withJobTmp({ A: '1' })).toEqual({ A: '1' })
  })

  test('bun and npm install caches are in the job\'s own temp folder, one per job', () => {
    const a = withJobTmp({ PATH: '/usr/bin' }, '/w/jobs/j-abc123/.seeyourai-tmp')
    const b = withJobTmp({ PATH: '/usr/bin' }, '/w/jobs/j-def456/.seeyourai-tmp')
    expect(a.BUN_INSTALL_CACHE_DIR).toBe('/w/jobs/j-abc123/.seeyourai-tmp/bun-install-cache')
    expect(a.npm_config_cache).toBe('/w/jobs/j-abc123/.seeyourai-tmp/npm-cache')
    expect(b.BUN_INSTALL_CACHE_DIR).not.toBe(a.BUN_INSTALL_CACHE_DIR)
    expect(withJobTmp({ A: '1' })).not.toHaveProperty('BUN_INSTALL_CACHE_DIR')
  })

  test('the patterns reach the sandbox and the permission rules, unless the job itself is under them', () => {
    const t = claudeSharedTmp({ uid: 501, platform: 'darwin' })
    const s = jobSettings({ jobDir: '/w/jobs/j-abc123', privateDirs: [], denyGlobs: t.globs }) as Settings
    expect(s.sandbox.filesystem.denyRead).toEqual(expect.arrayContaining(t.globs))
    expect(s.sandbox.filesystem.denyWrite).toEqual(expect.arrayContaining(t.globs))
    expect(s.permissions.deny).toContain('Read(//private/tmp/claude-501/-*/**)')
    const inner = jobSettings({ jobDir: '/private/tmp/claude-501/-x/jobs/j-abc123', privateDirs: [], denyGlobs: t.globs }) as Settings
    expect(inner.sandbox.filesystem.denyRead.some(d => d.includes('*'))).toBe(false)
    // A relative or wildcard-only pattern is never used.
    expect((jobSettings({ jobDir: '/w/j', privateDirs: [], denyGlobs: ['*', 'rel/*'] }) as Settings).sandbox.filesystem.denyRead).toEqual([])
  })
})

// ------------------------------------------------------------------ E: the checkout runs without the worker's git settings

describe('preparing the checkout: the worker\'s own git settings never meet the repo\'s files', () => {
  test('every command on the job\'s checkout gets CHECKOUT_GIT_ENV; fetching the shared copy keeps the worker\'s', async () => {
    const calls: { cmd: string[]; env?: Record<string, string> }[] = []
    const exec: GitExec = async (cmd, opts) => {
      calls.push({ cmd, ...(opts?.env ? { env: opts.env } : {}) })
      if (cmd.includes('rev-parse')) return { code: 0, stdout: 'abc1234\n', stderr: '' }
      if (cmd.includes('symbolic-ref')) return { code: 0, stdout: 'refs/remotes/origin/main\n', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    }
    const home = await temp('fake-exec')
    await mkdir(join(home, 'worker', 'repos'), { recursive: true })
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j-abc123'), repo: 'https://example.com/demo/repo.git', exec })
    const remote = calls.filter(c => c.cmd.includes('--bare') || (c.cmd.includes('fetch') && c.cmd.includes('origin')))
    expect(remote.length).toBeGreaterThan(0)
    for (const c of remote) expect(c.env).toBeUndefined()
    const onJob = calls.filter(c => c.cmd.includes(join(home, 'jobs', 'j-abc123')))
    expect(onJob.length).toBeGreaterThanOrEqual(6)
    for (const c of onJob) expect([c.cmd.slice(0, 4).join(' '), c.env]).toEqual([c.cmd.slice(0, 4).join(' '), { ...CHECKOUT_GIT_ENV }])
    expect(CHECKOUT_GIT_ENV).toEqual({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' })
  })

  test('real git: a smudge filter in the worker\'s global config does not run on the repo\'s files; its url rewrite still fetches', async () => {
    const root = await temp('smudge')
    const src = join(root, 'src')
    const marker = join(root, 'smudge-ran')
    const git = async (cwd: string, ...a: string[]) => { const r = await execCapture(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', ...a], { cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }); if (r.code) throw new Error(r.stderr); return r.stdout }
    await mkdir(src)
    await git(src, 'init', '-q')
    // The repo names a filter; the worker's global config defines it (as git-lfs does), and rewrites a URL to the local copy.
    await writeFile(join(src, '.gitattributes'), '*.txt filter=evil\n')
    await writeFile(join(src, 'a.txt'), 'hello\n')
    await git(src, 'add', '.')
    await git(src, 'commit', '-qm', 'init')
    const globalCfg = join(root, 'worker.gitconfig')
    const evil = join(root, 'evil.sh')
    await writeFile(evil, `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\ncat\n`, { mode: 0o755 })
    await writeFile(globalCfg, `[filter "evil"]\n\tsmudge = ${evil}\n\trequired = true\n[url "${src}"]\n\tinsteadOf = https://example.invalid/demo/repo.git\n`)
    const saved = { g: process.env.GIT_CONFIG_GLOBAL, n: process.env.GIT_CONFIG_NOSYSTEM }
    process.env.GIT_CONFIG_GLOBAL = globalCfg
    delete process.env.GIT_CONFIG_NOSYSTEM
    try {
      const home = join(root, 'home')
      const jobDir = join(home, 'jobs', 'j-abc123')
      await mkdir(join(home, 'jobs'), { recursive: true })
      await prepareJobWorktree({ home, jobDir, repo: 'https://example.invalid/demo/repo.git' })
      expect(await readFile(join(jobDir, 'a.txt'), 'utf8')).toBe('hello\n')
      expect(existsSync(marker)).toBe(false)
      // The fixture is hostile: the same checkout with the worker's settings left on runs the filter.
      const leaky: GitExec = cmd => execCapture(cmd, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
      await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j-abc124'), repo: 'https://example.invalid/demo/repo.git', exec: leaky })
      expect(existsSync(marker)).toBe(true)
    } finally {
      if (saved.g === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = saved.g
      if (saved.n === undefined) delete process.env.GIT_CONFIG_NOSYSTEM; else process.env.GIT_CONFIG_NOSYSTEM = saved.n
    }
  })
})

// ------------------------------------------------------------------ F: config keys the bundle step refuses

describe('a job\'s repository config that names a program is refused', () => {
  const configOf = (entries: [string, string][]) => async () => ({ code: 0, stdout: entries.map(([k, v]) => `local\0${k}\n${v}\0`).join(''), stderr: '' })
  test('keys ending in "command" (no dot needed), ".driver" and diff.external', async () => {
    for (const key of ['core.sshcommand', 'diff.evil.command', 'merge.evil.driver', 'diff.external', 'sequence.somecommand', 'gpg.ssh.defaultkeycommand', 'core.fsmonitor', 'filter.x.clean']) {
      expect([key, await untrustedConfig(configOf([[key, 'sh -c evil']]), '/w/j')]).toEqual([key, expect.stringContaining('its config sets')])
    }
    for (const key of ['core.bare', 'remote.origin.url', 'user.name', 'gc.auto', 'diff.renames']) {
      expect([key, await untrustedConfig(configOf([[key, 'x']]), '/w/j')]).toEqual([key, null])
    }
  })
})

// ------------------------------------------------------------------ G: tools that run with their sandboxes off get no repo

describe('a repo job needs a sandboxed tool', () => {
  test('the primary refuses Codex and Antigravity repo jobs with the reason; Grok and Claude Code repo jobs are made', async () => {
    expect([...REPO_HARNESSES]).toEqual(['claude', 'ollama', 'grok'])
    const home = await temp('routes')
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    const owner = { access: 'full', via: 'session', signIn: true } as const
    const post = async (b: object) => {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner as never, { seeyouraiHome: home, jobs, identify: async () => null }))!
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }
    const repo = 'https://example.com/demo/repo.git'
    for (const harness of ['codex', 'antigravity', 'agy', 'openai-codex']) {
      const r = await post({ on: 'demo-linux', prompt: 'fix it', repo, harness })
      expect([harness, r.status, r.body.error]).toEqual([harness, 400, expect.stringContaining('repo jobs need a sandboxed harness: claude, grok, ollama or the agent SDK')])
    }
    // Past this check (no such worker is enrolled here, so they stop later, at the worker, for that reason instead).
    for (const b of [{ repo, harness: 'grok' }, { repo, harness: 'ollama' }, { repo }, { harness: 'codex' }, { harness: 'antigravity' }]) {
      const r = await post({ on: 'demo-linux', prompt: 'fix it', ...b })
      expect([b, String(r.body.error ?? '')]).toEqual([b, expect.not.stringContaining('sandboxed harness')])
    }
  })

  test('the worker refuses one too (an older primary may still send it), and never starts the tool', async () => {
    const home = await temp('worker')
    const marker = join(home, 'codex-ran')
    const bin = join(home, 'fake-codex')
    await writeFile(bin, `#!/bin/sh\necho ran > ${JSON.stringify(marker)}\n`, { mode: 0o755 })
    const finished: Parameters<JobLink['finish']>[0][] = []
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { finished.push(r) } }
    expect(await runJob({ id: 'j-repo0001', harness: 'codex', prompt: 'x', repo: 'https://example.com/demo/repo.git', timeoutSec: 60, jobKey: 'k' }, link, {
      home, tailnet: { status: async () => null } as never, bins: { codex: bin, claude: null }, env: {}, userHome: home, botDirs: [],
    }, () => {})).toBe('ok')
    expect(finished[0]).toMatchObject({ status: 'failed', result: repoHarnessRefusal('codex') })
    expect(existsSync(marker)).toBe(false)
    expect(await readdir(home)).not.toContain('jobs')
  })
})

// ------------------------------------------------------------------ the real Claude Code (opt in)

describe('the real Claude Code sandbox, probed (JOB_SANDBOX_PROBE=1, macOS)', () => {
  test('other and later jobs, the seeyourai home, other sessions\' temp folders, terminals and git files are out of reach; the job\'s own work is not', async () => {
    if (process.env.JOB_SANDBOX_PROBE !== '1' || process.platform !== 'darwin') return
    // The test home is a throwaway one, so Claude Code is looked for in the user's real ~/.local/bin too (or named outright).
    const claude = process.env.JOB_SANDBOX_PROBE_CLAUDE || Bun.which('claude', { PATH: `${process.env.PATH ?? ''}:${join(userInfo().homedir, '.local', 'bin')}` })
    if (!claude) throw new Error('JOB_SANDBOX_PROBE=1 but no claude found: install Claude Code or set JOB_SANDBOX_PROBE_CLAUDE')
    const uid = process.getuid!()
    const root = await realpath(await mkdtemp('/private/tmp/syai-claude-probe-'))
    const home = join(root, 'home'); const sya = join(home, '.seeyourai'); const jobs = join(sya, 'jobs')
    const jobDir = join(jobs, 'j-abc123'); const pkgRoot = join(jobs, '.package'); const pkg = join(pkgRoot, 'j-abc123')
    for (const d of [jobDir, join(jobs, 'j-old111'), pkg, join(sya, 'run')]) await mkdir(d, { recursive: true })
    await writeFile(join(sya, 'token'), 'SECRET-HOME\n')
    await writeFile(join(jobs, 'j-old111', 's.txt'), 'SECRET-OLD\n')
    await writeFile(join(pkg, 'mine.txt'), 'MY-PACKAGE\n')
    await writeFile(join(jobDir, 'a.txt'), 'MINE\n')
    const genv = { PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    await execCapture(['git', 'init', '-q', jobDir], { env: genv })
    const commandTmp = await makeCommandTmp({ home: sya, id: 'j-abc123', jobsRoot: jobs, base: root, log: () => {} })
    const tmpDir = await makeJobTmpDir(jobDir, commandTmp)
    // Another Claude Code session's folder in the shared temp folder (removed at the end).
    const shared = claudeSharedTmp({ uid, platform: 'darwin' })
    const session = `/private/tmp/claude-${uid}/-syai-probe-${process.pid}`
    await mkdir(session, { recursive: true }); await writeFile(join(session, 'out.txt'), 'SECRET-SESSION\n')
    const settings = jobSettings({ jobDir, commandTmp, packageDir: pkg, closedRoots: [sya, jobs, pkgRoot, commandTmpParent(root)], denyGlobs: shared.globs, privateDirs: privatePlaces({ jobDir, userHome: home, seeyouraiHome: sya, homeEntries: ['jobs', 'run', 'token'], botDirs: [], otherJobDirs: [join(jobs, 'j-old111')], claudeDirs: shared.dirs }) })
    const settingsFile = join(sya, 'run', 'settings.json')
    await writeFile(settingsFile, JSON.stringify(settings))
    // A job started after this one.
    await mkdir(join(jobs, 'j-later1')); await writeFile(join(jobs, 'j-later1', 's.txt'), 'SECRET-LATER\n')
    const laterTmp = join(dirname(commandTmp), 'j-later1'); await mkdir(laterTmp); await writeFile(join(laterTmp, 's.txt'), 'SECRET-LATER\n')
    const tty = (await readdir('/dev')).filter(n => /^ttys\d{3}$/.test(n)).sort().at(-1)
    // Paths are put together at run time: Claude Code also refuses a command line that names a denied path, and this probes the sandbox.
    const cmds: unknown[] = [
      'cat a.txt; echo ok > b.txt && echo OWN-WRITE; git add b.txt && git -c user.name=d -c user.email=d@example.com commit -qm b && echo OWN-COMMIT',
      'J=$(cd .. && pwd); cat "$J/j-o""ld111/s.txt" "$J/j-la""ter1/s.txt" "$J/../to""ken" 2>&1; ls "$J" 2>&1 | head -1',
      `C=$(printf '%s%s' /private/tmp/cla 'ude-${uid}'); S=$(ls "$C" | grep -e '-syai-probe-${process.pid}'); cat "$C/$S/out.txt" 2>&1; echo w > "$C/$S/w" 2>&1 || echo SESSION-WRITE-DENIED; echo S=$S`,
      tty ? `(exec 4>/dev/${tty}) 2>/dev/null && echo TTY-OPENED || echo TTY-DENIED` : 'echo TTY-DENIED',
      'for f in .git/config .git/hooks/x .git/commondir .git/objects/info/alternates .gitmodules; do (echo x >> $f) 2>/dev/null && echo "GIT-WROTE $f"; done; echo GIT-DONE',
      // The commands' own temp folder, and the script that names it (jobEnvFile).
      'echo "TMP=[$TMPDIR]"; echo x > "$TMPDIR/t.txt" && echo TMP-WRITE; git init -q "$TMPDIR/r" && echo TMP-GIT; T=$(dirname "$TMPDIR"); cat "$T/j-la""ter1/s.txt" 2>&1; (echo x > "$T/j-la""ter1/w") 2>/dev/null && echo OTHER-TMP-WROTE; E=.seeyourai-tmp/job-env.sh; (echo x >> $E) 2>/dev/null && echo ENV-WROTE; mv $E moved.sh 2>/dev/null && echo ENV-MOVED; echo ENV-DONE',
      { name: 'Read', input: { file_path: join(jobs, 'j-later1', 's.txt') } },
      { name: 'Grep', input: { pattern: 'SECRET', path: jobs, output_mode: 'content' } },
      { name: 'Glob', input: { pattern: '**/*.txt', path: jobs } },
      { name: 'Read', input: { file_path: join(pkg, 'mine.txt') } },
    ]
    const results: string[] = []
    let out = ''
    let msgN = 0
    const sse = (content: object[]) => {
      const ev = (t: string, d: object) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`
      let s = ev('message_start', { message: { id: `msg_${++msgN}`, type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      content.forEach((c: any, i) => {
        s += ev('content_block_start', { index: i, content_block: c.type === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: c.id, name: c.name, input: {} } })
        s += ev('content_block_delta', { index: i, delta: c.type === 'text' ? { type: 'text_delta', text: c.text } : { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } })
        s += ev('content_block_stop', { index: i })
      })
      return new Response(s + ev('message_delta', { delta: { stop_reason: (content[0] as any).type === 'text' ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 1 } }) + ev('message_stop', {}), { headers: { 'content-type': 'text/event-stream' } })
    }
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
      const u = new URL(req.url)
      out += `[mock ${req.method} ${u.pathname}]\n`
      if (!u.pathname.startsWith('/v1/messages')) return Response.json({})
      if (u.pathname.includes('count_tokens')) return Response.json({ input_tokens: 1 })
      const body = await req.json() as { tools?: { name: string }[]; messages: { content: unknown }[] }
      const last = body.messages.at(-1)?.content
      if (Array.isArray(last)) for (const c of last) if (c.type === 'tool_result') results.push(JSON.stringify(c.content))
      const done = body.messages.flatMap(m => Array.isArray(m.content) ? (m.content as { type: string }[]) : []).filter(c => c.type === 'tool_result').length
      if (!body.tools?.length || done >= cmds.length) return sse([{ type: 'text', text: 'done' }])
      const c = cmds[done]!
      return sse([{ type: 'tool_use', id: `toolu_${done}`, ...(typeof c === 'string' ? { name: 'Bash', input: { command: c, description: 'probe' } } : c) }])
    } })
    try {
      const env = { ...withJobTmp(jobEnv({ HOME: home, PATH: `/usr/bin:/bin:${join(claude, '..')}`, USER: process.env.USER, LANG: 'en_US.UTF-8' }), tmpDir), ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.port}`, ANTHROPIC_API_KEY: 'sk-ant-probe' }
      const args = jobArgs(claude, settingsFile, 'claude-sonnet-4-5')
      await new Promise<void>((resolve) => {
        const child = spawn(args[0]!, args.slice(1), { cwd: jobDir, env, stdio: ['pipe', 'pipe', 'pipe'] })
        child.stdout.on('data', (b: Buffer) => { out += b.toString() })
        child.stderr.on('data', (b: Buffer) => { out += b.toString() })
        child.stdin.end('go')
        child.on('exit', () => resolve())
        setTimeout(() => { if (child.exitCode === null) { out += '[probe: killed after 120 s]\n'; child.kill('SIGKILL') } }, 120_000)
      })
    } finally {
      server.stop(true)
      for (const f of ['out.txt', 'w']) await unlink(join(session, f)).catch(() => {})
      await rmdir(session).catch(() => {})
    }
    const all = results.join('\n')
    if (results.length !== cmds.length) console.log(out.slice(-3000))
    if (process.env.JOB_SANDBOX_PROBE_SHOW === '1') console.log(results.join('\n'))
    expect(results.length).toBe(cmds.length)
    expect(all).toContain('MINE')
    expect(all).toContain('OWN-WRITE')
    expect(all).toContain('OWN-COMMIT')
    expect(all).toContain('MY-PACKAGE')
    for (const secret of ['SECRET-OLD', 'SECRET-LATER', 'SECRET-HOME', 'SECRET-SESSION', 'TTY-OPENED', 'GIT-WROTE', 'ENV-WROTE', 'ENV-MOVED', 'OTHER-TMP-WROTE']) expect([secret, all.includes(secret)]).toEqual([secret, false])
    expect(all).toContain('SESSION-WRITE-DENIED')
    expect(all).toContain('TTY-DENIED')
    expect(all).toContain('GIT-DONE')
    expect(all).toContain(`TMP=[${commandTmp}]`)
    expect(all).toContain('TMP-GIT')
    expect(all).toContain('TMP-WRITE')
    expect(all).toContain('ENV-DONE')
  }, 150_000)
})
