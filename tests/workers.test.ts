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
import { buildJobCommand, jobArgs, jobEnv, jobSettings, JOB_TOOLS, normalizeJobHarness, privatePlaces, validateJobModel } from '../src/lib/jobs/job-command.ts'
import { createJobService, type JobService } from '../src/lib/jobs/job-files.ts'
import { NOTE_EVERY_MS } from '../src/lib/jobs/job-card.ts'
import { prepareJobWorktree, pruneJobWorktree, repoCloneDir, validateRepoRef, validateRepoUrl } from '../src/lib/jobs/repo.ts'
import { createWorkerVerifier } from '../src/lib/jobs/worker-auth.ts'
import { inviteWorker } from '../src/lib/jobs/worker-invite.ts'
import { consumeInvite, createInvite, INVITE_TTL_MS, loadWorkers, revokeWorker, verifyWorkerToken, WORKER_TOKEN_PREFIX } from '../src/lib/jobs/worker-tokens.ts'
import { makeJobDir, removeJobDir } from '../src/lib/jobs/workspace.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { runWorkerCli, type WorkerServiceBridge } from '../src/commands/worker-cli.ts'
import { isWorkerPaused, loadPrimary, parseAddress, runWorker, setWorkerPaused, type RunDeps } from '../src/commands/worker-agent.ts'
import { createWorkerService } from '../src/commands/worker-service.ts'
import { setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { execCapture } from '../src/lib/system/proc.ts'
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
afterAll(async () => {
  setBoardsRoot(null)
  for (const d of temps) await rm(d, { recursive: true, force: true })
})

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

// ------------------------------------------------------------------ code for the job (git repos & worktrees)

describe('code for the job: repo URL validation and shared worktrees', () => {
  test('only http(s) and ssh URLs are allowed; file:// and local paths are refused', () => {
    expect(validateRepoUrl('https://github.com/org/repo.git')).toEqual({ ok: true, url: 'https://github.com/org/repo.git' })
    expect(validateRepoUrl('http://git.example.com:8080/org/repo')).toEqual({ ok: true, url: 'http://git.example.com:8080/org/repo' })
    expect(validateRepoUrl('ssh://git@example.com/org/repo.git')).toEqual({ ok: true, url: 'ssh://git@example.com/org/repo.git' })
    expect(validateRepoUrl('git@github.com:org/repo.git')).toEqual({ ok: true, url: 'git@github.com:org/repo.git' })

    for (const bad of [
      'file:///tmp/repo',
      'FILE:///etc/passwd',
      '/tmp/local-repo',
      './relative-repo',
      '../parent-repo',
      '~/home-repo',
      'git://example.com/repo.git',
      '--upload-pack=evil',
      '',
    ]) {
      expect(validateRepoUrl(bad).ok).toBe(false)
    }

    expect(validateRepoRef('main')).toEqual({ ok: true, ref: 'main' })
    expect(validateRepoRef('feat/worker-service')).toEqual({ ok: true, ref: 'feat/worker-service' })
    expect(validateRepoRef('-evil').ok).toBe(false)
    expect(validateRepoRef('a..b').ok).toBe(false)
  })

  test('one shared bare clone per repo, fetched to update, fresh worktree per job, safely removed', async () => {
    const workerHome = await temp('repo-worker')
    const srcRepo = await temp('src-repo')
    const git = (args: string[]) => execCapture(['git', ...args])
    await git(['-C', srcRepo, 'init', '-b', 'main'])
    await git(['-C', srcRepo, 'config', 'user.email', 'test@example.com'])
    await git(['-C', srcRepo, 'config', 'user.name', 'Test'])
    await writeFile(join(srcRepo, 'hello.txt'), 'v1\n')
    await git(['-C', srcRepo, 'add', 'hello.txt'])
    await git(['-C', srcRepo, 'commit', '-m', 'init'])

    const job1Dir = await makeJobDir(workerHome, 'j-repo0001')
    const wt1 = await prepareJobWorktree({ home: workerHome, jobDir: job1Dir, repo: srcRepo, allowLocal: true })
    expect(wt1.cloneDir).toBe(repoCloneDir(workerHome, srcRepo))
    expect(await readFile(join(job1Dir, 'hello.txt'), 'utf8')).toBe('v1\n')

    // Push a new branch in the source repo; the next job fetches into the same shared clone.
    await git(['-C', srcRepo, 'checkout', '-b', 'feat/branch'])
    await writeFile(join(srcRepo, 'hello.txt'), 'v2-branch\n')
    await git(['-C', srcRepo, 'commit', '-am', 'branch commit'])

    const job2Dir = await makeJobDir(workerHome, 'j-repo0002')
    const wt2 = await prepareJobWorktree({ home: workerHome, jobDir: job2Dir, repo: srcRepo, ref: 'feat/branch', allowLocal: true })
    expect(wt2.cloneDir).toBe(wt1.cloneDir)
    expect(await readFile(join(job2Dir, 'hello.txt'), 'utf8')).toBe('v2-branch\n')

    // Cleanup removes the job worktree folders safely and leaves the shared clone intact.
    expect(await removeJobDir(workerHome, 'j-repo0001', [])).toEqual({ removed: true })
    expect(await removeJobDir(workerHome, 'j-repo0002', [])).toEqual({ removed: true })
    await pruneJobWorktree(wt1.cloneDir)
    expect((await stat(join(wt1.cloneDir, 'HEAD'))).isFile()).toBe(true)
  })
})

// ------------------------------------------------------------------ harness per job

describe('harness per job', () => {
  test('builds command and clean env for claude, antigravity, grok, and ollama', () => {
    expect(normalizeJobHarness('claude')).toBe('claude')
    expect(normalizeJobHarness('agy')).toBe('antigravity')
    expect(normalizeJobHarness('grok-build')).toBe('grok')
    expect(normalizeJobHarness('codex')).toBe('codex')
    expect(normalizeJobHarness('openai-codex')).toBe('codex')
    expect(normalizeJobHarness('ollama')).toBe('ollama')
    expect(normalizeJobHarness('unknown')).toBeNull()

    expect(validateJobModel('sonnet')).toEqual({ ok: true, model: 'sonnet' })
    expect(validateJobModel('-evil').ok).toBe(false)

    const ambient = {
      HOME: '/tmp/h', PATH: '/usr/bin',
      TELEGRAM_BOT_TOKEN: 'secret-tg', SEEYOURAI_PORT: '4300', GH_TOKEN: 'ghp_secret',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth_secret',
    }

    const claude = buildJobCommand({ harness: 'claude', bin: '/bin/claude', prompt: 'hi', settingsFile: '/tmp/s.json', model: 'sonnet', ambient })
    expect(claude.args).toContain('--model')
    expect(claude.args).toContain('sonnet')
    expect(claude.stdin).toBe('hi')
    expect(claude.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(claude.env.SEEYOURAI_PORT).toBeUndefined()
    expect(claude.env.GH_TOKEN).toBeUndefined()

    const agy = buildJobCommand({ harness: 'antigravity', bin: '/bin/agy', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'gemini-pro', ambient })
    expect(agy.args).toEqual(['/bin/agy', '--dangerously-skip-permissions', '--output-format', 'stream-json', '--model', 'gemini-pro', '--print=do work'])
    expect(agy.stdin).toBeUndefined()
    expect(agy.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(agy.env.GH_TOKEN).toBeUndefined()

    const grok = buildJobCommand({ harness: 'grok', bin: '/bin/grok', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'grok-3', ambient })
    expect(grok.args).toContain('--always-approve')
    expect(grok.args).toContain('-m')
    expect(grok.args).toContain('grok-3')
    expect(grok.args.slice(-2)).toEqual(['-p', 'do work'])
    expect(grok.env.GROK_CLAUDE_MCPS_ENABLED).toBe('0')
    expect(grok.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(grok.env.GH_TOKEN).toBeUndefined()

    const codex = buildJobCommand({ harness: 'codex', bin: '/bin/codex', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'gpt-5.4', ambient })
    expect(codex.args).toEqual(['/bin/codex', 'exec', '--dangerously-bypass-approvals-and-sandbox', '--json', '-m', 'gpt-5.4', 'do work'])
    expect(codex.stdin).toBeUndefined()
    expect(codex.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(codex.env.GH_TOKEN).toBeUndefined()

    const ollama = buildJobCommand({ harness: 'ollama', bin: '/bin/claude', prompt: 'hi', settingsFile: '/tmp/s.json', model: 'qwen3', ambient, ollama: { url: 'http://127.0.0.1:11434', configDir: '/tmp/oc' } })
    expect(ollama.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:11434')
    expect(ollama.env.ANTHROPIC_AUTH_TOKEN).toBe('ollama')
    expect(ollama.env.ANTHROPIC_MODEL).toBe('qwen3')
    expect(ollama.env.CLAUDE_CONFIG_DIR).toBe('/tmp/oc')
    expect(ollama.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    expect(ollama.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(ollama.env.GH_TOKEN).toBeUndefined()
  })

  test('missing harness fails the job at the start with a clear message; fake agy runs and logs brief, progress, result', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('harness-worker')
    const binDir = await temp('harness-bin')
    const fakeAgy = join(binDir, 'agy')
    await writeFile(fakeAgy, `#!/usr/bin/env node
console.log(JSON.stringify({ event: 'init', conversation_id: 'c1', init: { cwd: process.cwd() } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Checking repo status' } }));
console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'All good from agy' } }));
`)
    await chmod(fakeAgy, 0o755)
    const emptyAgy = join(binDir, 'agy-empty')
    await writeFile(emptyAgy, '#!/usr/bin/env node\nprocess.exit(0);\n')
    await chmod(emptyAgy, 0o755)
    const stderrOnlyAgy = join(binDir, 'agy-stderr')
    await writeFile(stderrOnlyAgy, `#!/usr/bin/env node
process.stderr.write('not signed in to Antigravity\\n');
process.exit(0);
`)
    await chmod(stderrOnlyAgy, 0o755)
    const failAgy = join(binDir, 'agy-fail')
    await writeFile(failAgy, `#!/usr/bin/env node
process.stderr.write('auth token expired\\n');
process.exit(2);
`)
    await chmod(failAgy, 0o755)

    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({
      port: 0, version: 'test', hostname: '::', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false,
    })
    try {
      const dir = authDir(primaryHome)
      const inv = await createInvite(dir, 'worker-box')
      if (!inv.ok) throw new Error(inv.error)
      const joinOut: string[] = []
      expect(await runWorkerCli(['join', `127.0.0.1:${primary.port}`, '--code', inv.code], {
        home: workerHome, tailnet: workerNet, write: s => joinOut.push(s),
      })).toBe(0)

      // 1) Missing grok binary fails cleanly at start.
      const job1Out: string[] = []
      const run1 = runJobCli(['run', '--on', 'worker-box', '--harness', 'grok', 'First line of brief\nMore details'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job1Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs1: string[] = []
      const w1 = await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: fakeAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs1.push(l),
      })
      expect(w1).toEqual({ stopped: 'done' })
      expect(await run1).toBe(1)
      expect(job1Out.join('')).toContain('Grok Build (grok) is not installed on this worker')
      expect(logs1.some(l => l.includes('started — First line of brief'))).toBe(true)
      expect(logs1.some(l => l.includes('failed — Grok Build (grok) is not installed'))).toBe(true)

      // 2) Fake agy runs and logs brief, progress, and one-line result (without "reported" spam).
      const job2Out: string[] = []
      const run2 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', '--model', 'gemini-pro', 'Build the app\nLine 2'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job2Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs2: string[] = []
      const w2 = await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: fakeAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs2.push(l),
      })
      expect(w2).toEqual({ stopped: 'done' })
      expect(await run2).toBe(0)
      expect(job2Out.join('')).toContain('All good from agy')
      expect(logs2.some(l => l.includes('started — Build the app'))).toBe(true)
      expect(logs2.some(l => l.includes('Checking repo status'))).toBe(true)
      expect(logs2.some(l => l.includes('done — All good from agy'))).toBe(true)
      expect(logs2.some(l => l.includes('reported'))).toBe(false)

      // 3) Empty output (exit 0, no stdout/stderr) fails loudly.
      const job3Out: string[] = []
      const run3 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Empty test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job3Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs3: string[] = []
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: emptyAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs3.push(l),
      })).toEqual({ stopped: 'done' })
      expect(await run3).toBe(1)
      expect(job3Out.join('')).toContain('antigravity printed nothing; is it signed in / installed?')
      expect(logs3.some(l => l.includes('failed — antigravity printed nothing; is it signed in / installed?'))).toBe(true)

      // 4) Stderr-only output (exit 0, no stdout) fails with the stderr tail.
      const job4Out: string[] = []
      const run4 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Stderr test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job4Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: stderrOnlyAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: () => {},
      })).toEqual({ stopped: 'done' })
      expect(await run4).toBe(1)
      expect(job4Out.join('')).toContain('antigravity printed nothing: not signed in to Antigravity')

      // 5) Non-zero exit fails with exit code and stderr tail.
      const job5Out: string[] = []
      const run5 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Exit code test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job5Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: failAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: () => {},
      })).toEqual({ stopped: 'done' })
      expect(await run5).toBe(1)
      expect(job5Out.join('')).toContain('antigravity exited 2: auth token expired')
    } finally {
      primary.stop()
    }
  })
})

