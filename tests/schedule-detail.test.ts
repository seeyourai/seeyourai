// One schedule's detail (lib/bot/schedule-detail.ts, commands/schedules.ts gatherScheduleDetail and
// GET /api/schedules/detail): what the file says, the prompt with secrets masked and size capped,
// the runs from the transcripts, and that no name can reach a path outside the schedule files.
// Bots and transcripts are example folders in a temp dir; the clock is passed in.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSchedulePrompt } from '../src/commands/run-schedule.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { gatherScheduleDetail } from '../src/commands/schedules.ts'
import {
  buildScheduleDetail, clipBytes, isPlainName, leadLine, MAX_PROMPT_BYTES, MAX_RUNS, READ_MARGIN, settingsOf,
} from '../src/lib/bot/schedule-detail.ts'
import { tickStamp } from '../src/lib/bot/schedule-file.ts'
import { scheduleHistory } from '../src/lib/bot/schedule-history.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'

const DAY = 86_400_000
/** Local noon, so "0 9 * * *" is 09:00 local whatever the machine's zone. */
const NOW = new Date(2026, 0, 8, 12, 0)
const at9 = (daysAgo: number) => new Date(2026, 0, 8 - daysAgo, 9, 0).getTime()

const iso = (ms: number) => new Date(ms).toISOString()
const typed = (name: string, due: number) => ({
  type: 'user', origin: { kind: 'human' }, promptSource: 'typed', timestamp: iso(due + 2000),
  message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${buildSchedulePrompt(name, 'Check the plants.', tickStamp(new Date(due)))}\n</pasted_content>` },
})
const says = (t: number) => ({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] }, timestamp: iso(t) })
const loggedOut = (t: number) => ({
  type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, timestamp: iso(t),
  message: { role: 'assistant', stop_reason: 'stop_sequence', model: '<synthetic>', content: [{ type: 'text', text: 'Login expired · Please run /login' }] },
})

// Shaped like credentials, built in pieces so no scanner takes this file for one.
const GH_TOKEN = ['ghp', '0123456789abcdefghij0123'].join('_')
// Made-up value, assembled so secret scanners do not flag the fixture.
const FAKE_KEY = ['abcdefghij', 'klmnop1234'].join('')

let base = ''
beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'syai-scheddetail-')) })
afterEach(() => rmSync(base, { recursive: true, force: true }))

/** A bot "alpha" with the schedules given (file name → file text), and optional transcript records. */
function example(files: Record<string, string>, records: object[] = []): { botsDir: string; dir: string; projects: string } {
  const botsDir = join(base, 'bots')
  const dir = join(botsDir, 'alpha')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# alpha\n')
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, 'schedules', f), text)
  const projects = join(base, 'projects')
  const tdir = join(projects, escapeCwd(dir))
  mkdirSync(tdir, { recursive: true })
  writeFileSync(join(tdir, 'session.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))
  return { botsDir, dir, projects }
}

const PLANT = '---\ncron: "0 9 * * *"\nack: required\nowner: the garden\n---\n# Plant check\nLook at each plant and say which need water.\n'

describe('the pieces', () => {
  test('a name is a plain file name', () => {
    for (const ok of ['plant-check', 'bin day', 'a.b', 'ünï']) expect(isPlainName(ok)).toBe(true)
    for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', '/etc/passwd', 'a\0b', 'x'.repeat(201)]) expect(isPlainName(bad)).toBe(false)
  })

  test('the lead is the first line in plain text, clipped', () => {
    expect(leadLine('# Plant check\nLook at each plant.')).toBe('Plant check')
    expect(leadLine('\n\n  Water the ferns.\nThen the cactus.')).toBe('Water the ferns.')
    expect(leadLine('   \n')).toBeNull()
    const long = leadLine('x'.repeat(400))!
    expect(long.length).toBe(160)
    expect(long.endsWith('…')).toBe(true)
  })

  test('a clip never splits a character, and prefers a line end', () => {
    expect(clipBytes('short', 100)).toEqual({ text: 'short', clipped: false })
    const cut = clipBytes('é'.repeat(10), 5)
    expect(cut.clipped).toBe(true)
    expect(cut.text).toBe('éé')
    expect(Buffer.byteLength(cut.text)).toBeLessThanOrEqual(5)
    expect(clipBytes('line one\nline two\nline three', 20)).toEqual({ text: 'line one\nline two', clipped: true })
  })

  test('the frontmatter other than cron: ack is read, the rest is shown and said to do nothing', () => {
    const fm = { cron: '0 9 * * *', ack: 'required', owner: 'the garden', name: 'plant-check' }
    expect(settingsOf(fm)).toEqual([
      { key: 'ack', used: true, label: 'Says when it is done', text: expect.stringMatching(/^Required: /) },
      { key: 'owner', used: false, label: 'owner', text: 'the garden' },
      { key: 'name', used: false, label: 'name', text: 'plant-check' },
    ])
    expect(settingsOf({ cron: '* * * * *', ack: 'maybe' })[0]).toMatchObject({ used: true, text: '"maybe" does nothing: only "required" is read' })
    expect(settingsOf({ cron: '* * * * *' })).toEqual([])
  })
})

describe('buildScheduleDetail', () => {
  const history = scheduleHistory([{ name: 'plant-check', cron: '0 9 * * *' }], [], NOW.getTime(), 7, MAX_RUNS)[0]!
  const build = (text: string, size = Buffer.byteLength(text)) =>
    buildScheduleDetail({ bot: 'alpha', running: true, name: 'plant-check', text, size, now: NOW, delivery: 'type', days: 7, history })

  test('says what the file says, in plain words', () => {
    const d = build(PLANT)
    expect(d).toMatchObject({
      bot: 'alpha', running: true, name: 'plant-check', file: 'schedules/plant-check.md',
      cron: '0 9 * * *', human: 'at 09:00 daily', delivery: 'type', truncated: false, days: 7,
      lead: 'Plant check', prompt: '# Plant check\nLook at each plant and say which need water.',
    })
    expect(d.next).toHaveLength(5)
    expect(d.next[0]).toBe(new Date(2026, 0, 9, 9, 0).toISOString())
    expect(d.settings.map(s => s.key)).toEqual(['ack', 'owner'])
    expect(d.runs.length).toBeGreaterThan(0) // the missed slots of the week
  })

  test('no lead when the prompt is that one line; no cron is manual only', () => {
    const d = build('---\n---\nWater the ferns.\n')
    expect(d).toMatchObject({ lead: null, cron: null, human: '(no cron — manual only)', next: [], prompt: 'Water the ferns.' })
  })

  test('a secret in the prompt or in a line of the file is masked', () => {
    const d = build(`---\ncron: "0 9 * * *"\napi_key: ${FAKE_KEY}\n---\nPush with ${GH_TOKEN} then stop.\n`)
    expect(d.prompt).toBe('Push with [redacted: GitHub token] then stop.')
    expect(d.settings[0]!.text).toBe('[redacted]')
    expect(JSON.stringify(d)).not.toContain('0123456789abcdef')
    expect(JSON.stringify(d)).not.toContain(FAKE_KEY)
    expect(d.lead).toBeNull() // the lead is the masked line, which is the whole prompt
  })

  test('over the cap: cut, said to be cut', () => {
    const line = 'water the ferns and the cactus\n'
    const body = line.repeat(Math.ceil((MAX_PROMPT_BYTES + 5000) / line.length))
    const d = build(`---\ncron: "0 9 * * *"\n---\n${body}`)
    expect(d.truncated).toBe(true)
    expect(Buffer.byteLength(d.prompt)).toBeLessThanOrEqual(MAX_PROMPT_BYTES)
    expect(d.prompt.endsWith('cactus')).toBe(true)
  })

  test('a file longer than what was read is cut even when the part read fits', () => {
    const d = build('---\ncron: "0 9 * * *"\n---\nshort\n', MAX_PROMPT_BYTES + READ_MARGIN + 1)
    expect(d.truncated).toBe(true)
    expect(d.size).toBe(MAX_PROMPT_BYTES + READ_MARGIN + 1)
  })

  test('the runs are the history asked for, with its counts', () => {
    const runs = build(PLANT)
    expect(runs.counts.missed).toBeGreaterThan(0)
    expect(runs.lastDay).toEqual(history.lastDay)
  })
})

describe('gatherScheduleDetail', () => {
  test('one schedule: its file, its timing, and how its runs went, an error included', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT, 'bin-day.md': '---\ncron: "0 18 * * 3"\n---\nBring the bins in.\n' }, [
      typed('plant-check', at9(1)), says(at9(1) + 98_000),
      typed('plant-check', at9(0)), loggedOut(at9(0) + 3000),
      typed('bin-day', at9(0) + 60_000), says(at9(0) + 120_000), // another schedule's run is not this one's
    ])
    const r = await gatherScheduleDetail({ botsDir, hasSession: async () => true, now: new Date(NOW.getTime() + 0), claudeProjectsDir: projects, bot: 'alpha', name: 'plant-check' })
    if (!r.ok) throw new Error(r.error)
    const d = r.detail
    expect(d).toMatchObject({ bot: 'alpha', running: true, name: 'plant-check', file: 'schedules/plant-check.md', cron: '0 9 * * *', delivery: 'tracked', lead: 'Plant check' })
    expect(d.prompt).toContain('Look at each plant')
    expect(d.prompt).not.toContain('cron:') // the body, not the frontmatter
    const newest = d.runs[0]!
    expect(newest).toMatchObject({ outcome: 'error', error: 'Login expired · Please run /login', errorKind: 'authentication_failed' })
    expect(d.runs[1]).toMatchObject({ outcome: 'ran', durationMs: 96_000 })
    expect(d.lastDay).toMatchObject({ error: 1 })
    expect(d.counts).toMatchObject({ ran: 1, error: 1 })
    expect(d.runs.filter(v => v.outcome === 'ran')).toHaveLength(1)
  })

  test('a stopped bot says so, and a bot that declares its delivery says that', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT })
    const home = join(base, 'home')
    mkdirSync(join(home, 'bots'), { recursive: true })
    const dir = join(botsDir, 'alpha')
    writeFileSync(join(home, 'bots', 'alpha.env'), `BOT_DIR=${dir}\nSCHEDULE_DELIVERY=tracked\n`)
    const r = await gatherScheduleDetail({ botsDir, seeyouraiHome: home, hasSession: async () => false, now: NOW, claudeProjectsDir: projects, bot: 'alpha', name: 'plant-check' })
    if (!r.ok) throw new Error(r.error)
    expect(r.detail).toMatchObject({ running: false, delivery: 'tracked' })
  })

  test('the name must be a file the list shows', async () => {
    const { botsDir, dir, projects } = example({ 'plant-check.md': PLANT, 'notes.txt': 'not a schedule' })
    writeFileSync(join(dir, 'AGENTS.md.md'), 'outside the schedules folder')
    mkdirSync(join(dir, 'schedules', 'folder.md'))
    writeFileSync(join(base, 'secret.md'), 'outside the bot')
    const get = (bot: string, name: string) => gatherScheduleDetail({ botsDir, hasSession: async () => true, now: NOW, claudeProjectsDir: projects, bot, name })
    expect(await get('alpha', 'plant-check')).toMatchObject({ ok: true })
    expect(await get('alpha', 'nope')).toMatchObject({ ok: false, status: 404 })
    expect(await get('alpha', 'notes')).toMatchObject({ ok: false, status: 404 })
    expect(await get('alpha', 'notes.txt')).toMatchObject({ ok: false, status: 404 })
    expect(await get('alpha', 'plant-check.md')).toMatchObject({ ok: false, status: 404 })
    expect(await get('alpha', 'folder')).toMatchObject({ ok: false, status: 404 }) // a folder named like a file
    for (const bad of ['../AGENTS', '../../secret', '..', '.', 'a/b', '../schedules/plant-check', '/etc/passwd', '..\\x', 'a\0b']) {
      expect(await get('alpha', bad)).toMatchObject({ ok: false, status: 400 })
    }
    expect(await get('ghost', 'plant-check')).toMatchObject({ ok: false, status: 404, error: 'unknown agent: ghost' })
    expect(await get('../alpha', 'plant-check')).toMatchObject({ ok: false, status: 404 })
  })

  test('a long prompt is cut at the cap and the cut is said; a secret across the cut is masked whole', async () => {
    const filler = 'water the ferns and the cactus\n'
    const head = filler.repeat(Math.floor((MAX_PROMPT_BYTES - 20) / filler.length))
    // The token starts a few bytes before the cap, so a cut in it would leave its first characters.
    const text = `---\ncron: "0 9 * * *"\n---\n${head}${GH_TOKEN}\n${filler.repeat(400)}`
    const { botsDir, projects } = example({ 'plant-check.md': text })
    const r = await gatherScheduleDetail({ botsDir, hasSession: async () => true, now: NOW, claudeProjectsDir: projects, bot: 'alpha', name: 'plant-check' })
    if (!r.ok) throw new Error(r.error)
    expect(r.detail.truncated).toBe(true)
    expect(r.detail.size).toBe(Buffer.byteLength(text))
    expect(Buffer.byteLength(r.detail.prompt)).toBeLessThanOrEqual(MAX_PROMPT_BYTES)
    expect(r.detail.prompt).not.toContain('ghp')
    expect(r.detail.prompt).not.toContain('0123456789')
  })

  test('a schedule is not truncated when it fits', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT })
    const r = await gatherScheduleDetail({ botsDir, hasSession: async () => true, now: NOW, claudeProjectsDir: projects, bot: 'alpha', name: 'plant-check' })
    expect(r).toMatchObject({ ok: true, detail: { truncated: false } })
  })

  test('a link to a file outside the folder is still only a name from the list', async () => {
    // The list itself follows a link (a brain may share a schedule); the name is still the link's.
    const { botsDir, dir, projects } = example({})
    writeFileSync(join(base, 'shared.md'), '---\ncron: "0 9 * * *"\n---\nShared prompt.\n')
    symlinkSync(join(base, 'shared.md'), join(dir, 'schedules', 'shared.md'))
    const r = await gatherScheduleDetail({ botsDir, hasSession: async () => true, now: NOW, claudeProjectsDir: projects, bot: 'alpha', name: 'shared' })
    expect(r).toMatchObject({ ok: true, detail: { prompt: 'Shared prompt.' } })
  })
})

describe('GET /api/schedules/detail', () => {
  let was: string | undefined
  beforeEach(() => { was = process.env.CLAUDE_CONFIG_DIR })
  afterEach(() => {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = was
  })

  async function get(botsDir: string, query: string, method = 'GET') {
    const url = new URL(`http://127.0.0.1/api/schedules/detail${query}`)
    const res = await insightRoutes(new Request(url.href, { method }), url, {} as never, { botsDir, hasSession: async () => true, remote: {} as never })
    return { status: res!.status, cache: res!.headers.get('cache-control'), body: (await res!.json()) as Record<string, any> }
  }

  test('answers one schedule, never cached', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT })
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    const r = await get(botsDir, '?bot=alpha&name=plant-check')
    expect(r.status).toBe(200)
    expect(r.cache).toBe('no-store')
    expect(r.body).toMatchObject({ bot: 'alpha', name: 'plant-check', file: 'schedules/plant-check.md', cron: '0 9 * * *', running: true })
  })

  test('the prompt goes out masked', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': `---\ncron: "0 9 * * *"\n---\nUse ${GH_TOKEN} to push.\n` })
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    const r = await get(botsDir, '?bot=alpha&name=plant-check')
    expect(r.body.prompt).toBe('Use [redacted: GitHub token] to push.')
  })

  test('says what is wrong: missing, unknown, not a name, and not a GET', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT })
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    expect(await get(botsDir, '')).toMatchObject({ status: 400 })
    expect(await get(botsDir, '?bot=alpha')).toMatchObject({ status: 400 })
    expect(await get(botsDir, '?name=plant-check')).toMatchObject({ status: 400 })
    expect(await get(botsDir, '?bot=ghost&name=plant-check')).toMatchObject({ status: 404 })
    expect(await get(botsDir, '?bot=alpha&name=nope')).toMatchObject({ status: 404 })
    expect(await get(botsDir, '?bot=alpha&name=plant-check', 'POST')).toMatchObject({ status: 405 })
  })

  test('no spelling of a path leaves the schedule files', async () => {
    const { botsDir, projects } = example({ 'plant-check.md': PLANT })
    writeFileSync(join(base, 'bots', 'alpha', 'config.md'), 'private')
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    const tries = [
      '..%2fAGENTS', '../AGENTS', '..%2F..%2Fsecret', '%2e%2e%2fAGENTS', '%2e%2e/AGENTS', '..%5cAGENTS',
      '%252e%252e%252fAGENTS', 'plant-check%00', 'plant-check%2f..%2f..%2fAGENTS', '/etc/passwd', '%2fetc%2fpasswd',
      '....//AGENTS', 'plant-check.md', '..', '%2e%2e', 'schedules%2fplant-check',
    ]
    for (const t of tries) {
      const r = await get(botsDir, `?bot=alpha&name=${t}`)
      expect([400, 404]).toContain(r.status)
      expect(r.body.prompt).toBeUndefined()
    }
    // The bot is checked the same way.
    for (const b of ['..', '../alpha', '%2e%2e%2falpha', 'alpha%2f..']) expect((await get(botsDir, `?bot=${b}&name=plant-check`)).status).toBe(404)
  })

  test('only the file asked for is read', async () => {
    // A second schedule that cannot be read as text must not matter to the first.
    const { botsDir, dir, projects } = example({ 'plant-check.md': PLANT })
    mkdirSync(join(dir, 'schedules', 'folder.md'))
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    expect((await get(botsDir, '?bot=alpha&name=plant-check')).status).toBe(200)
  })
})

// A day of an every-minute schedule is a lot of runs; the page gets the newest few.
describe('the runs of a busy schedule', () => {
  test('are the newest, up to the cap', async () => {
    const { botsDir, dir, projects } = example({ 'tick.md': '---\ncron: "*/5 * * * *"\n---\nTick.\n' })
    // Slots before the file appeared are never missed: a clock two days after it did.
    const born = statSync(join(dir, 'schedules', 'tick.md'))
    const now = new Date((born.birthtimeMs > 0 ? born.birthtimeMs : born.mtimeMs) + 2 * DAY)
    const r = await gatherScheduleDetail({ botsDir, hasSession: async () => true, now, claudeProjectsDir: projects, bot: 'alpha', name: 'tick' })
    if (!r.ok) throw new Error(r.error)
    expect(r.detail.runs).toHaveLength(MAX_RUNS)
    expect(r.detail.counts.missed).toBeGreaterThan(MAX_RUNS)
    const times = r.detail.runs.map(v => v.at)
    expect([...times].sort().reverse()).toEqual(times)
  })
})
