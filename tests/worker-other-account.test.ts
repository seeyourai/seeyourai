// A worker on ANOTHER person's Tailscale account in the same tailnet (workers/worker-approvals.ts, docs/WORKERS.md).
// What the tests prove:
//   - trust is per machine: the owner approves one node id; another computer of that account, a tagged machine and a
//     machine shared in from another tailnet are still refused, on both sides;
//   - the primary holds a valid join (the invite unspent, a held right code not counted as wrong) until the owner approves;
//   - the worker joins such a primary only with the pin AND a yes at its terminal, and later accepts that one node only;
//   - revoking takes the approval back;
//   - the owner decides on exactly the machine shown: a second machine cannot take over a name's request, and an
//     approve or decline naming another node changes nothing;
//   - an approval is for one enrolment: a new invite (or withdrawing the open one) needs a fresh approval.
// No real Tailscale, daemon or home: a made-up tailnet and temp folders.

import { describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { createNodeIdentifier, nodeFromStatus, nodeFromWhois, otherAccountPeer, type Tailnet, type TailnetNode } from '../src/access/host-credential.ts'
import { createJobService } from '../src/workers/job-files.ts'
import {
  approvalFor, approvalsPath, approveWorker, declineRequest, loadApprovals, openRequests, REQUEST_TTL_MS, requestApproval, revokeApproval, sanitizeApprovals,
} from '../src/workers/worker-approvals.ts'
import { createWorkerVerifier } from '../src/workers/worker-auth.ts'
import { createInvite, loadWorkers, revokeWorker } from '../src/workers/worker-tokens.ts'
import { inviteWorker } from '../src/workers/worker-invite.ts'
import { ensureWorkerCert, newWorkerKeys, pinFingerprint, signWorkerRequest } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { mkdtemp } from './tmp'
import { joinPrimaryWithCode } from '../src/workers/worker-join.ts'
import { loadPrimary, pinPrimary } from '../src/workers/worker-primary.ts'

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
// The owner's account is u1; another person's is u2.
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'], login: 'owner@example.com' })
const LAPTOP = node({ nodeId: 'nl', userId: 'u2', name: 'demo-laptop', hostname: 'demo-laptop', ips: ['100.64.0.7'], login: 'member@example.com' })
const LAPTOP2 = node({ nodeId: 'nl2', userId: 'u2', name: 'demo-tablet', hostname: 'demo-tablet', ips: ['100.64.0.8'], login: 'member@example.com' })
const TAGGED = node({ nodeId: 'nt', userId: 'u9', tagged: true, name: 'demo-server', hostname: 'demo-server', ips: ['100.64.0.9'] })
const SHARED = node({ nodeId: 'ns', userId: 'u3', name: 'demo-shared', hostname: 'demo-shared', ips: ['100.64.0.10'], shared: true })
const OWN = node({ nodeId: 'no', name: 'demo-linux', hostname: 'demo-linux', ips: ['100.64.0.2'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({
  whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self, peers }),
})
const primaryNet = tailnet(PRIMARY, [LAPTOP, LAPTOP2, TAGGED, SHARED, OWN])

const temp = (tag: string) => mkdtemp(join(tmpdir(), `syai-other-account-${tag}-`))
async function primaryHome() {
  const home = await temp('primary')
  await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), enforce: true, pinHash: 'x' })
  return home
}
const NOW = 1_800_000_000_000

