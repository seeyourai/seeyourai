// Model tiers (lib/jobs/model-tiers.ts): what a tier means for a tool, the owner's one-line notes and where they are
// kept (/api/model-tiers), `job run --tier`, and a job that records the tier and model it was asked for.
// All invented (helperbot), in temp folders; nothing runs.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { classifyRoute } from '../src/lib/access/scope-policy.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/lib/jobs/local-jobs.ts'
import { DEFAULT_TIER_NOTES, harnessForTier, MAX_TIER_NOTE, modelForTier, parseTier, parseTierNotesPatch, parseTierRoutesPatch, readTierNotes, readTierRoutes, resolveTier, tierInfos, tierOfModel, TIER_ROUTES, TIERS } from '../src/lib/jobs/model-tiers.ts'
import { modelWords, runLine } from '../src/ui/run-rows.ts'
import { modelTierRoute } from '../src/commands/model-tier-routes.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { mkdtemp } from './tmp.ts'

const owner = { access: 'full', via: 'session', signIn: true } as const
const tmp = () => mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'sya-tiers-'))

describe('tier resolution', () => {
  test('each Claude tier names its model; Local names none; other tools have no guessed ids', () => {
    expect(TIERS.map(t => modelForTier(t, 'claude'))).toEqual(['opus', 'opus', 'sonnet', 'haiku', null])
    expect(modelForTier('frontier')).not.toBe('fable')
    expect(tierOfModel('fable')).toBeNull()
    expect(modelForTier('workhorse')).toBe('sonnet')
    expect(modelForTier('workhorse', 'codex')).toBeNull()
    expect(modelForTier('local', 'ollama')).toBeNull()
    expect(tierOfModel('opus')).toBe('flagship')
    expect(tierOfModel('claude-opus-5')).toBeNull()
  })

  test('a name is a tier in any case; anything else is not', () => {
    expect(parseTier(' Workhorse ')).toBe('workhorse')
    expect(parseTier('best')).toBeNull()
    expect(parseTier('')).toBeNull()
  })

  test('resolveTier: the tool a tier runs on, and the plain reason when it cannot', () => {
    expect(resolveTier('small')).toEqual({ ok: true, tier: 'small', harness: 'claude', model: 'haiku' })
    expect(resolveTier('local')).toEqual({ ok: true, tier: 'local', harness: 'ollama', model: null })
    expect(resolveTier('flagship', 'codex')).toEqual({ ok: true, tier: 'flagship', harness: 'codex', model: null })
    expect(resolveTier('frontier', 'codex')).toEqual({ ok: false, error: 'no Frontier model is known for codex: name one with --model' })
    expect(resolveTier('huge')).toEqual({ ok: false, error: 'unknown tier "huge" (frontier, flagship, workhorse, small, local)' })
  })
})

describe('the one-line notes', () => {
  test('defaults, overrides, and a bad one reads as its default', () => {
    expect(readTierNotes({})).toEqual(DEFAULT_TIER_NOTES)
    expect(readTierNotes({ TIER_NOTE_SMALL: 'greps and test runs', TIER_NOTE_LOCAL: '', TIER_NOTE_FLAGSHIP: 'x'.repeat(MAX_TIER_NOTE + 1) }))
      .toEqual({ ...DEFAULT_TIER_NOTES, small: 'greps and test runs' })
  })

  test('a patch: trimmed, empty or null puts the default back, an unknown tier or a long line is refused', () => {
    expect(parseTierNotesPatch({ small: '  checks  ', local: null, frontier: '  ' })).toEqual({ patch: { small: 'checks', local: null, frontier: null } })
    expect(parseTierNotesPatch({ huge: 'x' })).toEqual({ error: expect.stringContaining('not a tier') })
    expect(parseTierNotesPatch({ small: 'x'.repeat(MAX_TIER_NOTE + 1) })).toEqual({ error: expect.stringContaining('over 80') })
    expect(parseTierNotesPatch({ small: 4 })).toEqual({ error: expect.stringContaining('one line of text') })
    expect(parseTierNotesPatch({})).toEqual({ error: 'nothing to change' })
  })

  test('/api/model-tiers: saved in the install config, read back, put back by null; who may do what', async () => {
    const home = await tmp()
    const call = (method: string, body?: object, ctx: object = owner) =>
      modelTierRoute(new Request('http://x/api/model-tiers', { method, ...(body ? { body: JSON.stringify(body) } : {}) }), new URL('http://x/api/model-tiers'), ctx as never, { seeyouraiHome: home })
    const first = (await (await call('GET'))!.json()) as { tiers: ReturnType<typeof tierInfos> }
    expect(first.tiers.map(t => [t.id, t.note])).toEqual(TIERS.map(t => [t, DEFAULT_TIER_NOTES[t]]))
    expect(first.tiers[2]).toMatchObject({ name: 'Workhorse', models: { claude: 'sonnet' } })

    const put = (await call('PUT', { workhorse: 'builds to a spec', small: 'tests' }))!
    expect(put.status).toBe(200)
    expect(((await put.json()) as { tiers: { id: string; note: string }[] }).tiers.find(t => t.id === 'workhorse')?.note).toBe('builds to a spec')
    expect(await readFile(join(home, 'config'), 'utf8')).toContain('TIER_NOTE_WORKHORSE=')
    await call('PUT', { workhorse: null })
    const again = (await (await call('GET'))!.json()) as { tiers: { id: string; note: string }[] }
    expect(again.tiers.map(t => t.note)).toEqual(TIERS.map((t, i) => (t === 'small' ? 'tests' : DEFAULT_TIER_NOTES[TIERS[i]!])))

    expect((await call('PUT', { small: 'x' }, { access: 'full', via: 'session', signIn: true, scope: 'chat' }))!.status).toBe(403)
    expect((await call('PUT', { nope: 'x' }))!.status).toBe(400)
    expect((await call('DELETE'))!.status).toBe(405)
    expect(classifyRoute('GET', '/api/model-tiers')).toBe('no-terminal')
    expect(classifyRoute('PUT', '/api/model-tiers')).toBe('full')
  })
})

