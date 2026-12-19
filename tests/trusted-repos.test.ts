// Repos trusted to install: the one-name rule, the stored list, the route (owner-only write) and the CLI.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { isTrustedRepo, loadTrustedRepos, normalizeRepoUrl, saveTrustedRepos, validateTrustedRepos } from '../src/lib/jobs/trusted-repos.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-trepos-')); temps.push(d); return d }

describe('normalizeRepoUrl', () => {
  test('every spelling of a GitHub repo is one name', () => {
    const want = 'https://github.com/demo-org/demo-repo'
    for (const u of [
      'https://github.com/demo-org/demo-repo', 'https://github.com/demo-org/demo-repo.git', 'https://github.com/demo-org/demo-repo/', 'https://github.com/demo-org/demo-repo.git/',
      'HTTPS://GitHub.com/Demo-Org/Demo-Repo', 'http://github.com/demo-org/demo-repo', 'git@github.com:demo-org/demo-repo.git', 'git@github.com:demo-org/demo-repo',
      'ssh://git@github.com/demo-org/demo-repo.git', '  https://github.com/demo-org/demo-repo  ',
    ]) expect(normalizeRepoUrl(u)).toBe(want)
  })
  test('other hosts keep the path case; the host is lowercased', () => {
    expect(normalizeRepoUrl('git@Git.Example.org:Team/Sub/Repo.git')).toBe('https://git.example.org/Team/Sub/Repo')
  })
  test('not a repo URL', () => {
    for (const u of ['', 'file:///tmp/x', '/tmp/x', './x', 'github.com/a/b', 'https://github.com/a', 'https://github.com/a/b/c', 'https://user:tok@github.com/a/b',
      'https://github.com:8443/a/b', 'https://github.com/a/b?x=1', 'https://github.com/a/../b', 'https://github.com//b', 'ftp://github.com/a/b', 'https://github.com/a b/c', 42, null])
      expect(normalizeRepoUrl(u as string)).toBeNull()
  })
  test('validate: de-duplicates across spellings, refuses a bad one by name', () => {
    expect(validateTrustedRepos(['https://github.com/a/b', 'git@github.com:A/B.git'])).toEqual({ ok: true, repos: ['https://github.com/a/b'] })
    expect(validateTrustedRepos(undefined)).toEqual({ ok: true, repos: [] })
    const bad = validateTrustedRepos(['https://github.com/a/b', 'file:///x'])
    expect(bad.ok).toBe(false)
    expect(validateTrustedRepos('x').ok).toBe(false)
    expect(isTrustedRepo(['https://github.com/a/b'], 'git@github.com:a/b.git')).toBe(true)
    expect(isTrustedRepo(['https://github.com/a/b'], 'git@github.com:a/c.git')).toBe(false)
  })
})

describe('the stored list', () => {
  test('empty by default; saved private; a damaged file reads as empty', async () => {
    const home = await tmp()
    expect(await loadTrustedRepos(home)).toEqual([])
    await saveTrustedRepos(home, ['https://github.com/a/b'])
    expect(await loadTrustedRepos(home)).toEqual(['https://github.com/a/b'])
    expect((await stat(join(home, 'job-trusted-repos.json'))).mode & 0o077).toBe(0)
    await writeFile(join(home, 'job-trusted-repos.json'), '{broken')
    expect(await loadTrustedRepos(home)).toEqual([])
    await writeFile(join(home, 'job-trusted-repos.json'), JSON.stringify({ repos: ['file:///x'] }))
    expect(await loadTrustedRepos(home)).toEqual([])
  })
})

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

async function setup() {
  const home = await tmp()
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
  const call = async (ctx: object, path: string, post?: unknown) => {
    const req = new Request(`http://x${path}`, post === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(post) })
    const res = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false }))!
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }
  return { home, call }
}

