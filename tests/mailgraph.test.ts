// Tests for the mail graph aggregator (src/commands/mailgraph.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherMailGraph } from '../src/commands/mailgraph.ts'
import { mkdtemp } from './tmp'

let home: string

async function put(box: string, bot: string, rec: object): Promise<void> {
  const dir = join(home, 'mail', bot, box)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${(rec as any).id}.json`), JSON.stringify(rec))
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-mailgraph-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('gatherMailGraph', () => {
  test('rolls messages up into weighted edges + node set', async () => {
    await put('seen', 'b', { from: 'a', to: 'b', text: 'hi', id: '1', ts: '2026-01-10T01:00:00Z' })
    await put('seen', 'b', { from: 'a', to: 'b', text: 'again', id: '2', ts: '2026-01-10T02:00:00Z' })
    await put('inbox', 'a', { from: 'b', to: 'a', text: 'reply', id: '3', ts: '2026-01-10T03:00:00Z' })

    const g = await gatherMailGraph(home)
    expect(g.nodes).toEqual(['a', 'b'])
    expect(g.totals.messages).toBe(3)
    const ab = g.edges.find(e => e.from === 'a' && e.to === 'b')!
    expect(ab.count).toBe(2)
    expect(ab.lastTs).toBe('2026-01-10T02:00:00Z')
    expect(g.edges.find(e => e.from === 'b' && e.to === 'a')!.count).toBe(1)
    // edges sorted by count desc
    expect(g.edges[0]!.count).toBeGreaterThanOrEqual(g.edges[1]!.count)
  })

  test('recent is newest-first and flags pending (inbox) messages', async () => {
    await put('seen', 'b', { from: 'a', to: 'b', text: 'old', id: '1', ts: '2026-01-10T01:00:00Z' })
    await put('inbox', 'b', { from: 'a', to: 'b', text: 'new pending', id: '2', ts: '2026-01-10T05:00:00Z' })
    const g = await gatherMailGraph(home)
    expect(g.recent[0]!.text).toBe('new pending')
    expect(g.recent[0]!.pending).toBe(true)
    expect(g.recent[1]!.pending).toBe(false)
  })

  test('dedupes a message that appears in more than one mailbox by id', async () => {
    const rec = { from: 'a', to: 'b', text: 'dup', id: 'same', ts: '2026-01-10T01:00:00Z' }
    await put('inbox', 'b', rec)
    await put('seen', 'b', rec)
    const g = await gatherMailGraph(home)
    expect(g.totals.messages).toBe(1)
    expect(g.edges.find(e => e.from === 'a' && e.to === 'b')!.count).toBe(1)
  })

  test('empty / missing mail dir yields an empty graph, not an error', async () => {
    const g = await gatherMailGraph(join(home, 'nope'))
    expect(g.nodes).toEqual([])
    expect(g.edges).toEqual([])
    expect(g.totals.messages).toBe(0)
  })

  test('reads the mailboxes where the bots keep them: BOT_MAIL_DIR, not <home>/mail', async () => {
    const mailRoot = join(home, 'elsewhere')
    await mkdir(join(mailRoot, 'b', 'seen'), { recursive: true })
    await writeFile(join(mailRoot, 'b', 'seen', '1.json'), JSON.stringify({ from: 'a', to: 'b', body: 'over here', text: 'over here', id: '1', ts: '2026-01-10T01:00:00Z' }))
    await put('seen', 'b', { from: 'x', to: 'y', text: 'the default dir, not used', id: '2', ts: '2026-01-10T02:00:00Z' })
    const was = process.env.BOT_MAIL_DIR
    process.env.BOT_MAIL_DIR = mailRoot
    try {
      const g = await gatherMailGraph(home)
      expect(g.nodes).toEqual(['a', 'b'])
      expect(g.recent.map(r => r.text)).toEqual(['over here'])
    } finally {
      if (was === undefined) delete process.env.BOT_MAIL_DIR
      else process.env.BOT_MAIL_DIR = was
    }
  })

  test('shows the body of a record, and the text of a legacy one that has only text', async () => {
    await put('seen', 'b', { from: 'a', to: 'b', body: 'the body', text: 'a stale mirror', id: '1', ts: '2026-01-10T01:00:00Z' })
    await put('seen', 'b', { from: 'a', to: 'b', text: 'legacy', id: '2', ts: '2026-01-10T02:00:00Z' })
    const g = await gatherMailGraph(home)
    expect(g.recent.map(r => r.text)).toEqual(['legacy', 'the body'])
  })
})
