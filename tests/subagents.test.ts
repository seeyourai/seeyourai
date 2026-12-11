// Counting in-process sub-agents from disk. Every case here is one of the traps
// that made a naive version wrong: a stop notification that exists ONLY as a
// queue-operation entry (counting user entries alone invented phantom running
// agents), an agent RESUMED after it completed, a killed agent whose file sits
// there forever, and a background Bash task whose notification shares the shape
// but no agent file.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, rm, mkdir, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { countActiveSubagents, stopTimes } from '../src/lib/claude/subagents.ts'
import { mkdtemp } from './tmp'

const CWD = '/Users/fixture/Development/fixture-bot'
const SESSION = '00000000-0000-4000-8000-000000000001'

// A stop notification as Claude Code writes it — the same body lands as a
// `user` entry, a `queue-operation` entry, or (observed) only one of the two.
const notify = (type: 'user' | 'queue-operation', taskId: string, ts: string) =>
  JSON.stringify({
    type,
    ...(type === 'queue-operation'
      ? { operation: 'enqueue', content: `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>` }
      : { message: { role: 'user', content: `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>` } }),
    timestamp: ts,
  })

describe('countActiveSubagents', () => {
  let root: string
  let dir: string
  let subagents: string
  let transcript: string
  const now = Date.now()
  const at = (msAgo: number) => new Date(now - msAgo)

  // Write an agent file with an explicit mtime (the only signal that separates
  // a live agent from a zombie).
  const agent = async (id: string, msAgo: number) => {
    const f = join(subagents, `agent-${id}.jsonl`)
    await writeFile(f, '{"type":"assistant"}\n')
    await writeFile(join(subagents, `agent-${id}.meta.json`), '{"agentType":"Explore"}')
    await utimes(f, at(msAgo), at(msAgo))
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'syai-subagents-'))
    dir = join(root, escapeCwd(CWD))
    subagents = join(dir, SESSION, 'subagents')
    await mkdir(subagents, { recursive: true })
    transcript = join(dir, `${SESSION}.jsonl`)
    await writeFile(transcript, '')
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('no subagents dir → 0, and no throw', async () => {
    await rm(join(dir, SESSION), { recursive: true, force: true })
    expect(await countActiveSubagents(CWD, root)).toBe(0)
    expect(await countActiveSubagents('/no/such/bot', root)).toBe(0)
  })

  test('a fresh agent with no stop notification is running', async () => {
    await agent('a1111111111111111', 60_000)
    expect(await countActiveSubagents(CWD, root)).toBe(1)
  })

  test('a stop notification that exists ONLY as a queue-operation still counts as stopped', async () => {
    await agent('a2222222222222222', 60_000)
    await writeFile(transcript, notify('queue-operation', 'a2222222222222222', at(30_000).toISOString()) + '\n')
    expect(await countActiveSubagents(CWD, root)).toBe(0)
  })

  test('an agent resumed after its stop (file mtime newer) counts as running again', async () => {
    await agent('a3333333333333333', 10_000) // still being appended to
    await writeFile(transcript, notify('user', 'a3333333333333333', at(120_000).toISOString()) + '\n')
    expect(await countActiveSubagents(CWD, root)).toBe(1)
  })

  test('mtime within the 2s slack of the stop is NOT a resume', async () => {
    await agent('a4444444444444444', 60_000)
    await writeFile(transcript, notify('user', 'a4444444444444444', at(61_000).toISOString()) + '\n')
    expect(await countActiveSubagents(CWD, root)).toBe(0)
  })

  test('a stale agent file (no notification, hours idle) is a zombie, not a worker', async () => {
    await agent('a5555555555555555', 20 * 60 * 60_000)
    expect(await countActiveSubagents(CWD, root)).toBe(0)
  })

  test('background Bash notifications (short ids, no agent file) are ignored', async () => {
    await agent('a6666666666666666', 60_000)
    await writeFile(transcript, notify('queue-operation', 'bash-1234', at(30_000).toISOString()) + '\n')
    expect(await countActiveSubagents(CWD, root)).toBe(1)
  })

  test('counts only the still-running ones out of a mixed set', async () => {
    await agent('aaaaaaaaaaaaaaaaa', 60_000) // stopped
    await agent('abbbbbbbbbbbbbbbb', 5_000) // resumed after its stop
    await agent('accccccccccccccccc', 5_000) // never notified
    await agent('addddddddddddddddd', 60 * 60_000) // zombie
    await writeFile(
      transcript,
      [
        notify('user', 'aaaaaaaaaaaaaaaaa', at(30_000).toISOString()),
        notify('queue-operation', 'abbbbbbbbbbbbbbbb', at(300_000).toISOString()),
        // A later notification for the same id must win over the earlier one.
        notify('user', 'aaaaaaaaaaaaaaaaa', at(600_000).toISOString()),
        '{"type":"assistant","message":{"content":"no task tags here"}}',
        'not json at all — a half-written line',
      ].join('\n') + '\n',
    )
    expect(await countActiveSubagents(CWD, root)).toBe(2)
  })

  test('a tool result QUOTING a notification does not stop a running agent', async () => {
    // A Read or grep of an old transcript puts the same bytes in a tool result, which Claude
    // Code writes as a `user` entry. Only the notification's own text is a stop.
    await agent('a8888888888888888', 60_000)
    await agent('a9999999999999999', 60_000)
    const quoted = `<task-notification>\n<task-id>a8888888888888888</task-id>\n<status>completed</status>\n</task-notification>`
    await writeFile(
      transcript,
      [
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: quoted }] },
          timestamp: at(30_000).toISOString(),
        }),
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_02', content: [{ type: 'text', text: quoted }] }] },
          timestamp: at(30_000).toISOString(),
        }),
        // A bare tag in a prompt, outside any notification, stops nothing either.
        JSON.stringify({
          type: 'user',
          message: { role: 'user', content: 'what happened to <task-id>a9999999999999999</task-id>?' },
          timestamp: at(30_000).toISOString(),
        }),
      ].join('\n') + '\n',
    )
    expect(await countActiveSubagents(CWD, root)).toBe(2)

    // A real notification as a text block of a user message does stop it.
    await writeFile(
      transcript,
      JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: quoted }] },
        timestamp: at(30_000).toISOString(),
      }) + '\n',
      { flag: 'a' },
    )
    expect(await countActiveSubagents(CWD, root)).toBe(1)
  })

  test('only the ACTIVE session is consulted (an older session\'s agents do not count)', async () => {
    const old = 'old00000-0000-0000-0000-000000000000'
    await mkdir(join(dir, old, 'subagents'), { recursive: true })
    await writeFile(join(dir, old, 'subagents', 'agent-a7777777777777777.jsonl'), '{}\n')
    await writeFile(join(dir, `${old}.jsonl`), '')
    await utimes(join(dir, `${old}.jsonl`), at(600_000), at(600_000)) // older than the live one
    expect(await countActiveSubagents(CWD, root)).toBe(0)
  })
})

