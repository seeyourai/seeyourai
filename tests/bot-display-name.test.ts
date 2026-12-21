// A bot's display name (agents/display-name.ts): what it allows, how it is kept (BOT_DISPLAY_NAME in the
// bot's own .env, nothing else changes), the route the Settings tab saves with (full access only), the
// CLI's `seeyourai bot rename`, what the lists and the phone feed carry, and how a page falls back to the
// ID when there is none.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRemoteFleet } from '../src/computers/fleet.ts'
import { checkDisplayName, DISPLAY_NAME_KEY, DISPLAY_NAME_MAX, displayNameOf, labelOf } from '../src/agents/display-name.ts'
import { renameBot } from '../src/agents/rename.ts'
import { botNameRoutes } from '../src/agents/name-routes.ts'
import { declaredLabel } from '../src/chat/feed.ts'
import { gatherBriefs } from '../src/agents/fleet.ts'
import { botDisplayName, botLabel, registerNames } from '../src/ui/bot-names.ts'
import { chipLabel } from '../src/ui/board-view.ts'
import { newestTelegramEvents } from '../src/ui/activity-rows.ts'
import { permissionItems } from '../src/ui/home-list.ts'
import { mkdtempSync } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')

describe('what a display name may be', () => {
  test('free text, tidied: whitespace folded, control characters gone, ends trimmed', () => {
    expect(checkDisplayName('Garden helper')).toEqual({ ok: true, name: 'Garden helper' })
    expect(checkDisplayName('  Garden \n\t helper  ')).toEqual({ ok: true, name: 'Garden helper' })
    expect(checkDisplayName('Ünïcødé 🌱 bot')).toEqual({ ok: true, name: 'Ünïcødé 🌱 bot' })
    expect(checkDisplayName("O'Brien's \"helper\"")).toEqual({ ok: true, name: "O'Brien's \"helper\"" })
  })
  test('empty, blank or missing = none (the ID shows)', () => {
    for (const v of ['', '   ', '\n', null, undefined]) expect(checkDisplayName(v)).toEqual({ ok: true, name: null })
  })
  test('too long, or not text, is refused', () => {
    expect(checkDisplayName('x'.repeat(DISPLAY_NAME_MAX)).ok).toBe(true)
    expect(checkDisplayName('x'.repeat(DISPLAY_NAME_MAX + 1)).ok).toBe(false)
    expect(checkDisplayName(42).ok).toBe(false)
    expect(checkDisplayName({ name: 'x' }).ok).toBe(false)
  })
  test('read from a declaration; none (or a broken one) is ""', () => {
    expect(displayNameOf({ [DISPLAY_NAME_KEY]: 'Garden helper' })).toBe('Garden helper')
    expect(displayNameOf({})).toBe('')
    expect(displayNameOf({ [DISPLAY_NAME_KEY]: 'x'.repeat(200) })).toBe('')
  })
  test('the label falls back to the ID', () => {
    expect(labelOf('helperbot', 'Garden helper')).toBe('Garden helper')
    expect(labelOf('helperbot')).toBe('helperbot')
    expect(labelOf('helperbot', '')).toBe('helperbot')
    expect(labelOf('helperbot', '   ')).toBe('helperbot')
  })
})

