// Remembering every seeyourai computer seen, so an offline one is listed instead of
// vanishing, and hiding one so nothing here contacts it: the store
// (lib/system/known-computers.ts), the daemon's list over it (computers/services.ts),
// GET /api/peers and POST /api/peers/forget|hide|unhide, discovery, the fleet and chat to
// other computers, mail to `bot@host`, and the CLI's discover text. Discovery, fetch and
// the clock are stubs: nothing touches the tailnet.

import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  computersFile, forgetComputer, hiddenComputer, hiddenIn, LAST_SEEN_STEP_MS, notAnswering, readKnownComputers, rememberSeen, saveKnownComputers,
  setHidden, type SeenComputer,
} from '../src/lib/system/known-computers.ts'
import { createRemoteServices, type PeersResult } from '../src/computers/services.ts'
import { discover, formatDiscoverText, offlinePeer, withRemembered, type DiscoverResult, type PeerRecord } from '../src/commands/discover.ts'
import { routeMessage } from '../src/mail/store.ts'
import type { RouteCtx } from '../src/access/require.ts'
import type { HostVerifier } from '../src/access/host-credential.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { computerState } from '../src/ui/format.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { mkdtempSync } from './tmp'

const T0 = Date.parse('2026-12-05T09:00:00Z')
const H = 3_600_000
const realFetch = globalThis.fetch

const homes: string[] = []
const newHome = () => { const h = mkdtempSync(join(tmpdir(), 'known-computers-')); homes.push(h); return h }
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }) })

