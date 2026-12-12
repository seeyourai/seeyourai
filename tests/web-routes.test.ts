// The dashboard's JSON routes that no other test reaches: the read-only insight
// routes, the terminal viewer, a bot's restart / send-command / config, the app log
// and the PWA manifest. Each answer's status, its no-store header and the part of
// its body a page reads, against a home made here. Nothing here touches tmux: every
// bot that would be typed into is one with no session.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { buildManifest, shortHost } from '../src/commands/static-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtempSync } from './tmp'

let home = ''
let route: ReturnType<typeof webRoute>
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-web-routes-'))
  mkdirSync(join(home, 'bots'))
  for (const b of ['alpha', 'beta', 'gamma']) {
    mkdirSync(join(home, 'brains', b, 'schedules'), { recursive: true })
    writeFileSync(join(home, 'brains', b, 'AGENTS.md'), `# ${b}\n`)
  }
  writeFileSync(join(home, 'brains', 'alpha', 'schedules', 'morning.md'), '---\ncron: "0 7 * * *"\n---\nSay hi\n')
  writeFileSync(join(home, 'brains', 'alpha', 'notes.txt'), 'hello notes\n')
  writeFileSync(join(home, 'brains', 'alpha', 'links.json'), JSON.stringify({ links: [{ label: 'Site', url: 'http://127.0.0.1:9/' }] }))
  writeFileSync(join(home, 'bots', 'alpha.env'), `BOT_DIR=${home}/brains/alpha\nTMUX_SESSION=alpha-s\nTELEGRAM_BOT_TOKEN=123:abcdefghijklmnopqrstuvwxyz\n`)
  writeFileSync(join(home, 'bots', 'beta.env'), `BOT_DIR=${home}/brains/beta\n`)
  // A name that sorts differently from its file name ('a-b.env' < 'alpha.env', 'a-b' < 'alpha').
  writeFileSync(join(home, 'bots', 'a-b.env'), `BOT_DIR=${home}/brains/gamma\n`)
  route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async s => s === 'alpha-s', remotePeers: async () => [] })
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

const call = async (path: string, init: RequestInit = {}, ctx?: RouteCtx) => {
  const res = (await route(new Request(`http://127.0.0.1${path}`, init), ctx))!
  return { status: res.status, nostore: res.headers.get('cache-control') === 'no-store', type: res.headers.get('content-type'), body: await res.text() }
}
const json = (s: string) => JSON.parse(s) as Record<string, unknown>
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

