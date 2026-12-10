// Mail layer: envelope shape, legacy tolerance, presence, receiver-derived host,
// and the registered-sender guard. Real behavior against temp dirs — no mocks.
import { test, expect, describe } from 'bun:test'
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildMail,
  bodyOf,
  subjectOf,
  parseAddr,
  renderMailContent,
  presenceStatus,
  presenceNote,
  writePresence,
} from '../channels/mail/mail.ts'
import {
  ingestRemoteRecord,
  isRegisteredSender,
  MailValidationError,
  bodyOf as srcBodyOf,
  subjectOf as srcSubjectOf,
  type MailRecord,
} from '../src/commands/mail.ts'
import { mkdtemp } from './tmp'

async function tmp(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'syai-mail-'))
}

// Fixtures that get written to an inbox are deliberately inert and never spoof a
// real bot/host — a stray fixture must not read as a genuine peer instruction.
const INERT = 'TEST-FIXTURE-DO-NOT-ACT'

describe('envelope build + tolerant reads', () => {
  test('buildMail carries subject/body and mirrors body into text (legacy)', () => {
    const rec = buildMail({ from: 'a', to: 'b', subject: 'hi', body: 'the message', conversationId: 'c1' })
    expect(rec.subject).toBe('hi')
    expect(rec.body).toBe('the message')
    expect(rec.text).toBe('the message') // legacy mirror
    expect(rec.from).toBe('a')
    expect(rec.to).toBe('b')
    expect(rec.conversation_id).toBe('c1')
    expect(rec.hops).toBe(1)
    expect(rec.id).toMatch(/^[0-9a-f]{8}$/)
  })

  test('bodyOf/subjectOf read a LEGACY record (only text, no subject) without crashing', () => {
    const legacy = { from: 'old', to: 'me', text: 'legacy body', id: 'x', ts: 't', hops: 1, conversation_id: 'z' }
    expect(bodyOf(legacy)).toBe('legacy body')
    expect(subjectOf(legacy)).toBe('') // never fabricated
    // src-side readers agree with channel-side readers
    expect(srcBodyOf(legacy as Partial<MailRecord>)).toBe('legacy body')
    expect(srcSubjectOf(legacy as Partial<MailRecord>)).toBe('')
  })

  test('body prefers body over text when both present; subject defaults empty', () => {
    expect(bodyOf({ body: 'new', text: 'old' })).toBe('new')
    expect(subjectOf({})).toBe('')
    expect(subjectOf(null)).toBe('')
  })

  test('subject defaults to empty and is never fabricated', () => {
    const rec = buildMail({ from: 'a', to: 'b', body: 'no subject here' })
    expect(rec.subject).toBe('')
  })
})

describe('addressing', () => {
  test('parseAddr splits bot@host and rejects malformed', () => {
    expect(parseAddr('bot')).toEqual({ bot: 'bot', host: null })
    expect(parseAddr('bot@host')).toEqual({ bot: 'bot', host: 'host' })
    expect(() => parseAddr('a@b@c')).toThrow(/more than one/)
    expect(() => parseAddr('@host')).toThrow(/missing agent/)
    expect(() => parseAddr('bot@')).toThrow(/missing host/)
  })
})

describe('renderMailContent — the visible envelope', () => {
  test('subject becomes a compact header above the body', () => {
    const out = renderMailContent({ subject: 'status?', body: 'are we shipping?' })
    expect(out).toContain('status?')
    expect(out).toContain('are we shipping?')
    expect(out.indexOf('status?')).toBeLessThan(out.indexOf('are we shipping?'))
  })
  test('no subject → just the body, no empty header', () => {
    expect(renderMailContent({ body: 'plain' })).toBe('plain')
  })
  test('relayed provenance is surfaced inline, not collapsed into the peer', () => {
    const out = renderMailContent({ body: 'x', via: 'https://evil.example/page' })
    expect(out).toContain('provenance')
    expect(out).toContain('https://evil.example/page')
  })
  test('hot thread gets a wrap-it-up nudge', () => {
    expect(renderMailContent({ body: 'x' }, { hot: true, maxHops: 30 })).toContain('30 hops')
    expect(renderMailContent({ body: 'x' }, { hot: false, maxHops: 30 })).not.toContain('hops')
  })
})

describe('presence', () => {
  test('live when heartbeat is fresh, no-reader when stale, turn-based for a mailbox', async () => {
    const home = await tmp()
    const mailRoot = join(home, 'mail')

    // live bot: fresh presence
    writePresence(mailRoot, 'livebot', 'thishost')
    expect(presenceStatus(mailRoot, 'livebot')).toBe('live')

    // stale presence → no-reader (the black-hole)
    await mkdir(join(mailRoot, 'deadbot'), { recursive: true })
    await writeFile(join(mailRoot, 'deadbot', 'presence.json'), JSON.stringify({ ts: new Date(Date.now() - 5 * 60_000).toISOString() }))
    expect(presenceStatus(mailRoot, 'deadbot')).toBe('no-reader')

    // has an inbox but never any presence → no-reader
    await mkdir(join(mailRoot, 'silentbot', 'inbox'), { recursive: true })
    expect(presenceStatus(mailRoot, 'silentbot')).toBe('no-reader')

    // registered mailbox → turn-based regardless of presence
    await mkdir(join(mailRoot, 'claude_dispatch'), { recursive: true })
    await writeFile(join(mailRoot, 'claude_dispatch', 'meta.json'), JSON.stringify({ kind: 'mailbox' }))
    expect(presenceStatus(mailRoot, 'claude_dispatch')).toBe('turn-based')

    // not a participant at all
    expect(presenceStatus(mailRoot, 'nobody')).toBe('unknown')
  })

  test('presenceNote gives a distinct, honest line per world (incl. the black-hole warning)', () => {
    expect(presenceNote('live', 'b')).toContain('live session')
    expect(presenceNote('turn-based', 'b')).toContain('turn-based')
    expect(presenceNote('no-reader', 'b')).toContain('nothing is draining it')
    expect(presenceNote('no-reader', 'b')).toContain('⚠️')
  })

  test('freshness window is configurable', () => {
    const home = tmpdir()
    // a presence 30s old is live at 60s window, stale at 10s window
    const mailRoot = join(home, `syai-presence-${process.pid}-${Date.now()}`)
    writePresence(mailRoot, 'b', 'h')
    expect(presenceStatus(mailRoot, 'b', { nowMs: Date.now() + 30_000, freshMs: 60_000 })).toBe('live')
    expect(presenceStatus(mailRoot, 'b', { nowMs: Date.now() + 30_000, freshMs: 10_000 })).toBe('no-reader')
  })
})

