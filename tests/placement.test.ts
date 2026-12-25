// Automatic placement (workers/placement.ts): "go run this" finds the computer that fits. The pure rules, the same through
// the Run now route and the placement preview, and `job run` with no --on. All invented (demo-linux, demo-mac, helperbot).

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { TIER_ROUTES } from '../src/workers/model-tiers.ts'
import { ladder, pickPlacement, placedNote, placementLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { runTierCli } from '../src/workers/tier-cli.ts'
import { placementWords } from '../src/ui/run-now.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const local = (o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer: LOCAL_WORKER, local: true, available: true, harnesses: ['claude', 'ollama'], busy: 0, ...o })
const worker = (computer: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, available: true, harnesses: ['claude'], busy: 0, ...o })
const off = local({ available: false, unavailable: 'has jobs turned off' })

describe('pickPlacement', () => {
  test('a tier goes to a worker when jobs on this computer are off, and says why', () => {
    const p = pickPlacement({ tier: 'workhorse' }, [off, worker('demo-linux')])
    expect(p).toEqual({ ok: true, computer: 'demo-linux', local: false, harness: 'claude', model: 'sonnet', tier: 'workhorse', reason: 'this computer has jobs turned off' })
    expect(placementLine(p as never)).toBe('Running on demo-linux (Workhorse · sonnet) because this computer has jobs turned off')
    expect(placedNote(p as never)).toBe('Best available: demo-linux (Workhorse · sonnet), because this computer has jobs turned off')
  })

  test('a fitting worker is preferred over this computer, even a busier one; this computer when no worker fits or none is enrolled', () => {
    const p = pickPlacement({ tier: 'small' }, [local(), worker('demo-linux', { busy: 3 })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-linux', local: false, model: 'haiku', reason: 'a worker is preferred over this computer' })
    expect(placedNote(p as never)).toBe('Best available: demo-linux (Small · haiku), because a worker is preferred over this computer')
    expect(pickPlacement({ tier: 'small' }, [local()])).toMatchObject({ computer: LOCAL_WORKER, local: true, reason: 'this computer can run it' })
    const down = worker('demo-linux', { available: false, unavailable: 'is not connected' })
    expect(pickPlacement({ tier: 'small' }, [local(), down])).toMatchObject({ computer: LOCAL_WORKER, local: true })
    expect(pickPlacement({ harness: 'ollama' }, [local(), worker('demo-linux')])).toMatchObject({ computer: LOCAL_WORKER })
  })

  test('a Codex-only request goes to the worker that has Codex, and this computer is named as unable', () => {
    const p = pickPlacement({ harness: 'codex' }, [local(), worker('demo-linux'), worker('demo-mac', { harnesses: ['claude', 'codex'] })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac', harness: 'codex', model: null, reason: 'this computer cannot run Codex' })
  })

  test('nothing fits: the plain reason, and a computer that has it but is not available is named', () => {
    expect(pickPlacement({ harness: 'codex' }, [local(), worker('demo-linux')])).toEqual({ ok: false, error: 'No connected computer has Codex: add a worker that does (this computer runs jobs with Claude Code or Ollama only, even if Codex is installed on it; demo-linux does not have Codex)' })
    expect(pickPlacement({ harness: 'codex' }, [local()])).toEqual({ ok: false, error: 'No connected computer has Codex: add a worker that does (this computer runs jobs with Claude Code or Ollama only, even if Codex is installed on it)' })
    expect(pickPlacement({ harness: 'codex' }, [])).toEqual({ ok: false, error: 'No connected computer has Codex: add a worker that does' })
    const down = worker('demo-mac', { harnesses: ['claude', 'codex'], available: false, unavailable: 'is not connected' })
    const p = pickPlacement({ harness: 'codex' }, [local(), down])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('demo-mac is not connected')
  })

  test('a disconnected worker is never picked, even the only one that fits', () => {
    const p = pickPlacement({ tier: 'flagship' }, [off, worker('demo-linux', { available: false, unavailable: 'is not connected' }), worker('demo-mac')])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac', model: 'opus' })
  })

  test('among workers the least busy, then by name', () => {
    expect(pickPlacement({ tier: 'workhorse' }, [off, worker('demo-linux', { busy: 2 }), worker('demo-mac', { busy: 0 })])).toMatchObject({ computer: 'demo-mac', reason: 'this computer has jobs turned off' })
    expect(pickPlacement({ tier: 'workhorse' }, [worker('demo-mac'), worker('demo-linux')])).toMatchObject({ computer: 'demo-linux' })
  })

  test('the cheapest tier that satisfies: the asked one first, a more capable one only when the asked is not there', () => {
    // Frontier only when asked by name: no ladder climbs into it.
    expect(ladder('workhorse')).toEqual(['workhorse', 'flagship'])
    expect(ladder('flagship')).toEqual(['flagship'])
    expect(ladder('frontier')).toEqual(['frontier'])
    expect(ladder('local')).toEqual(['local'])
    const noSonnet = worker('demo-linux', { models: { claude: ['opus', 'fable'] } })
    expect(pickPlacement({ tier: 'workhorse' }, [off, noSonnet])).toMatchObject({ computer: 'demo-linux', tier: 'flagship', model: 'opus' })
    const both = worker('demo-mac', { models: { claude: ['opus', 'sonnet'] } })
    expect(pickPlacement({ tier: 'workhorse' }, [off, noSonnet, both])).toMatchObject({ computer: 'demo-mac', tier: 'workhorse', model: 'sonnet' })
    // Frontier is Opus, never Fable: a computer with Opus satisfies it, one with only Fable or Sonnet does not.
    expect(pickPlacement({ tier: 'frontier' }, [off, both])).toMatchObject({ computer: 'demo-mac', model: 'opus' })
    expect(pickPlacement({ tier: 'frontier' }, [off, worker('demo-host', { models: { claude: ['fable', 'sonnet'] } })]).ok).toBe(false)
    // …and a Flagship job never climbs to Fable when Opus is not there.
    expect(pickPlacement({ tier: 'flagship' }, [off, worker('demo-host', { models: { claude: ['fable'] } })]).ok).toBe(false)
  })

  test('a named model must be on the computer; a tier with no known model for the tool is refused with the reason', () => {
    expect(pickPlacement({ model: 'opus' }, [off, worker('demo-linux', { models: { claude: ['sonnet'] } }), worker('demo-mac')])).toMatchObject({ computer: 'demo-mac', model: 'opus' })
    expect(pickPlacement({ model: 'gpt-example' }, [off, worker('demo-linux', { harnesses: ['claude', 'codex'], models: { codex: ['gpt-example'] } })])).toMatchObject({ computer: 'demo-linux', harness: 'codex', model: 'gpt-example' })
    expect(pickPlacement({ tier: 'frontier', harness: 'codex' }, [worker('demo-linux', { harnesses: ['codex'] })])).toEqual({ ok: false, error: 'no Frontier model is known for codex: name one with --model' })
    expect(pickPlacement({ tier: 'huge' }, [])).toMatchObject({ ok: false, error: expect.stringContaining('unknown tier "huge"') })
    expect(pickPlacement({ tier: 'small', model: 'opus' }, [])).toEqual({ ok: false, error: 'ask for a tier or a model, not both', invalid: true })
  })

  test('Local is Ollama on whichever computer has it', () => {
    expect(pickPlacement({ tier: 'local' }, [local(), worker('demo-linux', { harnesses: ['claude', 'ollama'] })])).toMatchObject({ computer: 'demo-linux', harness: 'ollama', tier: 'local' })
    expect(pickPlacement({ tier: 'local' }, [local()])).toMatchObject({ computer: LOCAL_WORKER, harness: 'ollama' })
    expect(pickPlacement({ tier: 'local' }, [off, worker('demo-linux', { harnesses: ['claude', 'ollama'] })])).toMatchObject({ computer: 'demo-linux', harness: 'ollama' })
  })

  test('a full this-computer is skipped like an off one', () => {
    expect(pickPlacement({ tier: 'small' }, [local({ available: false, unavailable: 'has no free slot' }), worker('demo-linux')])).toMatchObject({ computer: 'demo-linux', reason: 'this computer has no free slot' })
  })
})

describe('tier routes in placement', () => {
  const all = ['claude', 'codex', 'grok', 'antigravity'] as const
  const w = (o: Partial<PlacementCandidate> = {}) => worker('demo-linux', { harnesses: [...all], ...o })

  test('routine tiers try other providers first: Workhorse goes to Codex, Small to Grok', () => {
    expect(pickPlacement({ tier: 'workhorse' }, [off, w()])).toMatchObject({ harness: 'codex', model: null, tier: 'workhorse' })
    expect(pickPlacement({ tier: 'small' }, [off, w()])).toMatchObject({ harness: 'grok' })
    expect(pickPlacement({ tier: 'flagship' }, [off, w()])).toMatchObject({ harness: 'claude', model: 'opus' })
  })

  test('a route out of credit falls through to the next, and says why', () => {
    const p = pickPlacement({ tier: 'workhorse' }, [off, w({ outOfCredit: { codex: 'out of credit' } })])
    expect(p).toMatchObject({ ok: true, harness: 'grok', reason: 'Codex plan used up, using Grok; this computer has jobs turned off' })
    // Claude out of credit: Flagship falls to Codex
    expect(pickPlacement({ tier: 'flagship' }, [off, w({ outOfCredit: { claude: 'limit reached, back Dec 15 22:34' } })])).toMatchObject({ harness: 'codex', reason: expect.stringContaining('Claude plan used up, using Codex') })
    // Everything spent: the plain no-credit answer for the first route that exists
    expect(pickPlacement({ tier: 'frontier' }, [w({ outOfCredit: { claude: 'out of credit' } })])).toMatchObject({ ok: false, error: expect.stringContaining('Claude Code has no credit left') })
  })

  test('a tool that is not signed in is skipped by a route', () => {
    expect(pickPlacement({ tier: 'workhorse' }, [off, w({ signedOut: { codex: true, grok: true } })])).toMatchObject({ harness: 'antigravity' })
  })

  test('low credit (under 10%) moves a route to the back, and says so', () => {
    const p = pickPlacement({ tier: 'workhorse' }, [off, w({ lowCredit: { codex: '7% left' } })])
    expect(p).toMatchObject({ harness: 'grok', reason: expect.stringContaining('Codex is low on credit (7% left), using Grok') })
    // alone, a low route still runs (it is only the back of the line)
    expect(pickPlacement({ tier: 'workhorse' }, [off, w({ harnesses: ['codex'], lowCredit: { codex: '7% left' } })])).toMatchObject({ harness: 'codex' })
    // named: never moved
    expect(pickPlacement({ tier: 'workhorse', harness: 'codex' }, [off, w({ lowCredit: { codex: '7% left' } })])).toMatchObject({ harness: 'codex' })
  })

  test('Frontier never auto-picks Fable, and never ladders into it', () => {
    for (const t of ['frontier', 'flagship', 'workhorse', 'small'] as const) {
      const p = pickPlacement({ tier: t }, [off, w({ outOfCredit: { codex: 'x', grok: 'x', antigravity: 'x' } })])
      expect(JSON.stringify(p)).not.toContain('fable')
    }
    expect(pickPlacement({ tier: 'frontier' }, [off, w()])).toMatchObject({ harness: 'claude', model: 'opus' })
    // named explicitly it is used as asked
    expect(pickPlacement({ model: 'fable' }, [off, w()])).toMatchObject({ ok: true, model: 'fable' })
  })

  test('a named tool or model is never replaced by another route', () => {
    expect(pickPlacement({ harness: 'codex' }, [off, w({ outOfCredit: { codex: 'out of credit' } })])).toMatchObject({ ok: false, error: expect.stringContaining('Codex has no credit left') })
    expect(pickPlacement({ tier: 'workhorse', harness: 'claude' }, [off, w()])).toMatchObject({ harness: 'claude', model: 'sonnet' })
    expect(pickPlacement({ model: 'opus' }, [off, w({ outOfCredit: { claude: 'out of credit' } })])).toMatchObject({ ok: false })
  })

  test('the owner\'s order is used', () => {
    const routes = { ...TIER_ROUTES, workhorse: [{ harness: 'claude' as const, model: 'sonnet' }, { harness: 'codex' as const, model: null }] }
    expect(pickPlacement({ tier: 'workhorse' }, [off, w()], routes)).toMatchObject({ harness: 'claude', model: 'sonnet' })
  })
})

describe('the route and the CLI', () => {
  const owner = { access: 'full', via: 'session', signIn: true } as const
  async function setup(opts: { localOn: boolean }) {
    const home = await mkdtemp(join(tmpdir(), 'syai-place-'))
    temps.push(home)
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(botDir, { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await changeBoard(botDir, { action: 'add', title: 'Fix the call button' }, new Date())
    const card = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
    // Never turned on: no setting is saved (a saved off is the owner switching it off, which says so).
    if (opts.localOn) await saveLocalJobs(home, { enabled: true })
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => opts.localOn })
    const localJobs = { status: async () => ({ enabled: opts.localOn, room: 1, running: [] as string[] }), active: () => opts.localOn } as never
    const call = async (path: string, body: object) => {
      const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body) })
      const r = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: home, jobs, identify: async () => null, localJobs }))!
      return { status: r.status, body: (await r.json()) as Record<string, any> }
    }
    return { card, call }
  }

  test('the preview says where a request would go, and why nothing fits; it makes nothing', async () => {
    const t = await setup({ localOn: true })
    expect((await t.call('/api/jobs/placement', { tier: 'workhorse' })).body).toMatchObject({ ok: true, computer: LOCAL_WORKER, model: 'sonnet' })
    expect((await t.call('/api/jobs/placement', { harness: 'codex' })).body).toEqual({ ok: false, why: 'No connected computer has Codex: add a worker that does (this computer runs jobs with Claude Code or Ollama only, even if Codex is installed on it)' })
    const off = await setup({ localOn: false })
    expect((await off.call('/api/jobs/placement', { tier: 'small' })).body).toMatchObject({ ok: false, why: expect.stringContaining('No computer is available to run Small: this computer has jobs turned off') })
  })

  test('Run now with this computer off and no worker: refused with the reason, nothing queued', async () => {
    const t = await setup({ localOn: false })
    const r = await t.call('/api/jobs/run-now', { bot: 'helperbot', card: t.card, tier: 'workhorse' })
    expect([r.status, r.body.error]).toEqual([409, 'No computer is available to run Workhorse: this computer has jobs turned off'])
  })

  test('Run now picks this computer when it fits and keeps the record free of a placement note; --on-style on still forces', async () => {
    const t = await setup({ localOn: true })
    const r = await t.call('/api/jobs/run-now', { bot: 'helperbot', card: t.card, tier: 'workhorse' })
    expect(r.status).toBe(201)
    expect(r.body.job).toMatchObject({ worker: LOCAL_WORKER, tier: 'workhorse', model: 'sonnet' })
    expect(r.body.job.placed).toBe('Best available: this computer (Workhorse · sonnet), because this computer can run it')
    const named = await t.call('/api/jobs', { on: LOCAL_WORKER, prompt: 'x', tier: 'small' })
    expect(named.body.job).not.toHaveProperty('placed')
  })

  test('the box words: what was picked and why, why nothing fits, or what was chosen by hand', () => {
    const p = { ok: true as const, computer: 'demo-linux', tier: 'workhorse', model: 'sonnet', reason: 'this computer has jobs turned off' }
    expect(placementWords(p, '', {})).toBe('Runs on demo-linux (Workhorse · sonnet) because this computer has jobs turned off.')
    expect(placementWords({ ok: false, why: 'No connected computer has Codex: add a worker that does' }, '', {})).toBe('No connected computer has Codex: add a worker that does.')
    expect(placementWords(p, 'demo-mac', {})).toBe('Runs on demo-mac, as you chose.')
    expect(placementWords(null, '', {})).toBe('Runs on this computer.')
    expect(placementWords({ ok: true, computer: 'this-computer', local: true, reason: 'this computer can run it' }, '', {})).toBe('Runs on this computer.')
    expect(placementWords({ ok: true, computer: 'this-computer', local: true, tier: 'small', model: 'haiku', reason: 'x' }, '', {})).toBe('Runs on this computer (Small · haiku).')
  })

  describe('job run with no --on', () => {
    const run = async (args: string[], placement: object) => {
      const out: string[] = []
      const calls: { path: string; body: any }[] = []
      const fetch = async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname
        calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
        if (path === '/api/jobs/placement') return Response.json(placement)
        return Response.json({ job: { id: 'j-abcdef1', worker: 'demo-linux', status: 'queued', createdAt: 0 } }, { status: 201 })
      }
      const d = { home: '/nowhere', port: 1, env: {}, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch }
      return { code: await runJobCli(['run', '--detach', ...args], d), out: out.join(''), calls }
    }

    test('a tier this computer cannot run is placed on a worker and said; the body carries no `on`', async () => {
      const r = await run(['--harness', 'codex', 'go'], { ok: true, computer: 'demo-mac', local: false, harness: 'codex', model: null, tier: null, reason: 'this computer cannot run Codex' })
      expect(r.code).toBe(0)
      expect(r.out).toContain('sent to demo-mac: this computer cannot run Codex, has Codex.')
      expect(r.calls.map(c => c.path)).toEqual(['/api/jobs/placement', '/api/jobs'])
      expect(r.calls[0]!.body).toEqual({ harness: 'codex' })
      expect(r.calls[1]!.body).not.toHaveProperty('on')
    })

    test('nothing fits: the reason and no job; nothing named at all is routed too', async () => {
      const r = await run(['--harness', 'codex', 'go'], { ok: false, why: 'No connected computer has Codex: add a worker that does' })
      expect([r.code, r.calls.map(c => c.path)]).toEqual([1, ['/api/jobs/placement']])
      expect(r.out).toContain('No connected computer has Codex: add a worker that does')
      const none = await run(['go'], { ok: false, why: 'No computer is available to run Claude Code' })
      expect([none.code, none.calls.map(c => c.path)]).toEqual([1, ['/api/jobs/placement']])
      expect(none.out).toContain('No computer is available')
    })

    test('--on still forces a computer: no placement is asked', async () => {
      const r = await run(['--on', 'demo-linux', '--tier', 'small', 'go'], { ok: false, why: 'never asked' })
      expect(r.code).toBe(0)
      expect(r.calls.map(c => c.path)).toEqual(['/api/jobs'])
      expect(r.calls[0]!.body).toMatchObject({ on: 'demo-linux', tier: 'small' })
      expect(r.out).toBe(`j-abcdef1\n`)
    })
  })
})