describe('renaming', () => {
  let root: string
  let bots: string
  const env = () => readFileSync(join(bots, 'helperbot.env'), 'utf8')
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-rename-')))
    bots = join(root, 'bots')
    mkdirSync(bots, { recursive: true })
    mkdirSync(join(root, 'helperbot'))
    writeFileSync(join(root, 'helperbot', 'CLAUDE.md'), 'mine')
    writeFileSync(join(bots, 'helperbot.env'), `# kept\nBOT_DIR=${join(root, 'helperbot')}\nTMUX_SESSION=helperbot\nSOME_UNKNOWN_KEY=keep me\n`)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('writes BOT_DISPLAY_NAME and nothing else; reads back the same; no file is added or moved', async () => {
    const before = env()
    const filesBefore = readdirSync(bots).sort()
    expect(await renameBot(bots, 'helperbot', "Garden helper's 2nd")).toBe("Garden helper's 2nd")
    expect(env().startsWith(before)).toBe(true)
    expect(env().slice(before.length)).toMatch(/^BOT_DISPLAY_NAME=.+\n$/)
    expect(declaredLabel(root, 'helperbot', bots)).toBe("Garden helper's 2nd")
    expect(readdirSync(bots).sort()).toEqual(filesBefore)
    // A second rename replaces the line where it stands.
    await renameBot(bots, 'helperbot', 'Kitchen helper')
    expect(env().match(/BOT_DISPLAY_NAME/g)).toHaveLength(1)
    expect(declaredLabel(root, 'helperbot', bots)).toBe('Kitchen helper')
  })
  test('empty, or the ID itself, takes it away: back to the ID', async () => {
    await renameBot(bots, 'helperbot', 'Garden helper')
    expect(await renameBot(bots, 'helperbot', '')).toBe('')
    expect(env()).not.toContain(DISPLAY_NAME_KEY)
    await renameBot(bots, 'helperbot', 'Garden helper')
    expect(await renameBot(bots, 'helperbot', 'helperbot')).toBe('')
    expect(env()).not.toContain(DISPLAY_NAME_KEY)
    expect(declaredLabel(root, 'helperbot', bots)).toBe('helperbot')
    expect(env()).toContain('SOME_UNKNOWN_KEY=keep me')
  })
  test('an unknown bot, a path-like ID or a bad name is refused and writes nothing', async () => {
    await expect(renameBot(bots, 'nobot', 'x')).rejects.toThrow('unknown agent')
    await expect(renameBot(bots, '../helperbot', 'x')).rejects.toThrow('invalid')
    await expect(renameBot(bots, 'helperbot', 'x'.repeat(DISPLAY_NAME_MAX + 1))).rejects.toThrow('at most')
    expect(env()).not.toContain(DISPLAY_NAME_KEY)
  })

  describe('the route', () => {
    const send = (body: unknown, access: 'full' | 'login' | 'host' = 'full', bot = 'helperbot', method = 'POST') => {
      const url = new URL(`http://127.0.0.1/api/bot/${bot}/display-name`)
      return botNameRoutes(new Request(url.href, { method, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), url, { access }, { botsDir: bots, seeyouraiHome: root })
    }
    test('saves it for a signed-in owner, and answers what it kept', async () => {
      const r = (await send({ name: '  Garden   helper ' }))!
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ ok: true, bot: 'helperbot', displayName: 'Garden helper' })
      expect(declaredLabel(root, 'helperbot', bots)).toBe('Garden helper')
      const back = (await send({ name: '' }))!
      expect(await back.json()).toEqual({ ok: true, bot: 'helperbot', displayName: '' })
      expect(env()).not.toContain(DISPLAY_NAME_KEY)
    })
    test('not from a signed-out or host-only caller, and nothing is written', async () => {
      for (const access of ['login', 'host'] as const) expect([access, ((await send({ name: 'Sneaky' }, access))!).status]).toEqual([access, 403])
      expect(env()).not.toContain(DISPLAY_NAME_KEY)
    })
    test('bad input is 400, an unknown bot 404, and only POST', async () => {
      expect(((await send({ name: 'x'.repeat(DISPLAY_NAME_MAX + 1) }))!).status).toBe(400)
      expect(((await send({ name: 7 }))!).status).toBe(400)
      expect(((await send(null))!).status).toBe(400)
      expect(((await send({ name: 'x' }, 'full', 'nobot'))!).status).toBe(404)
      expect(((await send({ name: 'x' }, 'full', 'helperbot', 'GET'))!).status).toBe(405)
      expect(env()).not.toContain(DISPLAY_NAME_KEY)
    })
    test('other paths are not its own', async () => {
      const url = new URL('http://127.0.0.1/api/bot/helperbot/config')
      expect(await botNameRoutes(new Request(url.href), url, { access: 'full' }, { botsDir: bots })).toBeNull()
    })
  })

  test('the bot list carries it, and leaves it out when there is none', async () => {
    let list = await gatherBriefs({ seeyouraiHome: root, botsDir: root, hasSession: async () => false })
    expect(list.bots.find(b => b.bot === 'helperbot')?.displayName).toBeUndefined()
    await renameBot(bots, 'helperbot', 'Garden helper')
    list = await gatherBriefs({ seeyouraiHome: root, botsDir: root, hasSession: async () => false })
    const b = list.bots.find(x => x.bot === 'helperbot')
    expect(b?.bot).toBe('helperbot')
    expect(b?.displayName).toBe('Garden helper')
  })

  test('seeyourai bot rename sets it, "" clears it, a bad bot fails', async () => {
    const cli = async (...args: string[]) => {
      const proc = Bun.spawn(['bun', CLI, 'bot', 'rename', ...args], {
        env: { ...process.env, HOME: root, SEEYOURAI_HOME: root, SEEYOURAI_TEST_SANDBOX: '1' },
        stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
      })
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      return { code, out: stdout + stderr }
    }
    const set = await cli('helperbot', 'Garden helper')
    expect(set.code).toBe(0)
    expect(set.out).toContain('Garden helper')
    expect(declaredLabel(root, 'helperbot', bots)).toBe('Garden helper')
    // Unquoted words are one name.
    expect((await cli('helperbot', 'Kitchen', 'helper')).code).toBe(0)
    expect(declaredLabel(root, 'helperbot', bots)).toBe('Kitchen helper')
    const clear = await cli('helperbot', '')
    expect(clear.code).toBe(0)
    expect(env()).not.toContain(DISPLAY_NAME_KEY)
    const bad = await cli('nobot', 'x')
    expect(bad.code).not.toBe(0)
    expect(bad.out).toContain('unknown agent')
    expect((await cli('helperbot')).code).not.toBe(0)
  }, 30_000)
})

