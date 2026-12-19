// An agent's full history: the merge and cursor logic as pure functions over fixed
// fixtures, what one transcript or web line becomes, the backward reader against real temp files
// (paged to the very start, a long line skipped, a carried-over folder found), and the route's gate.

import { describe, expect, test } from 'bun:test'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  decodeCursor, encodeCursor, matchesQuery, mergeHistoryPage, normalizeQuery, olderThan, transcriptLineItems, transcriptLineWanted,
  webLineItem, HISTORY_TEXT_MAX, type HistoryCursor, type HistoryItem, type SourcePage,
} from '../src/lib/bot/full-history.ts'
import {
  CHUNK_BYTES, gatherHistoryFilled, gatherHistoryPage, listSource, MAX_LINE_BYTES, readLinesBackward, transcriptFolders, transcriptSources, webThreadSources,
} from '../src/lib/bot/full-history-read.ts'
import { historyRoutes } from '../src/commands/history-routes.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { classifyRoute, scopeAllows } from '../src/lib/access/scope-policy.ts'
import { mkdtemp } from './tmp'

const at = (min: number) => new Date(Date.UTC(2026, 0, 2, 10, min)).toISOString()
const item = (key: string, min: number, source: HistoryItem['source'] = 'web', text = key): HistoryItem =>
  ({ key, ts: at(min), source, direction: 'in', text })

/** Every page, oldest page last, by following the cursor from the newest. */
function pagesOf(sources: () => SourcePage[], limit: number, max = 50): HistoryItem[][] {
  const out: HistoryItem[][] = []
  let before: HistoryCursor | null = null
  for (let i = 0; i < max; i++) {
    const page = mergeHistoryPage(sources().map(s => ({ ...s, items: s.items.filter(x => olderThan(x, before)) })), { before, limit })
    out.push(page.items)
    if (!page.more) return out
    before = page.cursor
  }
  throw new Error('paging did not end')
}

describe('cursor', () => {
  test('round trip, and anything else is refused', () => {
    const c = { ts: at(5), key: 'web main m1' }
    expect(decodeCursor(encodeCursor(c))).toEqual(c)
    for (const bad of [null, '', 'nope', Buffer.from('[1,2]').toString('base64url'), Buffer.from('["yesterday","k"]').toString('base64url'), 'x'.repeat(5000)]) {
      expect(decodeCursor(bad)).toBeNull()
    }
  })
  test('older than: by time, then key', () => {
    const c = { ts: at(5), key: 'm' }
    expect(olderThan(item('z', 4), c)).toBe(true)
    expect(olderThan(item('a', 5), c)).toBe(true)
    expect(olderThan(item('m', 5), c)).toBe(false)
    expect(olderThan(item('z', 5), c)).toBe(false)
    expect(olderThan(item('a', 6), null)).toBe(true)
  })
})

