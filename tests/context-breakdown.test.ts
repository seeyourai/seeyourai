// Per-agent context breakdown: measurement from disk + streaming fixture transcripts (injected clock),
// GET /api/bot/:bot/context route + scope policy, and BotContextView UI rendering.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { classifyRoute } from '../src/lib/access/scope-policy.ts'
import { _cachedOffsetForTest, _cachedRecentIdsCountForTest, capMemoryIndex, measureBotContext, type BotContextBreakdown } from '../src/lib/bot/context-breakdown.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { contextRoutes } from '../src/commands/context-routes.ts'

const temps: string[] = []
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'context-breakdown-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length) {
    const d = temps.pop()!
    try { rmSync(d, { recursive: true, force: true }) } catch { /* */ }
  }
})

function writeTranscript(
  file: string,
  turns: { ts: string; input: number; cacheWrite: number; cacheRead: number; id?: string; sessionId?: string; agentId?: string; isSidechain?: boolean; isCompactSummary?: boolean }[],
  opts: { trailingNewline?: boolean; extraLines?: string[] } = {},
) {
  mkdirSync(join(file, '..'), { recursive: true })
  const lines = [
    ...(opts.extraLines ?? []),
    ...turns.map((t, i) => JSON.stringify({
      type: 'assistant',
      timestamp: t.ts,
      ...(t.sessionId ? { sessionId: t.sessionId } : {}),
      ...(t.agentId ? { agentId: t.agentId } : {}),
      ...(t.isSidechain ? { isSidechain: true } : {}),
      ...(t.isCompactSummary ? { isCompactSummary: true } : {}),
      message: {
        id: t.id ?? `msg_${i}`,
        model: 'claude-opus-5-5',
        usage: {
          input_tokens: t.input,
          cache_creation_input_tokens: t.cacheWrite,
          cache_read_input_tokens: t.cacheRead,
        },
      },
    })),
  ]
  writeFileSync(file, lines.join('\n') + (opts.trailingNewline === false ? '' : '\n'))
}

