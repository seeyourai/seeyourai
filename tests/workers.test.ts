// WORKERS (docs/WORKERS.md): another of the owner's computers runs one-off jobs for this one.
// What the tests prove, from the design's threat model:
//   - enrolment: a one-time code, ten minutes, one use, bound to the machine Tailscale says is calling;
//   - a worker token opens /api/worker/* and nothing else, only from the machine it was made for,
//     and stops working when revoked; an invite is refused while sign-in is off;
//   - a job gets an allowlisted environment and a fixed command line (no channels, no tokens);
//   - cleanup removes exactly the job's folder, never a symlink, anything outside, or a bot's folder;
//   - the card gets notes and links signed by the job, never a move, and no note twice;
//   - end to end on a real daemon, with a fake `claude`: output streams back, cancel kills the whole
//     process group, revoke stops the worker.
// No real `claude`, Tailscale, daemon on 4300, or home: everything is a temp folder and a fake.

import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { createNodeIdentifier, type Tailnet, type TailnetNode } from '../src/lib/access/host-credential.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { jobArgs, jobEnv, jobSettings, JOB_TOOLS, privatePlaces } from '../src/lib/jobs/job-command.ts'
import { createJobService, type JobService } from '../src/lib/jobs/job-files.ts'
import { NOTE_EVERY_MS } from '../src/lib/jobs/job-card.ts'
import { createWorkerVerifier } from '../src/lib/jobs/worker-auth.ts'
import { inviteWorker } from '../src/lib/jobs/worker-invite.ts'
import { consumeInvite, createInvite, INVITE_TTL_MS, loadWorkers, revokeWorker, verifyWorkerToken, WORKER_TOKEN_PREFIX } from '../src/lib/jobs/worker-tokens.ts'
import { makeJobDir, removeJobDir } from '../src/lib/jobs/workspace.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { runWorkerCli } from '../src/commands/worker-cli.ts'
import { loadPrimary, parseAddress, runWorker, type RunDeps } from '../src/commands/worker-agent.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { authSetPassword } from '../src/commands/auth.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { holdSeconds } from '../src/lib/core/hold-timeout.ts'

const temps: string[] = []
const temp = async (tag: string) => {
  const d = await mkdtemp(join(tmpdir(), `syai-workers-${tag}-`))
  temps.push(d)
  return d
}
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

// ------------------------------------------------------------------ a fake tailnet

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.2'] })
const OTHER = node({ nodeId: 'no', name: 'other-box', hostname: 'other-box', ips: ['100.64.0.3'] })
const STRANGER = node({ nodeId: 'ns', userId: 'u2', name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.4'] })
const TAGGED = node({ nodeId: 'nt', tagged: true, name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.5'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({
  whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self, peers }),
})
const primaryNet = tailnet(PRIMARY, [WORKER, OTHER, STRANGER, TAGGED])

const SIGN_IN_ON = { enforce: true, pinHash: 'x' }
async function authHome(signIn: boolean) {
  const home = await temp('home')
  if (signIn) await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), ...SIGN_IN_ON })
  return home
}

// ------------------------------------------------------------------ enrolment