describe('seeyourai tier pick', () => {
  const run = async (args: string[], placement: object) => {
    const out: string[] = []
    const calls: { path: string; body: any }[] = []
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push({ path: new URL(url).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return Response.json(placement)
    }
    const d = { home: '/nowhere', port: 1, env: {}, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch }
    return { code: await runTierCli(args, d), out: out.join(''), calls }
  }

  test('prints the tool, model, computer and why; starts nothing', async () => {
    const r = await run(['pick', 'workhorse'], { ok: true, computer: 'demo-linux', local: false, harness: 'grok', model: null, tier: 'workhorse', reason: 'Codex plan used up, using Grok' })
    expect(r.code).toBe(0)
    expect(r.out).toBe("tier: workhorse\nharness: grok (Grok Build)\nmodel: the tool's default\ncomputer: demo-linux\nreason: Codex plan used up, using Grok\n")
    expect(r.calls).toEqual([{ path: '/api/jobs/placement', body: { tier: 'workhorse' } }])
  })

  test('a refusal, a bad tier and a bad verb are said plainly', async () => {
    expect((await run(['pick', 'small'], { ok: false, why: 'No computer is available to run Small: this computer has jobs turned off' })).out).toContain('No computer is available to run Small')
    const bad = await run(['pick', 'huge'], {})
    expect([bad.code, bad.out, bad.calls.length]).toEqual([1, expect.stringContaining('unknown tier "huge"'), 0])
    expect((await run(['pick'], {})).out).toContain('usage: seeyourai tier pick')
  })
})
