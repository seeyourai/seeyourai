// The "Reminders from its notes" card: the 7-day summary, the read route, the one write (the config route, NOTE_PICKER),
// and the card's states. No network, no model.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NO_LOGIN, pickerView, weekOf } from '../src/lib/bot/note-picker-view.ts'
import { LOG_NAME, pickerDir } from '../src/lib/bot/note-picker.ts'
import { notePickerError } from '../src/lib/bot/note-picker-rules.ts'
import { notePickerRoutes } from '../src/commands/note-picker-routes.ts'
import { runningPickerMode } from '../src/lib/bot/note-picker-running.ts'
import { botAdminRoutes } from '../src/commands/bot-admin-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { NotePickerCard } = (await ui('components/NotePickerPanel.tsx')) as { NotePickerCard: (p: any) => ReactElement }

const NOW = Date.parse('2026-03-10T12:00:00Z')
const DAY = 86_400_000
const line = (ago: number, over: Record<string, unknown> = {}) => ({
  ts: new Date(NOW - ago).toISOString(), id: 'm1', thread: 'main', picked: ['release-steps'], repeated: 0, ms: 800,
  tokens: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, usd: 0, ...over,
})

describe('weekOf', () => {
  test('nothing yet is null, and so is nothing in the last 7 days', () => {
    expect(weekOf([], NOW)).toBeNull()
    expect(weekOf([line(8 * DAY), line(30 * DAY)], NOW)).toBeNull()
  })

  test('counts the last 7 days and leaves older lines out', () => {
    const w = weekOf([
      line(8 * DAY, { picked: ['old-note'] }),
      line(DAY, { picked: ['release-steps', 'chat-style'], shown: ['release-steps', 'chat-style'], ms: 1000 }),
      line(2 * DAY, { picked: ['release-steps'], late: true, ms: 3000 }),
      line(3 * DAY, { picked: [], ms: 2000 }),
    ], NOW)!
    expect(w).toEqual({
      looked: 3, withNotes: 1, nothingFitted: 1, late: 1, medianMs: 2000,
      top: [{ name: 'release-steps', count: 2 }, { name: 'chat-style', count: 1 }],
    })
  })

  test('the top is five notes, most first, names only', () => {
    const picked = ['a-note', 'b-note', 'c-note', 'd-note', 'e-note', 'f-note']
    const w = weekOf([line(DAY, { picked }), line(DAY, { picked: ['f-note'] })], NOW)!
    expect(w.top.map(t => t.name)).toEqual(['f-note', 'a-note', 'b-note', 'c-note', 'd-note'])
  })

  test('a line of another shape is left out, and a model first load is not in the median', () => {
    const w = weekOf([null, 5, 'x', {}, { ts: 'nope' }, line(DAY, { picked: 'bad', ms: 'slow' }), line(DAY, { ms: 100 }), line(DAY, { ms: 90_000, firstLoad: true })], NOW)!
    expect(w.looked).toBe(3)
    expect(w.nothingFitted).toBe(1)
    expect(w.medianMs).toBe(50)
  })

  test('the answer never carries message text', () => {
    const w = weekOf([line(DAY, { text: 'my private message', message: 'secret words' })], NOW)
    expect(JSON.stringify(w)).not.toContain('private')
    expect(JSON.stringify(w)).not.toContain('secret')
  })
})

