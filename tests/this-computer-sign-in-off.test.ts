// THE AGENT AT THIS COMPUTER, WITH SIGN-IN OFF (a fresh install, no PIN yet). The gate admits everyone the network
// lets in as `perimeter` then, and marks only a direct loopback call `atComputer` (lib/access/gate). The routes that
// are "the agent on this computer or the owner" (brain changes accept/decline, mail to an instance) must read that the
// same way they read `loopback` with sign-in on, and nothing more: a LAN or tailnet caller, or a proxy's caller here,
// is still refused, and an instance is refused at accept/decline whichever way sign-in is set.
// Real gate, real routes, temp homes, an injected clock. `bun test` from the repo root only.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth, type AuthState } from '../src/lib/access/auth-store.ts'
import { createGate, type Admitted } from '../src/lib/access/gate.ts'
import { realGit } from '../src/lib/jobs/brain-changes.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { callerIsInstance, callerKind, notePeerPort, pidFromLsof, runningInstanceRoots } from '../src/lib/jobs/job-caller.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { mailRoutes } from '../src/commands/mail-routes.ts'
import { createRemoteServices } from '../src/commands/remote-services.ts'
import { registerMailbox } from '../src/commands/mail.ts'
import { fromThisComputer } from '../src/commands/route-kit.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const LOCAL = '127.0.0.1'
const TAILNET = '100.64.0.9'
const LAN = '192.0.2.7'

const git = (cwd: string, ...a: string[]) => realGit(cwd, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...a])

/** A home with one agent, helperbot, whose job proposed two notes; sign-in `on` (a PIN, required) or off (nothing set). */
async function setup(signIn: 'off' | 'on', o: { risks?: string[] } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-thiscomp-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\nBOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n`)
  await git(botDir, 'init', '-q')
  await git(botDir, 'add', '-A')
  await git(botDir, 'commit', '-q', '-m', 'start')
  const now = 1_800_000_000_000
  const aDir = authDir(home)
  await mkdir(aDir, { recursive: true })
  let token = ''
  const logs: string[] = []
  let riskAsks = 0
  if (signIn === 'on') {
    const on: Partial<AuthState> = { enforce: true, pinHash: 'x' }
    await saveAuth(aDir, { ...(await loadAuth(aDir)), ...on })
    token = (await createSession(aDir, 'test', { now }))!
  }
  const jobs = createJobService({
    home, authDirPath: aDir, now: () => now,
    botDir: async b => (b === 'helperbot' ? botDir : null),
    localEnabled: async () => true,
    mail: createJobMail({ home, botsDir: join(home, 'bots') }),
    log: () => {},
  })
  const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'do it', askedBy: 'helperbot' })
  if (!made.ok) throw new Error(made.error)
  const got = (await jobs.claimNext(LOCAL_WORKER, 0, 9))!
  const propose = async (name: string) => {
    const r = await jobs.tool(got.job.id, LOCAL_WORKER, got.jobKey, { tool: 'propose', kind: 'note', name, content: `${name}\n` })
    if (!r.ok) throw new Error(r.error)
    return String(r.change)
  }
  const gate = createGate({
    authDirPath: aDir,
    peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' },
    loginOnly: { cidrs: [] },
    verifyHost: async () => ({ kind: 'unknown' }),
    tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
    logRefusal: () => {},
    log: l => { logs.push(l) },
    now: () => now,
    ...(o.risks ? { loopbackRisks: async () => { riskAsks++; return o.risks! } } : {}),
  })
  /** What the gate makes of a caller: direct at this computer, through a proxy here, or from another address. */
  const admit = async (who: 'local' | 'proxied' | 'tailnet' | 'lan' | 'owner', path: string): Promise<Admitted> => {
    const peer = who === 'tailnet' ? TAILNET : who === 'lan' ? LAN : LOCAL
    const headers: Record<string, string> = { host: who === 'local' || who === 'owner' ? 'localhost:4300' : 'demo-host.example.ts.net:4300' }
    if (who === 'proxied') headers['x-forwarded-for'] = TAILNET
    if (who === 'owner') headers.cookie = `sya_session=${token}`
    const r = await gate(new Request(`http://localhost:4300${path}`, { headers }), new URL(`http://localhost:4300${path}`), peer)
    if ('response' in r) throw new Error(`gate refused ${who} ${path}: ${r.response.status}`)
    return r
  }
  const route = (ctx: Admitted, method: string, path: string, body: unknown, o: { fromInstance?: boolean } = {}) =>
    jobRoutes(new Request(`http://127.0.0.1:4300${path}`, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), new URL(`http://127.0.0.1:4300${path}`), ctx as never, {
      seeyouraiHome: home, botsDir: join(home, 'bots'), jobs, identify: async () => null, now: () => now, log: () => {},
      fromJob: async () => false, fromInstance: async () => o.fromInstance === true,
    })
  const mail = async (ctx: Admitted, to: string, fromJob = false) => {
    const remote = createRemoteServices({ port: 4300, seeyouraiHome: home, now: () => 0, remotePeers: async () => [], findComputers: async () => [] })
    const u = new URL('http://127.0.0.1:4300/api/mailgraph/send')
    return mailRoutes(new Request(u.href, { method: 'POST', body: JSON.stringify({ from: 'helperbot', to, body: 'carry on' }) }), u, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, remote, fromJob: async () => fromJob } as never)
  }
  return { home, botDir, propose, admit, route, mail, logs, riskAsks: () => riskAsks }
}

