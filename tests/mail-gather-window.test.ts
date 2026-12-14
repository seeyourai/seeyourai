// SYA-763 E1: the mail snapshot picks files by the epoch in their names (newest N, or a time window)
// instead of reading every file. Invented data only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherMail } from '../src/commands/mail.ts'
import { mkdtemp } from './tmp'

let home: string
const DAY = 86_400_000
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-mail-window-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

async function put(box: 'seen' | 'inbox', bot: string, id: string, epoch: number | null) {
  const dir = join(home, 'mail', bot, box)
  await mkdir(dir, { recursive: true })
  const name = epoch === null ? `${id}.json` : `${epoch}-${id}.json`
  await writeFile(join(dir, name), JSON.stringify({ from: 'helperbot', to: bot, text: id, id, ts: new Date(epoch ?? 0).toISOString() }))
}

describe('gatherMail', () => {
  test('limit keeps the newest files, in time order', async () => {
    const now = Date.now()
    for (let i = 0; i < 30; i++) await put('seen', 'demo-bot', `m${i}`, now - (30 - i) * 1000)
    await put('inbox', 'demo-bot', 'fresh', now)
    const { messages, pending } = await gatherMail(home, { limit: 5 })
    expect(messages.map(m => m.id)).toEqual(['m26', 'm27', 'm28', 'm29', 'fresh'])
    expect(pending).toBe(1)
  })

  test('a window drops old mail; limit 0 without one reads everything', async () => {
    const now = Date.now()
    await put('seen', 'demo-bot', 'old', now - 40 * DAY)
    await put('seen', 'demo-bot', 'recent', now - 2 * DAY)
    await put('inbox', 'demo-bot', 'new', now - 1000)
    expect((await gatherMail(home, { limit: 0, windowMs: 14 * DAY })).messages.map(m => m.id)).toEqual(['recent', 'new'])
    expect((await gatherMail(home, { limit: 0 })).messages.map(m => m.id)).toEqual(['old', 'recent', 'new'])
  })

  test('a copy in seen and inbox counts once, as processed; files without an epoch are still read', async () => {
    const now = Date.now()
    await put('seen', 'demo-bot', 'dup', now - 5000)
    await put('inbox', 'demo-bot', 'dup', now - 5000)
    await put('inbox', 'demo-bot', 'plain', null)
    const { messages } = await gatherMail(home, { limit: 0, windowMs: 14 * DAY })
    expect(messages.filter(m => m.id === 'dup').map(m => m.state)).toEqual(['processed'])
    expect(messages.some(m => m.id === 'plain')).toBe(true)
  })
})
