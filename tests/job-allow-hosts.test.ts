// --allow-host: which names, which addresses, who may ask. Invented names, temp folders, a fake resolver.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { DEFAULT_ALLOWED_HOSTS, isInternalAddress, loadAllowedHosts, refusedHosts, saveAllowedHosts, validateAllowHosts } from '../src/lib/jobs/allow-hosts.ts'
import { buildJobCommand, homeDenyEntries, jobEnv, privatePlaces } from '../src/lib/jobs/job-command.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { urlWithoutPassword } from '../src/lib/jobs/repo.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-allowhosts-'))
  temps.push(home)
  const aDir = authDir(home)
  const inv = await createInvite(aDir, 'demo-linux', Date.now())
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(aDir, inv.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!en.ok) throw new Error(en.error)
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const post = async (path: string, body: object, ctx: object) => {
    const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const r = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false }))!
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  return { home, post }
}

describe('which names may be allowed', () => {
  test('special-use names and wildcard-DNS services are refused', () => {
    for (const bad of ['localhost', 'a.localhost', 'printer.local', 'db.internal', 'x.home.arpa', 'a.test', 'a.invalid', 'box.tail1234.ts.net', 'localtest.me', 'foo.localtest.me', '127.0.0.1.nip.io', 'a.sslip.io', 'a.lan', 'localho.st', 'x.localh.st', 'local.gd', 'a.nip.direct', 'a.1u.ms', 'a.rbndr.us']) {
      expect(validateAllowHosts([bad]).ok).toBe(false)
    }
    expect(validateAllowHosts(['github.com', 'files.pythonhosted.org']).ok).toBe(true)
  })

  test('internal addresses: loopback, private, link-local, CGNAT, ULA, unspecified, mapped v4', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', '100.64.0.1', '100.127.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'not-an-ip', '0:0:0:0:0:0:0:1', '0000:0000:0000:0000:0000:0000:0000:0001', '0:0:0:0:0:ffff:7f00:1', '0:0:0:0:0:ffff:127.0.0.1', '::127.0.0.1', '::7f00:1', '::a00:1', '::ffff:0:7f00:1'.replace('::ffff:0:', '::ffff:'), '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '2002:7f00:1::1', '[::1]', 'fe80::1%en0', '1:2:3:4:5:6:7:8:9']) {
      expect(isInternalAddress(a)).toBe(true)
    }
    for (const a of ['140.82.112.3', '151.101.1.1', '2606:50c0:8000::154', '172.32.0.1', '100.63.0.1', '::ffff:8c52:7003', '64:ff9b::8c52:7003', '2606:4700:4700:0:0:0:0:1111']) expect(isInternalAddress(a)).toBe(false)
  })

  test('the worker refuses a host that resolves inside, any one of its addresses, or not at all', async () => {
    const table: Record<string, string[] | Error> = {
      'good.example.com': ['203.0.113.7'],
      'mixed.example.com': ['203.0.113.8', '10.0.0.9'],
      'rebind.example.com': ['127.0.0.1'],
      'gone.example.com': new Error('ENOTFOUND'),
    }
    const resolve = async (h: string) => { const v = table[h]!; if (v instanceof Error) throw v; return v }
    const bad = await refusedHosts(Object.keys(table), resolve)
    expect(bad.map(b => b.host)).toEqual(['mixed.example.com', 'rebind.example.com', 'gone.example.com'])
    expect(bad[0]!.why).toContain('10.0.0.9')
  })
})

