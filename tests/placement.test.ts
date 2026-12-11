// Automatic placement (lib/jobs/placement.ts): "go run this" finds the computer that fits. The pure rules, the same through
// the Run now route and the placement preview, and `job run` with no --on. All invented (demo-linux, demo-mac, helperbot).

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/lib/jobs/local-jobs.ts'
import { ladder, pickPlacement, placedNote, placementLine, type PlacementCandidate } from '../src/lib/jobs/placement.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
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
    expect(pickPlacement({ harness: 'codex' }, [local(), worker('demo-linux')])).toEqual({ ok: false, error: 'No connected computer has Codex: add a worker that does' })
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
    expect(pickPlacement({ tier: 'small', harness: 'codex' }, [worker('demo-linux', { harnesses: ['codex'] })])).toEqual({ ok: false, error: 'no Small model is known for codex: name one with --model' })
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
    await saveLocalJobs(home, { enabled: opts.localOn, max: 1 })
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => opts.localOn })
    const localJobs = { status: async () => ({ enabled: opts.localOn, max: 1, running: [] as string[] }), active: () => opts.localOn } as never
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
    expect((await t.call('/api/jobs/placement', { harness: 'codex' })).body).toEqual({ ok: false, why: 'No connected computer has Codex: add a worker that does' })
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
      expect(r.out).toContain('Running on demo-mac (Codex) because this computer cannot run Codex.')
      expect(r.calls.map(c => c.path)).toEqual(['/api/jobs/placement', '/api/jobs'])
      expect(r.calls[0]!.body).toEqual({ harness: 'codex' })
      expect(r.calls[1]!.body).not.toHaveProperty('on')
    })

    test('nothing fits: the reason and no job; nothing named and no --on is still asked for', async () => {
      const r = await run(['--harness', 'codex', 'go'], { ok: false, why: 'No connected computer has Codex: add a worker that does' })
      expect([r.code, r.calls.map(c => c.path)]).toEqual([1, ['/api/jobs/placement']])
      expect(r.out).toContain('No connected computer has Codex: add a worker that does')
      const none = await run(['go'], {})
      expect([none.code, none.calls.length]).toEqual([1, 0])
      expect(none.out).toContain('which worker?')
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
