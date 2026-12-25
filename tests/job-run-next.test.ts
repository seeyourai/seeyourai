// Run next: a waiting job moves to the front of its computer's line (job-files.ts runNext, job-lines.ts byLine). The failures
// to rule out: an agent gets ahead of another agent, a job is both moved and taken, and a list that shows another order than
// the one jobs are handed out in. The real job service in temp homes, invented agents and computers, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { jobsByAgent, jobWhereLine } from '../src/ui/agent-jobs.ts'
import { waitingWords } from '../src/ui/jobs-page.ts'
import { jobMenuItems } from '../src/ui/row-menu.ts'
import { addCloudRoutine, type CloudFetch } from '../src/workers/cloud/accounts.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { behindOf, byLine, byMove, inNewLine, isFirstInLine } from '../src/workers/job-lines.ts'
import { jobsOverview } from '../src/workers/job-overview.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { aheadOf, statusLine } from '../src/workers/job-words.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { ADDRESS, TOKEN } from './cloud-kit.ts'
import { mkdtemp } from './tmp.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const program = { access: 'full', via: 'loopback', signIn: true } as const
const signInOff = { access: 'full', via: 'perimeter', signIn: false, atComputer: true } as const
const feats = { package: true, packageV2: true, tools: true }

async function world() {
  const home = await mkdtemp(join(tmpdir(), 'syai-runnext-'))
  const aDir = authDir(home)
  for (const name of ['demo-a', 'demo-b']) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
  }
  const clock = { t: Date.now() }
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, now: () => clock.t, log: () => {} })
  const opts = { seeyouraiHome: home, jobs, now: () => clock.t, identify: async () => null, fromJob: async () => false, fromInstance: async () => false, log: () => {} } as unknown as JobRouteOpts
  /** A waiting job; `by` is the agent that started it. */
  const add = async (by = 'helperbot', worker = 'demo-a', more: object = {}): Promise<Job> => {
    clock.t += 1000
    const made = await jobs.create({ worker, prompt: 'do it', askedBy: by, startedBy: by, ...more } as never)
    if (!made.ok) throw new Error(made.error)
    return made.job
  }
  /** Writes into a record what only a run would leave there. */
  const patch = async (id: string, fields: Partial<Job>) => { await writeFile(join(home, 'jobs', `${id}.json`), JSON.stringify({ ...(await jobs.get(id))!, ...fields })) }
  const call = async (ctx: object, path: string, body?: object) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const next = (id: string, ctx: object = owner, body: object = {}) => call(ctx, `/api/jobs/${id}/run-next`, body)
  /** The order claimNext really hands them out in; each is ended as it is taken. */
  const handedOut = async (worker = 'demo-a') => {
    const out: string[] = []
    for (;;) {
      const g = await jobs.claimNext(worker, 0, 1, feats)
      if (!g) return out
      out.push(g.job.id)
      await jobs.finish(g.job.id, worker, g.jobKey, { status: 'done', result: 'ok', exitCode: 0 })
    }
  }
  const waiting = async () => (await jobs.list()).filter(j => j.status === 'queued')
  return { home, clock, jobs, add, patch, call, next, handedOut, waiting }
}

describe('the owner', () => {
  test('moves the last of three first; the log and the record say who', async () => {
    const t = await world()
    const [a, b, c] = [await t.add(), await t.add(), await t.add()]
    const r = await t.next(c.id)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ place: 1, of: 3, moved: true, job: { movedUp: { by: 'the owner' }, firstInLine: true } })
    expect(r.body.waits).toContain('demo-a')
    const log = await t.jobs.events(c.id, 0)
    expect(log!.events).toContainEqual({ type: 'note', text: 'Moved to run next by the owner.' })
    expect(await t.handedOut()).toEqual([c.id, a.id, b.id])
  })
  test('asked for two, the newest ask is first', async () => {
    const t = await world()
    const [a, b, c] = [await t.add(), await t.add(), await t.add()]
    await t.next(b.id)
    await t.next(c.id)
    expect(await t.handedOut()).toEqual([c.id, b.id, a.id])
  })
  test('one computer\'s line says nothing of another\'s, and a running job stays', async () => {
    const t = await world()
    const running = await t.add()
    expect((await t.jobs.claimNext('demo-a', 0, 1, feats))!.job.id).toBe(running.id)
    const [a, b, other] = [await t.add(), await t.add(), await t.add('helperbot', 'demo-b')]
    expect((await t.next(b.id)).body).toMatchObject({ place: 1, of: 2 })
    expect((await t.jobs.get(running.id))!.status).toBe('claimed')
    expect((await t.jobs.get(a.id))!.lineAt).toBeUndefined()
    expect((await t.jobs.get(other.id))!.lineAt).toBeUndefined()
  })
  test('a job held back by its plan is accepted, says so, and is not handed out', async () => {
    const t = await world()
    const [a, b] = [await t.add(), await t.add()]
    await t.patch(b.id, { interrupted: { at: t.clock.t, limit: { worker: 'demo-a', at: t.clock.t, times: 1, most: t.clock.t + 3_600_000, holds: [{ worker: 'demo-a' }] } } as never })
    const r = await t.next(b.id)
    expect(r.status).toBe(200)
    expect(r.body.waits).toContain('plan')
    expect(await t.handedOut()).toEqual([a.id])
  })
})

