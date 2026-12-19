// A worker on ANOTHER person's Tailscale account (lib/jobs/worker-approvals.ts, docs/WORKERS.md):
//   - automatic placement never picks it, even when it is the only idle computer (falls back to this computer, or refuses);
//   - named outright (--on) it works, and the agent's brain is NOT sent unless the owner says so (--with-brain);
//   - the answer says what was sent. Invented names, temp folders, no real Tailscale.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { buildAgentPackage } from '../src/lib/jobs/agent-package.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { pickPlacement, type PlacementCandidate } from '../src/lib/jobs/placement.ts'
import { approveWorker, isOtherAccountWorker, loadApprovals, requestApproval } from '../src/lib/jobs/worker-approvals.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes, placementCandidates } from '../src/commands/job-routes.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const NOW = 1_800_000_000_000

const cand = (computer: string, over: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, available: true, harnesses: ['claude'], busy: 0, slots: 1, ...over })

describe('automatic placement skips another person\'s account', () => {
  test('even the only idle computer: it falls back to this computer', () => {
    const p = pickPlacement({}, [cand(LOCAL_WORKER, { local: true }), cand('demo-laptop', { otherAccount: true })])
    expect(p).toMatchObject({ ok: true, computer: LOCAL_WORKER })
  })
  test('with this computer closed, it is refused, not placed there', () => {
    const p = pickPlacement({}, [cand(LOCAL_WORKER, { local: true, available: false, unavailable: 'has jobs turned off' }), cand('demo-laptop', { otherAccount: true })])
    expect(p.ok).toBe(false)
  })
  test('the owner\'s own worker still wins when both are idle', () => {
    const p = pickPlacement({}, [cand('demo-laptop', { otherAccount: true }), cand('demo-linux')])
    expect(p).toMatchObject({ ok: true, computer: 'demo-linux' })
  })
})

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-other-brain-'))
  temps.push(home)
  const dir = authDir(home)
  for (const [name, nodeId] of [['demo-laptop', 'nl'], ['demo-linux', 'nx']] as const) {
    const inv = await createInvite(dir, name)
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
  }
  // Only demo-laptop is on another person's account: the owner approved that one machine.
  await requestApproval(dir, { name: 'demo-laptop', identity: { kind: 'tailscale-node', nodeId: 'nl' }, machine: 'demo-laptop', login: 'member@example.com' }, Date.now())
  const ok = await approveWorker(dir, 'demo-laptop', 'nl', Date.now())
  if (!ok.ok) throw new Error(ok.error)
  const agentDir = join(home, 'helperbot')
  await mkdir(join(agentDir, 'memory'), { recursive: true })
  await writeFile(join(agentDir, 'CLAUDE.md'), '# helperbot\nI help with the demo garden.\n')
  await writeFile(join(agentDir, 'memory', 'MEMORY.md'), '- [plan](tomato-plan.md)\n')
  await writeFile(join(agentDir, 'memory', 'tomato-plan.md'), '---\nname: tomato plan\ndescription: plan\npackage: always\n---\nPlant in May.\n')
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${agentDir}\nBOT_CMD=true\n`)
  const jobs = createJobService({ home, authDirPath: dir, now: () => NOW, botDir: async b => (b === 'helperbot' ? agentDir : null) })
  const built: Array<{ memory: readonly string[]; withoutBrain: boolean; hasState: boolean; paths: string[] }> = []
  const spy: typeof buildAgentPackage = async (agent, card, memory, o) => {
    const r = await buildAgentPackage(agent, card, memory, o)
    built.push({ memory, withoutBrain: o.withoutBrain === true, hasState: !!o.state, paths: r.manifest.files.map(f => f.path) })
    return r
  }
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW, log: () => {}, buildPackage: spy, localJobs: { status: async () => ({ enabled: false, running: [], max: 1 }) } as never }
  const post = async (body: object, ctx: object = { access: 'full', via: 'session', signIn: true }) => {
    const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const res = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: res.status, body: (await res.json()) as Record<string, any> }
  }
  return { home, dir, built, post, opts }
}

describe('what is marked, and what is sent', () => {
  test('the approval is the durable mark: only the approved worker is another account', async () => {
    const t = await rig()
    const f = await loadApprovals(t.dir)
    expect(isOtherAccountWorker(f, 'demo-laptop')).toBe(true)
    expect(isOtherAccountWorker(f, 'demo-linux')).toBe(false)
    const c = await placementCandidates(t.opts as never)
    expect(c.find(x => x.computer === 'demo-laptop')?.otherAccount).toBe(true)
    expect(c.find(x => x.computer === 'demo-linux')?.otherAccount).toBeUndefined()
  })

  test('named with on, it works and no brain goes by default; the answer says so', async () => {
    const t = await rig()
    const r = await post(t, { on: 'demo-laptop', prompt: 'hello', bot: 'helperbot', state: 'we are planting' })
    expect(r.status).toBe(201)
    expect(r.body.brainNote).toContain('NOT sent')
    expect(t.built).toHaveLength(1)
    expect(t.built[0]!.withoutBrain).toBe(true)
    expect(t.built[0]!.paths.some(p => p.startsWith('memory/'))).toBe(false)
    expect(t.built[0]!.paths).not.toContain('state.md')
  })

  test('withBrain sends it, and the answer says so', async () => {
    const t = await rig()
    const r = await post(t, { on: 'demo-laptop', prompt: 'hello', bot: 'helperbot', state: 'we are planting', withBrain: true })
    expect(r.status).toBe(201)
    expect(r.body.brainNote).toContain('WAS sent')
    expect(t.built[0]!.withoutBrain).toBe(false)
    expect(t.built[0]!.paths).toContain('memory/tomato-plan.md')
    expect(t.built[0]!.paths).toContain('state.md')
  })

  test('the owner\'s own worker is not touched by any of this', async () => {
    const t = await rig()
    const r = await post(t, { on: 'demo-linux', prompt: 'hello', bot: 'helperbot' })
    expect(r.status).toBe(201)
    expect(r.body.brainNote).toBeUndefined()
    expect(t.built[0]!.withoutBrain).toBe(false)
    expect(t.built[0]!.paths).toContain('memory/tomato-plan.md')
  })

  test('a call that is not the owner\'s own session cannot put a job there, even by naming it', async () => {
    const t = await rig()
    const r = await post(t, { on: 'demo-laptop', prompt: 'hello', bot: 'helperbot' }, { access: 'full', via: 'agent' })
    expect(r.status).toBe(403)
    expect(String(r.body.error)).toContain('only the owner')
    expect(t.built).toHaveLength(0)
  })

  test('without the brain, a clone\'s recent chat stays home too', async () => {
    const t = await rig()
    const agent = { id: 'helperbot', name: 'helperbot', dir: join(t.home, 'helperbot') }
    const r = await buildAgentPackage(agent, undefined, [], { jobId: 'j-test', now: NOW, context: 'owner: plant the tomatoes', withoutBrain: true })
    expect(r.manifest.files.some(f => f.path.startsWith('context/recent-chat'))).toBe(false)
  })
})

const post = (t: Awaited<ReturnType<typeof rig>>, body: object, ctx?: object) => t.post(body, ctx)