const accept = (id: string) => `/api/brain-changes/${id}/accept`
const decline = (id: string) => `/api/brain-changes/${id}/decline`

describe('fromThisComputer', () => {
  test('loopback, or the network alone with sign-in off AND a direct call at this computer; nothing else', () => {
    expect(fromThisComputer({ access: 'full', via: 'loopback', signIn: true })).toBe(true)
    expect(fromThisComputer({ access: 'full', via: 'perimeter', signIn: false, atComputer: true })).toBe(true)
    expect(fromThisComputer({ access: 'full', via: 'perimeter', signIn: false })).toBe(false)
    expect(fromThisComputer({ access: 'full', via: 'perimeter', signIn: true, atComputer: true })).toBe(false)
    expect(fromThisComputer({ access: 'full', via: 'session', signIn: false, atComputer: true })).toBe(false)
    expect(fromThisComputer({ access: 'host', via: 'host', signIn: true, atComputer: true })).toBe(false)
    expect(fromThisComputer({})).toBe(false)
  })
})

describe('brain changes, sign-in off (fresh install)', () => {
  test('the agent at this computer accepts and declines its own changes', async () => {
    const t = await setup('off')
    const a = await t.propose('one-note')
    const b = await t.propose('two-note')
    const ctx = await t.admit('local', accept(a))
    expect(ctx).toMatchObject({ via: 'perimeter', signIn: false, atComputer: true })
    const ok = await t.route(ctx, 'POST', accept(a), { bot: 'helperbot' })
    expect(ok!.status).toBe(200)
    expect(await readFile(join(t.botDir, 'memory', 'one-note.md'), 'utf8')).toEndWith('\none-note\n')
    const no = await t.route(await t.admit('local', decline(b)), 'POST', decline(b), { bot: 'helperbot', reason: 'not needed' })
    expect(no!.status).toBe(200)
    // force (a stale change) stays the owner's session, never a program here.
    const c = await t.propose('three-note')
    expect((await t.route(ctx, 'POST', accept(c), { bot: 'helperbot', force: true }))!.status).toBe(403)
  })

  test('a tailnet or LAN caller, or a caller through a proxy here, is refused (the network alone is not the agent)', async () => {
    const t = await setup('off')
    const a = await t.propose('one-note')
    for (const who of ['tailnet', 'lan', 'proxied'] as const) {
      const ctx = await t.admit(who, accept(a))
      expect([who, ctx.via, ctx.atComputer]).toEqual([who, 'perimeter', undefined])
      expect([who, (await t.route(ctx, 'POST', accept(a), { bot: 'helperbot' }))!.status]).toEqual([who, 403])
      expect([who, (await t.route(ctx, 'POST', decline(a), { bot: 'helperbot', reason: 'x' }))!.status]).toEqual([who, 403])
    }
    expect((await readFile(join(t.botDir, 'memory', 'one-note.md'), 'utf8').catch(() => null))).toBeNull()
  })

  test('an instance at this computer is refused at accept and decline', async () => {
    const t = await setup('off')
    const a = await t.propose('one-note')
    const ctx = await t.admit('local', accept(a))
    const r = await t.route(ctx, 'POST', accept(a), { bot: 'helperbot' }, { fromInstance: true })
    expect(r!.status).toBe(403)
    expect(await r!.json()).toMatchObject({ reason: 'from-instance' })
    expect((await t.route(ctx, 'POST', decline(a), { bot: 'helperbot', reason: 'x' }, { fromInstance: true }))!.status).toBe(403)
  })
})