describe('measureBotContext', () => {
  test('measures @imports (skipping code fences and symlink escapes), memory index, MCP servers, and fixture transcripts', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const outsideDir = join(root, 'outside')
    const projectsDir = join(root, 'projects')
    mkdirSync(join(botDir, 'memory'), { recursive: true })
    mkdirSync(join(botDir, 'notes'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(outsideDir, 'secret.md'), 's'.repeat(1000))
    writeFileSync(join(botDir, 'notes', 'fenced.md'), 'f'.repeat(400))
    try { symlinkSync(outsideDir, join(botDir, 'notes', 'escape')) } catch { /* symlink unsupported */ }

    // CLAUDE.md imports AGENTS.md and notes/extra.md; ignores @notes/fenced.md inside ``` fence and symlink escape.
    writeFileSync(
      join(botDir, 'CLAUDE.md'),
      '@AGENTS.md\n@notes/extra.md.\n@notes/escape/secret.md\n@../../outside.md\n```\n@notes/fenced.md\n```\n' + 'x'.repeat(400),
    )
    writeFileSync(join(botDir, 'AGENTS.md'), 'y'.repeat(800))
    writeFileSync(join(botDir, 'notes', 'extra.md'), '@../CLAUDE.md\n' + 'z'.repeat(200))
    writeFileSync(join(botDir, 'memory', 'MEMORY.md'), 'm'.repeat(320))
    writeFileSync(join(botDir, '.mcp.json'), JSON.stringify({ mcpServers: { mail: { command: 'bun' }, custom: { command: 'node' } } }))

    const projectDir = join(projectsDir, escapeCwd(botDir))
    const now = new Date('2026-12-09T12:00:00Z')
    // Older session (>24h ago): excluded from sessions24h.
    writeTranscript(join(projectDir, 'sess-old.jsonl'), [
      { ts: '2026-12-07T10:00:00Z', input: 100, cacheWrite: 5000, cacheRead: 2000, sessionId: 's-old' },
    ])
    // Lead session within 24h: startup = 100 + 4000 + 5900 = 10000; turn 2 = 12500 => history = 2500.
    // Sidechain line should be skipped.
    writeTranscript(join(projectDir, 'sess-1.jsonl'), [
      { ts: '2026-12-09T09:00:00Z', input: 100, cacheWrite: 4000, cacheRead: 5900, id: 'm1', sessionId: 's-1' },
      { ts: '2026-12-09T09:03:00Z', input: 10, cacheWrite: 10, cacheRead: 10, id: 'm-side', sessionId: 's-1', isSidechain: true },
      { ts: '2026-12-09T09:05:00Z', input: 200, cacheWrite: 300, cacheRead: 12000, id: 'm2', sessionId: 's-1' },
    ])
    // Real-format sub-agent session: every line has isSidechain: true, parent's sessionId, and its own agentId.
    // Newer than lead session: must NOT become `latest` startupTokens, and MUST count in sessions24h.
    writeTranscript(join(projectDir, 'sess-1', 'subagents', 'agent-a1.jsonl'), [
      { ts: '2026-12-09T11:50:00Z', input: 50, cacheWrite: 1000, cacheRead: 1000, sessionId: 's-1', agentId: 'a1', isSidechain: true },
    ])

    const res = await measureBotContext({
      bot: 'helperbot',
      botDir,
      harness: 'claude-code',
      botCmd: 'claude --dangerously-load-development-channels server:mail server:web',
      claudeProjectsDir: projectsDir,
      now,
    })

    expect(res.supported).toBe(true)
    expect(res.sessions24h).toBe(2)
    expect(res.startupTokens).toBe(10000)
    expect(res.startupExact).toBe(true)
    expect(res.historyTokens).toBe(2500)

    const labels = res.parts.map(p => p.label)
    expect(labels).toContain('CLAUDE.md')
    expect(labels).toContain('AGENTS.md')
    expect(labels).toContain('notes/extra.md')
    expect(labels).toContain('memory/MEMORY.md')
    expect(labels).toContain('MCP: mail')
    expect(labels).toContain('MCP: web')
    expect(labels).toContain('MCP: custom')
    expect(labels).toContain('System prompt & other')
    expect(labels).not.toContain('Conversation history')
    expect(labels.some(l => l.includes('outside.md') || l.includes('secret.md') || l.includes('fenced.md'))).toBe(false)

    for (let i = 1; i < res.parts.length; i++) {
      expect(res.parts[i - 1]!.tokens).toBeGreaterThanOrEqual(res.parts[i]!.tokens)
    }
  })

  test('enforces 24h boundaries, dedupes by sessionId, handles compaction and duplicate message.id, and skips malformed/truncated lines', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const projectsDir = join(root, 'projects')
    mkdirSync(botDir, { recursive: true })
    const projectDir = join(projectsDir, escapeCwd(botDir))
    const now = new Date('2026-12-09T12:00:00.000Z')

    // Exactly at cutoff (24h ago): included.
    writeTranscript(join(projectDir, 'at-cutoff.jsonl'), [
      { ts: '2026-12-08T12:00:00.000Z', input: 100, cacheWrite: 2000, cacheRead: 3000, sessionId: 's-cutoff' },
    ])
    // 1ms before cutoff: excluded.
    writeTranscript(join(projectDir, 'before-cutoff.jsonl'), [
      { ts: '2026-12-08T11:59:59.999Z', input: 100, cacheWrite: 2000, cacheRead: 3000, sessionId: 's-before' },
    ])
    // Future timestamp: excluded.
    writeTranscript(join(projectDir, 'future.jsonl'), [
      { ts: '2026-12-09T12:05:00.000Z', input: 100, cacheWrite: 2000, cacheRead: 3000, sessionId: 's-future' },
    ])
    // Duplicate sessionId + compaction (last < first => history clamped to 0) + malformed JSON + truncated last line.
    writeTranscript(
      join(projectDir, 'compacted.jsonl'),
      [
        { ts: '2026-12-09T10:00:00.000Z', input: 500, cacheWrite: 4000, cacheRead: 5000, id: 'dup', sessionId: 's-cutoff' },
        { ts: '2026-12-09T10:00:01.000Z', input: 500, cacheWrite: 4500, cacheRead: 5000, id: 'dup', sessionId: 's-cutoff' },
        { ts: '2026-12-09T11:00:00.000Z', input: 100, cacheWrite: 1000, cacheRead: 2000, id: 'after-compact', sessionId: 's-cutoff' },
      ],
      { extraLines: ['{not-json', '{"type":"assistant","timestamp":"2026-12-09T10:00:00Z"'], trailingNewline: false },
    )
    // Append a truncated incomplete line without newline at EOF.
    const compactedPath = join(projectDir, 'compacted.jsonl')
    writeFileSync(compactedPath, `${readFileSync(compactedPath, 'utf8')}\n{"type":"assistant","partial":true`)

    const res = await measureBotContext({
      bot: 'helperbot',
      botDir,
      claudeProjectsDir: projectsDir,
      now,
    })

    expect(res.sessions24h).toBe(1) // s-cutoff deduped across at-cutoff.jsonl & compacted.jsonl; before & future excluded
    expect(res.startupTokens).toBe(10000) // latest value for deduped msg_id 'dup'
    expect(res.historyTokens).toBe(0) // compacted: 3100 < 10000 clamped to 0
  })

  test('streams a large transcript with >2MB of non-usage lines cleanly', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const projectsDir = join(root, 'projects')
    mkdirSync(botDir, { recursive: true })
    const projectDir = join(projectsDir, escapeCwd(botDir))
    const filler = Array.from({ length: 250 }, (_, i) => JSON.stringify({ type: 'user', text: `${i}:${'a'.repeat(9000)}` }))

    writeTranscript(
      join(projectDir, 'big.jsonl'),
      [{ ts: '2026-12-09T11:00:00Z', input: 200, cacheWrite: 3000, cacheRead: 5000, sessionId: 's-big' }],
      { extraLines: filler },
    )

    const res = await measureBotContext({
      bot: 'helperbot',
      botDir,
      claudeProjectsDir: projectsDir,
      now: new Date('2026-12-09T12:00:00Z'),
    })
    expect(res.startupTokens).toBe(8200)
    expect(res.startupExact).toBe(true)
    expect(res.sessions24h).toBe(1)
  })

  test('falls back to disk estimates when claudeProjectsDir does not exist', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    mkdirSync(botDir, { recursive: true })
    writeFileSync(join(botDir, 'AGENTS.md'), 'a'.repeat(400))

    const res = await measureBotContext({
      bot: 'helperbot',
      botDir,
      claudeProjectsDir: join(root, 'nonexistent-projects'),
      now: new Date('2026-12-09T12:00:00Z'),
    })

    expect(res.supported).toBe(true)
    expect(res.startupExact).toBe(false)
    expect(res.sessions24h).toBe(0)
    expect(res.historyTokens).toBe(0)
    expect(res.startupTokens).toBe(3600)
  })

  test('incremental scan caches offset and reads only appended tail on growth', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const projectsDir = join(root, 'projects')
    mkdirSync(botDir, { recursive: true })
    const projectDir = join(projectsDir, escapeCwd(botDir))
    const sessFile = join(projectDir, 'live.jsonl')
    const now = new Date('2026-12-09T12:00:00Z')

    writeTranscript(sessFile, [
      { ts: '2026-12-09T11:00:00Z', input: 100, cacheWrite: 4000, cacheRead: 5900, id: 'm1', sessionId: 's-live' },
    ])
    const size1 = statSync(sessFile).size
    const r1 = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: projectsDir, now })
    expect(r1.startupTokens).toBe(10000)
    expect(r1.historyTokens).toBe(0)
    expect(_cachedOffsetForTest(sessFile)).toBe(size1)

    // Unchanged poll keeps exact same offset.
    const r2 = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: projectsDir, now })
    expect(r2.startupTokens).toBe(10000)
    expect(_cachedOffsetForTest(sessFile)).toBe(size1)

    // Append a second turn: only the new tail is scanned, startupTokens stays 10000, history updates.
    appendFileSync(sessFile, JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-09T11:05:00Z',
      sessionId: 's-live',
      message: { id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 200, cache_creation_input_tokens: 300, cache_read_input_tokens: 13000 } },
    }) + '\n')
    const size2 = statSync(sessFile).size
    expect(size2).toBeGreaterThan(size1)

    const r3 = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: projectsDir, now })
    expect(r3.startupTokens).toBe(10000)
    expect(r3.historyTokens).toBe(3500)
    expect(_cachedOffsetForTest(sessFile)).toBe(size2)
  })

  test('caps MEMORY.md at 200 lines / 25 KB and labels it as capped', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    mkdirSync(join(botDir, 'memory'), { recursive: true })
    const longMem = Array.from({ length: 300 }, (_, i) => `- item ${i}`).join('\n')
    writeFileSync(join(botDir, 'memory', 'MEMORY.md'), longMem)

    const capped = capMemoryIndex(longMem)
    expect(capped.capped).toBe(true)
    expect(capped.text.split('\n').length).toBe(200)

    const res = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: join(root, 'projects') })
    const memPart = res.parts.find(p => p.kind === 'memory')
    expect(memPart?.label).toBe('memory/MEMORY.md (200-line cap)')
  })

  test('counts fresh sub-agent files even when parent session folder mtime is stale (>24h ago)', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const projectsDir = join(root, 'projects')
    mkdirSync(botDir, { recursive: true })
    const projectDir = join(projectsDir, escapeCwd(botDir))
    const now = new Date('2026-12-09T12:00:00Z')
    const staleDate = new Date('2026-12-06T12:00:00Z')

    writeTranscript(join(projectDir, 'old-lead.jsonl'), [
      { ts: '2026-12-06T10:00:00Z', input: 100, cacheWrite: 5000, cacheRead: 2000, sessionId: 's-old-lead' },
    ])
    const subFile = join(projectDir, 'old-lead', 'subagents', 'agent-fresh.jsonl')
    writeTranscript(subFile, [
      { ts: '2026-12-09T11:30:00Z', input: 50, cacheWrite: 1000, cacheRead: 1000, sessionId: 's-old-lead', agentId: 'fresh-1', isSidechain: true },
    ])
    // Backdate the parent session folder so only subagents/ has a fresh mtime.
    utimesSync(join(projectDir, 'old-lead'), staleDate, staleDate)

    const res = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: projectsDir, now })
    expect(res.sessions24h).toBe(1)
    expect(res.startupTokens).toBe(7100) // from old-lead.jsonl, not the sub-agent
  })

  test('keeps per-file recentIds cache bounded across many turns', async () => {
    const root = makeTemp()
    const botDir = join(root, 'bots', 'helperbot')
    const projectsDir = join(root, 'projects')
    mkdirSync(botDir, { recursive: true })
    const projectDir = join(projectsDir, escapeCwd(botDir))
    const manyFile = join(projectDir, 'many.jsonl')
    const now = new Date('2026-12-09T12:00:00Z')

    const turns = Array.from({ length: 100 }, (_, i) => ({
      ts: '2026-12-09T11:00:00Z',
      input: 100 + i,
      cacheWrite: 1000,
      cacheRead: 2000,
      id: `turn_${i}`,
      sessionId: 's-many',
    }))
    writeTranscript(manyFile, turns)

    const res = await measureBotContext({ bot: 'helperbot', botDir, claudeProjectsDir: projectsDir, now })
    expect(res.startupTokens).toBe(3100)
    expect(res.historyTokens).toBe(99)
    expect(_cachedRecentIdsCountForTest(manyFile)).toBeLessThanOrEqual(32)
  })

  test('marks non-Claude harnesses as not measured yet', async () => {
    const root = makeTemp()
    const res = await measureBotContext({
      bot: 'researchbot',
      botDir: join(root, 'bots', 'researchbot'),
      harness: 'antigravity',
    })
    expect(res.supported).toBe(false)
    expect(res.reason).toBe('not measured yet')
    expect(res.parts).toEqual([])
  })
})