describe('an agent', () => {
  test('reorders only its own: the others keep their places', async () => {
    const t = await world()
    const x = await t.add('otherbot')
    const a = await t.add()
    const y = await t.add('otherbot')
    const b = await t.add()
    const z = await t.add('otherbot')
    const c = await t.add()
    const r = await t.next(c.id, program, { bot: 'helperbot' })
    expect(r.body).toMatchObject({ place: 2, of: 6, job: { movedUp: { by: 'helperbot' } } })
    expect(await t.handedOut()).toEqual([x.id, c.id, y.id, a.id, z.id, b.id])
  })
  test('nothing moves for its first one', async () => {
    const t = await world()
    const x = await t.add('otherbot')
    const a = await t.add()
    expect((await t.next(a.id, program, { bot: 'helperbot' })).body).toMatchObject({ moved: false, place: 2 })
    expect((await t.jobs.get(a.id))!.movedUp).toBeUndefined()
    expect(await t.handedOut()).toEqual([x.id, a.id])
  })
  test('a job of its own that the plan holds keeps its place, so nobody else waits longer', async () => {
    const t = await world()
    const held = await t.add()
    const x = await t.add('otherbot')
    const a = await t.add()
    await t.patch(held.id, { interrupted: { at: t.clock.t, limit: { worker: 'demo-a', at: t.clock.t, times: 1, most: t.clock.t + 3_600_000, holds: [{ worker: 'demo-a' }] } } as never })
    expect((await t.next(a.id, program, { bot: 'helperbot' })).body.moved).toBe(false)
    expect(await t.handedOut()).toEqual([x.id, a.id])
  })
  test('a place whose job could not be taken now is not given away: a lost run, and another repo on a cloud account', async () => {
    const t = await world()
    const lost = await t.add()
    const x = await t.add('otherbot')
    const a = await t.add()
    await t.patch(lost.id, { interrupted: { at: t.clock.t, lost: { worker: 'demo-a', at: t.clock.t } } as never })
    expect((await t.next(a.id, program, { bot: 'helperbot' })).body).toMatchObject({ moved: false })
    expect((await t.jobs.get(x.id))!.lineAt).toBeUndefined()
    const cloud = await world()
    const github: CloudFetch = async url => Response.json(url.includes('/branches/') ? { protected: true } : { private: true, default_branch: 'main' })
    expect(await addCloudRoutine(authDir(cloud.home), { account: 'main', repo: 'https://github.com/example/shop', address: ADDRESS, token: TOKEN, mainNotProtected: true }, { githubToken: null, fetch: github, now: 1 })).toMatchObject({ ok: true })
    const on = async (by: string, repo: string) => {
      const j = await cloud.add(by)
      await cloud.patch(j.id, { worker: 'cloud.main', repo: `https://github.com/example/${repo}` })
      return j
    }
    const [off, , shop, , again] = [await on('helperbot', 'closed'), await on('otherbot', 'shop'), await on('helperbot', 'shop'), await on('otherbot', 'shop'), await on('helperbot', 'shop')]
    expect((await cloud.next(shop!.id, program, { bot: 'helperbot' })).body).toMatchObject({ moved: false })
    expect((await cloud.next(again!.id, program, { bot: 'helperbot' })).body).toMatchObject({ moved: true, place: 3 })
    expect((await cloud.jobs.get(off!.id))!.lineAt).toBeUndefined()
  })
  test('three of the same millisecond: another agent\'s one between them keeps its place', async () => {
    const t = await world()
    const made = [await t.add(), await t.add(), await t.add(), await t.add('otherbot')]
    const ids = made.map(j => j.id).sort()
    // Whoever's id comes where: the second in line is the other agent's.
    for (const [i, id] of ids.entries()) await t.patch(id, { createdAt: made[0]!.createdAt, startedBy: i === 1 ? 'otherbot' : 'helperbot' })
    expect((await t.next(ids[3]!, program, { bot: 'helperbot' })).body).toMatchObject({ place: 1, of: 4 })
    expect(await t.handedOut()).toEqual([ids[3]!, ids[1]!, ids[0]!, ids[2]!])
  })
  test('what the owner moved keeps its place, and a job that made room says nothing of a move', async () => {
    const t = await world()
    const [a, b, c, d] = [await t.add(), await t.add(), await t.add(), await t.add()]
    await t.next(c.id)
    await t.next(b.id, program, { bot: 'helperbot' })
    await t.next(d.id, program, { bot: 'helperbot' })
    expect((await t.jobs.get(b.id))!.movedUp).toBeUndefined()
    expect((await t.jobs.get(c.id))!.movedUp).toMatchObject({ by: 'the owner' })
    expect(await t.handedOut()).toEqual([c.id, d.id, b.id, a.id])
  })
  test('the order in one line does not count for a place on another computer; the owner\'s does', async () => {
    const t = await world()
    const pinned = await t.add()
    const x = await t.add('otherbot')
    const a = await t.add()
    await t.next(a.id, program, { bot: 'helperbot' })
    expect((await t.waiting()).sort(byMove).map(j => j.id)).toEqual([pinned.id, x.id, a.id])
    // It joins another line at the time it was asked for.
    expect(inNewLine((await t.jobs.get(a.id))!)).toMatchObject({ createdAt: a.createdAt })
    expect(inNewLine((await t.jobs.get(a.id))!)).not.toHaveProperty('lineAt')
    await t.next(a.id)
    expect((await t.waiting()).sort(byMove).map(j => j.id)).toEqual([a.id, pinned.id, x.id])
    expect(inNewLine((await t.jobs.get(a.id))!)).toHaveProperty('lineAt')
  })
  test('is refused on another\'s job, on the owner\'s, and when it leaves its name out', async () => {
    const t = await world()
    const theirs = await t.add('otherbot')
    const owners = await t.add('helperbot', 'demo-a', { startedBy: undefined, startedByOwner: true })
    for (const [id, body] of [[theirs.id, { bot: 'helperbot' }], [owners.id, { bot: 'helperbot' }], [theirs.id, {}]] as const) {
      expect((await t.next(id, program, body)).status).toBe(403)
    }
    expect((await t.jobs.get(theirs.id))!.lineAt).toBeUndefined()
  })
  test('with sign-in off, naming an agent gives that agent\'s reach, not the dashboard\'s', async () => {
    const t = await world()
    const theirs = await t.add('otherbot')
    expect((await t.next(theirs.id, signInOff, { bot: 'helperbot' })).status).toBe(403)
    expect((await t.next(theirs.id, signInOff, { bot: 'otherbot' })).status).toBe(200)
    expect((await t.next(theirs.id, signInOff)).body.job.movedUp.by).toBe('the network (sign-in is off)')
  })
})