describe('brain changes, sign-in on', () => {
  test('the agent at this computer and the owner\'s session may; an instance and a tailnet caller may not', async () => {
    const t = await setup('on')
    const a = await t.propose('one-note')
    const b = await t.propose('two-note')
    const local = await t.admit('local', accept(a))
    expect(local).toMatchObject({ via: 'loopback', signIn: true })
    expect((await t.route(local, 'POST', accept(a), { bot: 'helperbot' }, { fromInstance: true }))!.status).toBe(403)
    expect((await t.route(local, 'POST', accept(a), { bot: 'helperbot' }))!.status).toBe(200)
    const owner = await t.admit('owner', decline(b))
    expect(owner).toMatchObject({ via: 'session', signIn: true })
    expect((await t.route(owner, 'POST', decline(b), { bot: 'helperbot', reason: 'no' }))!.status).toBe(200)
    // Not from a tailnet address: there it needs a session, and the gate does not let it in without one.
    await expect(t.admit('tailnet', accept(a))).rejects.toThrow('401')
  })
})

describe('mail to an instance', () => {
  test('sign-in off: the agent at this computer may write to it; a tailnet, LAN or proxied caller may not', async () => {
    const t = await setup('off')
    await registerMailbox(t.home, 'helperbot+i-3f9a1c20')
    const ok = await t.mail(await t.admit('local', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20')
    expect(ok!.status).not.toBe(403)
    expect(ok!.status).toBeLessThan(300)
    for (const who of ['tailnet', 'lan', 'proxied'] as const) expect([who, (await t.mail(await t.admit(who, '/api/mailgraph/send'), 'helperbot+i-3f9a1c20'))!.status]).toEqual([who, 403])
  })

  test('sign-in on: the agent at this computer may; a signed-in session may not', async () => {
    const t = await setup('on')
    await registerMailbox(t.home, 'helperbot+i-3f9a1c20')
    expect((await t.mail(await t.admit('local', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20'))!.status).toBeLessThan(300)
    expect((await t.mail(await t.admit('owner', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20'))!.status).toBe(403)
  })
})

describe('callerIsInstance', () => {
  const req = (port?: number) => { const r = new Request('http://127.0.0.1:4300/x', { method: 'POST' }); notePeerPort(r, port); return r }
  // pid 900 = an instance pane, 950 its claude, 960 a tool it ran; 500 the agent's own pane, 550 its claude.
  const tree: Record<number, { ppid: number; pgid: number }> = { 960: { ppid: 950, pgid: 900 }, 950: { ppid: 900, pgid: 900 }, 900: { ppid: 10, pgid: 900 }, 550: { ppid: 500, pgid: 500 }, 500: { ppid: 10, pgid: 500 }, 10: { ppid: 1, pgid: 10 } }
  const procInfo = async (pid: number) => tree[pid] ?? null
  test('no instance running: false, and nothing is traced', async () => {
    let traced = false
    expect(await callerIsInstance(req(), '/nowhere', { roots: async () => new Map(), pidOfPort: async () => { traced = true; return 1 } })).toBe(false)
    expect(traced).toBe(false)
  })
  test('a process under an instance pane is one; the agent\'s own is not', async () => {
    expect(await callerIsInstance(req(41000), '/h', { roots: async () => new Map([[900, { id: 'i-0000000a' }]]), pidOfPort: async () => 960, procInfo })).toBe(true)
    expect(await callerIsInstance(req(41000), '/h', { roots: async () => new Map([[900, { id: 'i-0000000a' }]]), pidOfPort: async () => 550, procInfo })).toBe(false)
  })
  test('fails closed: an untraceable caller, or a pane that cannot be read, while an instance runs', async () => {
    expect(await callerIsInstance(req(), '/h', { roots: async () => new Map([[900, { id: 'i-0000000a' }]]), procInfo })).toBe(true)
    expect(await callerIsInstance(req(41000), '/h', { roots: async () => new Map([[900, { id: 'i-0000000a' }]]), pidOfPort: async () => null, procInfo })).toBe(true)
    expect(await callerIsInstance(req(41000), '/h', { roots: async () => null, pidOfPort: async () => 550, procInfo })).toBe(true)
  })
})

describe('sign-in off with a way for other devices to arrive as 127.0.0.1', () => {
  test('a raw TCP forward here: nobody is this computer, accept and instance mail are refused, and the log says why (asked once a minute)', async () => {
    const t = await setup('off', { risks: ['Tailscale forwards raw TCP from port 8443 to 4300 here: whoever uses it arrives as 127.0.0.1.'] })
    const a = await t.propose('one-note')
    const ctx = await t.admit('local', accept(a))
    expect(ctx).toMatchObject({ via: 'perimeter', signIn: false })
    expect(ctx.atComputer).toBeUndefined()
    expect((await t.route(ctx, 'POST', accept(a), { bot: 'helperbot' }))!.status).toBe(403)
    await registerMailbox(t.home, 'helperbot+i-3f9a1c20')
    expect((await t.mail(await t.admit('local', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20'))!.status).toBe(403)
    expect(t.logs.filter(l => l.includes('raw TCP') && l.includes('nobody counts as this computer'))).toHaveLength(1)
    expect(t.riskAsks()).toBe(1)
  })
  test('sign-in on is not changed by it (this machine is loopback, as before), and no risk = the agent is in', async () => {
    const on = await setup('on', { risks: ['Tailscale forwards raw TCP from port 8443 to 4300 here.'] })
    expect(await on.admit('local', '/api/mailgraph/send')).toMatchObject({ via: 'loopback' })
    expect(on.riskAsks()).toBe(0)
    const none = await setup('off', { risks: [] })
    expect(await none.admit('local', '/api/mailgraph/send')).toMatchObject({ via: 'perimeter', atComputer: true })
  })
})

describe('mail to an instance from a job', () => {
  test('refused, sign-in off or on, even at this computer', async () => {
    for (const mode of ['off', 'on'] as const) {
      const t = await setup(mode)
      await registerMailbox(t.home, 'helperbot+i-3f9a1c20')
      const r = await t.mail(await t.admit('local', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20', true)
      expect([mode, r!.status]).toEqual([mode, 403])
      expect(await r!.json()).toMatchObject({ reason: 'from-job' })
      // The agent itself (traced, not a job) still gets through.
      expect([mode, (await t.mail(await t.admit('local', '/api/mailgraph/send'), 'helperbot+i-3f9a1c20'))!.status]).toEqual([mode, 200])
    }
  })
})

describe('the trace', () => {
  test('a parent chain longer than 64 is refused, never cleared (job and instance)', async () => {
    const req = () => { const r = new Request('http://127.0.0.1:4300/x', { method: 'POST' }); notePeerPort(r, 41000, { ip: '127.0.0.1', local: 4300 }); return r }
    const endless = async (pid: number) => ({ ppid: pid + 1, pgid: pid + 1 })
    const home = await mkdtemp(join(tmpdir(), 'syai-trace-'))
    temps.push(home)
    expect(await callerKind(req(), home, { groups: async () => new Set([7]), pidOfPort: async () => 1000, procInfo: endless })).toBe('unknown')
    expect(await callerIsInstance(req(), home, { roots: async () => new Map([[7, { id: 'i-0000000a' }]]), pidOfPort: async () => 1000, procInfo: endless })).toBe(true)
    // A short chain that reaches the top is cleared.
    const short = async (pid: number) => ({ ppid: pid > 1003 ? 1 : pid + 1, pgid: 0 })
    expect(await callerKind(req(), home, { groups: async () => new Set([7]), pidOfPort: async () => 1000, procInfo: short })).toBe('no')
    expect(await callerIsInstance(req(), home, { roots: async () => new Map([[7, { id: 'i-0000000a' }]]), pidOfPort: async () => 1000, procInfo: short })).toBe(false)
  })

  test('lsof: only the exact connection to the daemon, from the address the daemon saw, counts', () => {
    const conn = { port: 41000, ip: '127.0.0.1', local: 4300 }
    // pid 300 has the same source port number to ANOTHER server (8080); pid 400 holds our socket; pid 500 is the daemon's end.
    const out = ['p300', 'n127.0.0.1:41000->127.0.0.1:8080', 'p500', 'n127.0.0.1:4300->127.0.0.1:41000', 'p400', 'f3', 'n127.0.0.1:41000->127.0.0.1:4300', ''].join('\n')
    expect(pidFromLsof(out, conn)).toBe(400)
    // The old first-match rule would have said 300.
    expect(pidFromLsof(['p300', 'n127.0.0.1:41000->127.0.0.1:8080'].join('\n'), conn)).toBeNull()
    // A different caller address than the daemon saw: not ours.
    expect(pidFromLsof(['p400', 'n127.0.0.2:41000->127.0.0.1:4300'].join('\n'), conn)).toBeNull()
    // IPv6 loopback, as lsof prints it and as the listener gives it.
    expect(pidFromLsof(['p400', 'n[::1]:41000->[::1]:4300'].join('\n'), { port: 41000, ip: '::1', local: 4300 })).toBe(400)
    expect(pidFromLsof(['p400', 'n127.0.0.1:41000->127.0.0.1:4300'].join('\n'), { port: 41000, ip: '::ffff:127.0.0.1', local: 4300 })).toBe(400)
    // Without the daemon's port or the caller's address: unknown (refused), never a guess.
    expect(pidFromLsof(out, { port: 41000, ip: '127.0.0.1' })).toBeNull()
    expect(pidFromLsof(out, { port: 41000, local: 4300 })).toBeNull()
  })

  test('a running instance whose pane cannot be read: unknown (refused), and said once', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-roots-'))
    temps.push(home)
    await mkdir(join(home, 'instances'))
    await writeFile(join(home, 'instances', 'i-0000000a.json'), JSON.stringify({ state: 'running', session: 'helperbot--i-0000000a' }))
    await writeFile(join(home, 'instances', 'i-0000000b.json'), JSON.stringify({ state: 'ended', session: 'helperbot--i-0000000b' }))
    const said: string[] = []
    expect(await runningInstanceRoots(home, async () => [], s => said.push(s))).toBeNull()
    expect(said).toEqual(['helperbot--i-0000000a'])
    expect(await runningInstanceRoots(home, async s => (s === 'helperbot--i-0000000a' ? [900] : []))).toEqual(new Map([[900, { id: 'i-0000000a' }]]))
  })
})
