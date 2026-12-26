// A job that the system moved to one of the owner's API keys (src/workers/job-payer.ts) is still the agent's own work: it may have its
// commits reviewed, land them and be picked up again, as on the plan. To rule out: such a job that does worse because a key was there; a
// job somebody started on a key that gets rights it never had; a reviewer or a picked-up job that has the key of the job before it
// without being asked about; and a job that runs again after it began to land. Real git and the real job service; no model, no API.

import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { apiKeysAt } from '../src/api-keys/index.ts'
import type { AccountStanding } from '../src/ai-setup/account-choice.ts'
import { setBoardsRoot } from '../src/board/spaces.ts'
import { landingFile, saveLandings } from '../src/workers/job-landing.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { copiesWorld, git, REPO } from './helpers/copies.ts'

// Many whole primaries in one test: a busy computer needs more than the usual 5 s.
setDefaultTimeout(60_000)
beforeEach(() => setBoardsRoot(null))

const HERE = [{ id: LOCAL_WORKER, name: LOCAL_WORKER, here: true as const }]
const SHIP = 'Looks good.\nVERDICT: SHIP'
const MAY = { mayKey: { by: 'agents' as const, maxBudgetUsd: 5, maxTurns: 1000 } }

/** This computer, with its Claude account out or not, and a key that agents' jobs may use there. */
async function world(o: { out?: boolean } = {}) {
  const t = await copiesWorld()
  const at = { out: o.out !== false }
  const usage = () => [{ group: 'All', window: '5h', windowLabel: '5 hours', pct: at.out ? 100 : 10, remainingPct: at.out ? 0 : 90, resetsAt: new Date(t.clock.t + 3 * 3600_000).toISOString() }]
  const readAt = () => new Date(t.clock.t).toISOString()
  t.opts.readAiSetup = (async () => ({ computer: 'x', readAt: readAt(), tools: [{ id: 'claude-code', installed: { version: '2' }, signedIn: { account: null, plan: 'max' }, usage: usage(), models: [] }] })) as never
  t.jobs.bindKeys({ accounts: async () => ({ next: false, list: [{ id: 'first', name: 'main', on: true, signedIn: true, usage: usage() as never, readAt: readAt() } satisfies AccountStanding] }), tell: async () => {} })
  const desk = apiKeysAt(t.home)
  await desk.change({ do: 'add', name: 'one', key: 'sk-ant-fake-example-key-0001', amountUsd: 100, computers: [LOCAL_WORKER] }, HERE)
  await desk.change({ do: 'agents', computer: LOCAL_WORKER, on: true }, HERE)
  const into = join(t.home, 'checkout')
  await git(t.home, 'clone', '-q', t.src, into)
  await git(into, 'remote', 'set-url', 'origin', REPO)
  await mkdir(join(t.botDir, 'config'), { recursive: true })
  const script = async (s: string) => { await writeFile(landingFile(t.botDir), s); await chmod(landingFile(t.botDir), 0o755) }
  await script('#!/bin/sh\necho merged\n')
  await saveLandings(t.home, [{ agent: 'helperbot', repo: REPO, into }])
  const record = async (id: string) => JSON.parse(await readFile(join(t.home, 'jobs', `${id}.json`), 'utf8')) as Job
  const land = async (j: { id: string; key: string }) => { const p = await t.pack(j); if (!p.ok) throw new Error(p.error); return t.tool(j, { tool: 'land', title: 'Say hello', text: 'It says hello now.' }) }
  const landed = async (j: { id: string; key: string }) => { for (let i = 0; i < 200; i++) { const r = await t.tool(j, { tool: 'land_wait', waitS: 1 }) as { ok: boolean; ended?: boolean }; if (!r.ok || r.ended) return r; await Bun.sleep(20) } throw new Error('it never ended') }
  const say = async (id: string, ctx: object = { access: 'full', via: 'loopback' }) => {
    t.clock.t += 120_000
    const req = new Request(`http://127.0.0.1:4300/api/jobs/${id}/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'now the docs', bot: 'helperbot', pickUp: true }) })
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, t.opts))!
    return { status: r.status, body: await r.json() as { job?: Job; error?: string } }
  }
  return { ...t, desk, at, script, record, land, landed, say, runs: async () => (await desk.view(HERE)).keys[0]! }
}
/** An agent's own work, as job-start.ts makes it. */
const mine = { startedBy: 'helperbot', outside: 'agent' }

describe('a job the system moved to a key does what it does on the plan', () => {
  test('it has its commits reviewed and lands them; the reviewer is asked about on its own, by the switches for agents’ jobs', async () => {
    const t = await world()
    const j = await t.start({ ...mine, ...MAY })
    expect(await t.record(j.id)).toMatchObject({ runner: 'agent-sdk', apiKey: { name: 'one', spare: true } })
    await t.commit('a change')
    const h = await t.review(j, SHIP)
    const r = await t.record(h.id)
    // The accounts are still out: a key pays for it too, taken for it, with an amount of its own.
    expect(r).toMatchObject({ parent: j.id, runner: 'agent-sdk', apiKey: { name: 'one', spare: true }, mayKey: { by: 'agents' } })
    expect(r.apiKey!.run).not.toBe((await t.record(j.id)).apiKey!.run)
    expect(await t.land(j)).toMatchObject({ ok: true })
    await t.landed(j)
    expect((await t.record(j.id)).land).toMatchObject({ state: 'landed' })
  })
  test('its reviewer runs on an account when one has room, and on no key where agents’ jobs may use none', async () => {
    const t = await world()
    const j = await t.start({ ...mine, ...MAY })
    await t.commit('a change')
    t.at.out = false
    expect(await t.record((await t.review(j, SHIP)).id)).not.toHaveProperty('apiKey')
    t.at.out = true
    await t.desk.change({ do: 'agents', computer: LOCAL_WORKER, on: false }, HERE)
    // As on the plan with the accounts out: no computer can take a reviewer.
    expect(await t.tool(j, { tool: 'helper', task: 'look at a.txt' })).toMatchObject({ ok: false, status: 409 })
  })
  test('one that was started on the Agent SDK keeps its refusals, and its reviewer has no key either way', async () => {
    const t = await world()
    const j = await t.start({ ...mine, runner: 'agent-sdk', maxBudgetUsd: 5, maxTurns: 100 })
    expect((await t.record(j.id)).apiKey).not.toHaveProperty('spare')
    await t.commit('a change')
    await t.pack(j)
    expect(await t.tool(j, { tool: 'helper', task: 'look at a.txt' })).toMatchObject({ ok: false, status: 403 })
    expect(await t.tool(j, { tool: 'land', title: 'Say hello', text: 'It says hello now.' })).toMatchObject({ ok: false, status: 403 })
  })
  test('a job that was to run on the plan has a reviewer for the plan alone', async () => {
    const t = await world({ out: false })
    const j = await t.start(mine)
    await t.commit('a change')
    expect(await t.record((await t.review(j, SHIP)).id)).not.toHaveProperty('mayKey')
  })
  test('it is picked up again by its agent; who pays is asked anew, and the cap of the key is not the new job’s', async () => {
    const t = await world()
    const j = await t.start({ ...mine, ...MAY })
    await t.finish(j, 'It works.')
    const a = await t.say(j.id)
    expect([a.status, a.body.error]).toEqual([201, undefined])
    const next = await t.record(a.body.job!.id)
    expect(next).toMatchObject({ status: 'queued', continues: j.id, mayKey: { by: 'agents' } })
    expect(next.runner).toBe('claude-code')
    for (const k of ['apiKey', 'billing', 'maxBudgetUsd', 'maxTurns'] as const) expect([k, next[k]]).toEqual([k, undefined])
    // An account has room by then: it pays.
    t.at.out = false
    await t.claim()
    expect(await t.record(next.id)).not.toHaveProperty('apiKey')
  })
  test('one that was started on the Agent SDK is not picked up by an agent', async () => {
    const t = await world()
    const j = await t.start({ ...mine, runner: 'agent-sdk', maxBudgetUsd: 5, maxTurns: 100 })
    await t.finish(j, 'It works.')
    expect((await t.say(j.id)).status).toBe(403)
  })
})

describe('the end of a run on a key', () => {
  test('at the cap it goes back to the accounts; once it has begun to land, it never runs again', async () => {
    const t = await world()
    const cap = { status: 'failed', limitHit: 'budget', costUsd: 5 }
    const a = await t.start({ ...mine, ...MAY })
    await t.finish(a, '', cap)
    expect(await t.record(a.id)).toMatchObject({ status: 'queued', interrupted: { limit: { key: 'cap' } } })
    t.at.out = false
    expect((await t.claim()).id).toBe(a.id)
    t.at.out = true
    const b = await t.start({ ...mine, ...MAY })
    await t.commit('a change')
    await t.review(b, SHIP)
    await t.land(b)
    await t.landed(b)
    await t.finish(b, '', cap)
    expect(await t.record(b.id)).toMatchObject({ status: 'failed', land: { state: 'landed' } })
  })
  test('a reviewer at its cap starts again on an account, under the same id: the job that waits for it still gets its answer', async () => {
    const t = await world()
    const j = await t.start({ ...mine, ...MAY })
    await t.commit('a change')
    await t.pack(j)
    expect(await t.tool(j, { tool: 'helper', task: 'look at a.txt' })).toMatchObject({ ok: true })
    const h = await t.claim()
    await t.finish(h, '', { status: 'failed', limitHit: 'budget', costUsd: 5 })
    expect(await t.record(h.id)).toMatchObject({ status: 'queued', parent: j.id })
    t.at.out = false
    const again = await t.claim()
    expect(again.id).toBe(h.id)
    expect(await t.record(h.id)).not.toHaveProperty('apiKey')
    await t.finish(again, SHIP)
    expect(await t.land(j)).toMatchObject({ ok: true })
    await t.landed(j)
  })
})