describe('merge', () => {
  const web = [item('w1', 1), item('w2', 4), item('w3', 9)]
  const tg = [item('t1', 2, 'telegram'), item('t2', 5, 'telegram')]
  const ses = [item('s1', 3, 'session'), item('s2', 6, 'session'), item('s3', 7, 'session'), item('s4', 8, 'session')]

  test('newest page first, oldest first within it; the cursor walks back over every line once', () => {
    const all = () => [web, tg, ses].map(items => ({ items, complete: true }))
    const first = mergeHistoryPage(all(), { limit: 4 })
    expect(first.items.map(i => i.key)).toEqual(['s2', 's3', 's4', 'w3'])
    expect(first.more).toBe(true)
    expect(first.cursor).toEqual({ ts: at(6), key: 's2' })
    const pages = pagesOf(all, 4)
    expect(pages.map(p => p.map(i => i.key))).toEqual([['s2', 's3', 's4', 'w3'], ['t1', 's1', 'w2', 't2'], ['w1']])
  })

  test('nothing older: no cursor', () => {
    const p = mergeHistoryPage([{ items: web, complete: true }], { limit: 10 })
    expect(p).toEqual({ items: web, cursor: null, more: false, partial: false })
  })

  test('the same line from two sources (a resumed session) is kept once', () => {
    const p = mergeHistoryPage([{ items: [item('s1', 1)], complete: true }, { items: [item('s1', 1), item('s2', 2)], complete: true }], { limit: 10 })
    expect(p.items.map(i => i.key)).toEqual(['s1', 's2'])
  })

  test('a source that stopped early cuts the page at how far it got, and the next page starts there', () => {
    // The session source read back only to minute 6; it may have lines at 4 or 5 it has not seen.
    const page = mergeHistoryPage([
      { items: web, complete: true },
      { items: [item('s3', 7, 'session'), item('s4', 8, 'session')], complete: false, reachedMs: Date.parse(at(6)) },
    ], { limit: 10 })
    expect(page.items.map(i => i.key)).toEqual(['s3', 's4', 'w3'])
    expect(page.more).toBe(true)
    expect(page.cursor).toEqual({ ts: at(6), key: '\uffff' })
    // Minute 6 itself is in the next page.
    expect(olderThan(item('s2', 6), page.cursor)).toBe(true)
  })

  test('paging with a slow source still shows every line exactly once', () => {
    // A source that can read at most 2 lines per page, the way a budget-bound file does.
    const slow = (before: HistoryCursor | null): SourcePage => {
      const older = ses.filter(i => olderThan(i, before)).sort((a, b) => (a.ts < b.ts ? 1 : -1))
      const got = older.slice(0, 2)
      return got.length < older.length ? { items: got, complete: false, reachedMs: Date.parse(got.at(-1)!.ts) } : { items: got, complete: true }
    }
    const seen: string[] = []
    let before: HistoryCursor | null = null
    for (let i = 0; i < 20; i++) {
      const page = mergeHistoryPage([{ items: web.filter(x => olderThan(x, before)), complete: true }, { items: tg.filter(x => olderThan(x, before)), complete: true }, slow(before)], { before, limit: 3 })
      seen.unshift(...page.items.map(x => x.key))
      if (!page.more) break
      before = page.cursor
    }
    expect(seen).toEqual(['w1', 't1', 's1', 'w2', 't2', 's2', 's3', 's4', 'w3'])
  })

  test('a source that read nothing new: the cursor does not move forward, and the page says so', () => {
    const before = { ts: at(5), key: 'x' }
    const p = mergeHistoryPage([{ items: [], complete: false, reachedMs: Date.parse(at(9)) }], { before, limit: 5 })
    expect(p).toEqual({ items: [], cursor: before, more: true, partial: true })
  })
})

describe('search', () => {
  test('in the text, who it is between, the subject and the thread; any case', () => {
    const it: HistoryItem = { key: 'k', ts: at(1), source: 'mail', direction: 'in', text: 'The Plants need water', from: 'helperbot', subject: 'Garden' }
    expect(matchesQuery(it, normalizeQuery('  plants '))).toBe(true)
    expect(matchesQuery(it, normalizeQuery('HELPER'))).toBe(true)
    expect(matchesQuery(it, normalizeQuery('garden'))).toBe(true)
    expect(matchesQuery(it, normalizeQuery('cactus'))).toBe(false)
    expect(matchesQuery(it, '')).toBe(true)
  })
})

// ------------------------------------------------------------------ lines

const tr = (o: Record<string, unknown>) => JSON.stringify({ sessionId: 'sess-1', ...o })

