// Tests for routeMessage (src/mail/store.ts) — the one decision point for
// local vs cross-host mail delivery. Exercises the REAL remote path against a
// live receiver (a tiny Bun.serve running the daemon's /api/mail ingest), not a
// mock, so we prove the wire behaviour: origin stamping, hop bump, and — the bug
// this whole feature guards against — that a remote address never creates a
// `mail/<bot>@<host>` ghost inbox on either end.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { routeMessage, ingestRemoteRecord, type MailRecord } from '../src/mail/store.ts'
import { mkdtemp } from './tmp'

let senderHome: string
let receiverHome: string
let server: ReturnType<typeof Bun.serve> | null = null

beforeEach(async () => {
  senderHome = await mkdtemp(join(tmpdir(), 'syai-route-snd-'))
  receiverHome = await mkdtemp(join(tmpdir(), 'syai-route-rcv-'))
})
afterEach(async () => {
  server?.stop(true)
  server = null
  await rm(senderHome, { recursive: true, force: true })
  await rm(receiverHome, { recursive: true, force: true })
})

// Read every stored record under a home's mail tree, with its inbox dir name.
async function mailRecords(home: string): Promise<{ dir: string; rec: MailRecord }[]> {
  const base = join(home, 'mail')
  const out: { dir: string; rec: MailRecord }[] = []
  let dirs: string[] = []
  try { dirs = await readdir(base) } catch { return out }
  for (const dir of dirs) {
    for (const box of ['inbox', 'seen']) {
      const d = join(base, dir, box)
      let files: string[] = []
      try { files = (await readdir(d)).filter(f => f.endsWith('.json')) } catch { continue }
      for (const f of files) out.push({ dir, rec: JSON.parse(await readFile(join(d, f), 'utf8')) })
    }
  }
  return out
}

// Stand up a receiver daemon that ingests POSTed records into receiverHome,
// exactly as the real dashboard /api/mail route does.
function startReceiver(): number {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/api/mail' && req.method === 'POST') {
        const stored = await ingestRemoteRecord(receiverHome, await req.json().catch(() => null))
        return Response.json({ ok: true, delivered: stored })
      }
      return new Response('not found', { status: 404 })
    },
  })
  return server.port ?? 0
}

describe('routeMessage — local', () => {
  test('bare address delivers to a local inbox, unchanged', async () => {
    await mkdir(join(senderHome, 'mail', 'target', 'inbox'), { recursive: true })
    const r = await routeMessage(senderHome, join(senderHome, 'bots'), { bot: 'target', host: null }, 'hello', {
      from: 'sender',
    })
    expect(r.remote).toBe(false)
    const recs = await mailRecords(senderHome)
    const delivered = recs.find(x => x.rec.to === 'target')
    expect(delivered?.dir).toBe('target') // inbox dir is the bare bot name
    expect(delivered?.rec.from).toBe('sender') // no host stamped on a local send
  })
})

describe('routeMessage — remote', () => {
  needs('listen').test('delivers across a host boundary, stamps origin, bumps hops, no ghost dir', async () => {
    // Inert fixture, obviously-fake identities — never a real bot/host name.
    const port = startReceiver()
    const r = await routeMessage(
      senderHome,
      join(senderHome, 'bots'),
      { bot: 'fixture-target', host: '127.0.0.1' },
      'TEST-FIXTURE-DO-NOT-ACT',
      { from: 'fixture-sender', originHost: 'host-alpha', port },
    )
    expect(r.remote).toBe(true)
    expect(r.ip).toBe('127.0.0.1')

    // Landed on the RECEIVER, in a bare-name inbox, with origin stamped for reply
    // AND for a human to read — the sender's friendly short host name.
    const recs = await mailRecords(receiverHome)
    expect(recs.length).toBe(1)
    const { dir, rec } = recs[0]!
    expect(dir).toBe('fixture-target') // NOT fixture-target@... — no ghost
    expect(rec.to).toBe('fixture-target')
    expect(rec.from).toBe('fixture-sender@host-alpha') // <bot>@<host>, legible + routable
    expect(rec.hops).toBe(1) // reply-DEPTH preserved across the host boundary (network crossing is trace, not depth)
    expect(rec.received?.some(h => h.host === 'host-alpha')).toBe(true) // crossing recorded in the provenance trace

    // And nothing ghosted on the sender side either.
    const senderDirs = existsSync(join(senderHome, 'mail')) ? await readdir(join(senderHome, 'mail')) : []
    expect(senderDirs.some(d => d.includes('@'))).toBe(false)
  })

  test('self-addressed remote (host === our own origin) collapses to a local drop', async () => {
    await mkdir(join(senderHome, 'mail', 'target', 'inbox'), { recursive: true })
    // No receiver started — if this actually went over HTTP it would throw.
    const r = await routeMessage(senderHome, join(senderHome, 'bots'), { bot: 'target', host: '100.1.1.1' }, 'hi', {
      from: 'sender',
      originHost: '100.1.1.1',
    })
    expect(r.remote).toBe(false)
    const recs = await mailRecords(senderHome)
    expect(recs.find(x => x.rec.to === 'target')?.dir).toBe('target')
  })

  test('unreachable host fails loud (no silent drop)', async () => {
    // Port 1 with a tight nonexistent target — messageBotRemote must throw, not hang.
    await expect(
      routeMessage(senderHome, join(senderHome, 'bots'), { bot: 'x', host: '127.0.0.1' }, 'hi', {
        from: 'sender',
        originHost: '100.9.9.9',
        port: 1,
      }),
    ).rejects.toThrow(/remote mail delivery/)
  })
})