let root = ''
let home = ''
let botDir = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'note-picker-card-'))
  home = join(root, 'home', '.seeyourai')
  botDir = join(root, 'helperbot')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(botDir, { recursive: true })
  declare('BOT_CMD=claude\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const declare = (extra: string) => writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n${extra}`)
const writeLog = (text: string) => { mkdirSync(pickerDir(botDir), { recursive: true }); writeFileSync(join(pickerDir(botDir), LOG_NAME), text) }
const envText = () => readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8')

describe('pickerView', () => {
  test('no log: off, nothing in the week', () => {
    const v = pickerView({}, botDir, NOW)
    expect(v).toEqual({ mode: 'off', unavailable: null, warnings: [], week: null })
  })

  test('a damaged log shows nothing and breaks nothing', () => {
    writeLog('{not json\n\u0000\u0000\nnull\n[1]\n')
    expect(pickerView({ NOTE_PICKER: 'show' }, botDir, NOW).week).toBeNull()
  })

  test('reads the log lines of the last 7 days', () => {
    writeLog([line(DAY), line(20 * DAY), '{broken'].map(l => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n')
    expect(pickerView({ NOTE_PICKER: 'log' }, botDir, NOW).week?.looked).toBe(1)
  })

  test('another tool with no key file says why; a key file or Claude Code does not', () => {
    // As the agent's own .env says it: BOT_HARNESS, never the name the launch passes on.
    for (const tool of ['codex', 'grok', 'antigravity']) expect([tool, pickerView({ NOTE_PICKER: 'show', BOT_HARNESS: tool }, botDir, NOW).unavailable]).toEqual([tool, NO_LOGIN])
    expect(NO_LOGIN).not.toContain('NOTE_PICKER')
    expect(pickerView({ NOTE_PICKER: 'show', BOT_PROVIDER: 'ollama' }, botDir, NOW).unavailable).toBe(NO_LOGIN)
    expect(pickerView({ NOTE_PICKER: 'show', BOT_HARNESS: 'codex', NOTE_PICKER_KEY_FILE: join(root, 'key') }, botDir, NOW).unavailable).toBeNull()
    expect(pickerView({ NOTE_PICKER: 'show' }, botDir, NOW).unavailable).toBeNull()
  })

  test('a setting that is not understood is said, and the picker stays off', () => {
    const v = pickerView({ NOTE_PICKER: 'maybe' }, botDir, NOW)
    expect(v.mode).toBe('off')
    expect(v.warnings.length).toBe(1)
  })
})

describe('runningPickerMode', () => {
  const WEB = '/opt/seeyourai internal channel web'
  const run = (procs: [string, string | null][]) => runningPickerMode('helperbot', '/h', {
    rows: async () => procs.map(([command], i) => ({ pid: i + 10, ppid: 1, stat: 'S', command }) as never),
    readEnv: async pid => procs[pid - 10]![1],
  })
  const env = (extra = '', bot = 'helperbot', home = '/h') => `${WEB} BOT_NAME=${bot} SEEYOURAI_HOME=${home} ${extra}`

  test('the mode its web channel was started with; none set is off', async () => {
    expect(await run([[WEB, env('NOTE_PICKER=show X=1')]])).toBe('show')
    expect(await run([[WEB, env('NOTE_PICKER=log')]])).toBe('log')
    expect(await run([[WEB, env('NOTE_PICKER_MODEL=show')]])).toBe('off')
  })

  test('another agent, another home, a clone, a mail channel, or another program is not this agent', async () => {
    expect(await run([
      [WEB, env('NOTE_PICKER=show', 'helperbot2')], [WEB, env('NOTE_PICKER=show', 'helperbot', '/other')],
      [WEB, env('NOTE_PICKER=show SEEYOURAI_INSTANCE=i-1')],
      ['/opt/seeyourai internal channel mail', env('NOTE_PICKER=show')], ['vim notes.md', env('NOTE_PICKER=show')],
    ])).toBeNull()
  })

  test('not readable, two that disagree, or a failure: not known', async () => {
    expect(await run([[WEB, null]])).toBeNull()
    expect(await run([[WEB, env('NOTE_PICKER=show')], [WEB, env()]])).toBeNull()
    expect(await runningPickerMode('helperbot', '/h', { rows: async () => { throw new Error('no ps') } })).toBeNull()
  })
})

describe('GET /api/bot/<name>/note-picker', () => {
  const get = (path: string, method = 'GET') => notePickerRoutes(new Request(`http://x${path}`, { method }), new URL(`http://x${path}`), {} as RouteCtx, { seeyouraiHome: join(root, 'home', '.seeyourai'), now: () => NOW, pickerRunning: async () => 'off' })

  test('says what the running session uses, beside the saved setting', async () => {
    declare('NOTE_PICKER=show\n')
    const j = (await (await get('/api/bot/helperbot/note-picker'))!.json()) as { mode: string; running: string }
    expect([j.mode, j.running]).toEqual(['show', 'off'])
  })

  test('reads the setting and the week; the answer is never cached', async () => {
    declare('NOTE_PICKER=show\n')
    writeLog(JSON.stringify(line(DAY, { shown: ['release-steps'] })) + '\n')
    const r = (await get('/api/bot/helperbot/note-picker'))!
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    const j = (await r.json()) as { mode: string; week: { looked: number; withNotes: number } }
    expect([j.mode, j.week.looked, j.week.withNotes]).toEqual(['show', 1, 1])
  })

  test('an unknown agent is 404, a write is 405, another path is not this route', async () => {
    expect((await get('/api/bot/ghostbot/note-picker'))!.status).toBe(404)
    expect((await get('/api/bot/helperbot/note-picker', 'POST'))!.status).toBe(405)
    expect(await get('/api/bot/helperbot/config')).toBeNull()
  })
})

describe('turning it on and off is the config route', () => {
  const base: RouteCtx = { access: 'full', via: 'session', scope: 'no-terminal', profile: 'home' }
  const full: RouteCtx = { ...base, scope: 'full' }
  const owner: RouteCtx = { ...base, scope: 'owner', signIn: true, proofAt: Date.now() }
  const send = (ctx: RouteCtx, body: unknown) => {
    const url = new URL('http://localhost/api/bot/helperbot/config')
    return botAdminRoutes(new Request(url.href, { method: 'POST', body: JSON.stringify(body) }), url, ctx, {
      seeyouraiHome: join(root, 'home', '.seeyourai'), harnessDir: join(root, 'harness'), port: 0, hasSession: async () => false, deps: {},
    })
  }

  test('an owner and a Full device write NOTE_PICKER; every other NOTE_PICKER_* setting and key stays', async () => {
    declare('NOTE_PICKER_MODEL=claude-haiku-5-5\nNOTE_PICKER_DAILY_CALLS=50\nNOTE_PICKER_VIA=claude\nBOT_CMD=claude\n')
    expect((await send(owner, { key: 'NOTE_PICKER', value: 'show' }))!.status).toBe(200)
    expect(envText()).toContain('NOTE_PICKER=show')
    expect((await send(full, { key: 'NOTE_PICKER', value: 'log' }))!.status).toBe(200)
    expect((await send(full, { key: 'NOTE_PICKER', value: 'off' }))!.status).toBe(200)
    const t = envText()
    expect(t).toContain('NOTE_PICKER=off')
    for (const keep of ['NOTE_PICKER_MODEL=claude-haiku-5-5', 'NOTE_PICKER_DAILY_CALLS=50', 'NOTE_PICKER_VIA=claude', 'BOT_CMD=claude']) expect(t).toContain(keep)
  })

  test('a device below Full, or one that is not a person at the dashboard (a job, a clone, an agent), is refused and nothing is written', async () => {
    declare('BOT_CMD=claude\n')
    expect((await send(base, { key: 'NOTE_PICKER', value: 'show' }))!.status).toBe(403)
    for (const access of ['worker', 'host', 'login'] as const) {
      expect([access, (await send({ access }, { key: 'NOTE_PICKER', value: 'show' }))!.status]).toEqual([access, 403])
    }
    expect(envText()).not.toContain('NOTE_PICKER')
  })

  test('a bad value is refused and nothing is written', async () => {
    declare('NOTE_PICKER=off\n')
    for (const value of ['on', 'yes', 'SHOW', '', 'show; BOT_CMD=x']) {
      const r = (await send(owner, { key: 'NOTE_PICKER', value }))!
      expect([value, r.status >= 400]).toEqual([value, true])
    }
    expect(envText()).toContain('NOTE_PICKER=off')
    expect(notePickerError('show')).toBeNull()
    expect(notePickerError('on')).toContain('off, log or show')
  })
})

describe('the card', () => {
  /** The opening tag of one choice. */
  const tag = (h: string, mode: string) => h.match(new RegExp(`<button[^>]*data-testid="note-picker-${mode}"[^>]*>`))![0]
  const week = { looked: 12, withNotes: 7, nothingFitted: 3, late: 2, medianMs: 1500, top: [{ name: 'release-steps', count: 4 }, { name: 'chat-style', count: 2 }] }
  const html = (state: unknown, over: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(NotePickerCard, { state, busy: false, err: null, saved: false, onChoose: () => {}, ...over }))
  const state = (over: Record<string, unknown> = {}) => ({ bot: 'helperbot', mode: 'off', unavailable: null, warnings: [], week: null, ...over })

  test('off: the three choices in plain words, and one line for nothing yet', () => {
    const h = html(state())
    expect(h).toContain('Reminders from its notes')
    for (const t of ['Off', 'Remind it', 'Only write down', 'waits about 2 seconds for them, 4 at most, and always arrives', 'nothing waits']) expect(h).toContain(t)
    expect(h).toContain('Nothing in the last 7 days yet.')
    expect(h).not.toContain('note-picker-unavailable')
    expect(tag(h, 'off')).toContain('aria-checked="true"')
  })

  test('on with numbers: what it did, and the notes picked most', () => {
    const h = html(state({ mode: 'show', week }))
    for (const t of ['12 messages looked at', '7 went with notes', '3 had nothing that fitted', '2 came too late', 'Usual time to look: 1.5 seconds', 'release-steps (4), chat-style (2)']) expect(h).toContain(t)
    expect(tag(h, 'show')).toContain('aria-checked="true"')
  })

  test('not available: the reason, and the on choices are disabled', () => {
    const h = html(state({ unavailable: 'this agent does not run on Claude Code with Anthropic' }))
    expect(h).toContain('Not available for this agent: this agent does not run on Claude Code')
    expect(tag(h, 'show')).toContain('disabled=""')
    expect(tag(h, 'log')).toContain('disabled=""')
    expect(tag(h, 'off')).not.toContain('disabled=""')
  })

  test('still running with the old setting: it says so, also after a reload, with a restart that waits until idle', () => {
    const h = html(state({ mode: 'show', running: 'off' }), { onRestart: () => {} })
    expect(h).toContain('the agent still runs with “Off” until it restarts')
    expect(h).toContain('Restart when idle')
    const q = html(state({ mode: 'show', running: 'off' }), { onRestart: () => {}, queued: true })
    expect(q).toContain('It restarts as soon as it is not busy.')
    expect(q).not.toContain('Restart when idle')
  })

  test('nothing about a restart once the running session uses the setting, or when it is not known', () => {
    for (const s of [state({ mode: 'show', running: 'show' }), state({ mode: 'show', running: null }), state({ mode: 'show' })]) expect(html(s, { onRestart: () => {} })).not.toMatch(/restart/i)
    expect(html(state({ mode: 'show', running: 'show' }), { saved: true })).not.toContain('Saved')
  })

  test('saved for an agent that is not running says when it applies; an error shows; a read in progress shows no choices', () => {
    expect(html(state({ running: null }), { saved: true })).toContain('applies the next time the agent starts')
    expect(html(state(), { err: 'not allowed' })).toContain('not allowed')
    expect(html(null)).not.toContain('Remind it')
  })
})