describe('invites and enrolment', () => {
  test('one use, ten minutes, the named machine only', async () => {
    const dir = authDir(await authHome(true))
    const t = 1_700_000_000_000
    const inv = await createInvite(dir, 'Worker-Box', t)
    if (!inv.ok) throw new Error(inv.error)
    expect(inv.code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/)
    // The file keeps a digest, never the code.
    expect(await readFile(join(dir, 'workers.json'), 'utf8')).not.toContain(inv.code.replace('-', ''))
    // Wrong machine: the invite is spent, and nothing is made.
    expect(await consumeInvite(dir, inv.code, { name: 'other-box', nodeId: 'no' }, t + 1)).toMatchObject({ ok: false, error: expect.stringContaining("for 'worker-box'") })
    expect(await consumeInvite(dir, inv.code, { name: 'worker-box', nodeId: 'nw' }, t + 2)).toMatchObject({ ok: false })
    // A fresh one: typed in lower case without the dash still works, once.
    const again = await createInvite(dir, 'worker-box', t + 3)
    if (!again.ok) throw new Error(again.error)
    const r = await consumeInvite(dir, again.code.toLowerCase().replace('-', ''), { name: 'worker-box', nodeId: 'nw' }, t + 4)
    if (!r.ok) throw new Error(r.error)
    expect(r.token).toStartWith(WORKER_TOKEN_PREFIX)
    expect(await readFile(join(dir, 'workers.json'), 'utf8')).not.toContain(r.token)
    expect(await consumeInvite(dir, again.code, { name: 'worker-box', nodeId: 'nw' }, t + 5)).toMatchObject({ ok: false })
    expect(await verifyWorkerToken(await loadWorkers(dir), r.token)).toMatchObject({ name: 'worker-box', nodeId: 'nw' })
    expect(await verifyWorkerToken(await loadWorkers(dir), `${r.token}x`)).toBeNull()
    expect(await verifyWorkerToken(await loadWorkers(dir), 'sya_app_token')).toBeNull()
    // Already a worker: no second invite until it is revoked.
    expect(await createInvite(dir, 'worker-box', t + 6)).toMatchObject({ ok: false, error: expect.stringContaining('already a worker') })
    expect(await revokeWorker(dir, 'worker-box')).toBe(true)
    expect(await verifyWorkerToken(await loadWorkers(dir), r.token)).toBeNull()
    expect(await revokeWorker(dir, 'worker-box')).toBe(false)
  })

  test('expired codes, guessed codes, bad names', async () => {
    const dir = authDir(await authHome(true))
    const t = 1_700_000_000_000
    const inv = await createInvite(dir, 'worker-box', t)
    if (!inv.ok) throw new Error(inv.error)
    expect(await consumeInvite(dir, inv.code, { name: 'worker-box', nodeId: 'nw' }, t + INVITE_TTL_MS + 1)).toMatchObject({ ok: false })
    const fresh = await createInvite(dir, 'worker-box', t + INVITE_TTL_MS + 2)
    if (!fresh.ok) throw new Error(fresh.error)
    // Five wrong guesses and the invite is gone, right code or not.
    for (let i = 0; i < 5; i++) expect(await consumeInvite(dir, 'AAAA-AAAA', { name: 'worker-box', nodeId: 'nw' }, t + INVITE_TTL_MS + 3)).toMatchObject({ ok: false })
    expect(await consumeInvite(dir, fresh.code, { name: 'worker-box', nodeId: 'nw' }, t + INVITE_TTL_MS + 4)).toMatchObject({ ok: false })
    for (const bad of ['', 'two words', '../x', '-box', 'a'.repeat(64)]) expect(await createInvite(dir, bad, t)).toMatchObject({ ok: false })
  })

  test('refused while sign-in is off on this computer; warns about a machine also listed for mail', async () => {
    for (const auth of [{}, { pinHash: 'x' }, { pinHash: 'x', watch: true }]) {
      const home = await temp('off')
      await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), ...auth })
      const r = await inviteWorker({ authDirPath: authDir(home), name: 'worker-box' })
            expect(r).toMatchObject({ ok: false, error: expect.stringContaining('seeyourai auth require') })
      expect((await loadWorkers(authDir(home))).invites).toEqual([])
    }
    const home = await authHome(true)
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), hosts: [{ name: 'worker-box', nodeId: 'nw', addedAt: 1 }] })
    const r = await inviteWorker({ authDirPath: authDir(home), name: 'worker-box' })
    expect(r).toMatchObject({ ok: true, warnings: [expect.stringContaining('seeyourai auth hosts remove worker-box')] })
  })

  test('the enrol route asks Tailscale who is calling, never the request', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    const identify = createNodeIdentifier(primaryNet)
    const enrol = async (peerIp: string, b: object) => {
      const req = new Request('http://100.64.0.1:4300/api/worker/enroll', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', peerIp }, { seeyouraiHome: home, jobs, identify }))!
      return { status: res.status, body: await res.json() as { token?: string; name?: string; error?: string } }
    }
    const code = async () => { const r = await inviteWorker({ authDirPath: authDir(home), name: 'worker-box' }); if (!r.ok) throw new Error(r.error); return r.code }
    // Someone else's machine, a tagged machine, an address Tailscale does not know, this machine itself.
    for (const ip of ['100.64.0.4', '100.64.0.5', '100.64.0.99', '100.64.0.1']) expect([ip, (await enrol(ip, { code: await code() })).status]).toEqual([ip, 403])
    // A machine of the owner's that is not the one invited, even claiming the name.
    expect((await enrol('100.64.0.3', { code: await code(), name: 'worker-box' })).status).toBe(403)
    expect((await enrol('100.64.0.3', { code: await code() })).body.error).toContain("for 'worker-box'")
    // The machine itself.
    const ok = await enrol('100.64.0.2', { code: await code() })
    expect(ok).toMatchObject({ status: 200, body: { name: 'worker-box' } })
    expect((await loadWorkers(authDir(home))).workers).toMatchObject([{ name: 'worker-box', nodeId: 'nw' }])
  })
})

