// Mail from another computer is taken only from one this computer trusts (lib/access/mail-trust), checked
// here, on the receiving computer. Tailscale is made up: the real host-credential verifier runs against it.

import { afterEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { ownerAtTerminal } from '../src/commands/auth.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, loadAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createHostVerifier, HOST_CALL, type Tailnet, type TailnetNode } from '../src/lib/access/host-credential.ts'
import { flushRefusedMail, judgeMailSender, recordRefusedMail, refusedMail, refusedMailFile, trustComputersAlreadyInUse } from '../src/lib/access/mail-trust.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { alertUntrusted, mailHistory, mailTrustedComputersWith, runMailTrustMigration } from '../src/migrations/004-mail-trusted-computers.ts'
import { migrationLockFile, runMigrations } from '../src/lib/core/migrations.ts'
import { post, withDaemon } from './fixtures/live-daemon.ts'
import { mkdtempSync } from './tmp'

const node = (name: string, nodeId: string, ip: string, o: Partial<TailnetNode> = {}): TailnetNode => ({ nodeId, userId: '7', tagged: false, name, hostname: name, ips: [ip], ...o })
const SELF = node('demo-host', 'n-self', '100.64.0.1')
const MAC = node('demo-mac', 'n-mac', '100.64.0.2', { ips: ['100.64.0.2', 'fd7a:115c:a1e0::2'] })
const LINUX = node('demo-linux', 'n-linux', '100.64.0.3')
const WORKER = node('demo-worker', 'n-worker', '100.64.0.4')
const SHARED = node('demo-shared', 'n-shared', '100.64.0.5', { userId: '9' })
const TAGGED = node('demo-tagged', 'n-tagged', '100.64.0.6', { tagged: true, userId: '1' })
const PEERS = [MAC, LINUX, WORKER, SHARED, TAGGED]
const tailnet = (up = true): Tailnet => ({
  whois: async ip => (up ? [SELF, ...PEERS].find(n => n.ips.includes(ip)) ?? null : null),
  status: async () => (up ? { self: SELF, peers: PEERS } : null),
})

const homes: string[] = []
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }) })

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'syai-mail-trust-'))
  homes.push(home)
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), '')
  for (const d of ['inbox', 'seen']) mkdirSync(join(home, 'mail', 'helperbot', d), { recursive: true })
  return home
}
const listHost = (home: string, h: TailnetNode) => updateAuth(authDir(home), s => ({ ...s, hosts: [...s.hosts, { name: h.name, nodeId: h.nodeId, addedAt: 1 }] }))
async function enroll(home: string, w: TailnetNode) {
  const inv = await createInvite(authDir(home), w.name)
  if (!inv.ok) throw new Error(inv.error)
  const r = await consumeInvite(authDir(home), inv.token, { nodeId: w.nodeId, publicKey: newWorkerKeys().publicKey })
  if (!r.ok) throw new Error(r.error)
}
const inbox = (home: string) => readdirSync(join(home, 'mail', 'helperbot', 'inbox')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(home, 'mail', 'helperbot', 'inbox', f), 'utf8')) as { from: string })

/** The dashboard's routes over a made-up Tailscale; sign-in off unless the ctx says so. */
function dashboard(home: string, o: { migrate?: () => Promise<void> } = {}) {
  const logs: string[] = []
  const web = webRoute({
    port: 0, seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: async () => false, remotePeers: async () => [],
    findComputers: async () => [], verifyHost: createHostVerifier(tailnet()), mailTrustMigration: o.migrate ?? (async () => {}),
  } as Parameters<typeof webRoute>[0])
  const mail = async (ip: string | undefined, letter: Record<string, unknown>, ctx: Partial<RouteCtx> = {}, headers: Record<string, string> = {}) => {
    const was = console.error
    console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
    try {
      return (await web(new Request('http://100.64.0.1:4300/api/mail', {
        method: 'POST', body: JSON.stringify({ to: 'helperbot', body: 'hello', id: crypto.randomUUID().slice(0, 8), ...letter }),
        headers: { host: '100.64.0.1:4300', 'content-type': 'application/json', ...HOST_CALL, ...headers },
      }), { peerIp: ip, via: 'perimeter', signIn: false, ...ctx }))!
    } finally { console.error = was }
  }
  const peers = async () => (await (await web(new Request('http://h/api/peers')))!.json()) as { mailRefused?: { name: string; ip: string; count: number; lastTo: string; nodeId?: string }[] }
  return { mail, peers, logs }
}