describe('insight routes', () => {
  test('the calendar spreads each schedule over the days asked for', async () => {
    const r = await call('/api/calendar?days=2')
    expect(r.status).toBe(200)
    expect(r.nostore).toBe(true)
    expect(r.body).toContain('morning')
  })

  test('the calendar keeps ?from= within a year of today', async () => {
    const first = async (q: string) => ((json((await call(`/api/calendar?days=1&${q}`)).body).days as { key: string }[])[0]!).key
    const year = 366 * 86_400_000
    expect(Date.now() - Date.parse(`${await first('from=1900-01-01')}T12:00`)).toBeLessThanOrEqual(year + 2 * 86_400_000)
    expect(Date.parse(`${await first('from=2999-01-01')}T12:00`) - Date.now()).toBeLessThanOrEqual(year + 2 * 86_400_000)
  })

  test('the inventory, the file browser and the asset reader name an unknown bot and a missing ?bot=', async () => {
    for (const p of ['/api/bot-inventory', '/api/bot-files', '/api/bot-file', '/api/bot-asset']) {
      expect(await call(p)).toMatchObject({ status: 400, body: '{"error":"missing ?bot="}' })
      expect(await call(`${p}?bot=nope`)).toMatchObject({ status: 404, body: '{"error":"unknown agent: nope (unknown bot)"}' })
    }
  })

  test('the file browser reads a file, and maps its refusals to statuses', async () => {
    const r = await call('/api/bot-file?bot=alpha&path=notes.txt')
    expect(r.status).toBe(200)
    expect(r.nostore).toBe(true)
    expect(r.body).toContain('hello notes')
    expect((await call('/api/bot-file?bot=alpha&path=missing')).status).toBe(404)
    expect((await call('/api/bot-file?bot=alpha&path=../../bots/alpha.env')).status).toBe(403)
    expect((await call('/api/bot-asset?bot=alpha&path=notes.txt')).status).toBe(415)
  })

  test('the inventory of a known bot', async () => {
    const r = await call('/api/bot-inventory?bot=alpha')
    expect(r.status).toBe(200)
    expect(r.nostore).toBe(true)
    const inv = json(r.body)
    expect(inv.dir).toBe(join(home, 'brains', 'alpha'))
    expect(inv.userHome).toBe(homedir())
  })

  test('links: every bot in name order, or one', async () => {
    const all = json((await call('/api/links')).body)
    expect((all.bots as { bot: string }[]).map(b => b.bot)).toEqual(['a-b', 'alpha', 'beta'])
    const one = await call('/api/links?bot=alpha')
    expect(one.status).toBe(200)
    expect(one.body).toContain('http://127.0.0.1:9/')
    expect((await call('/api/links?bot=nope')).body).toBe('{"error":"unknown agent: nope (unknown bot)"}')
  })

  test('identity lists the agents, running or stopped, in name order', async () => {
    const r = await call('/api/identity')
    expect(r.nostore).toBe(true)
    expect(json(r.body).bots).toEqual([
      { name: 'a-b', status: 'stopped' }, { name: 'alpha', status: 'RUNNING' }, { name: 'beta', status: 'stopped' },
    ])
  })

  test('usage and telemetry read the bots\' transcripts, with no-store', async () => {
    const usage = await call('/api/usage')
    expect([usage.status, usage.nostore]).toEqual([200, true])
    expect(json(usage.body)).toHaveProperty('totals')
    const tele = await call('/api/telemetry?bot=alpha&sinceHours=5')
    expect([tele.status, tele.nostore]).toEqual([200, true])
    expect(json(tele.body)).toMatchObject({ sinceHours: 5 })
  })

  test('activity and the schedules answer, with no-store', async () => {
    for (const p of ['/api/activity?limit=5', '/api/activity?limit=5&bot=alpha', '/api/schedules']) {
      const r = await call(p)
      expect(r.status).toBe(200)
      expect(r.nostore).toBe(true)
    }
  })
})

describe('the terminal viewer', () => {
  test('sessions lists every bot with whether it runs', async () => {
    const r = await call('/api/terminal/sessions')
    expect(r.nostore).toBe(true)
    expect(json(r.body).bots).toEqual([{ name: 'a-b', running: false }, { name: 'alpha', running: true }, { name: 'beta', running: false }])
  })

  test('a stopped bot reads as stopped; it cannot be killed or typed into', async () => {
    const beta = json((await call('/api/terminal/beta')).body) as { attach: { host: string; command: string } }
    expect(beta).toMatchObject({ bot: 'beta', session: 'beta', running: false, adhoc: false, text: '' })
    // The command to open that session at a terminal on this computer comes from the server.
    expect(beta.attach.host).toBe(hostname().split('.')[0] || hostname())
    expect(beta.attach.command).toMatch(/^tmux (-S \S+ )?attach -t =beta$/)
    expect(await call('/api/terminal/nope')).toMatchObject({ status: 404, body: `{"error":"unknown agent or session 'nope'"}` })
    expect((await call('/api/terminal/beta/kill')).status).toBe(405)
    expect((await call('/api/terminal/beta/kill', { method: 'POST' })).status).toBe(403)
    expect(await call('/api/terminal/beta/send', post({ text: 'x' }))).toMatchObject({ status: 409, body: `{"error":"'beta' is not running (no tmux session 'beta')"}` })
    expect((await call('/api/terminal/spawn')).status).toBe(405)
  })
})