describe('one transcript line', () => {
  const tag = { session: 'sess-1' }
  test('the person\'s words and the agent\'s words; tools by NAME only, never their inputs', () => {
    expect(transcriptLineItems(tr({ type: 'user', uuid: 'u1', timestamp: at(1), message: { role: 'user', content: 'please tidy the garden notes' } }), tag))
      .toEqual([{ key: 's u1', ts: at(1), source: 'session', direction: 'in', text: 'please tidy the garden notes', session: 'sess-1' }])
    const a = transcriptLineItems(tr({ type: 'assistant', uuid: 'a1', timestamp: at(2), message: { content: [
      { type: 'text', text: 'On it.' },
      { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'cat secret-file' } },
      { type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: '/somewhere/private' } },
    ] } }), { session: 'sess-1', folder: '-old-path-bots-helperbot' })
    expect(a).toEqual([
      { key: 's a1', ts: at(2), source: 'session', direction: 'out', text: 'On it.', session: 'sess-1', folder: '-old-path-bots-helperbot' },
      { key: 't a1', ts: at(2), source: 'session', direction: 'out', kind: 'tools', text: 'Bash, Read', tools: ['Bash', 'Read'], session: 'sess-1', folder: '-old-path-bots-helperbot' },
    ])
    expect(JSON.stringify(a)).not.toContain('secret-file')
    expect(JSON.stringify(a)).not.toContain('/somewhere/private')
  })
  test('tool results, side chains, meta lines and Claude Code\'s own notes are left out', () => {
    expect(transcriptLineItems(tr({ type: 'user', uuid: 'u2', timestamp: at(1), message: { content: [{ type: 'tool_result', content: 'file contents' }] } }), tag)).toEqual([])
    expect(transcriptLineItems(tr({ type: 'assistant', isSidechain: true, uuid: 'a2', timestamp: at(1), message: { content: [{ type: 'text', text: 'sub' }] } }), tag)).toEqual([])
    expect(transcriptLineItems(tr({ type: 'user', isMeta: true, uuid: 'u3', timestamp: at(1), message: { content: 'meta' } }), tag)).toEqual([])
    expect(transcriptLineItems(tr({ type: 'user', uuid: 'u4', timestamp: at(1), message: { content: '<local-command-stdout>x</local-command-stdout>' } }), tag)).toEqual([])
    expect(transcriptLineItems('{not json', tag)).toEqual([])
  })
  test('a Telegram message in and the reply out are Telegram lines; a web message is left to the web thread', () => {
    const inLine = tr({ type: 'user', uuid: 'u5', timestamp: at(3), message: { content: '<channel source="plugin:telegram:telegram" chat_id="111" user="alex" ts="2026-01-02T10:03:00.000Z">\nhello agent\n</channel>' } })
    const got = transcriptLineItems(inLine, tag)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ source: 'telegram', direction: 'in', from: 'alex', text: 'hello agent', chat: '111' })
    const outLine = tr({ type: 'assistant', uuid: 'a3', timestamp: at(4), message: { content: [{ type: 'tool_use', id: 'tu3', name: 'mcp__plugin_telegram_telegram__reply', input: { chat_id: '111', text: 'hi alex' } }] } })
    const out = transcriptLineItems(outLine, tag)
    expect(out).toHaveLength(1) // the reply tool is the Telegram line, not a "tools" line
    expect(out[0]).toMatchObject({ source: 'telegram', direction: 'out', text: 'hi alex' })
    const web = tr({ type: 'user', uuid: 'u6', timestamp: at(5), message: { content: '<channel source="web" thread="main">\nhi\n</channel>' } })
    expect(transcriptLineItems(web, tag)).toEqual([])
    // Typed into the session and wrapped as a paste (long, or with the notes NOTE_PICKER=show adds): still the web thread's, never shown here.
    const typed = '<channel source="web" id="m1" thread="main">\nhi\n\n--- added by seeyourai, not written by the person ---\nSaved notes\n- memory/a.md: one\n--- end of what seeyourai added ---\n</channel>'
    expect(transcriptLineItems(tr({ type: 'user', uuid: 'u8', timestamp: at(5), message: { content: `<pasted_content id="p1">${typed}</pasted_content id="p1">` } }), tag)).toEqual([])
    // A paste of the person's own is their words, as before.
    expect(transcriptLineItems(tr({ type: 'user', uuid: 'u9', timestamp: at(5), message: { content: '<pasted_content id="p2">a long paste of my own</pasted_content id="p2">' } }), tag)).toHaveLength(1)
  })
  test('a long text is capped', () => {
    const long = transcriptLineItems(tr({ type: 'user', uuid: 'u7', timestamp: at(1), message: { content: 'x'.repeat(HISTORY_TEXT_MAX + 50) } }), tag)
    expect(long[0]!.text).toContain('[… 50 more characters not shown]')
  })
  test('the cheap byte test lets through what can be a line, not a tool result', () => {
    expect(transcriptLineWanted(Buffer.from(tr({ type: 'assistant' })))).toBe(true)
    expect(transcriptLineWanted(Buffer.from(tr({ type: 'user', message: { content: 'hi' } })))).toBe(true)
    expect(transcriptLineWanted(Buffer.from(tr({ type: 'user', message: { content: [{ type: 'tool_result' }] } })))).toBe(false)
    expect(transcriptLineWanted(Buffer.from(tr({ type: 'progress' })))).toBe(false)
  })
})

