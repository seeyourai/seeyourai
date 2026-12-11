// The checklist before an agent moves to another tool (bot-harness.ts preflight), and its route.
// Everything the checks read is injected: no real home folder, no real tool.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { preflight, readHarnessState, type HarnessProbe, type PreflightDeps } from '../src/commands/bot-harness.ts'
import type { AiSetup, ToolSetup } from '../src/lib/ai-setup/types.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-01-15T12:00:00Z')
const win = (remainingPct: number, resetsAt: string | null = '2026-01-15T18:00:00Z') => ({ group: '', window: '5h', windowLabel: '5-hour', pct: 100 - remainingPct, remainingPct, resetsAt })
const tool = (id: ToolSetup['id'], o: Partial<ToolSetup> = {}): ToolSetup => ({ id, installed: { version: '1.0.0' }, signedIn: { account: null, plan: null }, usage: [win(80)], models: [], ...o })
const setup = (...tools: ToolSetup[]): AiSetup => ({ computer: 'demo-host', readAt: new Date(NOW).toISOString(), tools })

const probe = (have: string[]): HarnessProbe => ({ which: b => (have.includes(b) ? `/usr/bin/${b}` : null), ollama: async () => false })
const ENV = 'BOT_DIR=/work/helperbot\nTELEGRAM_BOT_TOKEN=x\nBOT_CMD=claude --channels plugin:telegram@claude-plugins-official\n'
const stateOf = (have = ['claude', 'agy', 'grok', 'codex'], imports: string[] = []) => readHarnessState(ENV, probe(have), imports)

const files: Record<string, string> = {}
const deps = (to: PreflightDeps['to']): PreflightDeps => ({
  to, now: NOW, userHome: '/demo-home', read: p => files[p] ?? null, real: p => p, repoRoot: d => (d.startsWith('/work/helperbot') ? '/work/helperbot' : null),
})
const item = (items: ReturnType<typeof preflight>, key: string) => items.find(i => i.key === key)
beforeEach(() => { for (const k of Object.keys(files)) delete files[k] })