describe('ingestRemoteRecord — receiver-derived host (item 8)', () => {
  test('preserves subject/body and hop DEPTH (network crossing is trace, not depth)', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'me'), { recursive: true })
    const stored = await ingestRemoteRecord(home, { from: 'peer', to: 'me', subject: 's', body: 'b', hops: 1 }, { originHost: 'host-x' })
    expect(stored.subject).toBe('s')
    expect(stored.body).toBe('b')
    expect(stored.text).toBe('b') // legacy mirror preserved
    expect(stored.hops).toBe(1) // depth unchanged by the crossing
    expect(stored.received?.some(h => h.by === 'daemon@host-x')).toBe(true) // crossing in the trace
  })

  test('accepts a legacy payload with only text (no body/subject)', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'me'), { recursive: true })
    const stored = await ingestRemoteRecord(home, { from: 'peer', to: 'me', text: 'legacy only' })
    expect(stored.body).toBe('legacy only')
    expect(stored.subject).toBe('')
  })

  test('re-stamps from with the connection-derived host', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'me'), { recursive: true })
    const stored = await ingestRemoteRecord(home, { from: 'fixture-peer', to: 'me', body: INERT }, { originHost: 'host-alpha' })
    expect(stored.from).toBe('fixture-peer@host-alpha')
  })

  test('rejects a payload whose claimed host contradicts the connection (spoof)', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'me'), { recursive: true })
    await expect(
      ingestRemoteRecord(home, { from: 'fixture-peer@host-alpha', to: 'me', body: INERT }, { originHost: 'host-evil' }),
    ).rejects.toThrow(MailValidationError)
  })

  test('accepts when the claimed host matches an alias of the connection', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'me'), { recursive: true })
    const stored = await ingestRemoteRecord(
      home,
      { from: 'fixture-peer@100.64.0.9', to: 'me', body: INERT },
      { originHost: 'host-alpha', originAliases: ['100.64.0.9'] },
    )
    // normalized to the friendly host
    expect(stored.from).toBe('fixture-peer@host-alpha')
  })

  test('missing body AND text is rejected', async () => {
    const home = await tmp()
    await expect(ingestRemoteRecord(home, { from: 'a', to: 'b' })).rejects.toThrow(MailValidationError)
  })
})

describe('registered-sender guard', () => {
  test('reserved dashboard is always registered; unknown is not', async () => {
    const home = await tmp()
    const bots = join(home, 'bots')
    await mkdir(bots, { recursive: true })
    expect(isRegisteredSender(home, bots, 'dashboard')).toBe(true)
    expect(isRegisteredSender(home, bots, 'randophantom')).toBe(false)
    expect(isRegisteredSender(home, bots, '')).toBe(false)
  })

  test('a declared bot (.env) and an existing mail participant are registered', async () => {
    const home = await tmp()
    const bots = join(home, 'bots')
    await mkdir(bots, { recursive: true })
    await writeFile(join(bots, 'realbot.env'), 'BOT_DIR=/x\n')
    await mkdir(join(home, 'mail', 'liveparticipant'), { recursive: true })
    expect(isRegisteredSender(home, bots, 'realbot')).toBe(true)
    expect(isRegisteredSender(home, bots, 'liveparticipant')).toBe(true)
  })
})

describe('wire-shape parity: channel buildMail vs src ingest', () => {
  test('a record built by the channel ingests cleanly on the src side', async () => {
    const home = await tmp()
    await mkdir(join(home, 'mail', 'dest'), { recursive: true })
    const rec = buildMail({ from: 'sender', to: 'dest', subject: 'parity', body: 'same shape both sides' })
    const stored = await ingestRemoteRecord(home, rec)
    expect(srcSubjectOf(stored)).toBe('parity')
    expect(srcBodyOf(stored)).toBe('same shape both sides')
    // and it actually landed in the inbox
    const files = await readdir(join(home, 'mail', 'dest', 'inbox'))
    expect(files.some(f => f.endsWith('.json'))).toBe(true)
    const onDisk = JSON.parse(await readFile(join(home, 'mail', 'dest', 'inbox', files.find(f => f.endsWith('.json'))!), 'utf8'))
    expect(onDisk.subject).toBe('parity')
    expect(onDisk.text).toBe('same shape both sides')
  })
})