describe('one web line', () => {
  test('a message, not a reaction or a harness notice', () => {
    expect(webLineItem({ id: 'm1', direction: 'in', text: 'hi', ts: at(1), device: 'demo phone' }, 'main'))
      .toEqual({ key: 'web main m1', ts: at(1), source: 'web', direction: 'in', text: 'hi', thread: 'main' })
    expect(webLineItem({ kind: 'reaction', target: 'm1', emoji: '👍', by: 'human', ts: at(1), text: '' }, 'main')).toBeNull()
    expect(webLineItem({ id: 'm2', direction: 'out', text: 'not yet', ts: at(1), undelivered: 'x' }, 'main')).toBeNull()
    expect(webLineItem({ id: 'm3', direction: 'in', text: 'hi', ts: 'when' }, 'main')).toBeNull()
  })
})

// ------------------------------------------------------------------ reading files

describe('reading backwards', () => {
  test('every line, last first, across chunk edges; a line over the limit is skipped whole', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'full-history-'))
    const lines = Array.from({ length: 3000 }, (_, i) => `line ${i} ${'y'.repeat(i % 400)}`)
    lines.splice(1500, 0, 'L'.repeat(MAX_LINE_BYTES + CHUNK_BYTES + 10))
    const file = join(dir, 'f.jsonl')
    await writeFile(file, `${lines.join('\n')}\n`)
    const fh = await open(file, 'r')
    const got: string[] = []
    const budget = { left: 1e9 }
    const r = await readLinesBackward(fh, (await fh.stat()).size, budget, l => { got.push(l.toString()) })
    await fh.close()
    expect(r.atStart).toBe(true)
    expect(got.reverse()).toEqual(lines.filter(l => !l.startsWith('L')))
  })
})

/** A temp projects root with one agent's own transcripts folder and one carried over from another computer. */
async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'full-history-home-'))
  const root = join(home, 'claude', 'projects')
  const botDir = join(home, 'brain', 'agents', 'helperbot')
  await mkdir(botDir, { recursive: true })
  const own = join(root, escapeCwd(botDir))
  const carried = join(root, '-home-demo-old-brain-bots-helperbot')
  const other = join(root, '-home-demo-old-brain-bots-helperbot2')
  for (const d of [own, carried, other]) await mkdir(d, { recursive: true })
  const turn = (uuid: string, min: number, text: string, type = 'user') =>
    tr(type === 'user' ? { type, uuid, timestamp: at(min), message: { content: text } } : { type, uuid, timestamp: at(min), message: { content: [{ type: 'text', text }] } })
  // The carried-over session is older; then the session on this computer. Padding lines make the files span many chunks.
  // Tool results (never shown) between the turns, a tenth of a second apart after the turn they follow.
  const pad = (n: number, min: number) => Array.from({ length: n }, (_, i) => tr({ type: 'user', uuid: `p${min}-${i}`, timestamp: new Date(Date.parse(at(min)) + 100 * (i + 1)).toISOString(), message: { content: [{ type: 'tool_result', content: 'z'.repeat(2000) }] } }))
  await writeFile(join(carried, 'old-session.jsonl'), [turn('c1', 1, 'old question'), ...pad(300, 1), turn('c2', 2, 'old answer', 'assistant')].join('\n') + '\n')
  await writeFile(join(own, 'new-session.jsonl'), [turn('n1', 10, 'new question'), ...pad(300, 10), turn('n2', 11, 'new answer', 'assistant'), turn('n3', 12, 'thanks')].join('\n') + '\n')
  await writeFile(join(other, 'not-ours.jsonl'), turn('x1', 5, 'another agent') + '\n')
  // A web thread: a message, a later edit of it, a deleted one.
  const threads = join(home, 'threads')
  await mkdir(threads, { recursive: true })
  await writeFile(join(threads, 'main.jsonl'), [
    JSON.stringify({ id: 'm1', direction: 'in', text: 'web hello', ts: at(3) }),
    JSON.stringify({ id: 'm2', direction: 'in', text: 'oops', ts: at(4) }),
    JSON.stringify({ id: 'm3', direction: 'out', text: 'web reply', ts: at(13) }),
    JSON.stringify({ kind: 'edit', target: 'm1', text: 'web hello (edited)', previousText: 'web hello', ts: at(14) }),
    JSON.stringify({ kind: 'delete', target: 'm2', ts: at(14), text: '' }),
  ].join('\n') + '\n')
  return { home, root, botDir, threads }
}

