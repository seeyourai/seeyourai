// What a watchdog started from (lib/bot/started-from.ts): the record, the compare rule, the
// watchdog writing it, and the routes: the version and kind go to other computers, the path never.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordWatchdogStart } from '../src/commands/watchdog.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { createRemoteServices } from '../src/commands/remote-services.ts'
import { oldVersionFor, oldVersionText, parseStartedFrom, STARTED_FROM_FILE, type StartedFrom } from '../src/lib/bot/started-from.ts'
import { readStartedFrom, startedFromPath, writeStartedFrom } from '../src/lib/bot/started-from-file.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { mkdtempSync } from './tmp'

const REC: StartedFrom = { version: '2026.12.20', kind: 'binary', path: '/opt/demo/seeyourai', at: '2026-12-01T10:00:00.000Z' }

describe('parseStartedFrom', () => {
  test('a good record reads back', () => {
    expect(parseStartedFrom(JSON.stringify(REC))).toEqual(REC)
  })
  test('missing, empty, broken or wrongly shaped is no record', () => {
    for (const t of [undefined, null, '', '{', 'null', '[]', '"x"', '{}',
      JSON.stringify({ ...REC, kind: 'docker' }), JSON.stringify({ ...REC, version: '' }),
      JSON.stringify({ ...REC, version: 5 }), JSON.stringify({ ...REC, path: undefined }), JSON.stringify({ ...REC, at: 3 })]) {
      expect(parseStartedFrom(t as string | null | undefined)).toBeNull()
    }
  })
})

describe('oldVersionText', () => {
  test('different versions say what runs and what to restart for', () => {
    expect(oldVersionText('2026.12.20', '2026.12.22')).toBe('Running 2026.12.20; restart to use 2026.12.22')
  })
  test('equal says nothing, whatever a leading v or build tail says', () => {
    expect(oldVersionText('2026.12.22', '2026.12.22')).toBeNull()
    expect(oldVersionText('v2026.12.22', '2026.12.22+abc')).toBeNull()
  })
  test('unknown is never a mismatch', () => {
    expect(oldVersionText(undefined, '2026.12.22')).toBeNull()
    expect(oldVersionText('2026.12.20', undefined)).toBeNull()
    expect(oldVersionText('2026.12.20', null)).toBeNull()
    expect(oldVersionText('2026.12.20', 'unknown')).toBeNull()
    expect(oldVersionText('', '')).toBeNull()
  })
  test('a bot here is compared with this computer, one elsewhere with its own computer', () => {
    expect(oldVersionFor({ startedVersion: '2026.12.20' }, '2026.12.22')).toContain('2026.12.22')
    expect(oldVersionFor({ startedVersion: '2026.12.20', remote: { version: '2026.12.20' } }, '2026.12.22')).toBeNull()
    expect(oldVersionFor({ startedVersion: '2026.12.20', remote: { version: '2026.12.21' } }, '2026.12.22')).toBe('Running 2026.12.20; restart to use 2026.12.21')
    // An older computer sends no version: nothing is said, and this computer's is not borrowed.
    expect(oldVersionFor({ startedVersion: '2026.12.20', remote: {} }, '2026.12.22')).toBeNull()
  })
})