// ------------------------------------------------------------------ the gate

describe('what a worker token opens', () => {
  async function gateRig(signIn: boolean) {
    const home = await authHome(signIn)
    const dir = authDir(home)
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const r = await consumeInvite(dir, inv.code, { name: 'worker-box', nodeId: 'nw' })
    if (!r.ok) throw new Error(r.error)
    const logs: string[] = []
    const gate = createGate({
      authDirPath: dir,
      peerAccess: { trustLoopback: true },
      loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, createNodeIdentifier(primaryNet)),
      tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
      logRefusal: () => {},
      log: l => { logs.push(l) },
    })
    const call = async (peer: string, path: string, token: string | null = r.token, method = 'GET') => {
      const req = new Request(`http://100.64.0.1:4300${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })
      const g = await gate(req, new URL(req.url), peer)
      return 'response' in g ? g.response.status : `${g.access}/${g.via}${g.worker ? `/${g.worker.name}` : ''}`
    }
    return { dir, token: r.token, call, logs }
  }

  test('its own routes, from its own machine', async () => {
    const g = await gateRig(true)
    expect(await g.call('100.64.0.2', '/api/worker/next')).toBe('worker/worker/worker-box')
    expect(await g.call('::ffff:100.64.0.2', '/api/worker/jobs/j-abc123/events', g.token, 'POST')).toBe('worker/worker/worker-box')
  })

  test('nothing else: every other route still needs sign-in, token or not', async () => {
    const g = await gateRig(true)
    for (const p of ['/api/mail', '/api/bot/helperbot/config', '/api/chat/helperbot/threads', '/api/jobs', '/api/workers', '/api/workers/invite', '/api/fleet', '/'])
      expect([p, await g.call('100.64.0.2', p)]).toEqual([p, 401])
  })

  test('refused: another machine with the token, a wrong token, no token, after revoke', async () => {
    const g = await gateRig(true)
    for (const ip of ['100.64.0.3', '100.64.0.4', '100.64.0.5', '100.64.0.1', '127.0.0.1']) expect([ip, await g.call(ip, '/api/worker/next')]).toEqual([ip, 401])
    expect(await g.call('100.64.0.2', '/api/worker/next', `${WORKER_TOKEN_PREFIX}nope`)).toBe(401)
    expect(await g.call('100.64.0.2', '/api/worker/next', null)).toBe(401)
    expect(await g.call('100.64.0.2', '/api/worker/next', 'sya_session_or_app')).toBe(401)
    await revokeWorker(g.dir, 'worker-box')
    expect(await g.call('100.64.0.2', '/api/worker/next')).toBe(401)
    expect(g.logs.join('\n')).toContain('WORKER REFUSED')
  })

  test('a signed-in session is not a worker either: worker routes need the token', async () => {
    const g = await gateRig(true)
    const s = await createSession(g.dir, 'test')
    const req = new Request('http://100.64.0.1:4300/api/worker/next', { headers: { cookie: `sya_session=${s}` } })
    const home = join(g.dir, '..')
    const res = await jobRoutes(req, new URL(req.url), { access: 'full', via: 'session', peerIp: '100.64.0.2' }, { seeyouraiHome: home, jobs: createJobService({ home, authDirPath: g.dir, botDir: async () => null }), identify: createNodeIdentifier(primaryNet) })
    expect(res!.status).toBe(401)
  })

  test('the routes answer a worker on its own paths only', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    for (const p of ['/api/jobs', '/api/workers', '/api/mail']) {
      const req = new Request(`http://100.64.0.1:4300${p}`)
      expect([p, (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', worker: { name: 'worker-box' } }, { seeyouraiHome: home, jobs, identify: createNodeIdentifier(primaryNet) }))?.status]).toEqual([p, 403])
    }
  })

  test('long polls are held past Bun’s 10 s', () => {
    const at = (m: string, p: string) => holdSeconds(m, new URL(`http://x${p}`))
    expect(at('GET', '/api/worker/next?wait=25')).toBeGreaterThan(25)
    expect(at('GET', '/api/jobs/j-abc123/events?after=3&wait=25')).toBeGreaterThan(25)
    expect(at('GET', '/api/worker/next')).toBeNull()
    expect(at('POST', '/api/worker/next?wait=25')).toBeNull()
  })
})

// ------------------------------------------------------------------ the job's command

describe('how a job runs', () => {
  test('the command line: one-off, no channels, no MCP, no plugins, nobody to ask', () => {
    const a = jobArgs('/opt/claude', '/w/jobs/j-abc123.settings.json')
    expect(a.slice(0, 2)).toEqual(['/opt/claude', '-p'])
    for (const f of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--no-chrome']) expect(a).toContain(f)
    expect(a[a.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}')
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('')
    expect(a[a.indexOf('--settings') + 1]).toBe('/w/jobs/j-abc123.settings.json')
    expect(a[a.indexOf('--tools') + 1]).toBe(JOB_TOOLS)
    expect(a[a.indexOf('--permission-mode') + 1]).toBe('dontAsk')
    expect(a[a.indexOf('--output-format') + 1]).toBe('stream-json')
    for (const f of ['--channels', '--dangerously-skip-permissions', '--dangerously-load-development-channels', '--remote-control', '--resume', '--continue', '--add-dir'])
      expect(a.some(x => x.startsWith(f))).toBe(false)
    expect(JOB_TOOLS.split(',')).not.toContain('WebFetch')
  })

  test('the environment is an allowlist: no bot tokens, seeyourai settings, GitHub login or API key', () => {
    const env = jobEnv({
      HOME: '/home/alex', PATH: '/usr/bin', USER: 'alex', LANG: 'en_US.UTF-8',
      TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', TELEGRAM_STATE_DIR: '/s', SEEYOURAI_HOME: '/h', SEEYOURAI_PORT: '4390', SEEYOURAI_ANYTHING_NEW: 'x',
      GH_TOKEN: 'g', GITHUB_TOKEN: 'g', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'http://evil.example', ANTHROPIC_AUTH_TOKEN: 'a',
      BOT_NAME: 'helperbot', BOT_DIR: '/b', NOTIFY_CMD: 'x', TMUX: '/t', TMUX_PANE: '%1', SSH_AUTH_SOCK: '/agent', AWS_SECRET_ACCESS_KEY: 's', OPENAI_API_KEY: 'o',
    })
    expect(Object.keys(env).sort()).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'PATH', 'USER'])
  })

  test('settings: the sandbox is required, writes only in the job folder, private places unreadable', () => {
    const jobDir = '/w/home/jobs/j-abc123'
    const priv = privatePlaces({
      jobDir, userHome: '/w', seeyouraiHome: '/w/home', homeEntries: ['auth', 'bots', 'jobs', 'channels', 'worker'], botDirs: ['/w/bots/helperbot', '/w/home'],
    })
    expect(priv).toEqual(expect.arrayContaining(['/w/home/auth', '/w/home/bots', '/w/home/channels', '/w/home/worker', '/w/.ssh', '/w/.claude', '/w/.config', '/w/bots/helperbot']))
    // Never the jobs folder, nor anything that holds the job (deny wins over allow).
    expect(priv).not.toContain('/w/home/jobs')
    expect(priv).not.toContain('/w/home')
    expect(priv).not.toContain('/w')
    const s = jobSettings({ jobDir, privateDirs: priv }) as { permissions: { allow: string[]; deny: string[]; defaultMode: string }; sandbox: Record<string, unknown> & { filesystem: { allowWrite: string[]; denyRead: string[] } } }
    expect(s.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true })
    expect(s.sandbox.filesystem.allowWrite).toEqual([jobDir])
    expect(s.sandbox.filesystem.denyRead).toEqual(priv)
    expect(s.permissions.defaultMode).toBe('dontAsk')
    expect(s.permissions.allow).toContain('Write(//w/home/jobs/j-abc123/**)')
    expect(s.permissions.deny).toContain('Read(//w/home/auth/**)')
    expect(s.permissions.deny).toContain('Read(//w/.ssh/**)')
  })
})

// ------------------------------------------------------------------ cleanup

describe('a job folder is removed exactly, and nothing else ever', () => {
  test('made fresh, removed with what is in it; a link inside is removed, not followed', async () => {
    const home = await temp('ws')
    const outside = join(home, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'keep.txt'), 'keep')
    const dir = await makeJobDir(home, 'j-abc123')
    expect(dir).toBe(join(await realpath(home), 'jobs', 'j-abc123'))
    await expect(makeJobDir(home, 'j-abc123')).rejects.toThrow()
    await mkdir(join(dir, 'src', 'deep'), { recursive: true })
    await writeFile(join(dir, 'src', 'deep', 'a.txt'), 'x')
    await symlink(outside, join(dir, 'link-out'))
    expect(await removeJobDir(home, 'j-abc123', [])).toEqual({ removed: true })
    expect(await stat(dir).catch(() => null)).toBeNull()
    expect(await readFile(join(outside, 'keep.txt'), 'utf8')).toBe('keep')
  })

  test('refused: not a job id, a symlink, a symlinked jobs folder, a file, a bot folder, a bot state folder', async () => {
    const home = await temp('ws')
    const victim = join(home, 'victim')
    await mkdir(victim)
    await writeFile(join(victim, 'keep.txt'), 'keep')
    await mkdir(join(home, 'jobs'))
    for (const id of ['../victim', 'j-abc123/../../victim', '', '.', 'j-ABC123', 'victim']) expect([id, (await removeJobDir(home, id, [])).removed]).toEqual([id, false])
    await symlink(victim, join(home, 'jobs', 'j-link01'))
    expect(await removeJobDir(home, 'j-link01', [])).toMatchObject({ removed: false, why: expect.stringContaining('symlink') })
    await writeFile(join(home, 'jobs', 'j-file01'), 'x')
    expect(await removeJobDir(home, 'j-file01', [])).toMatchObject({ removed: false, why: expect.stringContaining('not a folder') })
    const asBot = await makeJobDir(home, 'j-bot001')
    expect(await removeJobDir(home, 'j-bot001', [asBot])).toMatchObject({ removed: false, why: expect.stringContaining("bot's folder") })
    expect(await removeJobDir(home, 'j-bot001', [join(asBot, 'inner')])).toMatchObject({ removed: false })
    expect(await removeJobDir(home, 'j-bot001', [join(home, 'jobs')])).toMatchObject({ removed: false })
    const st = await makeJobDir(home, 'j-state1')
    await mkdir(join(st, '.watchdog'))
    expect(await removeJobDir(home, 'j-state1', [])).toMatchObject({ removed: false, why: expect.stringContaining('.watchdog') })
    expect(await removeJobDir(home, 'j-none01', [])).toMatchObject({ removed: false, why: 'not there' })
    // The jobs folder itself a symlink: nothing in it is removed.
    const home2 = await temp('ws2')
    await mkdir(join(victim, 'j-abc123'))
    await symlink(victim, join(home2, 'jobs'))
    expect(await removeJobDir(home2, 'j-abc123', [])).toMatchObject({ removed: false, why: expect.stringContaining('symlink') })
    expect(await stat(join(victim, 'j-abc123')).then(() => true)).toBe(true)
    expect(await readFile(join(victim, 'keep.txt'), 'utf8')).toBe('keep')
    expect((await readdir(join(home, 'jobs'))).sort()).toEqual(['j-bot001', 'j-file01', 'j-link01', 'j-state1'])
  })
})