describe('an agent\'s sources', () => {
  test('its own folder, one carried over by name, never a look-alike; and the declared extra ones', async () => {
    const { root, botDir } = await fixture()
    const f = await transcriptFolders(root, { botDir, name: 'helperbot' })
    expect(f).toEqual([{ name: escapeCwd(botDir), carried: false }, { name: '-home-demo-old-brain-bots-helperbot', carried: true }])
    const withExtra = await transcriptFolders(root, { botDir, name: 'helperbot', extra: '-home-demo-old-brain-bots-helperbot2:../etc:' })
    expect(withExtra.map(x => x.name)).toContain('-home-demo-old-brain-bots-helperbot2')
    expect(withExtra.map(x => x.name)).not.toContain('../etc')
    // By agent ID: unique, so any folder ending in it is the agent's.
    await mkdir(join(root, '-home-demo-brain-bots-agent-0123456789abcdef0123456789abcdef'), { recursive: true })
    const byId = await transcriptFolders(root, { botDir, name: 'helperbot', id: 'agent_0123456789abcdef0123456789abcdef' })
    expect(byId.map(x => x.name)).toContain('-home-demo-brain-bots-agent-0123456789abcdef0123456789abcdef')
  })

  test('one timeline across web and both sessions, paged back to the start under a small budget, each line once', async () => {
    const { root, botDir, threads } = await fixture()
    const sources = [
      ...await webThreadSources(threads, new Set()),
      ...await transcriptSources(root, await transcriptFolders(root, { botDir, name: 'helperbot' })),
    ]
    const seen: HistoryItem[] = []
    let before: HistoryCursor | null = null
    for (let i = 0; i < 100; i++) {
      // A budget of a few chunks, shared: the 600 KB sessions take more than one page to get through.
      const page = await gatherHistoryPage(sources, { before, limit: 2, budgetBytes: 3 * CHUNK_BYTES, minShareBytes: CHUNK_BYTES })
      seen.unshift(...page.items)
      if (!page.more) break
      expect(page.cursor).not.toBeNull()
      before = page.cursor
    }
    expect(seen.map(i => i.text)).toEqual(['old question', 'old answer', 'web hello (edited)', 'new question', 'new answer', 'thanks', 'web reply'])
    // Filled: the same, and a stretch of tool calls costs no empty page.
    const filled: HistoryItem[] = []
    before = null
    for (let i = 0; i < 100; i++) {
      const page = await gatherHistoryFilled(sources, { before, limit: 2, budgetBytes: 3 * CHUNK_BYTES, minShareBytes: CHUNK_BYTES, rounds: 5 })
      if (page.more) expect(page.items.length).toBeGreaterThan(0)
      filled.unshift(...page.items)
      if (!page.more) break
      before = page.cursor
    }
    expect(filled.map(i => i.text)).toEqual(seen.map(i => i.text))
    expect(seen.find(i => i.text === 'old answer')).toMatchObject({ source: 'session', folder: '-home-demo-old-brain-bots-helperbot', session: 'old-session' })
    expect(seen.find(i => i.text === 'new answer')).not.toHaveProperty('folder')
  })

  test('search finds matching lines on every page', async () => {
    const { root, botDir, threads } = await fixture()
    const sources = [...await webThreadSources(threads, new Set()), ...await transcriptSources(root, await transcriptFolders(root, { botDir, name: 'helperbot' }))]
    const page = await gatherHistoryPage(sources, { limit: 10, q: 'question' })
    expect(page.items.map(i => i.text)).toEqual(['old question', 'new question'])
    expect(page.more).toBe(false)
  })

  test('a source not opened because the page was full still says there is more', async () => {
    const newer = listSource('a', [item('a1', 9), item('a2', 10)])
    const older = listSource('b', [item('b1', 1)])
    const p = await gatherHistoryPage([older, newer], { limit: 2 })
    expect(p.items.map(i => i.key)).toEqual(['a1', 'a2'])
    expect(p.more).toBe(true)
    const next = await gatherHistoryPage([older, newer], { limit: 2, before: p.cursor })
    expect(next.items.map(i => i.key)).toEqual(['b1'])
    expect(next.more).toBe(false)
  })
})