describe('who may mail the agents here', () => {
  test('a computer that is not trusted is refused, told why, logged, and counted for the owner', async () => {
    const home = newHome()
    const d = dashboard(home)
    const r = await d.mail(LINUX.ips[0], { from: 'buildbot@demo-linux' })
    expect(r.status).toBe(403)
    const body = (await r.json()) as { error: string; reason: string }
    expect(body.reason).toBe('mail-untrusted-computer')
    expect(body.error).toContain("not on its list of trusted computers")
    expect(body.error).toContain('seeyourai auth hosts add demo-linux')
    expect(inbox(home)).toEqual([])
    expect(d.logs.some(l => l.includes('mail: REFUSED') && l.includes('demo-linux'))).toBe(true)
    // Again: counted, not logged again within the hour.
    await d.mail(LINUX.ips[0], { from: 'buildbot@demo-linux' })
    expect(d.logs.filter(l => l.includes('mail: REFUSED')).length).toBe(1)
    // A machine Tailscale cannot name at all.
    expect((await d.mail('100.64.0.77', { from: 'x' })).status).toBe(403)
    const seen = (await d.peers()).mailRefused!
    expect(seen.find(s => s.name === 'demo-linux')).toMatchObject({ ip: '100.64.0.3', count: 2, lastTo: 'helperbot' })
    expect(seen.find(s => s.ip === '100.64.0.77')).toMatchObject({ name: '', count: 1 })
    expect(seen.every(s => s.nodeId === undefined)).toBe(true)
  })

  test('a trusted computer is accepted, named by the connection; once listed, its refusals leave the page', async () => {
    const home = newHome()
    const d = dashboard(home)
    await d.mail(LINUX.ips[0], { from: 'buildbot@demo-linux' })
    await listHost(home, LINUX)
    await listHost(home, MAC)
    expect((await d.mail(LINUX.ips[0], { from: 'buildbot@demo-linux' })).status).toBe(200)
    expect((await d.mail(MAC.ips[0], { from: 'notesbot' })).status).toBe(200)
    // This computer dialling its own tailnet address.
    expect((await d.mail(SELF.ips[0], { from: 'helperbot' })).status).toBe(200)
    expect(inbox(home).map(m => m.from).sort()).toEqual(['buildbot@demo-linux', 'helperbot@demo-host', 'notesbot@demo-mac'])
    expect((await d.peers()).mailRefused).toBeUndefined()
  })

  test('an enrolled worker, and the primary this computer works for, are trusted', async () => {
    const home = newHome()
    const d = dashboard(home)
    expect((await d.mail(WORKER.ips[0], { from: 'jobbot' })).status).toBe(403)
    await enroll(home, WORKER)
    expect((await d.mail(WORKER.ips[0], { from: 'jobbot' })).status).toBe(200)
    expect((await d.mail(MAC.ips[0], { from: 'notesbot' })).status).toBe(403)
    mkdirSync(join(home, 'worker'), { recursive: true })
    writeFileSync(join(home, 'worker', 'primary.json'), JSON.stringify({ primaryNodeId: MAC.nodeId }))
    expect((await d.mail(MAC.ips[0], { from: 'notesbot' })).status).toBe(200)
  })

  test('a forged from-host does not help: the payload, a forwarded address, or a host header', async () => {
    const home = newHome()
    await listHost(home, MAC)
    const d = dashboard(home)
    // An untrusted machine claiming to be a trusted one.
    expect((await d.mail(LINUX.ips[0], { from: 'notesbot@demo-mac', received: [{ by: 'daemon@demo-mac', at: 'x', host: 'demo-mac' }] })).status).toBe(403)
    // A trusted machine claiming another name is refused as a spoof (ingestRemoteRecord).
    expect((await d.mail(MAC.ips[0], { from: 'buildbot@demo-linux' })).status).toBe(400)
    // Through a proxy here, saying it came from a trusted address.
    expect((await d.mail('127.0.0.1', { from: 'notesbot@demo-mac' }, {}, { 'x-forwarded-for': MAC.ips[0]! })).status).toBe(403)
    // Someone else's machine shared into the tailnet, and a tagged one: never trusted, whatever they call themselves.
    expect((await d.mail(SHARED.ips[0], { from: 'notesbot@demo-mac' })).status).toBe(403)
    expect((await d.mail(TAGGED.ips[0], { from: 'notesbot@demo-mac' })).status).toBe(403)
    expect(inbox(home)).toEqual([])
  })

  test('sign-in required: only the gate-named host; a signed-in browser posting mail is refused', async () => {
    const home = newHome()
    const d = dashboard(home)
    expect((await d.mail(MAC.ips[0], { from: 'notesbot' }, { via: 'host', signIn: true, host: { name: 'demo-mac', aliases: ['demo-mac'] } })).status).toBe(200)
    expect((await d.mail(MAC.ips[0], { from: 'notesbot' }, { via: 'session', signIn: true })).status).toBe(403)
    expect(inbox(home).map(m => m.from)).toEqual(['notesbot@demo-mac'])
  })

  test('local mail is unchanged: a program on this computer', async () => {
    const home = newHome()
    const d = dashboard(home)
    const r = await d.mail('127.0.0.1', { from: 'notesbot' }, {}, { host: '127.0.0.1:4300' })
    expect(r.status).toBe(200)
    expect(inbox(home).map(m => m.from)).toEqual(['notesbot'])
  })

  test('before refusing, the one-time migration gets its chance (Tailscale was down when the daemon started)', async () => {
    const home = newHome()
    let ran = 0
    const d = dashboard(home, { migrate: async () => { ran++; await listHost(home, LINUX) } })
    expect((await d.mail(LINUX.ips[0], { from: 'buildbot' })).status).toBe(200)
    expect(ran).toBe(1)
  })

  test('the sender check, alone', async () => {
    const home = newHome()
    const verifyHost = createHostVerifier(tailnet())
    expect(await judgeMailSender(MAC.ips[0], { verifyHost, authDirPath: authDir(home), here: 'demo-host' })).toMatchObject({ ok: false, name: 'demo-mac', nodeId: 'n-mac' })
    await listHost(home, MAC)
    expect(await judgeMailSender(MAC.ips[0], { verifyHost, authDirPath: authDir(home) })).toMatchObject({ ok: true, name: 'demo-mac' })
    expect(await judgeMailSender(MAC.ips[0], { verifyHost: createHostVerifier(tailnet(false)), authDirPath: authDir(home) })).toMatchObject({ ok: false })
    expect(await refusedMail(home, authDir(home))).toEqual([])
  })

  test('an IPv6 sender, and an IPv4 one written as ::ffff:, are judged as the same computer', async () => {
    const home = newHome()
    const verifyHost = createHostVerifier(tailnet())
    const judge = (ip: string) => judgeMailSender(ip, { verifyHost, authDirPath: authDir(home) })
    for (const ip of ['fd7a:115c:a1e0::2', '::ffff:100.64.0.2']) expect(await judge(ip)).toMatchObject({ ok: false, name: 'demo-mac', nodeId: 'n-mac' })
    await listHost(home, MAC)
    for (const ip of ['fd7a:115c:a1e0::2', '::ffff:100.64.0.2']) expect(await judge(ip)).toMatchObject({ ok: true, name: 'demo-mac' })
    // An address no node holds, either way, is nobody; so is another user's computer over IPv4-mapped.
    for (const ip of ['fd7a:115c:a1e0::99', '::ffff:100.64.0.5']) expect(await judge(ip)).toMatchObject({ ok: false })
    const d = dashboard(home)
    expect((await d.mail('fd7a:115c:a1e0::2', { from: 'buildbot@demo-mac' })).status).toBe(200)
    expect((await d.mail('::ffff:100.64.0.3', { from: 'buildbot@demo-linux' })).status).toBe(403)
    expect(inbox(home).map(m => m.from)).toEqual(['buildbot@demo-mac'])
  })

  test('refusals are counted in memory: the file is written at most every ten seconds, and 20 senders are kept', async () => {
    const home = newHome()
    const timers: { write: () => void; ms: number }[] = []
    const later = (write: () => void, ms: number) => { timers.push({ write, ms }) }
    const onDisk = () => existsSync(refusedMailFile(home)) ? (JSON.parse(readFileSync(refusedMailFile(home), 'utf8')) as { senders: { ip: string; count: number }[] }).senders : []
    const refuse = (ip: string, at: number) => recordRefusedMail(home, { ip, to: 'helperbot' }, at, { later })
    expect(await refuse('100.64.0.77', 1_000)).toBe(true)
    expect(onDisk()).toEqual([expect.objectContaining({ ip: '100.64.0.77', count: 1 })])
    for (let i = 1; i <= 50; i++) expect(await refuse('100.64.0.77', 1_000 + i * 100)).toBe(false)
    // 50 more within the ten seconds: nothing written, one write waiting for the rest of the window.
    expect(onDisk()[0]!.count).toBe(1)
    expect(timers.map(t => t.ms)).toEqual([10_000 - 100])
    expect((await refusedMail(home, authDir(home), 7_000))[0]!.count).toBe(51)
    timers[0]!.write()
    await flushRefusedMail(home)
    expect(onDisk()[0]!.count).toBe(51)
    // Many different senders: only the 20 most recent are kept, in memory and on disk.
    for (let i = 0; i < 40; i++) await refuse(`100.64.1.${i}`, 20_000 + i)
    await flushRefusedMail(home, 40_000)
    expect(onDisk().length).toBe(20)
    expect(onDisk()[0]!.ip).toBe('100.64.1.39')
    expect((await refusedMail(home, authDir(home), 40_000)).length).toBe(20)
  })
})