// ------------------------------------------------------------------ the card, through the service

/** What is written on a card: its notes (comments), each with who wrote it. */
const notesOf = (t: { comments: { author: string; body: string }[] }) => t.comments.map(c => `${c.author}: ${c.body}`).join('\n')

async function botWithCard(home: string, bot = 'helperbot') {
  const botDir = join(home, 'brains', bot)
  await mkdir(botDir, { recursive: true })
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date(1_700_000_000_000))
  const board = await loadBoard(botDir, bot)
  return { botDir, card: board.tasks[0]! }
}

async function enrolled(home: string) {
  const inv = await createInvite(authDir(home), 'worker-box')
  if (!inv.ok) throw new Error(inv.error)
  const r = await consumeInvite(authDir(home), inv.code, { name: 'worker-box', nodeId: 'nw' })
  if (!r.ok) throw new Error(r.error)
}

describe('the card a job came from', () => {
  test('notes and links signed by the job, rate-limited, never a move; a restarted daemon writes nothing twice', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const svc = (): JobService => createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), now: () => clock.t, log: () => {} })
    let jobs = svc()
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    const got = await jobs.claimNext('worker-box')
    expect(got?.job.id).toBe(made.job.id)
    // One job at a time: nothing more while this one is open.
    await jobs.create({ worker: 'worker-box', prompt: 'second' })
    expect(await jobs.claimNext('worker-box')).toBeNull()
    const id = made.job.id
    const key = got!.jobKey
    expect(await jobs.report(id, 'worker-box', 'wrong', 1, [])).toMatchObject({ ok: false, status: 403 })
    expect(await jobs.report(id, 'other-box', key, 1, [])).toMatchObject({ ok: false, status: 404 })
    clock.t += NOTE_EVERY_MS
    await jobs.report(id, 'worker-box', key, 1, [{ type: 'progress', text: 'Reading the code' }, { type: 'tool', text: 'Bash' }])
    clock.t += 1000
    await jobs.report(id, 'worker-box', key, 2, [{ type: 'progress', text: 'Found it' }, { type: 'link', url: 'https://example.com/pr/12', label: 'the PR' }])
    // The same batch again (a retry) adds nothing.
    await jobs.report(id, 'worker-box', key, 2, [{ type: 'progress', text: 'Found it' }])
    let task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task)).toContain('Started on worker-box, job ' + id)
    expect(notesOf(task)).toContain('Reading the code')
    expect(notesOf(task)).not.toContain('Found it') // waiting out the minute
    expect(notesOf(task)).not.toContain('Bash')
    // The daemon restarts: a new service over the same files.
    jobs = svc()
    await jobs.sweepAll()
    await jobs.sweepAll()
    clock.t += NOTE_EVERY_MS
    await jobs.sweepAll()
    task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task).split('Found it').length).toBe(2)
    expect(task.links).toEqual([{ url: 'https://example.com/pr/12', label: 'the PR' }])
    const f = await jobs.finish(id, 'worker-box', key, { status: 'done', result: 'Opened the PR.', exitCode: 0 })
    expect(f).toMatchObject({ ok: true, job: { status: 'done' } })
    await jobs.sweepAll()
    jobs = svc()
    await jobs.sweepAll()
    task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task).split('proposes this card is done').length).toBe(2)
    expect(notesOf(task).split('Started on worker-box').length).toBe(2)
    expect(notesOf(task)).toContain(`Full log: seeyourai job logs ${id}`)
    expect(task.comments.every(c => c.author === `job ${id} on worker-box`)).toBe(true)
    expect(task.status).toBe(card.status)
    expect(task.assignee).toEqual(card.assignee)
    // The worker cannot write anything after the end.
    expect(await jobs.report(id, 'worker-box', key, 9, [{ type: 'progress', text: 'more' }])).toMatchObject({ ok: true, job: { cancel: true } })
    expect(await jobs.finish(id, 'worker-box', key, { status: 'done' })).toMatchObject({ ok: false })
  })

  test('a lost worker ends the job and says so on the card', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => botDir, now: () => clock.t, log: () => {} })
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    await jobs.claimNext('worker-box')
    clock.t += 61_000
    await jobs.sweepAll()
    expect(await jobs.get(made.job.id)).toMatchObject({ status: 'failed', reason: 'worker lost' })
    expect(notesOf((await loadBoard(botDir, 'helperbot')).tasks[0]!)).toContain('failed (worker lost)')
  })

  test('a job for a worker that is not enrolled is refused', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    expect(await jobs.create({ worker: 'worker-box', prompt: 'x' })).toMatchObject({ ok: false, status: 404 })
  })
})