describe('what Tailscale says about another account', () => {
  test('login and sharing are read; a shared or tagged node is never another account\'s peer', () => {
    expect(nodeFromWhois({ Node: { StableID: 'nA', Name: 'demo-laptop.example.ts.net.', User: 9, Sharer: 4, Addresses: ['100.64.0.7/32'] }, UserProfile: { LoginName: 'member@example.com' } }))
      .toEqual({ nodeId: 'nA', userId: '9', tagged: false, name: 'demo-laptop', hostname: '', ips: ['100.64.0.7'], login: 'member@example.com', shared: true })
    expect(nodeFromStatus({ ID: 'nA', HostName: 'demo-laptop', UserID: 9, TailscaleIPs: ['100.64.0.7'], ShareeNode: true }, { 9: { LoginName: 'member@example.com' } }))
      .toMatchObject({ login: 'member@example.com', shared: true })
    const st = { self: PRIMARY, peers: [LAPTOP, TAGGED, SHARED, OWN, { ...LAPTOP2, shared: true as const }] }
    expect(otherAccountPeer(LAPTOP, st)).toBe(true)
    expect(otherAccountPeer(OWN, st)).toBe(false) // the owner's own: not "another account"
    expect(otherAccountPeer(TAGGED, st)).toBe(false)
    expect(otherAccountPeer(SHARED, st)).toBe(false)
    // whois says nothing of sharing, but the status entry does: refused.
    expect(otherAccountPeer(LAPTOP2, st)).toBe(false)
    // Not in the tailnet's peer list at all: refused.
    expect(otherAccountPeer(LAPTOP, { self: PRIMARY, peers: [] })).toBe(false)
    // This machine tagged: it has no owner to compare with.
    expect(otherAccountPeer(LAPTOP, { self: { ...PRIMARY, tagged: true }, peers: [LAPTOP] })).toBe(false)
  })

  test('an identifier answers another account only when asked to, and only for what its predicate approves', async () => {
    expect(await createNodeIdentifier(primaryNet)('100.64.0.7')).toBeNull()
    const approved = new Set(['nl'])
    const id = createNodeIdentifier(primaryNet, { otherAccounts: n => approved.has(n.nodeId) })
    expect(await id('100.64.0.7')).toMatchObject({ node: { nodeId: 'nl' }, otherAccount: true })
    expect(await id('100.64.0.8')).toBeNull() // the same account's other computer
    expect(await id('100.64.0.9')).toBeNull()
    expect(await id('100.64.0.10')).toBeNull()
    expect((await id('100.64.0.2'))?.otherAccount).toBeUndefined() // the owner's own, as before
    // Taken back: refused at once, even with the lookup cached.
    approved.clear()
    expect(await id('100.64.0.7')).toBeNull()
  })
})

describe('the worker pins a primary on another account', () => {
  const workerNet = tailnet(LAPTOP, [PRIMARY, TAGGED, SHARED, OWN])
  const u = (ip: string) => new URL(`https://${ip}:4303`)

  test('refused without approval, with a message that says what to do', async () => {
    const r = await pinPrimary(u('100.64.0.1'), { tailnet: workerNet })
    expect(r).toMatchObject({ answered: true, error: expect.stringContaining("another person's Tailscale account (owner@example.com)") })
  })
  test('at join: accepted, naming the account', async () => {
    expect(await pinPrimary(u('100.64.0.1'), { tailnet: workerNet }, { otherAccount: 'join' })).toEqual({ ip: '100.64.0.1', nodeId: 'np', otherAccount: { login: 'owner@example.com', name: 'demo-host' } })
  })
  test('after join: exactly the approved node id, and no other machine of that account', async () => {
    expect(await pinPrimary(u('100.64.0.1'), { tailnet: workerNet }, { otherAccount: { nodeId: 'np' } })).toMatchObject({ ip: '100.64.0.1', nodeId: 'np' })
    // Another computer of the primary's account (u1), at another address: not the machine agreed to.
    const net = tailnet(LAPTOP, [PRIMARY, { ...OWN }])
    expect(await pinPrimary(u('100.64.0.2'), { tailnet: net }, { otherAccount: { nodeId: 'np' } })).toMatchObject({ answered: true, error: expect.stringContaining('not the machine this computer agreed to work for') })
  })
  test('tagged and shared-in primaries stay refused, even at join', async () => {
    expect(await pinPrimary(u('100.64.0.9'), { tailnet: workerNet }, { otherAccount: 'join' })).toMatchObject({ answered: true, error: expect.stringContaining('not one of your own untagged computers') })
    expect(await pinPrimary(u('100.64.0.10'), { tailnet: workerNet }, { otherAccount: 'join' })).toMatchObject({ error: expect.stringContaining('not one of your own untagged computers') })
    expect(await pinPrimary(u('100.64.0.9'), { tailnet: workerNet }, { otherAccount: { nodeId: 'nt' } })).toMatchObject({ answered: true })
  })
})