describe('refused with a reason', () => {
  test('running, ended, a clone, a live instance, no such job', async () => {
    const t = await world()
    const running = await t.add()
    await t.jobs.claimNext('demo-a', 0, 1, feats)
    const ended = await t.add()
    await t.jobs.cancel(ended.id)
    const clone = await t.add()
    await t.patch(clone.id, { clone: { id: 'c-1' } as never })
    const live = await t.add()
    await t.patch(live.id, { instance: 'i-1' })
    for (const [id, status, words] of [[running.id, 409, 'is claimed'], [ended.id, 409, 'is cancelled'], [clone.id, 409, 'is a clone'], [live.id, 409, 'is a live instance'], ['j-0000000000', 404, 'no such job']] as const) {
      const r = await t.next(id)
      expect([r.status, r.body.error]).toEqual([status, expect.stringContaining(words)])
    }
  })
  test('GET is not it', async () => {
    const t = await world()
    const a = await t.add()
    expect((await t.call(owner, `/api/jobs/${a.id}/run-next`)).status).toBe(405)
  })
})

describe('one order everywhere', () => {
  test('a reviewer still goes first', async () => {
    const t = await world()
    const [a, b, h] = [await t.add(), await t.add(), await t.add()]
    await t.patch(h.id, { helper: { kind: 'review' } as never, parent: a.id })
    await t.next(b.id)
    const all = await t.waiting()
    expect([...all].sort(byLine).map(j => j.id)).toEqual([h.id, b.id, a.id])
    expect(isFirstInLine(all.find(j => j.id === b.id)!, all)).toBe(true)
  })
  test('the counts, the words and the lists follow what claimNext does', async () => {
    const t = await world()
    const [a, b, c] = [await t.add(), await t.add(), await t.add()]
    await t.next(c.id)
    const all = await t.waiting()
    const of = (id: string) => all.find(j => j.id === id)!
    const order = [c.id, a.id, b.id]
    expect(order.map(id => behindOf(of(id), all))).toEqual([0, 1, 2])
    expect(order.map(id => aheadOf(of(id), all))).toEqual([undefined, c.id, a.id])
    const page = jobsOverview(all, [], { since: 0 }).waiting
    expect(page.map(j => j.id)).toEqual(order)
    expect(waitingWords(page[0]!)).toBe('queued on demo-a, next up · Runs next, moved by the owner')
    const side = jobsByAgent(all).get('helperbot')!
    expect(side.map(j => [j.id, !!j.canRunNext])).toEqual([[c.id, false], [a.id, true], [b.id, true]])
    expect(jobWhereLine(side[0]!, t.clock.t)).toContain('Runs next, moved by the owner')
    expect(statusLine(of(c.id), { first: true })).toContain('(Runs next, moved by the owner)')
    expect(await t.handedOut()).toEqual(order)
  })
  test('a record without a place sorts by when it was asked for', () => {
    expect([{ id: 'j-2', createdAt: 5 }, { id: 'j-1', createdAt: 9 }, { id: 'j-3', createdAt: 7, lineAt: 1 }].sort(byLine).map(j => j.id)).toEqual(['j-3', 'j-2', 'j-1'])
  })
  test('a move and a claim at the same time give one winner', async () => {
    for (const moveFirst of [true, false]) {
      const t = await world()
      const [a, b] = [await t.add(), await t.add()]
      const claim = () => t.jobs.claimNext('demo-a', 0, 1, feats)
      const move = () => t.jobs.runNext(b.id, 'the owner')
      const [x, y] = moveFirst ? [move(), claim()] : [claim(), move()]
      const [moved, got] = (moveFirst ? [await x, await y] : [await y, await x]) as [Awaited<ReturnType<typeof move>>, Awaited<ReturnType<typeof claim>>]
      // Moved, then taken: b is claimed. Taken first: a is, and b is then moved while it waits.
      expect(got!.job.id).toBe(moveFirst ? b.id : a.id)
      expect(moved.ok).toBe(true)
      expect((await t.jobs.get(b.id))!.status).toBe(moveFirst ? 'claimed' : 'queued')
    }
  })
})

