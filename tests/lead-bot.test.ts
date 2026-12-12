// The lead bot (lib/bot/lead-bot.ts): one named line in the install's config, never a gate. What it
// allows, the route the Settings tab saves with (full access only), `seeyourai bot lead`, the `lead` flag on
// the bot list, the pinned/first order, and the star and the letters a picture wears.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { botLeadRoutes } from '../src/commands/bot-lead.ts'
import { leadBot, leadNamed, LEAD_KEY, setLeadBot } from '../src/lib/bot/lead-bot.ts'
import { initialsOf, initialsOfName } from '../src/lib/bot/picture.ts'
import { isLead, leadFirst, pinLead } from '../src/ui/bot-list.ts'
import { decidePicture } from '../src/ui/bot-picture.ts'
import { registerNames } from '../src/ui/bot-names.ts'
import { mkdtempSync } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')

let root: string
let bots: string
const config = () => { try { return readFileSync(join(root, 'config'), 'utf8') } catch { return '' } }
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-lead-')))
  bots = join(root, 'bots')
  mkdirSync(bots, { recursive: true })
  for (const id of ['gardenbot', 'helperbot', 'tripbot']) {
    mkdirSync(join(root, 'brains', id), { recursive: true })
    writeFileSync(join(bots, `${id}.env`), `BOT_DIR=${join(root, 'brains', id)}\nTMUX_SESSION=${id}\n`)
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('who the lead is', () => {
  test('none until one is chosen', () => {
    expect(leadBot(root, bots)).toBeNull()
    expect(leadNamed(root)).toBe('')
  })
  test('choosing writes ONE line to the install config and keeps the rest; choosing another replaces it', async () => {
    writeFileSync(join(root, 'config'), '# mine\nTELEGRAM_ADMIN_CHAT_ID=1\n')
    expect(await setLeadBot(root, bots, 'gardenbot')).toBe('gardenbot')
    expect(config()).toBe('# mine\nTELEGRAM_ADMIN_CHAT_ID=1\nLEAD_BOT=gardenbot\n')
    expect(leadBot(root, bots)).toBe('gardenbot')
    await setLeadBot(root, bots, 'tripbot')
    expect(config().match(/LEAD_BOT/g)).toHaveLength(1)
    expect(leadBot(root, bots)).toBe('tripbot')
  })
  test('works with no config file yet, and clearing takes the line away', async () => {
    await setLeadBot(root, bots, 'helperbot')
    expect(config()).toBe('LEAD_BOT=helperbot\n')
    expect(await setLeadBot(root, bots, null)).toBeNull()
    expect(config()).not.toContain(LEAD_KEY)
    expect(leadBot(root, bots)).toBeNull()
  })
  test('a lead that no longer exists is no lead', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    rmSync(join(bots, 'gardenbot.env'))
    expect(leadBot(root, bots)).toBeNull()
    expect(leadNamed(root)).toBe('gardenbot')
  })
  test('an unknown bot (404) or a path-like name (400) is refused and writes nothing', async () => {
    await expect(setLeadBot(root, bots, 'nobot')).rejects.toMatchObject({ status: 404 })
    await expect(setLeadBot(root, bots, '../gardenbot')).rejects.toMatchObject({ status: 400 })
    expect(config()).toBe('')
  })
})