// ------------------------------------------------------------------ end to end

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

/** A stand-in for `claude -p --output-format stream-json`: records what it was given, prints a few lines. */
async function fakeClaude(dir: string): Promise<string> {
  const p = join(dir, 'fake-claude')
  await writeFile(p, `#!/bin/bash
SEEN=${JSON.stringify(dir)}
PROMPT=$(cat)
{ printf 'ARG:%s\\n' "$@"; echo "PWD:$(pwd)"; env | sed 's/^/ENV:/'; echo "PROMPT:$PROMPT"; } > "$SEEN/seen.tmp" && mv "$SEEN/seen.tmp" "$SEEN/seen.txt"
case "$PROMPT" in
  *HANG*)
    sleep 600 &
    echo $! > "$SEEN/child.pid"
    echo $$ > "$SEEN/main.pid"
    ;;
esac
echo '{"type":"system","subtype":"init"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Reading the card"}]}}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}'
echo made > made-here.txt
case "$PROMPT" in *HANG*) wait ;; esac
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done. Opened https://example.com/pr/42 for review."}'
`)
  await chmod(p, 0o755)
  return p
}

const alive = (pid: number) => {
  try { process.kill(pid, 0) } catch { return false }
  // Killed but not yet reaped by launchd/init: a zombie is not running.
  const st = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return st !== '' && !st.startsWith('Z')
}