describe('jobs ask for a tier', () => {
  async function setup() {
    const home = await tmp()
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(botDir, { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await changeBoard(botDir, { action: 'add', title: 'Fix the call button' }, new Date())
    await changeBoard(botDir, { action: 'add', title: 'Water the demo plants' }, new Date())
    await changeBoard(botDir, { action: 'add', title: 'Third demo card' }, new Date())
    const cards = (await loadBoard(botDir, 'helperbot')).tasks.map(t => t.id)
    await saveLocalJobs(home, { enabled: true, max: 1 })
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true })
    const post = async (card: string, extra: object) => {
      const req = new Request('http://x/api/jobs/run-now', { method: 'POST', body: JSON.stringify({ bot: 'helperbot', card, ...extra }) })
      const r = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: home, jobs, identify: async () => null }))!
      return { status: r.status, body: (await r.json()) as { job?: Record<string, unknown>; error?: string } }
    }
    return { cards, post, jobs }
  }

  test('a tier becomes its model and is kept on the job; no tier keeps today\'s default', async () => {
    const t = await setup()
    const a = await t.post(t.cards[0]!, { tier: 'Workhorse' })
    expect([a.status, a.body.job]).toEqual([201, expect.objectContaining({ tier: 'workhorse', model: 'sonnet' })])
    expect((await t.jobs.get(a.body.job!.id as string))).toMatchObject({ tier: 'workhorse', model: 'sonnet' })
    const plain = await t.post(t.cards[1]!, {})
    expect(plain.status).toBe(201)
    expect(plain.body.job).not.toHaveProperty('tier')
    expect(plain.body.job).not.toHaveProperty('model')
    const named = await t.post(t.cards[2]!, { model: 'opus' })
    expect(named.body.job).toMatchObject({ model: 'opus' })
    expect(named.body.job).not.toHaveProperty('tier')
  })

  test('an unknown tier, or a tier and a model together, is refused before anything is queued', async () => {
    const t = await setup()
    const bad = await t.post(t.cards[0]!, { tier: 'huge' })
    expect([bad.status, bad.body.error]).toEqual([400, expect.stringContaining('unknown tier "huge"')])
    const both = await t.post(t.cards[0]!, { tier: 'small', model: 'opus' })
    expect([both.status, both.body.error]).toEqual([400, 'ask for a tier or a model, not both'])
    expect(await t.jobs.list()).toHaveLength(0)
  })

  test('Local runs on Ollama with the installed model the job names', async () => {
    const t = await setup()
    const r = await t.post(t.cards[0]!, { tier: 'local', model: 'example-model' })
    expect([r.status, r.body.job]).toEqual([201, expect.objectContaining({ tier: 'local', harness: 'ollama', model: 'example-model' })])
  })

  test('the record says it: "Workhorse (sonnet)"', () => {
    expect(modelWords({ tier: 'workhorse', model: 'sonnet' })).toBe('Workhorse (sonnet)')
    expect(modelWords({ model: 'opus' })).toBe('opus')
    expect(modelWords({})).toBeNull()
    expect(runLine({ id: 'j', worker: LOCAL_WORKER, status: 'done', createdAt: 0, tier: 'small', model: 'haiku', modelUsed: 'claude-haiku-4-5' })).toContain('Small (haiku) · claude-haiku-4-5')
  })
})