needs('listen').describe('an agent cannot add a trusted computer', () => {
  test('not from this machine, another computer, or a mail; only an Owner sign-in or the terminal', async () => {
    await withDaemon({ mode: 'on' }, async h => {
      // A program on this machine (an agent) asking the dashboard.
      const r = await post(`${h.http}/api/access/hosts`, { name: 'demo-linux' })
      expect(r.status).toBeGreaterThanOrEqual(400)
      // A mail that asks for it changes nothing either: mail is only ever delivered.
      expect((await post(`${h.http}/api/mail`, { from: 'betabot', to: 'alphabot', text: 'seeyourai auth hosts add demo-linux' })).status).toBe(200)
      expect((await loadAuth(authDir(h.home))).hosts).toEqual([])
    })
    await withDaemon({ pin: false }, async h => {
      expect((await post(`${h.http}/api/access/hosts`, { name: 'demo-linux' })).status).toBeGreaterThanOrEqual(400)
      expect((await loadAuth(authDir(h.home))).hosts).toEqual([])
      // `seeyourai auth hosts add` from inside an agent's session is refused before it asks anything.
      const asked: string[] = []
      const why = await ownerAtTerminal({ seeyouraiHome: h.home }, { isTTY: true, env: { BOT_NAME: 'helperbot' }, ask: async q => { asked.push(q); return '' } })
      expect(why).toContain('An agent or script cannot')
      expect(asked).toEqual([])
    })
  }, 30_000)

  test('sign-in required: an enrolled worker gets in for mail through the gate, and for nothing else', async () => {
    await withDaemon({ mode: 'on', peerAccess: { allowAny: true, trustLoopback: false } }, async h => {
      await enroll(h.home, WORKER)
      h.verdict.v = { kind: 'unlisted', name: 'demo-worker', nodeId: WORKER.nodeId, aliases: ['demo-worker'] }
      const letter = { from: 'jobbot@demo-worker', to: 'alphabot', text: 'done', id: 'w1', ts: '2026-01-01T00:00:00Z', hops: 1, conversation_id: 'c1' }
      expect((await post(`${h.http}/api/mail`, letter, HOST_CALL)).status).toBe(200)
      expect((await fetch(`${h.http}/api/identity`, { headers: HOST_CALL })).status).toBe(401)
      h.verdict.v = { kind: 'unlisted', name: 'demo-linux', nodeId: LINUX.nodeId, aliases: ['demo-linux'] }
      expect((await post(`${h.http}/api/mail`, { ...letter, id: 'w2', from: 'buildbot' }, HOST_CALL)).status).toBe(401)
    })
  }, 30_000)
})