describe('the route', () => {
  const send = (body: unknown, access: 'full' | 'login' | 'host' = 'full', bot = 'gardenbot', method = 'POST') => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/lead`)
    return botLeadRoutes(new Request(url.href, { method, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), url, access === 'full' ? { access, via: 'session', signIn: true } : { access }, { botsDir: bots, seeyouraiHome: root })
  }
  test('200: make it the lead, then another replaces it, then stop', async () => {
    let r = (await send({ lead: true }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, bot: 'gardenbot', lead: 'gardenbot', fullScope: false })
    r = (await send({ lead: true }, 'full', 'tripbot'))!
    expect(await r.json()).toEqual({ ok: true, bot: 'tripbot', lead: 'tripbot', fullScope: false })
    // Stop on a bot that is not the lead changes nothing.
    r = (await send({ lead: false }, 'full', 'gardenbot'))!
    expect(await r.json()).toEqual({ ok: true, bot: 'gardenbot', lead: 'tripbot', fullScope: false })
    r = (await send({ lead: false }, 'full', 'tripbot'))!
    expect(await r.json()).toEqual({ ok: true, bot: 'tripbot', lead: null, fullScope: false })
    expect(config()).not.toContain(LEAD_KEY)
  })
  test('403: not from a signed-out or host-only caller, and nothing is written', async () => {
    for (const access of ['login', 'host'] as const) expect([access, ((await send({ lead: true }, access))!).status]).toEqual([access, 403])
    expect(config()).toBe('')
  })
  test('403: an agent on this computer cannot make itself (or another) the lead; only the owner\'s signed-in session can', async () => {
    const url = new URL('http://127.0.0.1/api/bot/gardenbot/lead')
    const r = await botLeadRoutes(new Request(url.href, { method: 'POST', body: JSON.stringify({ lead: true }) }), url, { access: 'full', via: 'loopback', signIn: true }, { botsDir: bots, seeyouraiHome: root })
    expect(r!.status).toBe(403)
    expect(config()).toBe('')
  })
  test('400: bad input; 404: unknown bot; 405: only POST', async () => {
    expect(((await send({ lead: 'yes' }))!).status).toBe(400)
    expect(((await send({}))!).status).toBe(400)
    expect(((await send(null))!).status).toBe(400)
    expect(((await send({ lead: true }, 'full', '..%2Fx'))!).status).toBe(400)
    expect(((await send({ lead: true }, 'full', 'nobot'))!).status).toBe(404)
    expect(((await send({ lead: true }, 'full', 'gardenbot', 'GET'))!).status).toBe(405)
    expect(config()).toBe('')
  })
  test('other paths are not its own', async () => {
    const url = new URL('http://127.0.0.1/api/bot/gardenbot/config')
    expect(await botLeadRoutes(new Request(url.href), url, { access: 'full' }, { botsDir: bots })).toBeNull()
  })

  test('the bot list flags it on that bot only, and not at all with none', async () => {
    const voice = { availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, voices: [] } }), pending: 0, close: async () => {} } as unknown as VoiceService
    const web = webRoute({ port: 0, seeyouraiHome: root, hasSession: async () => false, voice, version: '2026.12.22', remotePeers: async () => [] })
    const list = async () => ((await (await web(new Request('http://h/api/bots?local=1')))!.json()) as { bots: { bot: string; lead?: boolean }[] }).bots
    expect((await list()).some(b => 'lead' in b)).toBe(false)
    await setLeadBot(root, bots, 'helperbot')
    expect((await list()).filter(b => b.lead).map(b => b.bot)).toEqual(['helperbot'])
    rmSync(join(bots, 'helperbot.env'))
    expect((await list()).some(b => b.lead)).toBe(false)
  })
})

test('seeyourai bot lead: shows, sets, clears; a bad bot fails', async () => {
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn(['bun', CLI, 'bot', 'lead', ...args], {
      env: { ...process.env, HOME: root, SEEYOURAI_HOME: root, SEEYOURAI_TEST_SANDBOX: '1' },
      stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { code, out: stdout + stderr }
  }
  expect((await cli()).out).toContain('No lead agent')
  const set = await cli('gardenbot')
  expect(set.code).toBe(0)
  expect(leadBot(root, bots)).toBe('gardenbot')
  expect((await cli()).out).toContain('Your lead agent is gardenbot')
  const bad = await cli('nobot')
  expect(bad.code).not.toBe(0)
  expect(bad.out).toContain('unknown agent')
  expect((await cli('--clear')).code).toBe(0)
  expect(leadBot(root, bots)).toBeNull()
  expect((await cli('a', 'b')).code).not.toBe(0)
}, 30_000)

describe('on the page', () => {
  const b = (bot: string, lead?: boolean, remote?: object) => ({ bot, ...(lead ? { lead } : {}), ...(remote ? { remote } : {}) })
  test('the lead is first in its group, the rest keep their order; no lead changes nothing', () => {
    expect(leadFirst([b('helperbot'), b('tripbot'), b('gardenbot', true)]).map(x => x.bot)).toEqual(['gardenbot', 'helperbot', 'tripbot'])
    expect(leadFirst([b('helperbot'), b('tripbot')]).map(x => x.bot)).toEqual(['helperbot', 'tripbot'])
  })
  test('pinning takes it out of the groups (alone), leaving the others as they were', () => {
    const groups = [{ host: 'demo-host', bots: [b('gardenbot', true), b('helperbot')] }, { host: 'other-host', bots: [b('tripbot')] }]
    const p = pinLead(groups)
    expect(p.lead?.bot).toBe('gardenbot')
    expect(p.groups.map(g => g.bots.map(x => x.bot))).toEqual([['helperbot'], ['tripbot']])
    expect(pinLead([{ bots: [b('helperbot')] }]).lead).toBeNull()
  })
  test('a bot on another computer is never the lead, even if its host flags one', () => {
    expect(isLead(b('gardenbot@demo-host', true, { host: 'demo-host' }))).toBe(false)
    expect(pinLead([{ bots: [b('gardenbot@demo-host', true, { host: 'demo-host' })] }]).lead).toBeNull()
  })

  test('letters come from the display name: two words are their initials, one word its first two letters, none the ID', () => {
    expect(initialsOfName('helperbot', 'Garden helper')).toBe('GH')
    expect(initialsOfName('helperbot', '  garden   Helper bot ')).toBe('GH')
    expect(initialsOfName('helperbot', 'Sprout')).toBe('SP')
    expect(initialsOfName('helperbot', '🌱 Sprout')).toBe('SP')
    expect(initialsOfName('helperbot', '')).toBe(initialsOf('helperbot'))
    expect(initialsOfName('helperbot', null)).toBe('HE')
    expect(initialsOfName('helperbot@demo-host')).toBe('HE')
  })
  test('a picture with nothing chosen wears them; its colour stays the ID\'s, so a rename does not recolour it', () => {
    const plain = decidePicture({ bot: 'helperbot' })
    const named = decidePicture({ bot: 'helperbot', displayName: 'Garden helper' })
    expect(plain).toMatchObject({ kind: 'text', text: 'HE' })
    expect(named).toMatchObject({ kind: 'text', text: 'GH', color: (plain as { color: string }).color })
    expect(decidePicture({ bot: 'helperbot', picture: 'text:ZZ:rose', displayName: 'Garden helper' })).toMatchObject({ text: 'ZZ' })
  })
  test('BotPicture draws the star only for the lead, and the display name\'s letters', async () => {
    registerNames([{ bot: 'helperbot', displayName: 'Garden helper' }])
    const ui = (f: string) => import(`../src/ui/${f}`)
    const { BotPicture } = (await ui('components/BotPicture.tsx')) as { BotPicture: (p: Record<string, unknown>) => import('react').ReactElement }
    const plain = renderToStaticMarkup(createElement(BotPicture, { bot: 'helperbot' }))
    const star = renderToStaticMarkup(createElement(BotPicture, { bot: 'helperbot', lead: true }))
    expect(plain).toContain('>GH<')
    expect(plain).not.toContain('lead-star')
    expect(star).toContain('data-testid="lead-star"')
    registerNames([{ bot: 'helperbot' }])
  })
})