const self: PeerRecord = { name: 'demo-host', ip: '100.64.0.1', os: 'macOS', port: 4300, reachable: true, version: '2026.12.1', rttMs: 1, self: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
const m1: PeerRecord = { name: 'demo-mac', ip: '100.64.0.2', os: 'macOS', port: 4300, reachable: true, online: true, version: '2026.12.1', rttMs: 9, hostname: 'demo-mac', bots: [{ name: 'notesbot', status: 'RUNNING' }] }
const linux: PeerRecord = { name: 'demo-linux', ip: '100.64.0.3', os: 'linux', port: 4300, reachable: true, online: true, version: '2026.12.1', rttMs: 14, hostname: 'demo-linux', bots: [{ name: 'buildbot', status: 'RUNNING' }, { name: 'testbot', status: 'stopped' }] }

describe('the store', () => {
  test('a new computer is remembered with its name, address, version, bots and when', () => {
    const r = rememberSeen([], [m1], T0)
    expect(r.changed).toBe(true)
    expect(r.known).toEqual([{ name: 'demo-mac', hostname: 'demo-mac', ip: '100.64.0.2', port: 4300, os: 'macOS', version: '2026.12.1', bots: [{ name: 'notesbot', status: 'RUNNING' }], lastSeen: new Date(T0).toISOString() }])
  })

  test('this computer itself is never remembered', () => {
    expect(rememberSeen([], [self as SeenComputer], T0)).toEqual({ known: [], changed: false })
  })

  test('nothing new and seen recently: not worth a write', () => {
    const { known } = rememberSeen([], [m1], T0)
    expect(rememberSeen(known, [m1], T0 + LAST_SEEN_STEP_MS - 1).changed).toBe(false)
  })

  test('last seen moves on by a step: written', () => {
    const { known } = rememberSeen([], [m1], T0)
    const r = rememberSeen(known, [m1], T0 + LAST_SEEN_STEP_MS)
    expect(r.changed).toBe(true)
    expect(r.known[0]!.lastSeen).toBe(new Date(T0 + LAST_SEEN_STEP_MS).toISOString())
  })

  test('a new bot, version or address is written at once', () => {
    const { known } = rememberSeen([], [m1], T0)
    expect(rememberSeen(known, [{ ...m1, bots: [...m1.bots!, { name: 'newbot', status: 'RUNNING' }] }], T0 + 1).changed).toBe(true)
    expect(rememberSeen(known, [{ ...m1, version: '2026.12.2' }], T0 + 1).changed).toBe(true)
    expect(rememberSeen(known, [{ ...m1, ip: '100.64.0.9' }], T0 + 1).changed).toBe(true)
  })

  test('what an older computer does not say keeps its remembered value', () => {
    const { known } = rememberSeen([], [m1], T0)
    const r = rememberSeen(known, [{ name: 'demo-mac', ip: '100.64.0.2', port: 4300 }], T0 + 1)
    expect(r.changed).toBe(false)
    expect(r.known[0]!.bots).toEqual([{ name: 'notesbot', status: 'RUNNING' }])
  })

  test('its node id is remembered for when it is off, kept when a look gives none, and moves with a rename', () => {
    const { known } = rememberSeen([], [{ ...m1, nodeId: 'n-mac' }], T0)
    expect(known[0]!.nodeId).toBe('n-mac')
    expect(offlinePeer(known[0]!).nodeId).toBe('n-mac')
    expect(rememberSeen(known, [m1], T0 + 1).known[0]!.nodeId).toBe('n-mac')
    expect(rememberSeen(known, [{ ...m1, ip: linux.ip }], T0 + 1).known[0]!.nodeId).toBeUndefined()
    const renamed = rememberSeen(known, [{ ...m1, name: 'demo-new', nodeId: 'n-mac' }], T0 + 1).known
    expect(renamed.map(c => [c.name, c.nodeId])).toEqual([['demo-mac', undefined], ['demo-new', 'n-mac']])
    expect(rememberSeen([], [m1], T0).known[0]!.nodeId).toBeUndefined()
  })

  test('names compare case-blind', () => {
    const { known } = rememberSeen([], [m1], T0)
    expect(notAnswering(known, ['DEMO-MAC'])).toEqual([])
    expect(forgetComputer(known, 'Demo-Mac')).toEqual({ known: [], removed: true })
    expect(forgetComputer(known, 'demo-linux').removed).toBe(false)
  })

  test('saved atomically and read back; none when there is no file', async () => {
    const home = newHome()
    expect(readKnownComputers(home)).toEqual([])
    const { known } = rememberSeen([], [linux, m1], T0)
    await saveKnownComputers(home, known)
    expect(readKnownComputers(home)).toEqual(known)
    expect(readdirSync(home)).toEqual(['computers.json']) // no temp file left behind
  })

  test('a damaged file reads as none, and says so', () => {
    const home = newHome()
    writeFileSync(computersFile(home), '{ not json')
    const said: string[] = []
    const was = console.error
    console.error = (m: string) => { said.push(m) }
    try { expect(readKnownComputers(home)).toEqual([]) } finally { console.error = was }
    expect(said.join('')).toContain('damaged')
  })
})

// The daemon's list, through the routes the dashboard calls.
function dashboard(home: string, find: () => Promise<PeerRecord[]>, clock: { t: number }) {
  const voice = { availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, voices: [] } }), pending: 0, close: async () => {} } as unknown as VoiceService
  const remote = createRemoteServices({ port: 4300, seeyouraiHome: home, findComputers: find, now: () => clock.t, remotePeers: async () => [] })
  // The computers this one trusts for mail (access/mail-trust): demo-mac and demo-linux.
  const trusted: Record<string, string> = { '100.64.0.2': 'demo-mac', '100.64.0.3': 'demo-linux' }
  const verifyHost: HostVerifier = async ip => {
    const name = trusted[(ip ?? '').replace(/^::ffff:/, '')]
    return name ? { kind: 'listed', name, aliases: [name, ip!], chat: false } : { kind: 'unknown' }
  }
  const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice, remote, verifyHost, mailTrustMigration: async () => {} } as Parameters<typeof webRoute>[0])
  const post = (path: string, body: unknown, method = 'POST', ctx?: RouteCtx) =>
    web(new Request(`http://h${path}`, method === 'POST' ? { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : { method }), ctx)
  return {
    peers: async () => (await (await web(new Request('http://h/api/peers')))!.json()) as PeersResult,
    forget: (body: unknown, method = 'POST') => post('/api/peers/forget', body, method),
    hide: (body: unknown, method = 'POST', ctx?: RouteCtx) => post('/api/peers/hide', body, method, ctx),
    unhide: (body: unknown) => post('/api/peers/unhide', body),
    /** A request as another computer's daemon makes it (dialled by address, with its call header), from `ctx`'s address. */
    /** A GET as a browser makes it, from `ctx`'s address. */
    browse: (path: string, ctx: RouteCtx) => web(new Request(`http://100.64.0.1:4300${path}`, { headers: { host: '100.64.0.1:4300' } }), ctx),
    call: (path: string, ctx: RouteCtx, body?: unknown) => {
      const headers = { host: '100.64.0.1:4300', 'x-seeyourai-call': 'host', 'content-type': 'application/json' }
      return web(new Request(`http://100.64.0.1:4300${path}`, body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers }), ctx)
    },
  }
}