describe('preflight', () => {
  test('not installed blocks, and stops there', async () => {
    const items = preflight(await stateOf(['claude']), setup(), '/work/helperbot', deps('codex'))
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ key: 'installed', level: 'block', text: 'Codex is not installed on this computer.' })
  })

  test('signed out blocks; unknown warns; signed in is ok', async () => {
    const s = await stateOf()
    expect(item(preflight(s, setup(tool('grok', { signedIn: null })), '/work/helperbot', deps('grok')), 'signed-in')?.level).toBe('block')
    expect(item(preflight(s, setup(tool('grok', { signedIn: 'unknown' })), '/work/helperbot', deps('grok')), 'signed-in')?.level).toBe('warn')
    expect(item(preflight(s, setup(tool('grok')), '/work/helperbot', deps('grok')), 'signed-in')?.level).toBe('ok')
  })

  test('100% used blocks and says when it is back; under 10% left warns with the reset; plenty is ok', async () => {
    const s = await stateOf()
    const spent = item(preflight(s, setup(tool('codex', { usage: [win(0)] })), '/work/helperbot', deps('codex')), 'plan')!
    expect(spent.level).toBe('block')
    expect(spent.text).toMatch(/limit reached, back Jan 15 \d\d:\d\d/)
    const low = item(preflight(s, setup(tool('codex', { usage: [win(7)] })), '/work/helperbot', deps('codex')), 'plan')!
    expect(low.level).toBe('warn')
    expect(low.text).toMatch(/Only 7% .* resets Jan 15 \d\d:\d\d/)
    expect(item(preflight(s, setup(tool('codex', { usage: [win(80)] })), '/work/helperbot', deps('codex')), 'plan')?.level).toBe('ok')
    expect(item(preflight(s, setup(tool('codex', { usage: null })), '/work/helperbot', deps('codex')), 'plan')).toBeUndefined()
  })

  test('agy folder trust comes from its trustedWorkspaces', async () => {
    const s = await stateOf()
    const at = '/demo-home/.gemini/antigravity-cli/settings.json'
    expect(item(preflight(s, setup(tool('antigravity')), '/work/helperbot', deps('antigravity')), 'trust')?.level).toBe('warn')
    files[at] = JSON.stringify({ trustedWorkspaces: ['/work/other'] })
    expect(item(preflight(s, setup(tool('antigravity')), '/work/helperbot', deps('antigravity')), 'trust')?.level).toBe('warn')
    files[at] = JSON.stringify({ trustedWorkspaces: ['/work/helperbot'] })
    expect(item(preflight(s, setup(tool('antigravity')), '/work/helperbot', deps('antigravity')), 'trust')?.level).toBe('ok')
  })

  test('Codex trust is keyed by the repository root when there is one', async () => {
    const s = await stateOf()
    const at = '/demo-home/.codex/config.toml'
    const run = () => item(preflight(s, setup(tool('codex')), '/work/helperbot/agent', deps('codex')), 'trust')!
    expect(run().level).toBe('warn')
    files[at] = '[projects."/work/other"]\ntrust_level = "trusted"\n'
    expect(run().level).toBe('warn')
    files[at] = '[projects."/work/helperbot"]\ntrust_level = "untrusted"\n'
    expect(run().level).toBe('warn')
    files[at] = '[model]\nname = "x"\n\n[projects."/work/helperbot"]\ntrust_level = "trusted"\n'
    expect(run().level).toBe('ok')
    // The folder's own key does not count inside a repository, and the warning says Codex may still ask.
    files[at] = '[projects."/work/helperbot/agent"]\ntrust_level = "trusted"\n'
    expect(run().level).toBe('warn')
    expect(run().text).toContain('may still ask')
  })

  test('Grok has no file to read: it warns it will ask', async () => {
    const t = item(preflight(await stateOf(), setup(tool('grok')), '/work/helperbot', deps('grok')), 'trust')!
    expect(t).toMatchObject({ level: 'warn' })
    expect(t.text).toContain('will ask')
  })

  test('gaps: what the panel always warned about, Telegram only when the agent uses it, imports for tools that skip them', async () => {
    const items = preflight(await stateOf(undefined, ['../shared/memory/MEMORY.md']), setup(tool('antigravity')), '/work/helperbot', deps('antigravity'))
    expect(item(items, 'gap-usage')?.level).toBe('warn')
    expect(item(items, 'gap-prompts')?.text).toBe('Permission prompts do not reach the chat.')
    expect(item(items, 'gap-imports')?.text).toContain('../shared/memory/MEMORY.md')
    // Claude Code to Claude Code: nothing to lose.
    expect(preflight(await stateOf(), setup(tool('claude-code')), '/work/helperbot', deps('claude-code')).filter(i => i.key.startsWith('gap'))).toEqual([])
    // Ollama loses Telegram for an agent that uses it.
    const ollama = await readHarnessState(ENV, { ...probe(['claude']), ollama: async () => true }, [])
    expect(item(preflight(ollama, setup(), '/work/helperbot', deps('ollama')), 'gap-telegram')).toBeDefined()
  })
})

describe('GET /api/bot/<b>/harness/preflight', () => {
  let home: string
  let route: ReturnType<typeof webRoute>
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-preflight-'))
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${home}/bot\nBOT_CMD=claude\n`)
    route = webRoute({
      port: 0, botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: '/opt/bh', hasSession: async () => false,
      readAiSetup: async () => setup(tool('codex', { usage: [win(0)] })),
      botAdmin: { harnessProbe: probe(['claude', 'codex']), preflightDeps: to => ({ ...deps(to), userHome: home }) },
    })
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const get = async (q: string) => {
    const r = (await route(new Request(`http://localhost/api/bot/helperbot/harness/preflight${q}`)))!
    return { status: r.status, body: (await r.json()) as any }
  }
  test('answers the list and whether it blocks', async () => {
    const r = await get('?to=codex&model=demo-model')
    expect(r.status).toBe(200)
    expect(r.body.blocked).toBe(true)
    expect(r.body.items.map((i: { key: string }) => i.key)).toContain('plan')
  })
  test('refuses a tool it does not know', async () => {
    expect((await get('?to=nope')).status).toBe(400)
  })
})