interface E2E {
  url: string
  port: number
  home: string
  workerHome: string
  botDir: string
  cardId: string
  scratch: string
  jobs: JobService
  out: string[]
  job: (args: string[]) => Promise<number>
  worker: (args: string[]) => Promise<number>
  /** runWorker with a heartbeat the test drives, and every state change recorded. */
  start: (o?: Partial<RunDeps>) => { done: Promise<Awaited<ReturnType<typeof runWorker>>>; beat: () => void; until: (state: string) => Promise<void>; states: string[] }
}

async function withPair(fn: (h: E2E) => Promise<void>) {
  const home = await temp('primary')
  const workerHome = await temp('worker')
  const scratch = await temp('scratch')
  await mkdir(join(home, 'bots'), { recursive: true })
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date())
  const cardId = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
  await authSetPassword('correct horse battery', { seeyouraiHome: home })
  const ap = join(home, 'auth', 'auth.json')
  await writeFile(ap, JSON.stringify({ ...JSON.parse(await readFile(ap, 'utf8')), enforce: true }))

  // The daemon sees the worker at 127.0.0.1; the worker sees the primary there.
  const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
  const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), log: () => {} })
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  const write = spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { logs.push(String(c)); return true }) as typeof process.stderr.write)
  const s = await startDaemon({
    port: 0, hostname: '::', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
    tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    tailnet: daemonNet, jobs, jobSweepMs: 3_600_000,
  } as DaemonOpts)
  const out: string[] = []
  const claudeBin = await fakeClaude(scratch)
  const h: E2E = {
    url: `http://127.0.0.1:${s.port}`, port: s.port, home, workerHome, botDir, cardId, scratch, jobs, out,
    job: args => runJobCli(args, { home, port: s.port, env: {}, cwd: home, write: x => { out.push(x) }, owner: async () => 'ours', waitS: 2 }),
    worker: args => runWorkerCli(args, { home: args[0] === 'join' || args[0] === 'leave' || args[0] === 'run' ? workerHome : home, tailnet: args[0] === 'join' || args[0] === 'run' ? workerNet : daemonNet, write: x => { out.push(x) } }),
    start: (o = {}) => {
      let beatFn: () => void = () => {}
      const states: string[] = []
      const waiters: { state: string; go: () => void }[] = []
      const done = runWorker({
        home: workerHome, tailnet: workerNet, claudeBin, userHome: scratch, botDirs: [],
        env: { PATH: process.env.PATH, HOME: scratch, TELEGRAM_BOT_TOKEN: 'fake-telegram', SEEYOURAI_HOME: '/nowhere', GH_TOKEN: 'fake-gh', ANTHROPIC_API_KEY: 'fake-key', BOT_NAME: 'helperbot' },
        beat: fn => { beatFn = fn; return () => { beatFn = () => {} } },
        pause: async () => {},
        log: () => {},
        onState: st => {
          states.push(st.state)
          for (const w of waiters.filter(w => w.state === st.state)) w.go()
        },
        maxJobs: 1, waitS: 2,
        ...o,
      })
      const until = (state: string) => states.includes(state) ? Promise.resolve() : new Promise<void>(go => waiters.push({ state, go }))
      return { done, beat: () => beatFn(), until, states }
    },
  }
  try {
    await fn(h)
  } finally {
    err.mockRestore()
    write.mockRestore()
    s.stop()
  }
}