describe('job run --tier', () => {
  const run = async (args: string[]) => {
    const out: string[] = []
    const calls: { body: any }[] = []
    const fetch = async (_url: string, init?: RequestInit) => {
      calls.push({ body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return Response.json({ job: { id: 'j-abcdef1', worker: 'demo-linux', status: 'queued', createdAt: 0 } }, { status: 201 })
    }
    const d = { home: '/nowhere', port: 1, env: {}, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch }
    return { code: await runJobCli(['run', '--on', 'demo-linux', '--detach', ...args], d), out: out.join(''), calls }
  }

  test('--tier is sent as given and the server resolves it', async () => {
    const r = await run(['--tier', 'flagship', 'review this'])
    expect(r.code).toBe(0)
    expect(r.calls[0]!.body).toMatchObject({ on: 'demo-linux', tier: 'flagship', prompt: 'review this' })
    expect(r.calls[0]!.body).not.toHaveProperty('model')
  })

  test('an unknown tier stops at the terminal and names the tiers; no tier and no model sends neither', async () => {
    const bad = await run(['--tier', 'huge', 'go'])
    expect([bad.code, bad.calls.length]).toEqual([1, 0])
    expect(bad.out).toContain('unknown tier "huge" (frontier, flagship, workhorse, small, local)')
    const none = await run(['go'])
    expect(none.calls[0]!.body).not.toHaveProperty('tier')
    expect(none.calls[0]!.body).not.toHaveProperty('model')
  })
})

describe('tier routes', () => {
  test('defaults: routine tiers try other providers first, judgement tiers Claude first, Fable never', () => {
    expect(TIER_ROUTES.workhorse.map(r => r.harness)).toEqual(['codex', 'grok', 'antigravity', 'claude'])
    expect(TIER_ROUTES.small.map(r => r.harness)).toEqual(['grok', 'codex', 'antigravity', 'claude'])
    expect(TIER_ROUTES.flagship[0]).toEqual({ harness: 'claude', model: 'opus' })
    expect(TIER_ROUTES.frontier).toEqual([{ harness: 'claude', model: 'opus' }])
    expect(JSON.stringify(TIER_ROUTES)).not.toContain('fable')
  })

  test('the first usable route is the one installed and signed in', () => {
    const only = (h: string) => (r: { harness: string }) => r.harness === h
    expect(harnessForTier('workhorse', only('grok'))).toBe('grok')
    expect(harnessForTier('workhorse', only('claude'))).toBe('claude')
    expect(modelForTier('workhorse', undefined, only('claude'))).toBe('sonnet')
    expect(harnessForTier('workhorse')).toBe('claude') // nothing known: Claude Code, as before
    expect(harnessForTier('local')).toBe('ollama')
  })

  test('the owner\'s order is read, a bad line reads as the default, and Fable is allowed only when the owner types it', () => {
    expect(readTierRoutes({ TIER_ROUTES_SMALL: 'claude:haiku, agy' }).small).toEqual([{ harness: 'claude', model: 'haiku' }, { harness: 'antigravity', model: null }])
    expect(readTierRoutes({ TIER_ROUTES_SMALL: 'nonsense' }).small).toEqual(TIER_ROUTES.small)
    expect(parseTierRoutesPatch({ frontier: 'claude:fable' })).toEqual({ patch: { frontier: 'claude:fable' } }) // typed by the owner = asked for by name
    expect(parseTierRoutesPatch({ small: ['codex', { harness: 'claude', model: 'haiku' }], local: null })).toEqual({ patch: { small: 'codex, claude:haiku', local: null } })
    expect(parseTierRoutesPatch({ huge: 'codex' })).toEqual({ error: expect.stringContaining('not a tier') })
  })

  test('/api/model-tiers keeps the owner\'s routes next to the notes, install-wide', async () => {
    const home = await tmp()
    const route = (method: string, body?: unknown) => modelTierRoute(new Request('http://x/api/model-tiers', { method, ...(body ? { body: JSON.stringify(body) } : {}) }), new URL('http://x/api/model-tiers'), owner as never, { seeyouraiHome: home })
    const put = await route('PUT', { routes: { small: 'claude:haiku, codex' } })
    const small = ((await put!.json()) as { tiers: { id: string; routes: unknown[]; note: string }[] }).tiers.find(t => t.id === 'small')!
    expect(small.routes).toEqual([{ harness: 'claude', model: 'haiku' }, { harness: 'codex', model: null }])
    const bad = await route('PUT', { routes: { small: 'nonsense' } })
    expect(bad!.status).toBe(400)
    const back = await route('PUT', { routes: { small: null } })
    expect(((await back!.json()) as { tiers: { id: string; routes: unknown[] }[] }).tiers.find(t => t.id === 'small')!.routes).toEqual(TIER_ROUTES.small)
  })
})