describe('the approval store', () => {
  test('request, approve, revoke; per machine and per name; requests expire; unknown kinds never load', async () => {
    const dir = authDir(await primaryHome())
    const identity = { kind: 'tailscale-node' as const, nodeId: 'nl' }
    expect(await approveWorker(dir, 'demo-laptop', 'nl', NOW)).toMatchObject({ ok: false, error: expect.stringContaining('no computer is waiting') })
    expect(await requestApproval(dir, { name: 'demo-laptop', identity, machine: 'demo-laptop', login: 'member@example.com' }, NOW)).toEqual({ ok: true, isNew: true })
    // The same machine asking again is not a new request (the owner is told once).
    expect(await requestApproval(dir, { name: 'demo-laptop', identity, machine: 'demo-laptop', login: 'member@example.com' }, NOW + 5)).toEqual({ ok: true, isNew: false })
    expect(openRequests(await loadApprovals(dir), NOW)).toHaveLength(1)
    expect(openRequests(await loadApprovals(dir), NOW + REQUEST_TTL_MS)).toHaveLength(0)
    const a = await approveWorker(dir, 'Demo-Laptop', 'nl', NOW + 10)
    expect(a).toMatchObject({ ok: true, approval: { name: 'demo-laptop', identity, login: 'member@example.com' } })
    const f = await loadApprovals(dir)
    expect(f.pending).toEqual([])
    expect(approvalFor(f, identity, 'demo-laptop')).toBeTruthy()
    expect(approvalFor(f, identity, 'other-name')).toBeUndefined()
    expect(approvalFor(f, { kind: 'tailscale-node', nodeId: 'nl2' })).toBeUndefined()
    expect(await revokeApproval(dir, 'demo-laptop')).toBe(true)
    expect(await revokeApproval(dir, 'demo-laptop')).toBe(false)
    expect((await loadApprovals(dir)).approved).toEqual([])
    // A kind this release does not know is dropped, never read as another.
    expect(sanitizeApprovals({ approved: [{ name: 'demo-laptop', identity: { kind: 'worker-key', nodeId: 'nl' }, approvedAt: 1 }, { name: 'bad name', identity, approvedAt: 1 }] })).toEqual({ pending: [], approved: [] })
    expect((await readFile(approvalsPath(dir), 'utf8')).length).toBeGreaterThan(0)
  })
})