describe('the command and the menus', () => {
  test('job next prints the new place and what it still waits for', async () => {
    let out = ''
    const sent: unknown[] = []
    const code = await runJobCli(['next', 'j-abc123'], {
      home: '/nowhere', port: 4300, env: { BOT_NAME: 'helperbot' }, cwd: '/', write: s => { out += s }, owner: async () => 'ours',
      fetch: async (url: string, init?: RequestInit) => { sent.push([new URL(url).pathname, init?.body]); return Response.json({ job: { id: 'j-abc123', worker: 'demo-linux' }, place: 2, of: 4, moved: true, waits: 'waiting for a free place on demo-linux (all 1 taken)' }) },
    })
    expect(code).toBe(0)
    expect(sent).toEqual([['/api/jobs/j-abc123/run-next', JSON.stringify({ bot: 'helperbot' })]])
    expect(out).toBe('j-abc123: place 2 of 4 in line on demo-linux\n  waiting for a free place on demo-linux (all 1 taken)\n')
  })
  test('a list of one card does not claim a first place it cannot know', async () => {
    const list = async (...args: string[]) => {
      let out = ''
      const job = { id: 'j-abc123', worker: 'demo-a', status: 'queued', createdAt: 5, prompt: 'x', seq: 0, movedUp: { by: 'helperbot', at: 6, agent: true } }
      await runJobCli(['list', ...args], { home: '/nowhere', port: 4300, env: {}, cwd: '/', write: (s: string) => { out += s }, owner: async () => 'ours', fetch: async () => Response.json({ jobs: [job], total: 1 }) } as never)
      return out
    }
    expect(await list()).toContain('Runs next, moved by helperbot')
    expect(await list('--card', 'HELP-1')).toContain('Moved up by helperbot')
  })
  test('Run next is offered only when another waits before it', () => {
    expect(jobMenuItems({ isOwner: true, hasCard: false, canRunNext: true }).flat()).toEqual(['open', 'copy-id', 'copy-logs', 'computer', 'run-next', 'cancel'])
    expect(jobMenuItems({ isOwner: true, hasCard: false }).flat()).not.toContain('run-next')
  })
  test('the job\'s page offers it, and says who moved it', async () => {
    const { JobPageView } = await import(`../src/ui/${'components/JobPage.tsx'}`)
    const page = (job: object) => renderToStaticMarkup(createElement(JobPageView, { job: { id: 'j-abc123', worker: 'demo-a', status: 'queued', createdAt: 1, prompt: 'x', ...job }, events: [], actions: { answer: async () => {}, say: async () => {}, cancel: async () => {} }, view: 'chat', onView: () => {}, now: 70_000 }))
    expect(page({ movedUp: { by: 'the owner', at: 1 }, firstInLine: true })).toContain('Runs next, moved by the owner')
    expect(page({})).not.toContain('data-testid="job-moved"')
  })
})