// ------------------------------------------------------------------ background service

describe('worker background service: join, status, stop, start, leave, daemon restart', () => {
  test('CLI join, status, stop, start, leave talk to the stubbed service layer without touching launchd/systemd', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('svc-worker')
    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({
      port: 0, version: 'test', hostname: '::', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false,
    })
    try {
      const dir = authDir(primaryHome)
      const inv = await createInvite(dir, 'worker-box')
      if (!inv.ok) throw new Error(inv.error)

      let svcRunning = false
      const calls: string[] = []
      const service: WorkerServiceBridge = {
        start: async () => { calls.push('start'); svcRunning = true; return { ok: true } },
        stop: async () => { calls.push('stop'); svcRunning = false },
        status: async () => {
          const p = await loadPrimary(workerHome)
          return { joined: p ? { name: p.name, url: p.url } : null, paused: await isWorkerPaused(workerHome), running: svcRunning, currentJob: svcRunning ? 'j-abc123' : null, lastError: null }
        },
      }

      const out = (args: string[]) => {
        const buf: string[] = []
        return runWorkerCli(args, { home: workerHome, tailnet: workerNet, write: s => buf.push(s), service }).then(code => ({ code, text: buf.join('') }))
      }

      expect(await out(['status'])).toEqual({ code: 0, text: expect.stringContaining('Not joined to a primary') })

      const j = await out(['join', `127.0.0.1:${primary.port}`, '--code', inv.code])
      expect(j.code).toBe(0)
      expect(j.text).toContain('Worker service started')
      expect(calls).toEqual(['start'])

      const st1 = await out(['status'])
      expect(st1.text).toContain('Service: running')
      expect(st1.text).toContain('Current job: j-abc123')

      const sp = await out(['stop'])
      expect(sp.code).toBe(0)
      expect(sp.text).toContain('Paused.')
      expect(await isWorkerPaused(workerHome)).toBe(true)
      expect(svcRunning).toBe(false)

      const st2 = await out(['status'])
      expect(st2.text).toContain('Service: paused')

      const sr = await out(['start'])
      expect(sr.code).toBe(0)
      expect(sr.text).toContain("Started worker 'worker-box'")
      expect(await isWorkerPaused(workerHome)).toBe(false)
      expect(svcRunning).toBe(true)

      const lv = await out(['leave'])
      expect(lv.code).toBe(0)
      expect(lv.text).toContain('Left.')
      expect(await loadPrimary(workerHome)).toBeNull()
      expect(svcRunning).toBe(false)
    } finally {
      primary.stop()
    }
  })

  test('worker loop starts with the daemon when primary.json exists and is not paused, and survives restart', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('daemon-worker')
    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({
      port: 0, version: 'test', hostname: '::', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false,
    })
    try {
      const dir = authDir(primaryHome)
      const inv = await createInvite(dir, 'worker-box')
      if (!inv.ok) throw new Error(inv.error)
      expect(await runWorkerCli(['join', `127.0.0.1:${primary.port}`, '--code', inv.code], {
        home: workerHome, tailnet: workerNet, write: () => {},
      })).toBe(0)

      // Start worker daemon: it sees primary.json and starts the worker loop automatically.
      const svc1 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d1 = await startDaemon({
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc1,
      })
      const r1 = await fetch(`http://127.0.0.1:${d1.port}/api/worker-service`)
      expect(r1.status).toBe(200)
      expect(await r1.json()).toMatchObject({ running: true, paused: false, joined: { name: 'worker-box' } })
      d1.stop()
      await svc1.stop()

      // Simulate daemon restart / reboot: a fresh daemon starts the loop again.
      const svc2 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d2 = await startDaemon({
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc2,
      })
      const r2 = await fetch(`http://127.0.0.1:${d2.port}/api/worker-service`)
      expect(await r2.json()).toMatchObject({ running: true, paused: false })

      // Pause via HTTP route; a subsequent restart stays paused.
      await fetch(`http://127.0.0.1:${d2.port}/api/worker-service/stop`, { method: 'POST' })
      await setWorkerPaused(workerHome, true)
      d2.stop()
      await svc2.stop()

      const svc3 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d3 = await startDaemon({
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc3,
      })
      const r3 = await fetch(`http://127.0.0.1:${d3.port}/api/worker-service`)
      expect(await r3.json()).toMatchObject({ running: false, paused: true })
      d3.stop()
      await svc3.stop()
    } finally {
      primary.stop()
    }
  })
})