describe('contextRoutes & scope policy', () => {
  test('requires owner-only (full) scope and enforces 403 for chat/no-terminal scopes', async () => {
    expect(classifyRoute('GET', '/api/bot/helperbot/context')).toBe('full')

    const home = makeTemp()
    const botsDir = join(home, 'bots')
    const helperDir = join(home, 'work', 'helperbot')
    const resDir = join(home, 'work', 'researchbot')
    const projectsDir = join(home, 'projects')
    mkdirSync(botsDir, { recursive: true })
    mkdirSync(helperDir, { recursive: true })
    mkdirSync(resDir, { recursive: true })
    writeFileSync(join(helperDir, 'AGENTS.md'), 'a'.repeat(400))
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${helperDir}\nBOT_CMD='claude --dangerously-load-development-channels server:web'\n`)
    writeFileSync(join(botsDir, 'researchbot.env'), `BOT_DIR=${resDir}\nBOT_HARNESS=antigravity\n`)

    const opts = { seeyouraiHome: home, botsDir, claudeProjectsDir: projectsDir, now: new Date('2026-12-09T12:00:00Z') }

    const r403 = await contextRoutes(new Request('http://localhost/api/bot/helperbot/context'), new URL('http://localhost/api/bot/helperbot/context'), { access: 'chat' } as never, opts)
    expect(r403?.status).toBe(403)

    const r403NoTerm = await contextRoutes(new Request('http://localhost/api/bot/helperbot/context'), new URL('http://localhost/api/bot/helperbot/context'), { access: 'no-terminal' } as never, opts)
    expect(r403NoTerm?.status).toBe(403)

    const r1 = await contextRoutes(new Request('http://localhost/api/bot/helperbot/context'), new URL('http://localhost/api/bot/helperbot/context'), { access: 'full' } as never, opts)
    expect(r1?.status).toBe(200)
    const j1 = (await r1!.json()) as BotContextBreakdown
    expect(j1.supported).toBe(true)
    expect(j1.parts.some(p => p.label === 'AGENTS.md')).toBe(true)
    expect(j1.parts.some(p => p.label === 'MCP: web')).toBe(true)

    const r2 = await contextRoutes(new Request('http://localhost/api/bot/researchbot/context'), new URL('http://localhost/api/bot/researchbot/context'), { access: 'full' } as never, opts)
    expect(r2?.status).toBe(200)
    const j2 = (await r2!.json()) as BotContextBreakdown
    expect(j2.supported).toBe(false)
    expect(j2.reason).toBe('not measured yet')

    const r404 = await contextRoutes(new Request('http://localhost/api/bot/missingbot/context'), new URL('http://localhost/api/bot/missingbot/context'), { access: 'full' } as never, opts)
    expect(r404?.status).toBe(404)

    const r405 = await contextRoutes(new Request('http://localhost/api/bot/helperbot/context', { method: 'POST' }), new URL('http://localhost/api/bot/helperbot/context'), { access: 'full' } as never, opts)
    expect(r405?.status).toBe(405)
  })
})

describe('BotContextView UI', () => {
  // Imported by a computed name: a browser file, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)

  test('renders sorted bar list, sessions + sub-agents (24h), startup tokens, separate history row, and unsupported fallback', async () => {
    const { BotContextView } = (await ui('components/BotContext.tsx')) as {
      BotContextView: ComponentType<{ data: BotContextBreakdown }>
    }

    const html = renderToStaticMarkup(createElement(BotContextView, {
      data: {
        bot: 'helperbot',
        harness: 'claude-code',
        supported: true,
        startupTokens: 10000,
        startupExact: true,
        sessions24h: 3,
        historyTokens: 2000,
        parts: [
          { id: 'system', label: 'System prompt & other', kind: 'system', tokens: 6000, exact: false, pct: 60 },
          { id: 'mcp:web', label: 'MCP: web', kind: 'mcp', tokens: 1800, exact: false, pct: 18 },
        ],
      },
    }))
    expect(html).toContain('sessions + sub-agents (24h)')
    expect(html).toContain('startup tokens each')
    expect(html).toContain('10,000')
    expect(html).toContain('System prompt &amp; other')
    expect(html).toContain('60%')
    expect(html).toContain('MCP: web')
    expect(html).toContain('Conversation history (latest session)')
    expect(html).toContain('+2,000')
    expect(html).toContain('w-(--w)')

    const unsup = renderToStaticMarkup(createElement(BotContextView, {
      data: {
        bot: 'researchbot',
        harness: 'antigravity',
        supported: false,
        reason: 'not measured yet',
        startupTokens: 0,
        startupExact: false,
        sessions24h: 0,
        historyTokens: 0,
        parts: [],
      },
    }))
    expect(unsup).toContain('not measured yet')
  })
})
