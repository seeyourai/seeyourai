// Tests for gatherTelemetry — parses Claude Code transcripts into a structured
// event stream (tool calls, MCP calls, per-model tokens/cost). Runs against a
// temp projects dir of hand-written transcript lines, mirroring the real schema.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeProjectDir } from '../src/plan/usage.ts'
import { gatherTelemetry } from '../src/plan/telemetry.ts'
import { maskSecrets } from '../src/lib/core/mask-secrets.ts'
import { nodeTranscriptFs, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { mkdtemp } from './tmp'

let base: string

function assistant(o: {
  ts: string; id: string; model?: string; session?: string; isSidechain?: boolean
  tools?: { id: string; name: string; input?: unknown }[]
  usage?: Record<string, number>
}): string {
  const content: unknown[] = [{ type: 'text', text: 'ok' }]
  for (const t of o.tools ?? []) content.push({ type: 'tool_use', id: t.id, name: t.name, input: t.input ?? {} })
  return JSON.stringify({
    type: 'assistant', timestamp: o.ts, sessionId: o.session ?? 'sess1234abcd', isSidechain: o.isSidechain ?? false,
    requestId: `req-${o.id}`,
    message: { id: o.id, model: o.model ?? 'claude-opus-4-8', usage: o.usage ?? { input_tokens: 100, output_tokens: 50 }, content },
  })
}
function toolResult(o: { ts: string; toolUseId: string; isError?: boolean }): string {
  return JSON.stringify({
    type: 'user', timestamp: o.ts,
    message: { content: [{ type: 'tool_result', tool_use_id: o.toolUseId, is_error: o.isError ?? false, content: 'done' }] },
  })
}
async function writeTranscript(botDir: string, file: string, lines: string[]): Promise<void> {
  const p = join(base, encodeProjectDir(botDir))
  await mkdir(p, { recursive: true })
  await writeFile(join(p, file), lines.join('\n') + '\n')
}

const BOT = 'alpha'
const BOT_DIR = '/tmp/bots/alpha'
// Built at run time, so secret scanners don't trip on this file.
const fakeKey = (tail: string) => ['sk', 'ant', tail].join('-')
const NOW = new Date('2026-01-22T12:00:00Z')
const ts = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString() // `min` minutes ago

beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'syai-tel-')) })
afterEach(async () => { await rm(base, { recursive: true, force: true }) })