describe("a bot's restart, send-command and config", () => {
  test('restart: POST only, a checked name, and a daemon that knows its harness', async () => {
    expect((await call('/api/bot/alpha/restart')).status).toBe(405)
    expect(await call('/api/bot/a%20b/restart', { method: 'POST' })).toMatchObject({ status: 400, body: '{"error":"invalid agent name"}' })
    expect(await call('/api/bot/alpha/restart', { method: 'POST' })).toMatchObject({ status: 500, body: '{"error":"harness dir unknown on this daemon"}' })
  })

  test('send-command: refuses an agent that is not running, and an empty command', async () => {
    expect((await call('/api/bot/alpha/send-command')).status).toBe(405)
    expect((await call('/api/bot/a%20b/send-command', post({}))).status).toBe(400)
    const r = await call('/api/bot/beta/send-command', post({ command: '/clear' }))
    expect(r).toMatchObject({ status: 409, nostore: true })
    expect(json(r.body)).toMatchObject({ ok: false, reason: 'not-running' })
  })

  test('config: secrets masked unless revealed; a key set and unset', async () => {
    const masked = json((await call('/api/bot/alpha/config')).body).entries as { key: string; masked: boolean; value: string }[]
    expect(masked.find(e => e.key === 'TELEGRAM_BOT_TOKEN')).toMatchObject({ masked: true, value: '' })
    const shown = json((await call('/api/bot/alpha/config?reveal=1')).body).entries as { key: string; value: string }[]
    expect(shown.find(e => e.key === 'TELEGRAM_BOT_TOKEN')?.value).toBe('123:abcdefghijklmnopqrstuvwxyz')
    expect((await call('/api/bot/nope/config')).status).toBe(404)
    expect((await call('/api/bot/a%20b/config')).status).toBe(400)
    expect((await call('/api/bot/alpha/config', { method: 'PUT' })).status).toBe(405)
    expect((await call('/api/bot/alpha/config', post({ key: '1x' }))).status).toBe(400)
    expect(await call('/api/bot/alpha/config', post({ key: 'FOO', value: 'bar' }))).toMatchObject({ status: 200, nostore: true })
    expect(readFileSync(join(home, 'bots', 'alpha.env'), 'utf8')).toContain('FOO=bar')
    expect((await call('/api/bot/alpha/config', post({ key: 'FOO', unset: true }))).status).toBe(200)
    expect(readFileSync(join(home, 'bots', 'alpha.env'), 'utf8')).not.toContain('FOO=')
  })
})

describe('the app log and the manifest', () => {
  test('the app log takes JSON lines, reads them back and clears', async () => {
    expect(await call('/api/applog', { method: 'POST', body: 'x' })).toMatchObject({ status: 400, body: '{"error":"expected a JSON body"}' })
    expect((await call('/api/applog', post({ a: 1 }))).status).toBe(200)
    expect(json((await call('/api/applog')).body)).toMatchObject({ count: 1, entries: [{ a: 1 }] })
    expect(json((await call('/api/applog?clear=1')).body)).toEqual({ ok: true, cleared: true })
    expect(json((await call('/api/applog')).body)).toEqual({ count: 0, entries: [] })
  })

  test('the manifest names running bots first, and none to someone not signed in', async () => {
    const names = (r: { body: string }) => (json(r.body).shortcuts as { short_name: string }[]).map(s => s.short_name)
    expect(names(await call('/manifest.webmanifest'))).toEqual(['alpha', 'a-b', 'beta'])
    expect(names(await call('/manifest.webmanifest', {}, { access: 'login' }))).toEqual([])
  })

  test('the manifest is named for its host, so two machines install as two apps', async () => {
    expect(shortHost('Example-Mac-mini.local')).toBe('Example-Mac-mini')
    expect(shortHost('linuxbox.tail1234.ts.net')).toBe('linuxbox')
    expect(shortHost('m1')).toBe('m1')
    const m = (host: string) => JSON.parse(buildManifest([], host)) as { name: string; short_name: string }
    expect(m('linuxbox')).toMatchObject({ name: 'See Your AI · linuxbox', short_name: 'linuxbox · See Your AI' })
    expect(m('')).toMatchObject({ name: 'See Your AI', short_name: 'See Your AI' })
    // Served with this machine's name, and still cacheable (no no-store).
    const r = await call('/manifest.webmanifest')
    expect(json(r.body).name).toBe(`See Your AI · ${shortHost()}`)
    expect(r.nostore).toBe(false)
  })
})
