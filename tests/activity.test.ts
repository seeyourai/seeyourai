// Tests for the unified activity timeline (src/commands/activity.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherActivity } from '../src/commands/activity.ts'

let home: string
const BOT = 'alpha'

async function setup(): Promise<string> {
  const botDir = join(home, 'brains', BOT)
  await mkdir(join(botDir, 'schedules'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# alpha\n')
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${botDir}\nBOT_CMD='claude'\n`)

  // system: a watchdog log line (local-time bracket timestamp)
  await mkdir(join(botDir, '.watchdog'), { recursive: true })
  await writeFile(join(botDir, '.watchdog', 'harness.log'), '[2026-01-10 01:00:00] launching: claude --model x\n[2026-01-10 01:00:01] some noise that is not interesting\n')

  // mail: a bot→bot message
  const mailDir = join(home, 'mail', BOT, 'seen')
  await mkdir(mailDir, { recursive: true })
  await writeFile(join(mailDir, 'm1.json'), JSON.stringify({ from: BOT, to: 'beta', text: 'ping beta', id: 'm1', ts: '2026-01-10T02:00:00Z' }))

  // chat: a human→bot thread line
  const threadDir = join(home, 'channels', BOT, 'web', 'threads')
  await mkdir(threadDir, { recursive: true })
  await writeFile(join(threadDir, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'hello alpha', ts: '2026-01-10T03:00:00Z', id: 'c1' }) + '\n')
  return botDir
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-activity-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('gatherActivity', () => {
  test('merges mail + chat + system events, newest first', async () => {
    await setup()
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
    const kinds = events.map(e => e.kind)
    expect(kinds).toContain('mail')
    expect(kinds).toContain('chat')
    expect(kinds).toContain('system')
    // newest first: chat (03:00) > mail (02:00) > system (01:00 local -> earlier)
    const chatIdx = events.findIndex(e => e.kind === 'chat')
    const mailIdx = events.findIndex(e => e.kind === 'mail')
    expect(chatIdx).toBeLessThan(mailIdx)
    // mail event carries the peer as detail
    expect(events.find(e => e.kind === 'mail')!.detail).toBe('→ beta')
    // only the interesting log line becomes a system event
    expect(events.filter(e => e.kind === 'system')).toHaveLength(1)
    expect(events.find(e => e.kind === 'system')!.text).toContain('launching')
  })

  test('sinceHours filters out older events', async () => {
    await setup()
    // everything in the fixture is from 2026-01-10; with a 1h window against
    // "now" (real clock, far later) nothing recent qualifies.
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, sinceHours: 1 })
    expect(events.length).toBe(0)
  })

  test('respects the limit', async () => {
    await setup()
    const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false, limit: 1 })
    expect(events.length).toBe(1)
  })

  test('reads mail where the bots keep it: BOT_MAIL_DIR, not <home>/mail', async () => {
    const mailRoot = join(home, 'elsewhere')
    await mkdir(join(mailRoot, BOT, 'seen'), { recursive: true })
    await writeFile(join(mailRoot, BOT, 'seen', 'm9.json'), JSON.stringify({ from: BOT, to: 'beta', body: 'from the real mail dir', text: 'from the real mail dir', id: 'm9', ts: '2026-01-10T02:00:00Z' }))
    const was = process.env.BOT_MAIL_DIR
    process.env.BOT_MAIL_DIR = mailRoot
    try {
      const { events } = await gatherActivity({ seeyouraiHome: home, hasSession: async () => false })
      expect(events.filter(e => e.kind === 'mail').map(e => e.text)).toEqual(['from the real mail dir'])
    } finally {
      if (was === undefined) delete process.env.BOT_MAIL_DIR
      else process.env.BOT_MAIL_DIR = was
    }
  })
})