describe('the claim path on the primary, and the join on the worker', () => {
  async function setup() {
    const home = await primaryHome()
    const dir = authDir(home)
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const identify = createNodeIdentifier(primaryNet)
    const identifyOtherAccount = createNodeIdentifier(primaryNet, { otherAccounts: () => true })
    const logs: string[] = []
    const alerts: string[] = []
    const enrollFrom = async (peerIp: string, body: unknown, other = true) => {
      const req = new Request('https://100.64.0.1:4303/api/worker/enroll', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      return (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', signIn: true, peerIp }, {
        seeyouraiHome: home, jobs, identify, ...(other ? { identifyOtherAccount } : {}), now: () => NOW, log: l => { logs.push(l) }, ownerAlert: async m => { alerts.push(m); return true },
      }))!
    }
    const invite = async (name = 'demo-laptop') => {
      const inv = await createInvite(dir, name, NOW)
      if (!inv.ok) throw new Error(inv.error)
      return inv.code
    }
    return { home, dir, jobs, logs, alerts, enrollFrom, invite }
  }

  test('a valid code from another account waits (invite unspent); approved, it joins; another machine of the account, tagged and shared stay out', async () => {
    const { dir, logs, alerts, enrollFrom, invite } = await setup()
    const code = await invite()
    const key = newWorkerKeys().publicKey

    // Without the other-account identifier (an older wiring): refused as before, nothing kept.
    expect((await enrollFrom('100.64.0.7', { code, publicKey: key }, false)).status).toBe(403)
    expect((await loadApprovals(dir)).pending).toEqual([])

    // A wrong code from another account: counted as wrong, and no request is made (nobody can fill the owner's list without a code).
    expect((await enrollFrom('100.64.0.7', { code: 'ZZZ-ZZZZ', publicKey: key })).status).toBe(403)
    expect((await loadWorkers(dir)).invites[0]!.fails).toBe(1)
    expect((await loadApprovals(dir)).pending).toEqual([])

    // The right code: held, the owner told once, the code not spent and not counted.
    for (let k = 0; k < 2; k++) {
      const r = await enrollFrom('100.64.0.7', { code, publicKey: key })
      expect(r.status).toBe(403)
      expect(await r.json()).toMatchObject({ pending: true, error: expect.stringContaining('waiting for the owner to approve this computer on demo-host') })
    }
    expect((await loadWorkers(dir)).invites).toMatchObject([{ name: 'demo-laptop', fails: 1 }])
    expect((await loadWorkers(dir)).workers).toEqual([])
    expect(openRequests(await loadApprovals(dir), NOW)).toMatchObject([{ name: 'demo-laptop', identity: { kind: 'tailscale-node', nodeId: 'nl' }, machine: 'demo-laptop', login: 'member@example.com' }])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain("demo-laptop (signed in to member@example.com, another person's Tailscale account) wants to join as the worker 'demo-laptop': approve it on Computers")
    expect(logs.filter(l => l.includes('WORKER JOIN WAITING'))).toHaveLength(1)

    // Tagged and shared-in machines with a right code: refused outright, no request.
    for (const ip of ['100.64.0.9', '100.64.0.10']) expect((await enrollFrom(ip, { code, publicKey: key })).status).toBe(403)
    expect(openRequests(await loadApprovals(dir), NOW)).toHaveLength(1)

    // The owner approves: the next try joins, bound to that node.
    expect(await approveWorker(dir, 'demo-laptop', 'nl', NOW)).toMatchObject({ ok: true })
    const ok = await enrollFrom('100.64.0.7', { code, publicKey: key })
    expect(ok.status).toBe(200)
    expect((await loadWorkers(dir)).workers).toMatchObject([{ name: 'demo-laptop', nodeId: 'nl' }])
    expect(logs.some(l => l.includes("WORKER JOINED: 'demo-laptop'") && l.includes('approved by the owner'))).toBe(true)

    // Another computer of the same account, with a fresh invite: not approved by the laptop's approval; it waits too.
    const code2 = await invite('demo-tablet')
    const r2 = await enrollFrom('100.64.0.8', { code: code2, publicKey: newWorkerKeys().publicKey })
    expect(r2.status).toBe(403)
    expect(await r2.json()).toMatchObject({ pending: true })
    // Nor does the laptop's approval carry over to another worker name.
    const code3 = await invite('demo-laptop-2')
    expect(await (await enrollFrom('100.64.0.7', { code: code3, publicKey: newWorkerKeys().publicKey })).json()).toMatchObject({ pending: true })
  })

  test('every later call needs the approval: revoked, the machine is refused', async () => {
    const { dir, enrollFrom, invite } = await setup()
    const code = await invite()
    const keys = newWorkerKeys()
    await enrollFrom('100.64.0.7', { code, publicKey: keys.publicKey })
    await approveWorker(dir, 'demo-laptop', 'nl', NOW)
    const token = ((await (await enrollFrom('100.64.0.7', { code, publicKey: keys.publicKey })).json()) as { token: string }).token
    // As the daemon wires it: another account's machine passes only while approved.
    const identifyWorker = createNodeIdentifier(primaryNet, { otherAccounts: async n => (await loadApprovals(dir)).approved.some(a => a.identity.nodeId === n.nodeId) })
    const verify = createWorkerVerifier(dir, identifyWorker)
    const call = () => {
      const path = '/api/worker/next?wait=0'
      const req = new Request(`https://100.64.0.1:4303${path}`, { headers: { authorization: `Bearer ${token}`, ...signWorkerRequest(keys.privateKey, 'GET', path, '', Date.now()) } })
      return verify(req, '100.64.0.7')
    }
    expect(await call()).toMatchObject({ name: 'demo-laptop' })
    // The approval alone taken back (the token still there): refused.
    await revokeApproval(dir, 'demo-laptop')
    expect(await call()).toMatchObject({ refused: 'unverified' })
    // An identifier that does not answer for other accounts (mail, listed hosts): refused as well.
    expect(await createWorkerVerifier(dir, createNodeIdentifier(primaryNet))(new Request('https://100.64.0.1:4303/api/worker/next', { headers: { authorization: `Bearer ${token}` } }), '100.64.0.7')).toMatchObject({ refused: 'unverified' })
    await revokeWorker(dir, 'demo-laptop')
    expect(await call()).toBeNull()
  })

  test('the worker joins only with the pin and a yes at its terminal, waits for the owner, and keeps the primary as another account\'s', async () => {
    const { home, dir, enrollFrom, invite } = await setup()
    const { cert, pin } = await ensureWorkerCert(dir)
    const peek = async () => ({ cert, pin })
    const workerNet = tailnet(LAPTOP, [PRIMARY])
    let sent = 0
    const net = async (_url: string, init?: RequestInit) => {
      sent++
      return enrollFrom('100.64.0.7', JSON.parse(String(init?.body ?? 'null')))
    }
    const code = await invite()
    const deps = (h: string, extra: object = {}) => ({ home: h, tailnet: workerNet, fetch: net, peek, now: () => NOW, ...extra })

    // No way to ask (the setup page): refused, nothing sent.
    expect(await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async () => true }, deps(await temp('w1')))).toMatchObject({ ok: false, error: expect.stringContaining('join it at this computer\'s own terminal') })
    // Nobody at the terminal: refused, nothing sent.
    expect(await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async () => true }, deps(await temp('w2'), { confirmOtherAccount: async () => null }))).toMatchObject({ ok: false, error: expect.stringContaining('no terminal here to ask you') })
    // A no: refused, nothing sent.
    expect(await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async () => true }, deps(await temp('w3'), { confirmOtherAccount: async () => false }))).toMatchObject({ ok: false })
    // A fingerprint that does not match: the question is never even asked.
    let asked = 0
    expect(await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async () => false }, deps(await temp('w4'), { confirmOtherAccount: async () => { asked++; return true } }))).toMatchObject({ ok: false })
    expect([asked, sent]).toEqual([0, 0])

    // Yes, after the fingerprint matched: it waits, the owner approves while it waits, and it joins.
    const said: string[] = []
    const question: unknown[] = []
    const wh = await temp('w5')
    const r = await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async fp => fp === pinFingerprint(pin) }, deps(wh, {
      localUser: 'member',
      confirmOtherAccount: async (p: unknown) => { question.push(p); return true },
      say: (l: string) => { said.push(l) },
      pause: async () => { await approveWorker(dir, 'demo-laptop', 'nl', NOW) },
    }))
    expect(r).toMatchObject({ ok: true, name: 'demo-laptop' })
    expect(question).toEqual([{ primary: 'demo-host', login: 'owner@example.com', localUser: 'member' }])
    expect(said.join('')).toContain('waiting for the owner to approve this computer on demo-host')
    expect(await loadPrimary(wh)).toMatchObject({ primaryNodeId: 'np', otherAccount: { login: 'owner@example.com' } })
    expect(home).toBeTruthy()
  })

  test('the owner never approves: the join gives up in time and keeps nothing', async () => {
    const { dir, enrollFrom, invite } = await setup()
    const { cert, pin } = await ensureWorkerCert(dir)
    const code = await invite()
    let t = NOW
    const wh = await temp('w6')
    const r = await joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm: async () => true }, {
      home: wh, tailnet: tailnet(LAPTOP, [PRIMARY]), peek: async () => ({ cert, pin }), now: () => t,
      fetch: async (_u, init) => enrollFrom('100.64.0.7', JSON.parse(String(init?.body ?? 'null'))),
      confirmOtherAccount: async () => true, approvalWaitMs: 60_000, pause: async ms => { t += ms },
    })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('did not approve this computer in time') })
    expect(await loadPrimary(wh)).toBeNull()
    // The invite is still there for when they do.
    expect((await loadWorkers(dir)).invites).toHaveLength(1)
  })

  test('CLI: no terminal refuses with a clear message; approve and list on the primary', async () => {
    const { home, dir, enrollFrom, invite } = await setup()
    const { cert, pin } = await ensureWorkerCert(dir)
    const code = await invite()
    const out: string[] = []
    const c = await runWorkerCli(['join', '100.64.0.1', code, '--fingerprint', pinFingerprint(pin)], {
      home: await temp('cli'), tailnet: tailnet(LAPTOP, [PRIMARY]), peek: async () => ({ cert, pin }), now: () => NOW, write: x => { out.push(x) },
      fetch: async (_u, init) => enrollFrom('100.64.0.7', JSON.parse(String(init?.body ?? 'null'))),
    })
    expect(c).toBe(1)
    expect(out.join('')).toContain("another person's Tailscale account, and there is no terminal here to ask you")

    // A request made, the primary's list shows it; approve needs the owner.
    await enrollFrom('100.64.0.7', { code, publicKey: newWorkerKeys().publicKey })
    const p: string[] = []
    expect(await runWorkerCli(['list'], { home, tailnet: primaryNet, now: () => NOW, write: x => { p.push(x) } })).toBe(0)
    expect(p.join('')).toContain("demo-laptop  demo-laptop (signed in to member@example.com, another person's Tailscale account)  · approve: seeyourai worker approve demo-laptop")
    const refused: string[] = []
    expect(await runWorkerCli(['approve', 'demo-laptop'], { home, tailnet: primaryNet, now: () => NOW, write: x => { refused.push(x) }, ownerCheck: async () => 'sign in first' })).toBe(1)
    expect((await loadApprovals(dir)).approved).toEqual([])
    const ok: string[] = []
    expect(await runWorkerCli(['approve', 'demo-laptop'], { home, tailnet: primaryNet, now: () => NOW, write: x => { ok.push(x) }, ownerCheck: async () => null })).toBe(0)
    expect(ok.join('')).toContain('Only this machine')
    expect((await loadApprovals(dir)).approved).toHaveLength(1)
    // Revoke takes it back (and the invite).
    expect(await runWorkerCli(['revoke', 'demo-laptop'], { home, tailnet: primaryNet, now: () => NOW, write: () => {} })).toBe(0)
    expect((await loadApprovals(dir)).approved).toEqual([])
  })
})

