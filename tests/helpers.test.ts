// What each helper (sub-agent) is doing: the one-line steps, read from the tail of its file, and the
// list of running and recently finished helpers. Fixture transcripts are written here; the clock is given.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { createScanCache } from '../src/lib/claude/agent-scan.ts'
import { helperSteps, listHelpers, stepText, stepsOfTail } from '../src/lib/claude/helpers.ts'
import { scopeAllows, scopeDeniedResponse } from '../src/lib/access/scope-policy.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { writeExampleSession } from '../tools/capacity/example-tree.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const MIN = 60_000
const H = 60 * MIN

const toolLine = (ts: number, name: string, input: unknown) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), message: { id: `m${ts}`, model: 'claude-opus-5', content: [{ type: 'tool_use', id: `t${ts}`, name, input }] } }) + '\n'

describe('stepText', () => {
  test('a file is its base name, never its path', () => {
    expect(stepText('Read', { file_path: '/home/demo/project/src/login.ts' })).toBe('Read: login.ts')
    expect(stepText('Edit', { file_path: 'C:\\demo\\app\\main.ts' })).toBe('Edit: main.ts')
  })
  test('a command shows its own description, never the command', () => {
    expect(stepText('Bash', { command: 'curl -H "Authorization: Bearer abc123" https://example.com', description: 'run tests' })).toBe('Bash: run tests')
    expect(stepText('Bash', { command: 'rm -rf /home/demo/x' })).toBe('Bash: run a command')
  })
  test('a long summary is clipped and a path inside it is cut to its name', () => {
    const t = stepText('Bash', { description: 'copy /home/demo/project/notes/release-notes.md ' + 'x'.repeat(100) })
    expect(t.length).toBeLessThanOrEqual(60)
    expect(t).not.toContain('/home')
    expect(stepText('Grep', { pattern: 'TODO' })).toBe('Grep: TODO')
    expect(stepText('WebSearch', { query: 'a private question' })).toBe('WebSearch')
  })
})

describe('stepsOfTail', () => {
  test('keeps the tool calls only, newest last, and skips a cut or garbled line', () => {
    const text = 'partial cut line","x":1}\n'
      + toolLine(NOW - 3 * MIN, 'Read', { file_path: '/a/b/one.ts' })
      + JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'SECRET OUTPUT "tool_use"' }] } }) + '\n'
      + toolLine(NOW - 2 * MIN, 'Bash', { description: 'run tests' })
      + '{not json "tool_use"\n'
    const steps = stepsOfTail(text)
    expect(steps.map(s => s.text)).toEqual(['Read: one.ts', 'Bash: run tests'])
    expect(JSON.stringify(steps)).not.toContain('SECRET')
  })
  test('at most the limit, the newest', () => {
    let text = ''
    for (let i = 0; i < 30; i++) text += toolLine(NOW - (30 - i) * MIN, 'Read', { file_path: `/x/f${i}.ts` })
    const steps = stepsOfTail(text, 20)
    expect(steps).toHaveLength(20)
    expect(steps.at(-1)!.text).toBe('Read: f29.ts')
  })
})

describe('listHelpers', () => {
  let root: string
  const botDir = '/home/demo/helperbot'
  beforeEach(() => { root = mkdtempSync('helpers-') })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const write = () => {
    const folder = writeExampleSession({
      root, botDir, session: 'sess-0001-aaaa', leadModel: 'claude-opus-5', now: NOW,
      agents: [
        { id: 'run1', description: 'Review the login change', model: 'claude-opus-5', startAgo: 12 * MIN, runMs: 12 * MIN, running: true },
        { id: 'done1', description: 'Write the release notes', model: 'claude-sonnet-5', startAgo: 40 * MIN, runMs: 5 * MIN },
        { id: 'old1', description: 'Too long ago', model: 'claude-sonnet-5', startAgo: 5 * H, runMs: 5 * MIN },
      ],
    })
    // Give two of them tool calls without moving their mtimes (a write moves them, and mtime is the witness).
    for (const [id, at, calls] of [['run1', NOW - 5 * MIN, [['Read', { file_path: '/home/demo/helperbot/src/login.ts' }], ['Bash', { command: 'bun test', description: 'run tests' }]]], ['done1', NOW - 37 * MIN, [['Write', { file_path: '/tmp/notes/RELEASE.md' }]]]] as const) {
      const file = join(folder, 'subagents', `agent-${id}.jsonl`)
      const st = statSync(file)
      calls.forEach(([name, input], i) => appendFileSync(file, toolLine(at + i * MIN, name, input)))
      utimesSync(file, st.atime, st.mtime)
    }
  }
  const bot = { name: 'helperbot', dir: botDir, running: true }
  const opts = () => ({ now: NOW, root, cache: createScanCache(50, () => {}) })

  test('running first, then the ones that finished in the last two hours, each with its latest step', async () => {
    write()
    const list = await listHelpers(bot, opts())
    expect(list.map(h => [h.id, h.running])).toEqual([['run1', true], ['done1', false]])
    expect(list[0]).toMatchObject({ description: 'Review the login change', model: 'claude-opus-5', agentType: 'general-purpose', depth: 1, step: 'Bash: run tests' })
    expect(list[1]!.step).toBe('Write: RELEASE.md')
    expect(Date.parse(list[0]!.startedAt)).toBe(NOW - 12 * MIN)
  })

  test('the last steps of one helper, and null for one that is not in this session', async () => {
    write()
    const steps = await helperSteps(bot, 'run1', opts())
    expect(steps!.map(s => s.text)).toEqual(['Read: login.ts', 'Bash: run tests'])
    expect(await helperSteps(bot, 'nope', opts())).toBeNull()
  })

  test('a bot that is not running, or has no sub-agents, has none', async () => {
    write()
    expect(await listHelpers({ ...bot, running: false }, opts())).toEqual([])
    expect(await listHelpers({ name: 'other', dir: '/home/demo/other', running: true }, opts())).toEqual([])
  })
})

describe('GET /api/bot/<name>/helpers', () => {
  test('an unknown bot is a 404 and only GET is answered', async () => {
    const root = mkdtempSync('helpers-route-')
    try {
      const call = async (method: string) => {
        const url = new URL('http://127.0.0.1/api/bot/nobody/helpers')
        const r = await insightRoutes(new Request(url.href, { method }), url, {}, {
          botsDir: join(root, 'bots'), seeyouraiHome: join(root, 'home'), hasSession: async () => true, remote: {} as never,
        })
        return r!.status
      }
      expect(await call('GET')).toBe(404)
      expect(await call('POST')).toBe(405)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('who may read the helpers', () => {
  test('a chat-only device is refused both forms; the default device level may read them', () => {
    for (const path of ['/api/bot/helperbot/helpers']) {
      expect(scopeAllows('chat', 'GET', path)).toBe(false)
      expect(scopeAllows('no-terminal', 'GET', path)).toBe(true)
      expect(scopeAllows('full', 'GET', path)).toBe(true)
    }
    // The gate (access/gate.ts) judges the pathname, so ?id=<helper> is the same rule; the answer is a 403.
    expect(scopeDeniedResponse('chat', 'GET', '/api/bot/helperbot/helpers').status).toBe(403)
    // ?id= is a query on the same path, which the policy does not see: the same rule covers it.
    expect(scopeAllows('chat', 'GET', '/api/fleet')).toBe(true) // the plain count stays
  })
})