describe('/api/jobs/trusted-repos', () => {
  test('an agent reads; only the owner\'s signed-in session writes', async () => {
    const t = await setup()
    expect((await t.call(agent, '/api/jobs/trusted-repos')).body).toEqual({ repos: [] })
    const denied = await t.call(agent, '/api/jobs/trusted-repos', { repos: ['https://github.com/a/b'] })
    expect(denied.status).toBeGreaterThanOrEqual(400)
    expect(await loadTrustedRepos(t.home)).toEqual([])
    const saved = await t.call(owner, '/api/jobs/trusted-repos', { repos: ['git@github.com:A/B.git', 'https://github.com/a/b'] })
    expect(saved).toEqual({ status: 200, body: { repos: ['https://github.com/a/b'] } })
    expect((await t.call(agent, '/api/jobs/trusted-repos')).body).toEqual({ repos: ['https://github.com/a/b'] })
  })
  test('a bad URL is refused with its reason and changes nothing', async () => {
    const t = await setup()
    const r = await t.call(owner, '/api/jobs/trusted-repos', { repos: ['file:///etc'] })
    expect(r.status).toBe(400)
    expect(String(r.body.error)).toContain('not a repo URL')
    expect(await loadTrustedRepos(t.home)).toEqual([])
  })
})

describe('seeyourai job repos', () => {
  async function cli(as: 'owner' | 'agent') {
    const t = await setup()
    const out: string[] = []
    const deps = {
      home: t.home, port: 1, env: (as === 'agent' ? { BOT_NAME: 'helperbot' } : {}) as Record<string, string>, cwd: '/', write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => { const u = new URL(url); const r = await t.call(agent, u.pathname, init?.body ? JSON.parse(String(init.body)) : undefined); return Response.json(r.body, { status: r.status }) },
      ...(as === 'owner' ? { asOwnerCall: async (_w: string, path: string, body: object) => { const r = await t.call(owner, path, body); return r.status < 400 ? { ok: true as const, body: r.body } : { ok: false as const, error: String(r.body.error) } } } : {}),
    }
    return { t, out, deps }
  }
  test('the owner allows, lists and removes; spellings match', async () => {
    const c = await cli('owner')
    expect(await runJobCli(['repos', 'list'], c.deps)).toBe(0)
    expect(c.out.join('')).toContain('no repos are trusted')
    expect(await runJobCli(['repos', 'allow', 'git@github.com:Demo-Org/Demo-Repo.git'], c.deps)).toBe(0)
    expect(await runJobCli(['repos', 'allow', 'https://github.com/demo-org/demo-repo/'], c.deps)).toBe(0)
    expect(await loadTrustedRepos(c.t.home)).toEqual(['https://github.com/demo-org/demo-repo'])
    c.out.length = 0
    await runJobCli(['repos'], c.deps)
    expect(c.out.join('')).toBe('https://github.com/demo-org/demo-repo\n')
    expect(await runJobCli(['repos', 'remove', 'ssh://git@github.com/demo-org/demo-repo.git'], c.deps)).toBe(0)
    expect(await loadTrustedRepos(c.t.home)).toEqual([])
  })
  test('an agent can list but is told plainly it cannot change the list', async () => {
    const c = await cli('agent')
    expect(await runJobCli(['repos', 'list'], c.deps)).toBe(0)
    c.out.length = 0
    expect(await runJobCli(['repos', 'allow', 'https://github.com/a/b'], c.deps)).not.toBe(0)
    expect(c.out.join('')).toContain('only the owner')
    expect(await loadTrustedRepos(c.t.home)).toEqual([])
  })
  test('usage errors', async () => {
    const c = await cli('owner')
    expect(await runJobCli(['repos', 'allow'], c.deps)).not.toBe(0)
    expect(await runJobCli(['repos', 'allow', 'file:///x'], c.deps)).not.toBe(0)
    expect(await runJobCli(['repos', 'bogus'], c.deps)).not.toBe(0)
  })
})