describe('gatherTelemetry', () => {
  test('extracts tool calls with ok/duration linked from their results', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(30), id: 'm1', tools: [{ id: 'tu1', name: 'Bash', input: { command: 'ls -la' } }] }),
      toolResult({ ts: ts(29), toolUseId: 'tu1', isError: false }), // 1 min later
      assistant({ ts: ts(20), id: 'm2', tools: [{ id: 'tu2', name: 'Read', input: { file_path: '/etc/hosts' } }] }),
      toolResult({ ts: ts(20), toolUseId: 'tu2', isError: true }),
    ])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW, sinceHours: 24 })

    expect(t.summary.totalCalls).toBe(2)
    const bash = t.events.find(e => e.tool === 'Bash')!
    expect(bash.bot).toBe(BOT)
    expect(bash.ok).toBe(true)
    expect(bash.durationMs).toBe(60_000)
    expect(bash.title).toBe('ls -la')
    const read = t.events.find(e => e.tool === 'Read')!
    expect(read.ok).toBe(false)
    expect(t.summary.failed).toBe(1)
    // newest first
    expect(t.events[0]!.ts > t.events[1]!.ts).toBe(true)
  })

  test('classifies MCP calls and splits server/tool from the mcp__ name', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(10), id: 'm1', tools: [
        { id: 'a', name: 'mcp__claude-in-chrome__browser_batch', input: { url: 'https://example.com' } },
        { id: 'b', name: 'mcp__plugin_telegram_telegram__reply', input: { text: 'hi' } },
      ] }),
    ])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW })
    const chrome = t.events.find(e => e.id === 'a')!
    expect(chrome.kind).toBe('mcp')
    expect(chrome.mcpServer).toBe('claude-in-chrome')
    expect(chrome.tool).toBe('browser_batch')
    expect(t.summary.mcpCalls).toBe(2)
    expect(t.summary.mcp.find(m => m.server === 'claude-in-chrome')?.tool).toBe('browser_batch')
  })

  test('dedupes tool calls repeated across resumed transcripts', async () => {
    const dup = assistant({ ts: ts(15), id: 'm1', tools: [{ id: 'tu1', name: 'Bash', input: { command: 'echo hi' } }] })
    await writeTranscript(BOT_DIR, 'orig.jsonl', [dup])
    await writeTranscript(BOT_DIR, 'compact.jsonl', [dup])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW })
    expect(t.summary.totalCalls).toBe(1)
  })

  test('drops events and whole files outside the time window', async () => {
    await writeTranscript(BOT_DIR, 'recent.jsonl', [
      assistant({ ts: ts(30), id: 'm1', tools: [{ id: 'tu1', name: 'Bash' }] }),
      assistant({ ts: ts(60 * 40), id: 'old', tools: [{ id: 'tu-old', name: 'Bash' }] }), // 40h ago, in a recent file
    ])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW, sinceHours: 24 })
    expect(t.summary.totalCalls).toBe(1) // the 40h-old event is excluded by ts
    expect(t.events[0]!.id).toBe('tu1')
  })

  test('aggregates per-model tokens and cost', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(10), id: 'm1', model: 'claude-opus-4-8', usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 } }),
    ])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW })
    const opus = t.summary.models.find(m => m.model === 'claude-opus-4-8')!
    expect(opus.messages).toBe(1)
    expect(opus.tokensOut).toBe(1_000_000)
    expect(opus.costUsd).toBeCloseTo(30, 5) // 1M in @ $5 + 1M out @ $25
  })

  test('restricts to one bot when asked', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [assistant({ ts: ts(5), id: 'a', tools: [{ id: 'x', name: 'Bash' }] })])
    await writeTranscript('/tmp/bots/beta', 's.jsonl', [assistant({ ts: ts(5), id: 'b', tools: [{ id: 'y', name: 'Bash' }] })])
    const t = await gatherTelemetry({
      claudeProjectsDir: base,
      bots: [{ name: BOT, dir: BOT_DIR }, { name: 'beta', dir: '/tmp/bots/beta' }],
      bot: BOT, now: NOW,
    })
    expect(t.events.every(e => e.bot === BOT)).toBe(true)
    expect(t.summary.totalCalls).toBe(1)
  })

  test('masks literal secret values in surfaced titles', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(5), id: 'm1', tools: [
        { id: 'tu1', name: 'Bash', input: { command: `export ANTHROPIC_API_KEY=${fakeKey('abcdef0123456789ABCDEF')}` } },
      ] }),
    ])
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW })
    const ev = t.events[0]!
    expect(ev.title).not.toContain(fakeKey('abcdef0123456789'))
    expect(ev.title).toContain('[redacted: Anthropic key]')
  })
})