// The parent transcript is read once and then only what is appended: it reaches hundreds of MB,
// and /api/fleet asks for every agent on every poll. The cache must still see each change at once.
describe('stopTimes reads only what was appended', () => {
  let root: string
  let file: string
  const line = (id: string, ts: string) => `${notify('queue-operation', id, ts)}\n`
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'syai-stops-'))
    file = join(root, 'session.jsonl')
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('a stop appended after the first read is seen on the next one', async () => {
    await writeFile(file, `{"type":"assistant"}\n${line('a1', '2026-01-01T00:00:00Z')}`)
    expect([...(await stopTimes(file)).keys()]).toEqual(['a1'])
    await appendFile(file, line('b2', '2026-01-01T00:01:00Z'))
    const stops = await stopTimes(file)
    expect([...stops.keys()].sort()).toEqual(['a1', 'b2'])
    expect(stops.get('b2')).toBe(Date.parse('2026-01-01T00:01:00Z'))
  })

  test('a line still being written is read once it is whole', async () => {
    await writeFile(file, line('a1', '2026-01-01T00:00:00Z'))
    await stopTimes(file)
    const half = line('c3', '2026-01-01T00:02:00Z')
    await appendFile(file, half.slice(0, 40))
    expect((await stopTimes(file)).has('c3')).toBe(false)
    await appendFile(file, half.slice(40))
    expect((await stopTimes(file)).has('c3')).toBe(true)
  })

  test('a newer stop of the same agent moves its time; a replaced, shorter file is read again', async () => {
    await writeFile(file, line('a1', '2026-01-01T00:00:00Z'))
    await stopTimes(file)
    await appendFile(file, line('a1', '2026-01-01T00:05:00Z'))
    expect((await stopTimes(file)).get('a1')).toBe(Date.parse('2026-01-01T00:05:00Z'))
    await writeFile(file, line('z9', '2026-01-02T00:00:00Z'))
    expect([...(await stopTimes(file)).keys()]).toEqual(['z9'])
  })

  test('a quoted notification inside a tool result stops nothing', async () => {
    const quoted = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: '<task-notification><task-id>q1</task-id>' }] }, timestamp: '2026-01-01T00:00:00Z' })
    await writeFile(file, `${quoted}\n`)
    expect((await stopTimes(file)).has('q1')).toBe(false)
  })
})
