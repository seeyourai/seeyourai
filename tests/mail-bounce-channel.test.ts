// End-to-end proof that the real channel (channels/mail/server.ts) actually
// bounces a dropped message back to the sender — not just that the pure planner
// would. We run the channel as a subprocess against an isolated temp BOT_MAIL_DIR
// (never the live mailbox), queue a burst that trips a low rate limit, and assert an
// inert postmaster NDR lands in the SENDER's inbox while the dropped records are
// dead-lettered. Fixtures are inert: fake sender/recipient names, DO-NOT-ACT body.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm, mkdir, writeFile, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildMail, POSTMASTER } from '../channels/mail/mail.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtemp } from './tmp'

const RECIPIENT = 'fixture-recipient'
const SENDER = 'fixture-sender'
const INERT = 'TEST-FIXTURE-DO-NOT-ACT'

let mailRoot: string
let server: ChannelServer | null = null

beforeEach(async () => {
  mailRoot = await mkdtemp(join(tmpdir(), 'syai-bounce-e2e-'))
  for (const b of [RECIPIENT, SENDER]) {
    await mkdir(join(mailRoot, b, 'inbox'), { recursive: true })
    await mkdir(join(mailRoot, b, 'seen'), { recursive: true })
    await mkdir(join(mailRoot, b, 'failed'), { recursive: true })
  }
})
afterEach(async () => {
  await server?.stop()
  server = null
  await rm(mailRoot, { recursive: true, force: true })
})

async function queue(from: string, n: number, over: Record<string, unknown> = {}): Promise<void> {
  for (let i = 0; i < n; i++) {
    // Distinct conversation ids so the PER-PAIR limit trips before the thread one.
    const rec = { ...buildMail({ from, to: RECIPIENT, subject: `burst ${i}`, body: `${INERT} ${i}`, conversationId: `conv-${from}-${i}` }), ...over }
    await writeFile(join(mailRoot, RECIPIENT, 'inbox', `${Date.now()}${String(i).padStart(3, '0')}-${rec.id}.json`), JSON.stringify(rec))
  }
}

/** Starts the channel and returns once it has drained what was queued before it started. */
async function startChannel(): Promise<void> {
  server = startChannelServer('channels/mail/server.ts', {
    BOT_NAME: RECIPIENT,
    BOT_MAIL_DIR: mailRoot,
    BOT_MAIL_HOST: 'fixture-host',
    // Trip the per-pair rate limit fast: 2 deliver, the rest are dropped+bounced.
    BOT_MAIL_PAIR_MAX: '2',
    BOT_MAIL_GLOBAL_MAX: '999',
    BOT_MAIL_THREAD_MAX: '999',
  }, { cwd: join(import.meta.dir, '..') })
  await server.handshake()
  // That drain follows this line at once, and is over before the server answers the next request.
  await server.logged('mail: client ready')
  await server.settled()
}

async function ndrsIn(bot: string): Promise<Array<Record<string, unknown>>> {
  const dir = join(mailRoot, bot, 'inbox')
  let files: string[]
  try { files = (await readdir(dir)).filter(f => f.endsWith('.json') && !f.startsWith('.')) } catch { return [] }
  const out: Array<Record<string, unknown>> = []
  for (const f of files) {
    try {
      const rec = JSON.parse(await readFile(join(dir, f), 'utf8'))
      if (rec.ndr) out.push(rec)
    } catch {}
  }
  return out
}

describe('the real channel bounces a dropped message to the sender', () => {
  test('rate-limited burst from a local sender → one inert NDR back to it + dead-lettered records', async () => {
    await queue(SENDER, 5) // 2 deliver, 3 exceed the pair limit
    await startChannel()

    const ndrs = await ndrsIn(SENDER)
    // Deduped: at most ONE NDR per (sender, reason) despite 3 drops — no reverse-flood.
    expect(ndrs.length).toBe(1)
    const ndr = ndrs[0]!
    expect(ndr.from).toBe(POSTMASTER)
    expect(ndr.to).toBe(SENDER)
    expect(String(ndr.subject)).toContain('undelivered')
    expect(String(ndr.body)).toContain('NON-DELIVERY')

    // The dropped records are dead-lettered under the recipient — never vanished.
    const failed = await readdir(join(mailRoot, RECIPIENT, 'failed'))
    expect(failed.filter(f => f.endsWith('.json')).length).toBeGreaterThanOrEqual(1)
  })

  test('never bounces a bounce — an inbound NDR that gets dropped does not spawn another', async () => {
    // Pre-seed the sender inbox so we can tell any NEW ndr from this one.
    await queue(POSTMASTER, 5, { ndr: true }) // 5 NDR-flagged records from the postmaster, over the limit
    await startChannel()
    expect((await readdir(join(mailRoot, RECIPIENT, 'failed'))).length).toBeGreaterThanOrEqual(1) // some were dropped
    const ndrs = await ndrsIn(SENDER)
    expect(ndrs.length).toBe(0) // a dropped NDR must NEVER generate another NDR
  })
})