/** Make the list unsaveable (a folder where the file goes: the rename onto it fails), and back. */
function blockSaving(home: string): () => void {
  if (existsSync(computersFile(home))) renameSync(computersFile(home), join(home, 'kept.json'))
  mkdirSync(computersFile(home))
  return () => {
    rmdirSync(computersFile(home))
    if (existsSync(join(home, 'kept.json'))) renameSync(join(home, 'kept.json'), computersFile(home))
  }
}

/** What `f` writes to console.error. */
async function stderrOf(f: () => Promise<unknown>): Promise<string[]> {
  const said: string[] = []
  const was = console.error
  console.error = (m: string) => { said.push(String(m)) }
  try { await f() } finally { console.error = was }
  return said
}

describe('GET /api/peers', () => {
  test('remembers, then lists a computer that stops answering as offline with its last-known bots', async () => {
    const home = newHome()
    const clock = { t: T0 }
    let answering = [self, m1, linux]
    const d = dashboard(home, async () => answering, clock)

    const first = await d.peers()
    expect(first.peers.map(p => [p.name, p.reachable])).toEqual([['demo-host', true], ['demo-mac', true], ['demo-linux', true]])
    expect(readKnownComputers(home).map(c => c.name)).toEqual(['demo-linux', 'demo-mac'])

    answering = [self, m1]
    clock.t = T0 + 3 * H // past the cache: a real probe
    const later = await d.peers()
    expect(later.peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac', 'demo-linux'])
    const off = later.peers.find(p => p.name === 'demo-linux')!
    expect(off).toMatchObject({ reachable: false, online: false, self: false, ip: '100.64.0.3', port: 4300, os: 'linux', version: '2026.12.1', lastSeen: new Date(T0).toISOString() })
    expect(off.bots).toEqual([{ name: 'buildbot', status: 'offline' }, { name: 'testbot', status: 'offline' }])
    expect(computerState(off, clock.t)).toBe('Offline · last seen 3h 0m ago')
  })

  test('backward compatible: an answering computer keeps every field it had, plus lastSeen', async () => {
    const home = newHome()
    const d = dashboard(home, async () => [self, m1], { t: T0 })
    const { peers } = await d.peers()
    expect(peers[1]).toEqual({ ...m1, self: false, lastSeen: new Date(T0).toISOString() })
    expect(peers[0]).toMatchObject({ name: 'demo-host', self: true, reachable: true, rttMs: 1, bots: self.bots })
  })

  test('the file is written only when something changed', async () => {
    const home = newHome()
    const clock = { t: T0 }
    const d = dashboard(home, async () => [self, m1], clock)
    await d.peers()
    const before = statSync(computersFile(home)).ino
    clock.t = T0 + 2 * 60_000 // a fresh probe, inside the last-seen step: nothing to write
    await d.peers()
    expect(statSync(computersFile(home)).ino).toBe(before)
    clock.t = T0 + LAST_SEEN_STEP_MS + 2 * 60_000
    await d.peers()
    expect(statSync(computersFile(home)).ino).not.toBe(before) // an atomic write is a new file
  })

  test('a computer seen by an earlier daemon is listed offline from the first answer', async () => {
    const home = newHome()
    await saveKnownComputers(home, rememberSeen([], [linux], T0 - 5 * H).known)
    const d = dashboard(home, async () => [self], { t: T0 })
    const { peers } = await d.peers()
    expect(peers.map(p => [p.name, p.reachable, p.lastSeen])).toEqual([
      ['demo-host', true, new Date(T0).toISOString()],
      ['demo-linux', false, new Date(T0 - 5 * H).toISOString()],
    ])
  })

  test('discovery finding nothing never shows this computer offline', async () => {
    const home = newHome()
    const clock = { t: T0 }
    let answering = [self, m1]
    const d = dashboard(home, async () => answering, clock)
    await d.peers()
    answering = []
    clock.t = T0 + H
    expect((await d.peers()).peers.map(p => [p.name, p.reachable])).toEqual([['demo-mac', false]])
  })
})

describe('POST /api/peers/forget', () => {
  test('forgets an offline computer: gone from the list and the file', async () => {
    const home = newHome()
    const clock = { t: T0 }
    let answering = [self, m1, linux]
    const d = dashboard(home, async () => answering, clock)
    await d.peers()
    answering = [self, m1]
    clock.t = T0 + H
    await d.peers()

    const r = (await d.forget({ name: 'demo-linux' }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, forgotten: 'demo-linux' })
    expect(readKnownComputers(home).map(c => c.name)).toEqual(['demo-mac'])
    expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac']) // the cached answer too
    clock.t = T0 + 2 * H
    expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac'])

    // If it ever answers again, it is remembered again.
    answering = [self, m1, linux]
    clock.t = T0 + 3 * H
    await d.peers()
    expect(readKnownComputers(home).map(c => c.name)).toEqual(['demo-linux', 'demo-mac'])
  })

  test('refuses a computer that is online, one it does not know, no name, and a GET', async () => {
    const home = newHome()
    const d = dashboard(home, async () => [self, m1], { t: T0 })
    await d.peers()
    expect((await d.forget({ name: 'demo-mac' }))!.status).toBe(409)
    expect((await d.forget({ name: 'demo-nowhere' }))!.status).toBe(404)
    expect((await d.forget({}))!.status).toBe(400)
    expect((await d.forget(null, 'GET'))!.status).toBe(405)
    expect(readKnownComputers(home).map(c => c.name)).toEqual(['demo-mac'])
  })
})

describe('seeyourai discover', () => {
  const up: DiscoverResult = { name: 'demo-mac', ip: '100.64.0.2', os: 'macOS', port: 4300, reachable: true, online: true, version: '2026.12.1', rttMs: 9 }

  test('a computer seen before that does not answer is listed offline, with when and what it had', async () => {
    const home = newHome()
    await saveKnownComputers(home, rememberSeen([], [m1, linux], T0 - 3 * H).known)
    const rows = withRemembered([up], home)
    expect(rows.map(r => [r.name, r.reachable])).toEqual([['demo-mac', true], ['demo-linux', false]])
    const text = formatDiscoverText(rows, 4300, T0)
    expect(text).toContain('○ offline  demo-linux')
    expect(text).toContain('last seen 3h ago · had buildbot, testbot')
    expect(text).toContain('1 seeyourai instance up on :4300 · 1 computer seen before not answering')
  })

  test('with --all, the remembered row replaces the bare tailnet one', async () => {
    const home = newHome()
    await saveKnownComputers(home, rememberSeen([], [linux], T0 - H).known)
    const bare: DiscoverResult = { name: 'demo-linux', ip: '100.64.0.3', os: 'linux', port: 4300, reachable: false, online: false }
    const rows = withRemembered([up, bare], home)
    expect(rows.filter(r => r.name === 'demo-linux')).toHaveLength(1)
    expect(rows.find(r => r.name === 'demo-linux')!.lastSeen).toBe(new Date(T0 - H).toISOString())
  })

  test('no file: the list is what answered, unchanged', () => {
    const home = newHome()
    expect(withRemembered([up], home)).toEqual([up])
    expect(existsSync(computersFile(home))).toBe(false) // the CLI only reads
  })
})

describe('when the list cannot be saved', () => {
  test('forget says so (500) and the computer stays; it works once saving does', async () => {
    const home = newHome()
    await saveKnownComputers(home, rememberSeen([], [linux], T0 - H).known)
    const d = dashboard(home, async () => [self], { t: T0 })
    await d.peers()
    const unblock = blockSaving(home)
    let r!: Response
    const said = await stderrOf(async () => { r = (await d.forget({ name: 'demo-linux' }))! })
    expect(r.status).toBe(500)
    expect(((await r.json()) as { error: string }).error).toContain('demo-linux is not forgotten')
    expect(said).toEqual([]) // said to the operator, not only to the log
    expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host', 'demo-linux'])
    unblock()
    expect((await d.forget({ name: 'demo-linux' }))!.status).toBe(200)
    expect(readKnownComputers(home)).toEqual([])
  })

  test('a probe that cannot save says so once, not on every probe, and says when it saves again', async () => {
    const home = newHome()
    const unblock = blockSaving(home)
    const clock = { t: T0 }
    let bots = 0
    // Something new every probe (another bot), so every probe has something to write.
    const d = dashboard(home, async () => [self, { ...m1, bots: Array.from({ length: ++bots }, (_, i) => ({ name: `bot${i}`, status: 'RUNNING' })) }], clock)
    const said = await stderrOf(async () => {
      for (let i = 0; i < 3; i++) {
        clock.t = T0 + i * H
        expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac']) // still listed
      }
    })
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('could not save the list of computers seen')
    unblock()
    clock.t = T0 + 3 * H
    const after = await stderrOf(() => d.peers())
    expect(after).toEqual(['computers: the list of computers seen is saved again'])
    expect(readKnownComputers(home)[0]!.bots).toHaveLength(4)
  })

  test('hide says so (500) and nothing is hidden', async () => {
    const home = newHome()
    const d = dashboard(home, async () => [self, m1], { t: T0 })
    await d.peers()
    blockSaving(home)
    const r = (await d.hide({ name: 'demo-mac' }))!
    expect(r.status).toBe(500)
    expect(((await r.json()) as { error: string }).error).toContain('demo-mac is not hidden')
    expect((await d.peers()).hidden).toEqual([])
    expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac'])
  })
})

describe('hiding a computer', () => {
  afterEach(() => { globalThis.fetch = realFetch })

  test('the store: hidden is kept, survives being seen again, and the one check matches it by name, hostname or address', () => {
    const { known } = rememberSeen([], [m1, linux], T0)
    const hid = setHidden(known, 'DEMO-LINUX', true)
    expect(hid.found).toBe(true)
    expect(hid.known.find(c => c.name === 'demo-linux')!.hidden).toBe(true)
    expect(setHidden(known, 'demo-nowhere', true).found).toBe(false)
    // Seen again, changed: still hidden.
    const again = rememberSeen(hid.known, [{ ...linux, version: '2026.12.9' }], T0 + H).known
    expect(again.find(c => c.name === 'demo-linux')).toMatchObject({ hidden: true, version: '2026.12.9' })
    for (const ref of [{ name: 'demo-linux' }, { name: 'Demo-Linux.example.net' }, { hostname: 'demo-linux' }, { ip: '100.64.0.3' }]) {
      expect(hiddenIn(again, ref)?.name).toBe('demo-linux')
    }
    expect(hiddenIn(again, { name: 'demo-mac', ip: '100.64.0.2' })).toBeUndefined()
    expect(notAnswering(again, [])).toEqual([again.find(c => c.name === 'demo-mac')!]) // hidden is never "offline"
    const shown = setHidden(again, 'demo-linux', false).known.find(c => c.name === 'demo-linux')!
    expect('hidden' in shown).toBe(false)
  })

  test('hide: out of the list at once and on every probe after, persisted, and still hidden after a restart and a re-sighting', async () => {
    const home = newHome()
    const clock = { t: T0 }
    const find = async () => [self, m1, linux] // demo-linux keeps answering
    const d = dashboard(home, find, clock)
    await d.peers()

    const r = (await d.hide({ name: 'demo-linux' }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, name: 'demo-linux', hidden: true })
    const now = await d.peers() // the cached answer, already without it
    expect(now.peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac'])
    expect(now.hidden).toEqual([{ name: 'demo-linux', ip: '100.64.0.3', os: 'linux', lastSeen: new Date(T0).toISOString() }])
    expect(readKnownComputers(home).find(c => c.name === 'demo-linux')!.hidden).toBe(true)

    // A restart: a new daemon on the same home, and demo-linux still answering on the tailnet.
    const restarted = dashboard(home, find, { t: T0 + 2 * H })
    const after = await restarted.peers()
    expect(after.peers.map(p => p.name)).toEqual(['demo-host', 'demo-mac'])
    expect(after.hidden.map(h => h.name)).toEqual(['demo-linux'])
    expect(readKnownComputers(home).find(c => c.name === 'demo-linux')).toMatchObject({ hidden: true, lastSeen: new Date(T0).toISOString() })

    // Unhide: listed again from the next answer, and the file says so.
    expect((await restarted.unhide({ name: 'demo-linux' }))!.status).toBe(200)
    const back = await restarted.peers()
    expect(back.peers.map(p => [p.name, p.reachable])).toEqual([['demo-host', true], ['demo-mac', true], ['demo-linux', true]])
    expect(back.hidden).toEqual([])
    expect(readKnownComputers(home).some(c => c.hidden)).toBe(false)
  })

  test('an offline computer can be hidden too, and a hidden one forgotten', async () => {
    const home = newHome()
    await saveKnownComputers(home, rememberSeen([], [linux], T0 - H).known)
    const d = dashboard(home, async () => [self], { t: T0 })
    await d.peers()
    expect((await d.hide({ name: 'demo-linux' }))!.status).toBe(200)
    expect((await d.peers()).peers.map(p => p.name)).toEqual(['demo-host'])
    expect((await d.forget({ name: 'demo-linux' }))!.status).toBe(200)
    expect((await d.peers()).hidden).toEqual([])
    expect(readKnownComputers(home)).toEqual([])
  })

  test('refuses one it does not know, no name, a GET, and a device without full access', async () => {
    const home = newHome()
    const d = dashboard(home, async () => [self, m1], { t: T0 })
    await d.peers()
    expect((await d.hide({ name: 'demo-nowhere' }))!.status).toBe(404)
    expect((await d.unhide({ name: 'demo-nowhere' }))!.status).toBe(404)
    expect((await d.hide({}))!.status).toBe(400)
    expect((await d.hide(null, 'GET'))!.status).toBe(405)
    expect((await d.hide({ name: 'demo-mac' }, 'POST', { access: 'host' }))!.status).toBe(403)
    expect(readKnownComputers(home).some(c => c.hidden)).toBe(false)
  })

  test('the fleet and chat never call a hidden computer', async () => {
    const home = newHome()
    await saveKnownComputers(home, setHidden(rememberSeen([], [m1, linux], T0).known, 'demo-linux', true).known)
    const called: string[] = []
    const remote = createRemoteServices({
      port: 4300, seeyouraiHome: home, now: () => T0,
      remotePeers: async () => [m1, linux], // even a peer list that names it
      remoteFetch: async u => { called.push(u); return Response.json({ bots: [] }) },
    })
    await remote.fleet.get()
    expect(called.some(u => u.includes('100.64.0.2'))).toBe(true)
    expect(called.some(u => u.includes('100.64.0.3'))).toBe(false)
    const res = await remote.proxy.handle(new Request('http://h/api/chat/buildbot@demo-linux/threads'), new URL('http://h/api/chat/buildbot@demo-linux/threads'),
      { bot: 'buildbot', host: 'demo-linux', address: 'buildbot@demo-linux' }, 'threads')
    expect(res.ok).toBe(false)
    expect(((await res.json()) as { error: string }).error).toContain('demo-linux is hidden')
    expect(called.some(u => u.includes('100.64.0.3'))).toBe(false)
  })

  test('mail to a bot on a hidden computer fails loudly, by name or by address, and nothing is sent', async () => {
    const home = newHome()
    await saveKnownComputers(home, setHidden(rememberSeen([], [linux], T0).known, 'demo-linux', true).known)
    expect(hiddenComputer(home, { name: 'demo-linux' })?.name).toBe('demo-linux')
    const called: string[] = []
    globalThis.fetch = (async (u: string | URL | Request) => { called.push(String(u)); return new Response('no', { status: 500 }) }) as unknown as typeof fetch
    for (const host of ['demo-linux', '100.64.0.3']) {
      await expect(routeMessage(home, join(home, 'bots'), { bot: 'buildbot', host }, 'hi', { from: 'helperbot', originHost: 'demo-host' }))
        .rejects.toThrow('demo-linux is hidden on this computer')
    }
    expect(called).toEqual([])
  })

  test('mail FROM a hidden computer is refused, by its address or the name it is known by, until it is un-hidden', async () => {
    const home = newHome()
    const d = dashboard(home, async () => [self, m1, linux], { t: T0 })
    await d.peers()
    expect((await d.hide({ name: 'demo-linux' }))!.status).toBe(200)
    const letter = (from: string) => ({ from, to: 'helperbot', body: 'hello from linux', id: `m-${from}` })
    const inbox = () => (existsSync(join(home, 'mail', 'helperbot', 'inbox')) ? readdirSync(join(home, 'mail', 'helperbot', 'inbox')) : [])

    // By the tailnet address it connects from, whatever it calls itself.
    const byIp = (await d.call('/api/mail', { peerIp: '100.64.0.3' }, letter('buildbot@somewhere-else')))!
    expect(byIp.status).toBe(403)
    expect(((await byIp.json()) as { error: string }).error).toBe("this computer has hidden demo-linux, so it does not take its mail; unhide it on this computer's Machines page (Computers → Hidden) to receive its mail again")
    // An IPv4-mapped address is the same address.
    expect((await d.call('/api/mail', { peerIp: '::ffff:100.64.0.3' }, letter('buildbot')))!.status).toBe(403)
    // By the name the sign-in gate found for the caller.
    expect((await d.call('/api/mail', { peerIp: '100.64.0.99', via: 'host', host: { name: 'demo-linux', aliases: [] }, signIn: true }, letter('buildbot')))!.status).toBe(403)
    // By the host its mail claims, from an address we do not know.
    expect((await d.call('/api/mail', { peerIp: '100.64.0.99' }, letter('buildbot@demo-linux')))!.status).toBe(403)
    expect(inbox()).toEqual([])
    // Its other calls in too: discovery's question and its fleet list.
    expect((await d.call('/api/identity', { peerIp: '100.64.0.3' }))!.status).toBe(403)
    expect((await d.call('/api/fleet?local=1', { peerIp: '100.64.0.3' }))!.status).toBe(403)
    // A person browsing from that computer (no call header) still reaches the dashboard.
    expect((await d.browse('/api/identity', { peerIp: '100.64.0.3' }))!.status).toBe(200)
    // Another computer's mail still arrives.
    expect((await d.call('/api/mail', { peerIp: '100.64.0.2' }, letter('notesbot')))!.status).toBe(200)

    // Unhidden: its mail arrives again.
    expect((await d.unhide({ name: 'demo-linux' }))!.status).toBe(200)
    const back = (await d.call('/api/mail', { peerIp: '100.64.0.3' }, letter('buildbot')))!
    expect(back.status).toBe(200)
    expect(inbox()).toHaveLength(2)
  })

  test('discovery never probes a hidden computer', async () => {
    const home = newHome()
    await saveKnownComputers(home, setHidden(rememberSeen([], [m1, linux], T0).known, 'demo-linux', true).known)
    const called: string[] = []
    globalThis.fetch = (async (u: string | URL | Request) => {
      called.push(String(u))
      return Response.json({ service: 'seeyourai', version: '2026.12.1' })
    }) as unknown as typeof fetch
    const found = await discover({
      seeyouraiHome: home, port: 4300,
      nodes: async () => [{ name: 'demo-mac', ip: '100.64.0.2', os: 'macOS' }, { name: 'demo-linux', ip: '100.64.0.3', os: 'linux' }],
    })
    expect(found.map(r => r.name)).toEqual(['demo-mac'])
    expect(called).toEqual(['http://100.64.0.2:4300/healthz'])
  })

  test('seeyourai discover names hidden computers and never lists them as offline', async () => {
    const home = newHome()
    await saveKnownComputers(home, setHidden(rememberSeen([], [m1, linux], T0 - H).known, 'demo-linux', true).known)
    const up: DiscoverResult = { name: 'demo-mac', ip: '100.64.0.2', os: 'macOS', port: 4300, reachable: true, online: true, version: '2026.12.1', rttMs: 9 }
    const rows = withRemembered([up], home)
    expect(rows.map(r => r.name)).toEqual(['demo-mac'])
    expect(formatDiscoverText(rows, 4300, T0, ['demo-linux'])).toContain('1 hidden, not contacted: demo-linux')
  })
})