describe('on the page', () => {
  afterEach(() => registerNames([{ bot: 'helperbot' }, { bot: 'helperbot@demo-host' }, { bot: 'otherbot' }]))

  test('botLabel is the display name, else the ID (or what the page passes)', () => {
    expect(botLabel('otherbot')).toBe('otherbot')
    expect(botLabel('otherbot@demo-host', 'otherbot')).toBe('otherbot')
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper' }, { bot: 'helperbot@demo-host', displayName: 'Shed helper' }])
    expect(botLabel('helperbot')).toBe('Garden helper')
    expect(botLabel('helperbot@demo-host', 'helperbot')).toBe('Shed helper')
    expect(botDisplayName('helperbot')).toBe('Garden helper')
    expect(botDisplayName('otherbot')).toBe('')
  })
  test('a list without it takes an old one away (renamed back)', () => {
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper' }])
    registerNames([{ bot: 'helperbot' }])
    expect(botLabel('helperbot')).toBe('helperbot')
  })
  test('board chips, Home lines and Telegram rows name the bot by it', () => {
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper' }])
    expect(chipLabel('@helperbot', 'otherbot', botLabel)).toBe('Garden helper')
    expect(chipLabel('@otherbot', 'helperbot', botLabel)).toBe('otherbot')
    expect(chipLabel('@human', 'helperbot', botLabel)).toBe('needs input')
    expect(chipLabel('@helperbot', 'otherbot')).toBe('helperbot')
    const warn = { permissions: { warning: 'w' } } as unknown as { permissions: never }
    expect(permissionItems([{ bot: 'helperbot', displayName: 'Garden helper', ...warn }], b => `/bot/${b}`)[0]!.title).toBe('Garden helper skips nearly all permission checks')
    expect(permissionItems([{ bot: 'helperbot', ...warn }], b => `/bot/${b}`)[0]!.title).toBe('helperbot skips nearly all permission checks')
    const tg = { source: 'telegram', direction: 'out' as const, text: 'hi', ts: '2026-01-01T00:00:00Z' }
    expect(newestTelegramEvents([{ bot: 'helperbot', displayName: 'Garden helper', lastActivity: tg }])[0]!.text).toBe('Garden helper → hi')
    expect(newestTelegramEvents([{ bot: 'helperbot', lastActivity: tg }])[0]!.text).toBe('helperbot → hi')
  })
})

describe('a bot on another computer', () => {
  const peer = { name: 'demo-host', ip: '127.0.0.1', port: 1, reachable: true, self: false, version: '1', bots: [{ name: 'helperbot', status: 'RUNNING' }] }
  test('its display name crosses, checked again; junk and an older host that sends none show none', async () => {
    const body = { bots: [
      { bot: 'helperbot', running: true, displayName: '  Shed \n helper ' },
      { bot: 'b', running: true, displayName: 'x'.repeat(DISPLAY_NAME_MAX + 1) },
      { bot: 'c', running: true, displayName: 7 },
      { bot: 'd', running: true },
    ] }
    const rf = createRemoteFleet({ peers: async () => [peer], fetch: async () => Response.json(body), log: () => {} })
    const r = await rf.get()
    expect(r.bots.map(b => [b.bot, b.displayName])).toEqual([['helperbot@demo-host', 'Shed helper'], ['b@demo-host', undefined], ['c@demo-host', undefined], ['d@demo-host', undefined]])
  })
})

describe('drawn', () => {
  // Imported by a computed name: a browser file, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const row = async (extra: Record<string, unknown>) => {
    const { BotRow } = (await ui('views/HomeView.tsx')) as { BotRow: (p: { b: Record<string, unknown>; now: Date }) => ReactElement }
    return renderToStaticMarkup(createElement(BotRow, { b: { bot: 'helperbot', running: true, channels: [], ...extra }, now: new Date() }))
  }
  afterEach(() => registerNames([{ bot: 'helperbot' }]))
  test('a Home row shows its ID until it has a display name, then the name, with the ID as its tooltip', async () => {
    expect(await row({})).toContain('class="botrow-name">helperbot<')
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper' }])
    const named = await row({ displayName: 'Garden helper' })
    expect(named).toContain('title="helperbot">Garden helper<')
    expect(named).not.toContain('>helperbot<')
  })
})