describe('the owner decides on exactly the machine shown, for one enrolment', () => {
  const A = { kind: 'tailscale-node' as const, nodeId: 'nl' }
  const B = { kind: 'tailscale-node' as const, nodeId: 'nl2' }
  const ask = (dir: string, identity: typeof A, now = NOW) => requestApproval(dir, { name: 'demo-laptop', identity, machine: identity === A ? 'demo-laptop' : 'demo-tablet', login: 'member@example.com' }, now)

  test('store: a second machine cannot take over a name; approve and decline need the node id shown', async () => {
    const dir = authDir(await primaryHome())
    expect(await ask(dir, A)).toEqual({ ok: true, isNew: true })
    // Another machine with the same name (a leaked code): refused, and the open request is still A's.
    expect(await ask(dir, B, NOW + 1)).toMatchObject({ ok: false, error: expect.stringContaining('another computer already asked') })
    expect(openRequests(await loadApprovals(dir), NOW + 1).map(r => r.identity.nodeId)).toEqual(['nl'])
    // Approve or decline naming another machine, or none: nothing changes.
    expect(await approveWorker(dir, 'demo-laptop', 'nl2', NOW + 2)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('not the one you were shown') })
    expect(await approveWorker(dir, 'demo-laptop', '', NOW + 2)).toMatchObject({ ok: false, status: 400 })
    expect(await declineRequest(dir, 'demo-laptop', 'nl2', NOW + 2)).toMatchObject({ ok: false, status: 409 })
    expect(await loadApprovals(dir)).toMatchObject({ approved: [], pending: [{ identity: A }] })
    // Approved for A: B is still refused (A has not joined yet), and approving under B's id has nothing to act on.
    expect(await approveWorker(dir, 'demo-laptop', 'nl', NOW + 3)).toMatchObject({ ok: true, approval: { identity: A } })
    expect(await ask(dir, B, NOW + 4)).toMatchObject({ ok: false })
    expect((await loadApprovals(dir)).pending).toEqual([])
    // Once A's request expired unapproved, another machine may ask (the owner sees that one).
    const dir2 = authDir(await primaryHome())
    await ask(dir2, A)
    expect(await ask(dir2, B, NOW + REQUEST_TTL_MS)).toEqual({ ok: true, isNew: true })
    // Decline with the right id removes just that request.
    expect(await declineRequest(dir2, 'demo-laptop', 'nl2', NOW + REQUEST_TTL_MS)).toMatchObject({ ok: true })
    expect(openRequests(await loadApprovals(dir2), NOW + REQUEST_TTL_MS)).toEqual([])
  })

  async function rig() {
    const home = await primaryHome()
    const dir = authDir(home)
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const { pin } = await ensureWorkerCert(dir)
    const logs: string[] = []
    const opts = {
      seeyouraiHome: home, jobs, identify: createNodeIdentifier(primaryNet), identifyOtherAccount: createNodeIdentifier(primaryNet, { otherAccounts: () => true }),
      now: () => NOW, log: (l: string) => { logs.push(l) }, ownerAlert: async () => true,
      workerEndpoint: async () => ({ url: 'https://100.64.0.1:4303', pin }),
    }
    const enroll = async (peerIp: string, code: string, publicKey = newWorkerKeys().publicKey) => {
      const req = new Request('https://100.64.0.1:4303/api/worker/enroll', { method: 'POST', body: JSON.stringify({ code, publicKey }), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', signIn: true, peerIp }, opts))!
      return { status: res.status, body: await res.json() as Record<string, unknown> }
    }
    const owner = { access: 'full' as const, via: 'session' as const, signIn: true, scope: 'owner' as const, peerIp: '100.64.0.2' }
    const call = async (path: string, b?: object) => {
      const req = new Request(`http://100.64.0.1:4300${path}`, b === undefined ? {} : { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner, opts))!
      return { status: res.status, body: await res.json() as Record<string, unknown> }
    }
    const invite = async () => {
      const r = await inviteWorker({ authDirPath: dir, name: 'demo-laptop', endpoint: async () => ({ url: 'https://100.64.0.1:4303', pin }), now: NOW })
      if (!r.ok) throw new Error(r.error)
      return r.code
    }
    return { dir, logs, enroll, call, invite }
  }

  test('a second machine with the same code is refused; the dashboard approves only the node it showed', async () => {
    const { dir, logs, enroll, call, invite } = await rig()
    const code = await invite()
    expect((await enroll('100.64.0.7', code)).body).toMatchObject({ pending: true })
    // The tablet (same account, the leaked code): refused, not pending, the laptop's request kept, the code unspent and not counted.
    const b = await enroll('100.64.0.8', code)
    expect(b.status).toBe(403)
    expect(b.body.pending).toBeUndefined()
    expect(b.body.error).toContain('another computer already asked')
    expect(logs.some(l => l.includes('WORKER JOIN REFUSED') && l.includes('demo-tablet'))).toBe(true)
    expect(openRequests(await loadApprovals(dir), NOW).map(r => r.identity.nodeId)).toEqual(['nl'])
    expect((await loadWorkers(dir)).invites).toMatchObject([{ name: 'demo-laptop' }])
    expect((await loadWorkers(dir)).invites[0]!.fails ?? 0).toBe(0)
    // The list the owner sees carries the node id.
    expect((await call('/api/workers')).body.requests).toMatchObject([{ name: 'demo-laptop', nodeId: 'nl', machine: 'demo-laptop' }])
    // Approve without the node id, or with another one: refused, nothing approved.
    expect((await call('/api/workers/demo-laptop/approve', {})).status).toBe(400)
    expect((await call('/api/workers/demo-laptop/approve', { nodeId: 'nl2' })).status).toBe(409)
    expect((await call('/api/workers/demo-laptop/decline', { nodeId: 'nl2' })).status).toBe(409)
    expect((await loadApprovals(dir)).approved).toEqual([])
    // The one shown: approved; the laptop joins, the tablet still cannot.
    expect((await call('/api/workers/demo-laptop/approve', { nodeId: 'nl' })).status).toBe(200)
    expect((await enroll('100.64.0.8', code)).status).toBe(403)
    expect((await enroll('100.64.0.7', code)).status).toBe(200)
    expect((await loadWorkers(dir)).workers).toMatchObject([{ name: 'demo-laptop', nodeId: 'nl' }])
  })

  test('decline on the dashboard: the request and the invite go', async () => {
    const { dir, enroll, call, invite } = await rig()
    const code = await invite()
    await enroll('100.64.0.7', code)
    expect((await call('/api/workers/demo-laptop/decline', {})).status).toBe(400)
    expect((await call('/api/workers/demo-laptop/decline', { nodeId: 'nl' })).status).toBe(200)
    expect((await loadApprovals(dir)).pending).toEqual([])
    expect((await loadWorkers(dir)).invites).toEqual([])
    expect((await enroll('100.64.0.7', code)).status).toBe(403)
  })

  test('an approval outlives neither its invite nor the worker: a new join needs a fresh approval', async () => {
    const { dir, enroll, call, invite } = await rig()
    // Approved, not joined yet; the owner makes a new invite for the name: the approval is gone, the new code waits again.
    await enroll('100.64.0.7', await invite())
    expect((await call('/api/workers/demo-laptop/approve', { nodeId: 'nl' })).status).toBe(200)
    const code2 = await invite()
    expect(await loadApprovals(dir)).toEqual({ pending: [], approved: [] })
    expect((await enroll('100.64.0.7', code2)).body).toMatchObject({ pending: true })
    // Withdrawing the invite takes an approval given under it.
    expect((await call('/api/workers/demo-laptop/approve', { nodeId: 'nl' })).status).toBe(200)
    expect((await call('/api/workers/demo-laptop/cancel-invite', {})).status).toBe(200)
    expect((await loadApprovals(dir)).approved).toEqual([])
    // Joined, then revoked, then invited again: the same machine waits for a fresh approval.
    const code3 = await invite()
    await enroll('100.64.0.7', code3)
    expect((await call('/api/workers/demo-laptop/approve', { nodeId: 'nl' })).status).toBe(200)
    expect((await enroll('100.64.0.7', code3)).status).toBe(200)
    expect((await call('/api/workers/demo-laptop/revoke', {})).status).toBe(200)
    const code4 = await invite()
    expect((await enroll('100.64.0.7', code4)).body).toMatchObject({ pending: true })
    expect((await loadWorkers(dir)).workers).toEqual([])
  })

  test('CLI approve: if another machine is waiting by the time the owner says yes, nothing is approved', async () => {
    const home = await primaryHome()
    const dir = authDir(home)
    await ask(dir, A)
    const out: string[] = []
    const c = await runWorkerCli(['approve', 'demo-laptop'], {
      home, tailnet: primaryNet, now: () => NOW, write: x => { out.push(x) },
      // While the owner is asked, A's request goes and B's comes in.
      ownerCheck: async () => { await declineRequest(dir, 'demo-laptop', 'nl', NOW); await ask(dir, B); return null },
    })
    expect(c).toBe(1)
    expect(out.join('')).toContain('not the one you were shown')
    expect((await loadApprovals(dir)).approved).toEqual([])
  })
})