describe('the file', () => {
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'started-from-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('written whole, read back, with only its four fields and no temp file left', () => {
    expect(writeStartedFrom(dir, { ...REC, extra: 'x' } as StartedFrom)).toBe(true)
    expect(readStartedFrom(dir)).toEqual(REC)
    expect(Object.keys(JSON.parse(readFileSync(startedFromPath(dir), 'utf8'))).sort()).toEqual(['at', 'kind', 'path', 'version'])
    expect(readdirSync(dir)).toEqual([STARTED_FROM_FILE])
  })
  test('a corrupt or missing file reads as no record', () => {
    expect(readStartedFrom(dir)).toBeNull()
    writeFileSync(startedFromPath(dir), '{"version": "2026')
    expect(readStartedFrom(dir)).toBeNull()
  })
  test('a state dir that cannot be written says so and does not throw', () => {
    expect(writeStartedFrom(join(dir, 'missing', 'deeper'), REC)).toBe(false)
  })
  test('the watchdog records its start in its state dir, and logs when it cannot', async () => {
    const lines: string[] = []
    const log = async (l: string) => { lines.push(l) }
    expect(await recordWatchdogStart({ stateDir: dir }, log, REC)).toBe(true)
    expect(readStartedFrom(dir)).toEqual(REC)
    expect(lines).toEqual([])
    expect(await recordWatchdogStart({ stateDir: join(dir, 'nope', 'x') }, log, REC)).toBe(false)
    expect(lines).toHaveLength(1)
  })
})

describe('the API', () => {
  let home = ''
  const voice = { availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, voices: [] } }), pending: 0, close: async () => {} } as unknown as VoiceService
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'started-api-'))
    const dir = join(home, 'brains', 'helperbot')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    writeStartedFrom(join(dir, '.watchdog'), REC)
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const web = () => webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => true, voice, version: '2026.12.22', remotePeers: async () => [] })

  test('/api/bots: version, kind and path for this computer\'s own signed-in page', async () => {
    const r = (await (await web()(new Request('http://h/api/bots')))!.json()) as { bots: Record<string, unknown>[] }
    expect(r.bots[0]).toMatchObject({ startedVersion: '2026.12.20', startedKind: 'binary', startedPath: REC.path })
  })
  test('/api/bots and /api/fleet: no path for another computer (?local=1) or a device without full access', async () => {
    for (const p of ['/api/bots?local=1', '/api/fleet?local=1']) {
      const b = (await (await web()(new Request(`http://h${p}`)))!.json()) as { bots: Record<string, unknown>[] }
      expect(b.bots[0]).toMatchObject({ startedVersion: '2026.12.20', startedKind: 'binary' })
      expect(b.bots[0]).not.toHaveProperty('startedPath')
    }
    const host = (await (await web()(new Request('http://h/api/bots'), { access: 'host' }))!.json()) as { bots: Record<string, unknown>[] }
    expect(host.bots[0]).not.toHaveProperty('startedPath')
  })
  test('/api/identity and /api/peers carry the version and kind, and the path is nowhere in them', async () => {
    const id = await (await web()(new Request('http://localhost/api/identity', { headers: { host: 'localhost' } }), { peerIp: '127.0.0.1' }))!.text()
    expect(JSON.parse(id).bots[0]).toEqual({ name: 'helperbot', status: 'RUNNING', startedVersion: '2026.12.20', startedKind: 'binary' })
    expect(id).not.toContain(REC.path)
    const bots = JSON.parse(id).bots
    const remote = createRemoteServices({
      port: 4300, seeyouraiHome: home, now: () => 0, remotePeers: async () => [],
      findComputers: async () => [{ name: 'demo-host', ip: '100.64.0.9', os: 'darwin', port: 4300, online: true, reachable: true, self: true, version: '2026.12.22', bots }],
    })
    const peers = await (await webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => true, voice, remote })(new Request('http://h/api/peers')))!.text()
    expect(peers).toContain('startedVersion')
    expect(peers).not.toContain(REC.path)
    expect(peers).not.toContain('startedPath')
  })
  test('a bot with no record (an older watchdog) carries no version and no flag', async () => {
    rmSync(join(home, 'brains', 'helperbot', '.watchdog', STARTED_FROM_FILE))
    expect(existsSync(join(home, 'brains', 'helperbot', '.watchdog', STARTED_FROM_FILE))).toBe(false)
    const r = (await (await web()(new Request('http://h/api/bots')))!.json()) as { bots: Record<string, unknown>[] }
    expect(r.bots[0]).not.toHaveProperty('startedVersion')
    expect(r.bots[0]).not.toHaveProperty('startedPath')
  })
})