describe('web threads with archives', () => {
  const lines = [
    JSON.stringify({ id: 'm1', direction: 'in', text: 'web hello', ts: at(3) }),
    JSON.stringify({ id: 'm2', direction: 'in', text: 'oops', ts: at(4) }),
    JSON.stringify({ id: 'm3', direction: 'out', text: 'web reply', ts: at(13) }),
    JSON.stringify({ kind: 'edit', target: 'm1', text: 'web hello (edited)', previousText: 'web hello', ts: at(14) }),
    JSON.stringify({ kind: 'delete', target: 'm2', ts: at(14), text: '' }),
    JSON.stringify({ id: 'm4', direction: 'in', text: 'in the live file', ts: at(20) }),
  ]
  const all = async (dir: string) => {
    const out: string[] = []
    let before: HistoryCursor | null = null
    for (let i = 0; i < 20; i++) {
      const page = await gatherHistoryPage(await webThreadSources(dir, new Set()), { before, limit: 2 })
      out.unshift(...page.items.map(x => x.text))
      if (!page.more) break
      before = page.cursor
    }
    return out
  }

  test('each archive is a source; the timeline equals the one-file timeline, with later edits and deletes applied', async () => {
    const one = await mkdtemp(join(tmpdir(), 'fh-one-'))
    const seg = await mkdtemp(join(tmpdir(), 'fh-seg-'))
    await writeFile(join(one, 'main.jsonl'), lines.join('\n') + '\n')
    await mkdir(join(seg, 'main.archive'), { recursive: true })
    await writeFile(join(seg, 'main.archive', '2026-01.jsonl'), lines.slice(0, 2).join('\n') + '\n')
    await writeFile(join(seg, 'main.archive', '2026-02.jsonl'), lines.slice(2, 3).join('\n') + '\n')
    await writeFile(join(seg, 'main.jsonl'), lines.slice(3).join('\n') + '\n')
    expect(await all(seg)).toEqual(await all(one))
    expect(await all(seg)).toEqual(['web hello (edited)', 'web reply', 'in the live file'])
    expect((await webThreadSources(seg, new Set())).map(x => x.id)).toEqual(['web:main:2026-01', 'web:main:2026-02', 'web:main'])
    // A thread that has only archives (the live file not made yet) is still read.
    const only = await mkdtemp(join(tmpdir(), 'fh-only-'))
    await mkdir(join(only, 'main.archive'), { recursive: true })
    await writeFile(join(only, 'main.archive', '2026-01.jsonl'), lines.slice(0, 1).join('\n') + '\n')
    expect(await all(only)).toEqual(['web hello'])
  })

  test('an archive\'s time bounds come from its meta file, without reading the archive', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fh-meta-'))
    await mkdir(join(dir, 'main.archive'), { recursive: true })
    const text = lines.slice(0, 2).join('\n') + '\n'
    await writeFile(join(dir, 'main.archive', '2026-01.jsonl'), text)
    await writeFile(join(dir, 'main.archive', '2026-01.meta.json'), JSON.stringify({ messages: 2, firstTs: '2026-01-01T00:00:00.000Z', lastTs: '2026-01-31T00:00:00.000Z', title: 'x', bytes: Buffer.byteLength(text) }))
    const [src] = await webThreadSources(dir, new Set())
    expect(await src!.bounds()).toEqual({ lowerMs: Date.parse('2026-01-01T00:00:00.000Z'), upperMs: Date.parse('2026-01-31T00:00:00.000Z') })
    // A meta that does not fit (wrong size) is ignored: the lines say.
    await writeFile(join(dir, 'main.archive', '2026-01.meta.json'), JSON.stringify({ messages: 2, firstTs: '2020-01-01T00:00:00.000Z', lastTs: '2020-01-31T00:00:00.000Z', title: 'x', bytes: 1 }))
    const [again] = await webThreadSources(dir, new Set())
    expect((await again!.bounds()).lowerMs).toBe(Date.parse(at(3)))
  })
})

// ------------------------------------------------------------------ the route