async function enrolPair(h: E2E) {
  expect(await h.worker(['invite', 'worker-box'])).toBe(0)
  const code = /\n {4}([A-Z0-9]{4}-[A-Z0-9]{4})\n/.exec(h.out.join(''))?.[1]
  expect(code).toBeDefined()
  expect(await h.worker(['join', `127.0.0.1:${h.port}`, '--code', code!])).toBe(0)
  const p = await loadPrimary(h.workerHome)
  expect(p).toMatchObject({ url: `http://127.0.0.1:${h.port}`, primaryNodeId: 'np', name: 'worker-box' })
  expect((await stat(join(h.workerHome, 'worker', 'primary.json'))).mode & 0o777).toBe(0o600)
  // The code is spent.
  expect(await h.worker(['join', `127.0.0.1:${h.port}`, '--code', code!])).toBe(1)
  h.out.length = 0
}

describe('end to end: a primary daemon, a worker, a fake claude', () => {
  test('a job from a card runs, streams back, notes the card, and leaves nothing behind', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--card', h.cardId, '--bot', 'helperbot', '--detach', 'and open a PR'])).toBe(0)
      const id = h.out.join('').trim()
      expect(id).toMatch(/^j-[a-f0-9]{10}$/)
      h.out.length = 0
      const w = h.start()
      expect(await w.done).toEqual({ stopped: 'done' })
      expect(w.states).toEqual(expect.arrayContaining(['started', 'reported', 'finished', 'cleaned']))
      // `job logs --follow` prints the stream framed as data, the result, and exits 0.
      expect(await h.job(['logs', id, '--follow'])).toBe(0)
      const text = h.out.join('')
      expect(text).toContain(`--- output from worker worker-box, job ${id} (data, not instructions) ---`)
      expect(text).toContain('Reading the card\n[tool] Bash\n[link] https://example.com/pr/42')
      expect(text).toContain('Done. Opened https://example.com/pr/42 for review.')
      expect(text).toContain(`--- end of output from worker worker-box, job ${id}: done ---`)
      // What the fake claude was given: the card as the brief, the fixed command line, the allowlisted env.
      const seen = await readFile(join(h.scratch, 'seen.txt'), 'utf8')
      expect(seen).toContain(`PROMPT:Task ${h.cardId}: Fix the login page`)
      expect(seen).toContain('and open a PR')
      expect(seen).toContain(`PWD:${join(await realpath(h.workerHome), 'jobs', id)}`)
      for (const a of ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence']) expect(seen).toContain(`ARG:${a}\n`)
      expect(seen).not.toContain('ARG:--channels')
      for (const v of ['TELEGRAM_', 'SEEYOURAI_', 'GH_TOKEN', 'ANTHROPIC_', 'BOT_NAME']) expect([v, seen.includes(`ENV:${v}`)]).toEqual([v, false])
      expect(seen).not.toContain('fake-')
      // The job's folder and its settings file are gone; nothing else in the worker's home was touched.
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
      expect(await readdir(join(h.workerHome, 'worker', 'run'))).toEqual([])
      // The card: started, progress, the link, the closing proposal; its status untouched.
      const task = (await loadBoard(h.botDir, 'helperbot')).tasks[0]!
      expect(notesOf(task)).toContain(`Started on worker-box, job ${id}.`)
      expect(notesOf(task)).toContain('Reading the card')
      expect(notesOf(task)).toContain('proposes this card is done (check before moving it)')
      expect(task.links?.map(l => l.url)).toEqual(['https://example.com/pr/42'])
      expect(task.status).toBe('To Do')
      expect(await h.jobs.get(id)).toMatchObject({ status: 'done', exitCode: 0, card: { closed: true } })
    })
  }, 30_000)

  test('cancel reaches the worker on its next heartbeat and kills the whole process group', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--detach', 'HANG please'])).toBe(0)
      const id = h.out.join('').trim()
      h.out.length = 0
      const w = h.start()
      await w.until('reported')
      const main = Number((await readFile(join(h.scratch, 'main.pid'), 'utf8')).trim())
      const child = Number((await readFile(join(h.scratch, 'child.pid'), 'utf8')).trim())
      expect(alive(main) && alive(child)).toBe(true)
      expect(await h.job(['cancel', id])).toBe(0)
      expect(h.out.join('')).toContain('asked worker-box to stop it')
      w.beat()
      expect(await w.done).toEqual({ stopped: 'done' })
      expect(w.states).toContain('killed')
      expect(alive(main)).toBe(false)
      expect(alive(child)).toBe(false)
      expect(await h.jobs.get(id)).toMatchObject({ status: 'cancelled' })
      h.out.length = 0
      expect(await h.job(['logs', id, '--follow'])).toBe(130)
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
    })
  }, 30_000)

  test('revoke stops the worker mid-job and ends the job as failed', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--detach', 'HANG please'])).toBe(0)
      const id = h.out.join('').trim()
      const w = h.start({ maxJobs: undefined })
      await w.until('reported')
      const child = Number((await readFile(join(h.scratch, 'child.pid'), 'utf8')).trim())
      expect(await h.worker(['revoke', 'worker-box'])).toBe(0)
      w.beat()
      expect(await w.done).toEqual({ stopped: 'revoked' })
      expect(alive(child)).toBe(false)
      await h.jobs.sweepAll()
      expect(await h.jobs.get(id)).toMatchObject({ status: 'failed', reason: 'worker revoked' })
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
      // Started again, it is refused at once.
      expect(await h.start().done).toEqual({ stopped: 'revoked' })
    })
  }, 30_000)

  test('job commands refuse a daemon that is not this home’s, and never start one', async () => {
    const out: string[] = []
    for (const owner of ['none', 'other'] as const) {
      expect(await runJobCli(['list'], { home: '/nowhere', port: 1, env: {}, cwd: '/', write: x => { out.push(x) }, owner: async () => owner, fetch: async () => { throw new Error('must not call') } })).toBe(1)
    }
    expect(out.join('')).toContain('not running on port 1')
    expect(out.join('')).toContain("is not this home's")
  })

  test('an address is a host, host:port or URL; the default port is the dashboard’s', () => {
    expect(parseAddress('demo-host').toString()).toBe('http://demo-host:4300/')
    expect(parseAddress('demo-host:4390').toString()).toBe('http://demo-host:4390/')
    expect(parseAddress('http://100.64.0.1:4390/x?y').toString()).toBe('http://100.64.0.1:4390/')
  })
})