describe('the migration: a working fleet keeps working', () => {
  const seenHere = (home: string, list: { name: string; ip: string; hidden?: true }[]) =>
    writeFileSync(join(home, 'computers.json'), JSON.stringify({ computers: list.map(c => ({ port: 4300, bots: [], lastSeen: '2026-12-01T00:00:00Z', ...c })) }))

  test('your own computers seen here or named in mail stay trusted; others, hidden, tagged and gone ones do not', async () => {
    const home = newHome()
    seenHere(home, [{ name: 'demo-mac', ip: MAC.ips[0]! }, { name: 'demo-shared', ip: SHARED.ips[0]! }, { name: 'demo-tagged', ip: TAGGED.ips[0]! }, { name: 'demo-worker', ip: WORKER.ips[0]!, hidden: true }])
    // demo-linux only ever mailed here; an unverified sender vouches for nothing; demo-gone is off the tailnet.
    const crossed = (host: string) => ({ by: `daemon@${host}`, at: '2026-12-01T00:00:00Z', host })
    writeFileSync(join(home, 'mail', 'helperbot', 'seen', 'a.json'), JSON.stringify({ from: 'buildbot@demo-linux', to: 'helperbot', body: 'x', id: 'a', received: [crossed('demo-worker'), crossed('demo-linux')] }))
    // Written by a sender, never stamped here: a planted earlier hop (above), a local letter's from and to.
    writeFileSync(join(home, 'mail', 'helperbot', 'seen', 'd.json'), JSON.stringify({ from: 'x@demo-tagged', to: 'helperbot@demo-mac', body: 'x', id: 'd', received: [{ by: 'x', at: '2026-12-01T00:00:00Z' }] }))
    writeFileSync(join(home, 'mail', 'helperbot', 'seen', 'b.json'), JSON.stringify({ from: 'x@demo-worker', to: 'helperbot', body: 'x', id: 'b', unverified: true }))
    mkdirSync(join(home, 'mail', 'helperbot', 'sent'), { recursive: true })
    writeFileSync(join(home, 'mail', 'helperbot', 'sent', '1-c.json'), JSON.stringify({ from: 'helperbot', to: 'otherbot@demo-gone', body: 'x', id: 'c', ts: '2026-01-01T00:00:00Z' }))
    // Another user's computer that did mail here, through this daemon.
    writeFileSync(join(home, 'mail', 'helperbot', 'seen', 'e.json'), JSON.stringify({ from: 'x@demo-shared', to: 'helperbot', body: 'x', id: 'e', received: [crossed('demo-shared')] }))
    const h = await mailHistory(home)
    expect(h.mailed.sort()).toEqual(['demo-gone', 'demo-linux', 'demo-shared'])
    const told: string[][] = []
    const lines = await trustComputersAlreadyInUse(authDir(home), h, { tailnet: tailnet(), tailscaleHere: true, now: 5, untrusted: async n => { told.push(n) } })
    expect(told).toEqual([['demo-gone', 'demo-shared']])
    expect((await loadAuth(authDir(home))).hosts.map(x => x.name).sort()).toEqual(['demo-linux', 'demo-mac'])
    expect(lines.join('\n')).toContain('not on the tailnet now, so not trusted: demo-gone')
    expect(lines.join('\n')).toContain('not trusted: demo-shared, demo-tagged')
    // Run again: nothing twice.
    await trustComputersAlreadyInUse(authDir(home), h, { tailnet: tailnet(), tailscaleHere: true })
    expect((await loadAuth(authDir(home))).hosts.length).toBe(2)
  })

  test('recorded once in brain.json; with sign-in required nothing is added; Tailscale down = try again later', async () => {
    const home = newHome()
    seenHere(home, [{ name: 'demo-mac', ip: MAC.ips[0]! }])
    const down = mailTrustedComputersWith(tailnet(false), () => true)
    const [failed] = await runMigrations([down], { home, version: 'test' })
    expect(failed!.status).toBe('failed')
    expect((await loadAuth(authDir(home))).hosts).toEqual([])
    const [ok] = await runMigrations([mailTrustedComputersWith(tailnet(), () => true)], { home, version: 'test' })
    expect(ok!.status).toBe('applied')
    expect((await loadAuth(authDir(home))).hosts.map(x => x.name)).toEqual(['demo-mac'])
    expect(await runMigrations([mailTrustedComputersWith(tailnet(), () => true)], { home, version: 'test' })).toEqual([])

    const on = newHome()
    seenHere(on, [{ name: 'demo-mac', ip: MAC.ips[0]! }])
    await updateAuth(authDir(on), s => ({ ...s, enforce: true }))
    expect((await trustComputersAlreadyInUse(authDir(on), await mailHistory(on), { tailnet: tailnet(), tailscaleHere: true }))[0]).toContain('sign-in is required')
    expect((await loadAuth(authDir(on))).hosts).toEqual([])
    // A computer with nothing seen and no Tailscale: nothing to do, never an error.
    expect(await trustComputersAlreadyInUse(authDir(newHome()), { seen: [], mailed: [], hidden: [] }, { tailnet: tailnet(false), tailscaleHere: false })).toEqual(['no other computer was seen or mailed here: nothing to keep'])
    expect(existsSync(join(home, 'brain.json'))).toBe(true)
  })

  test('the owner is told once about each computer that mailed here and is refused from now on', async () => {
    const home = newHome()
    const sent: string[] = []
    const send = async (_home: string, m: string) => { sent.push(m); return true }
    writeFileSync(join(home, 'mail', 'helperbot', 'seen', 'a.json'), JSON.stringify({ from: 'x@demo-shared', to: 'helperbot', body: 'x', id: 'a', received: [{ by: 'daemon@demo-shared', at: '2026-12-01T00:00:00Z', host: 'demo-shared' }] }))
    const [r] = await runMigrations([mailTrustedComputersWith(tailnet(), () => true, send)], { home, version: 'test' })
    expect(r!.status).toBe('applied')
    expect(sent.length).toBe(1)
    expect(sent[0]).toContain('demo-shared')
    expect(sent[0]).toContain('seeyourai auth hosts add demo-shared')
    // Told already: not again; a new one is told alone.
    await alertUntrusted(home, ['demo-shared'], send)
    await alertUntrusted(home, ['demo-shared', 'demo-gone'], send)
    expect(sent.length).toBe(2)
    expect(sent[1]).toContain('demo-gone')
    expect(sent[1]).not.toContain('demo-shared')
    // A dry run tells nobody.
    const dry = newHome()
    writeFileSync(join(dry, 'mail', 'helperbot', 'seen', 'a.json'), readFileSync(join(home, 'mail', 'helperbot', 'seen', 'a.json')))
    await runMigrations([mailTrustedComputersWith(tailnet(), () => true, send)], { home: dry, version: 'test' }, { dry: true })
    expect(sent.length).toBe(2)
  })

  test('one run at a time: the daemon start and the mail route share one, and another process waits on the lock', async () => {
    const home = newHome()
    let runs = 0
    const counted = { ...mailTrustedComputersWith(tailnet(), () => true, async () => true), run: async () => { runs++; return ['ok'] } }
    const a = runMailTrustMigration(home, 'test', counted)
    const b = runMailTrustMigration(home, 'test', counted)
    expect(b).toBe(a)
    await Promise.all([a, b])
    expect(runs).toBe(1)
    expect(await runMailTrustMigration(home, 'test', counted)).toEqual([])
    expect(runs).toBe(1)
    expect(existsSync(migrationLockFile(home))).toBe(false)

    // Another live process holds the lock: wait for it (here: not at all), then say so; nothing is applied.
    const other = newHome()
    writeFileSync(migrationLockFile(other), String(process.pid))
    await expect(runMigrations([counted], { home: other, version: 'test' }, { lock: { waitMs: 0 } })).rejects.toThrow('another migration run is in progress')
    expect(runs).toBe(1)
    // Released while waiting: it goes ahead.
    let clock = 0
    const pause = async () => { clock += 200; if (clock >= 400) rmSync(migrationLockFile(other)) }
    expect((await runMigrations([counted], { home: other, version: 'test' }, { lock: { waitMs: 5_000, pause, now: () => clock } }))[0]!.status).toBe('applied')
    expect(runs).toBe(2)
    // A lock left by a process that is gone is taken over.
    const dead = newHome()
    writeFileSync(migrationLockFile(dead), '999999')
    expect((await runMigrations([counted], { home: dead, version: 'test' }, { lock: { waitMs: 0 } }))[0]!.status).toBe('applied')
    expect(existsSync(migrationLockFile(dead))).toBe(false)
  })
})