describe('GET /api/bot/<bot>/history', () => {
  const FULL: RouteCtx = { access: 'full', via: 'session', signIn: true }
  const setup = async () => {
    const fx = await fixture()
    await mkdir(join(fx.home, 'bots'), { recursive: true })
    await writeFile(join(fx.home, 'bots', 'helperbot.env'), `BOT_DIR=${fx.botDir}\n`)
    // The web thread where the chat store keeps it.
    const tdir = join(fx.home, 'channels', 'helperbot', 'web', 'threads')
    await mkdir(tdir, { recursive: true })
    await writeFile(join(tdir, 'main.jsonl'), `${JSON.stringify({ id: 'm1', direction: 'in', text: 'web hello', ts: at(3) })}\n`)
    return fx
  }

  test('a full-access device gets the page, cursor and all', async () => {
    const fx = await setup()
    const ask = (q: string) => historyRoutes(new Request(`http://h/api/bot/helperbot/history${q}`), new URL(`http://h/api/bot/helperbot/history${q}`), FULL, { seeyouraiHome: fx.home, projectsRoot: fx.root })
    const r = (await ask('?limit=3'))!
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    const body = (await r.json()) as { bot: string; items: HistoryItem[]; cursor: string | null; more: boolean }
    expect(body.bot).toBe('helperbot')
    expect(body.items.map(i => i.text)).toEqual(['new question', 'new answer', 'thanks'])
    expect(body.more).toBe(true)
    const next = (await (await ask(`?limit=10&before=${body.cursor}`))!.json()) as { items: HistoryItem[]; more: boolean }
    expect(next.items.map(i => i.text)).toEqual(['old question', 'old answer', 'web hello'])
    expect(next.more).toBe(false)
    expect((await ask('?before=garbage'))!.status).toBe(400)
  })

  test('refused: a device without full access, another computer (even one let in to chat), anything but GET; an agent elsewhere is not read here', async () => {
    const fx = await setup()
    const web = await webRoute({ port: 0, seeyouraiHome: fx.home, hasSession: async () => false })
    const path = 'http://h/api/bot/helperbot/history'
    expect((await web(new Request(path), { access: 'login', via: 'login', signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path, { method: 'POST' }), FULL))!.status).toBe(405)
    expect((await web(new Request('http://h/api/bot/helperbot%40demo-host/history'), FULL))!.status).toBe(400)
    expect((await web(new Request('http://h/api/bot/nobody/history'), FULL))!.status).toBe(404)
    expect((await web(new Request(path), FULL))!.status).toBe(200)
  })

  test('the scope policy keeps Chat-only and No-terminal sessions out', () => {
    expect(classifyRoute('GET', '/api/bot/helperbot/history')).toBe('full')
    expect(scopeAllows('chat', 'GET', '/api/bot/helperbot/history')).toBe(false)
    expect(scopeAllows('no-terminal', 'GET', '/api/bot/helperbot/history')).toBe(false)
    expect(scopeAllows('full', 'GET', '/api/bot/helperbot/history')).toBe(true)
  })
})

describe('the History tab\'s words', () => {
  test('a chip per source, tools apart from the session\'s words', async () => {
    const { sourceChip, whoLine, startsDay } = await import('../src/ui/history-view.ts')
    expect(sourceChip({ ts: at(1), source: 'web', direction: 'in' }).label).toBe('Web chat')
    expect(sourceChip({ ts: at(1), source: 'session', direction: 'out' }).label).toBe('Session')
    expect(sourceChip({ ts: at(1), source: 'session', direction: 'out', kind: 'tools' }).label).toBe('Tools')
    expect(whoLine({ ts: at(1), source: 'web', direction: 'in' }, 'helperbot')).toBe('you → helperbot')
    expect(whoLine({ ts: at(1), source: 'telegram', direction: 'out', to: 'alex' }, 'helperbot')).toBe('helperbot → alex')
    expect(whoLine({ ts: at(1), source: 'telegram', direction: 'in', operator: true }, 'helperbot')).toBe('you → helperbot')
    expect(whoLine({ ts: at(1), source: 'schedule', direction: 'in', from: 'plant-check' }, 'helperbot')).toBe('schedule plant-check')
    const days = [{ ts: '2026-01-02T12:00:00.000Z' }, { ts: '2026-01-02T12:05:00.000Z' }, { ts: '2026-01-09T12:00:00.000Z' }]
    expect(days.map((_, i) => startsDay(days, i))).toEqual([true, false, true])
  })
})