// The dashboard polls this, so a transcript is parsed once and then only its appended bytes.
describe('gatherTelemetry · incremental reads', () => {
  const gather = (sinceHours = 24) => gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: NOW, sinceHours })

  test('an append between polls adds just the new calls, and a late result links up', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(30), id: 'm1', tools: [{ id: 'tu1', name: 'Bash', input: { command: 'ls' } }] }),
    ])
    const first = await gather()
    expect(first.summary.totalCalls).toBe(1)
    expect(first.events[0]!.ok).toBeNull() // no result yet

    const p = join(base, encodeProjectDir(BOT_DIR), 's.jsonl')
    await appendFile(p, toolResult({ ts: ts(29), toolUseId: 'tu1' }) + '\n')
    await appendFile(p, assistant({ ts: ts(20), id: 'm2', tools: [{ id: 'tu2', name: 'Read' }] }) + '\n')
    const second = await gather()
    expect(second.summary.totalCalls).toBe(2)
    expect(second.events.map(e => e.id).sort()).toEqual(['tu1', 'tu2'])
    const tu1 = second.events.find(e => e.id === 'tu1')!
    expect(tu1.ok).toBe(true)
    expect(tu1.durationMs).toBe(60_000)
    expect(second.summary.models[0]!.messages).toBe(2) // m1 is not counted twice
  })

  test('a wider window after a narrower one still finds the older calls', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(60 * 30), id: 'old', tools: [{ id: 'tu-old', name: 'Bash' }] }), // 30h ago
      assistant({ ts: ts(10), id: 'new', tools: [{ id: 'tu-new', name: 'Bash' }] }),
    ])
    expect((await gather(24)).summary.totalCalls).toBe(1)
    expect((await gather(48)).summary.totalCalls).toBe(2)
    expect((await gather(24)).summary.totalCalls).toBe(1)
  })

  // Two viewers, one on 24 h and one on 7 d, poll in turn. The cache keeps the wider window for
  // both, so neither poll re-reads the file from byte 0.
  test('viewers on 24 h and 7 d in turn read the file once each way, then never again', async () => {
    await writeTranscript(BOT_DIR, 's.jsonl', [
      assistant({ ts: ts(60 * 24 * 3), id: 'old', tools: [{ id: 'tu-old', name: 'Bash' }] }), // 3 days ago
      toolResult({ ts: ts(60 * 24 * 3), toolUseId: 'tu-old' }),
      assistant({ ts: ts(10), id: 'new', tools: [{ id: 'tu-new', name: 'Bash' }] }),
    ])
    let opens = 0
    const fs: TranscriptFs = { stat: nodeTranscriptFs.stat, open: p => { opens++; return nodeTranscriptFs.open(p) } }
    const at = (sinceHours: number, min = 0) =>
      gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: BOT, dir: BOT_DIR }], now: new Date(NOW.getTime() + min * 60_000), sinceHours, fs })

    const day = await at(24)
    expect(day.events.map(e => e.id)).toEqual(['tu-new'])
    expect(day.summary.models[0]!.messages).toBe(1)
    expect(opens).toBe(1)

    const week = await at(168, 1)
    expect(week.events.map(e => e.id)).toEqual(['tu-new', 'tu-old'])
    expect(week.events[1]!.ok).toBe(true)
    expect(week.summary.models[0]!.messages).toBe(2)
    expect(opens).toBe(2) // widening reads once

    for (let poll = 2; poll < 8; poll++) {
      const d = await at(poll % 2 ? 168 : 24, poll)
      expect(d.summary.totalCalls).toBe(poll % 2 ? 2 : 1)
      expect(d.summary.models[0]!.messages).toBe(poll % 2 ? 2 : 1)
    }
    expect(opens).toBe(2) // and alternating never reads again

    // Once nobody has asked for 7 d in a while, the cache narrows back to 24 h.
    expect((await at(24, 60)).summary.totalCalls).toBe(1)
    expect((await at(168, 61)).summary.totalCalls).toBe(2)
    expect(opens).toBe(3)
  })

  test('matches a bot path with _, space, @, +, . and mixed case', async () => {
    const dir = '/home/demo/My Agents/my_agent@home+1.0'
    const p = join(base, '-home-demo-My-Agents-my-agent-home-1-0')
    await mkdir(p, { recursive: true })
    await writeFile(
      join(p, 's.jsonl'),
      assistant({ ts: ts(10), id: 'm1', tools: [{ id: 'tu1', name: 'Bash', input: { command: 'ls' } }] }) + '\n',
    )
    const t = await gatherTelemetry({ claudeProjectsDir: base, bots: [{ name: 'my_agent', dir }], now: NOW, sinceHours: 24 })
    expect(t.events).toHaveLength(1)
    expect(t.events[0]!.bot).toBe('my_agent')
  })
})

describe('maskSecrets', () => {
  test('masks common credential shapes, leaves ordinary text alone', () => {
    expect(maskSecrets(`key is ${fakeKey('0123456789abcdefXYZ')} done`)).not.toContain('0123456789abcdef')
    expect(maskSecrets(['ghp', '0123456789abcdefghij0123'].join('_'))).toContain('[redacted: GitHub token]')
    expect(maskSecrets(`token ${['8123456789', 'AAF-abcdefghijklmnopqrstuvwxyz012345'].join(':')}`)).toContain('[redacted: Telegram bot token]')
    expect(maskSecrets(`${['sk', 'ant', 'api03abcdefghij'].join('-')}`)).toBe('[redacted: Anthropic key]')
    expect(maskSecrets('password: abcdefghij12345')).toBe('password: [redacted]')
    expect(maskSecrets('ran git status in /Users/you/x')).toBe('ran git status in /Users/you/x')
    expect(maskSecrets('read file config.ts line 42')).toBe('read file config.ts line 42')
  })
})