describe('who may ask for hosts', () => {
  test('an agent may ask for listed hosts only; the owner for any; an outside label never; other tools refuse', async () => {
    const t = await setup()
    const job = { on: 'demo-linux', prompt: 'x' }
    expect((await t.post('/api/jobs/allowed-hosts', { hosts: ['github.com'] }, owner)).status).toBe(200)
    expect((await t.post('/api/jobs', { ...job, allowHosts: ['github.com'] }, agent)).status).toBe(201)
    const off = await t.post('/api/jobs', { ...job, allowHosts: ['example.org'] }, agent)
    expect([off.status, off.body.reason]).toEqual([403, 'owner-only'])
    expect((await t.post('/api/jobs', { ...job, allowHosts: ['example.org'] }, owner)).status).toBe(201)
    expect((await t.post('/api/jobs', { ...job, allowHosts: ['github.com'], outside: 'mail' }, owner)).status).toBe(403)
    expect((await t.post('/api/jobs', { ...job, allowHosts: ['localhost'] }, owner)).status).toBe(400)
    for (const h of ['codex', 'grok', 'antigravity']) {
      const r = await t.post('/api/jobs', { ...job, harness: h, allowHosts: ['github.com'] }, owner)
      expect(r.status).toBe(400)
      expect(String(r.body.error)).toContain('--allow-host')
    }
  })

  test('the install-wide list: defaults, owner-only change, and it widens what an agent may ask', async () => {
    const t = await setup()
    expect(await loadAllowedHosts(t.home)).toEqual([...DEFAULT_ALLOWED_HOSTS])
    expect(DEFAULT_ALLOWED_HOSTS).toEqual([]) // nothing is open until the owner opts in
    expect((await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', allowHosts: ['github.com'] }, agent)).status).toBe(403)
    expect((await t.post('/api/jobs/allowed-hosts', { hosts: ['example.org'] }, agent)).status).toBe(403)
    expect((await t.post('/api/jobs/allowed-hosts', { hosts: ['example.org'] }, owner)).status).toBe(200)
    expect(await loadAllowedHosts(t.home)).toEqual(['example.org'])
    expect((await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', allowHosts: ['example.org'] }, agent)).status).toBe(201)
    await saveAllowedHosts(t.home, ['example.net'])
    expect((await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', allowHosts: ['github.com'] }, agent)).status).toBe(403)
  })
})

describe('what a job sees', () => {
  test('git config, tool logins and the other jobs are private places', () => {
    const p = privatePlaces({ jobDir: '/w/jobs/j-a', userHome: '/h', seeyouraiHome: '/w', homeEntries: [], botDirs: [] })
    for (const f of ['.gitconfig', '.git-credentials', '.netrc', '.npmrc', '.docker', '.kube']) expect(p).toContain(`/h/${f}`)
  })

  test('shell histories and registry, cloud and database logins are private; a network job also loses the rest of the home', () => {
    const p = privatePlaces({ jobDir: '/h/.seeyourai/jobs/j-a', userHome: '/h', seeyouraiHome: '/h/.seeyourai', homeEntries: [], botDirs: [] })
    for (const f of ['.zsh_history', '.bash_history', '.local/share/fish', '.pypirc', '.cargo/credentials.toml', '.gem/credentials', '.m2/settings.xml', '.gradle/gradle.properties', '.pgpass', '.vault-token', '.ollama', '.config/gh', '.aws', '.azure', '.config/gcloud', 'Library/Application Support', 'Library/Keychains']) expect(p).toContain(`/h/${f}`)
    const extra = homeDenyEntries({ userHome: '/h', entries: ['Development', 'Documents', 'Library', '.bun', '.local', '.cargo', '.seeyourai', 'go', '.zshrc'], children: { '.local': ['bin', 'share', 'state'], '.cargo': ['bin', 'registry', 'credentials.toml'] } })
    expect(extra).toEqual(['/h/Development', '/h/Documents', '/h/Library', '/h/.local/share', '/h/.local/state', '/h/.cargo/credentials.toml', '/h/.seeyourai', '/h/.zshrc'])
    // the home that holds the job's own folder is dropped, so the job can still work in it
    expect(privatePlaces({ jobDir: '/h/.seeyourai/jobs/j-a', userHome: '/h', seeyouraiHome: '/h/.seeyourai', homeEntries: [], botDirs: [], extraDirs: extra })).not.toContain('/h/.seeyourai')
  })

  test('git never runs a repo hook or monitor; the Claude login goes only to Claude Code and Ollama jobs', () => {
    const ambient = { PATH: '/bin', HOME: '/h', CLAUDE_CODE_OAUTH_TOKEN: 'fake-token-value', CLAUDE_CONFIG_DIR: '/h/c' }
    const e = jobEnv(ambient)
    expect(e).toMatchObject({ GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null', GIT_CONFIG_KEY_2: 'core.excludesFile', GIT_CONFIG_VALUE_2: '/dev/null', CLAUDE_CODE_OAUTH_TOKEN: 'fake-token-value' })
    for (const harness of ['codex', 'antigravity'] as const) {
      const c = buildJobCommand({ harness, bin: '/bin/x', prompt: 'p', settingsFile: '/s', ambient })
      expect(c.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
      expect(c.env.CLAUDE_CONFIG_DIR).toBeUndefined()
      expect(c.env.GIT_CONFIG_KEY_1).toBe('core.hooksPath')
    }
  })

  test('the origin URL carries no password, for ssh too', () => {
    expect(urlWithoutPassword('ssh://git:secret@git.example.com/org/app.git')).toBe('ssh://git@git.example.com/org/app.git')
    expect(urlWithoutPassword('https://u:p@git.example.com/org/app.git')).toBe('https://git.example.com/org/app.git')
  })
})
