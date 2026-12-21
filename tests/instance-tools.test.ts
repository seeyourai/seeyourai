// An INSTANCE ON ANY TOOL (workers/instance-tool.ts): --tool and --tier pick Codex, Grok Build, Antigravity or Claude Code.
// Proven with fakes, no real tool is launched: each tool's launch command, the tier route that skips a tool with no plan left,
// a refused --fork-session for a tool that cannot resume, the shell call a non-Claude copy reports with, and the tool of the agent itself.
// `bun test` from the repo root only.

import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentTool, otherToolArgs, parseInstanceTool, toolRefusal } from '../src/workers/instance-tool.ts'
import { pickPlacement, type Placement } from '../src/workers/placement.ts'
import { runJobCall } from '../src/workers/job-tools-server.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import type { JobMail } from '../src/workers/job-mail.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

async function fixture(o: { declared?: Record<string, string>; pick?: (tier: string, harness?: string) => Promise<Placement> } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'instance-tools-'))
  dirs.push(home)
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const sessions = new Map<string, { cwd: string; command: string[] }>()
  const tmux: InstanceTmux = { has: async s => sessions.has(s), start: async (s, x) => { sessions.set(s, x); return true }, kill: async s => sessions.delete(s), type: async () => true }
  const mail: JobMail = { send: async () => {}, replies: async () => [] }
  let n = 0
  const svc = createInstanceService({
    home, tmux, mail, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {},
    bins: { codex: 'codex', grok: 'grok', antigravity: 'agy' },
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude --model opus --dangerously-skip-permissions', ...(o.declared ? { declared: o.declared } : {}) } : null),
    brainHead: async () => 'abc1234',
    ...(o.pick ? { pickTier: o.pick as never } : {}),
  })
  return { home, svc, sessions }
}

const words = (r: { ok: boolean; command?: string[] }) => (r.command ?? []).join(' ')

describe('--tool: each tool builds its own launch command', () => {
  test('codex, grok and antigravity run their own flags and are handed the header and task', async () => {
    const f = await fixture()
    const want: Record<string, { bin: string; flag: string; notThis: string }> = {
      codex: { bin: 'codex', flag: '--dangerously-bypass-approvals-and-sandbox', notThis: '--append-system-prompt-file' },
      grok: { bin: 'grok', flag: '--always-approve', notThis: '--strict-mcp-config' },
      antigravity: { bin: 'agy', flag: '--dangerously-skip-permissions', notThis: '--strict-mcp-config' },
    }
    for (const [tool, w] of Object.entries(want)) {
      const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes', tool })
      if (!r.ok) throw new Error(r.error)
      const c = words(r)
      expect(c).toContain(`${w.bin} `)
      expect(c).toContain(w.flag)
      expect(c).not.toContain(w.notThis)
      expect(c).not.toContain('--channels')
      expect(c).toContain('You are a CLONE of helperbot')
      expect(c).toContain('sort the tomato notes')
      expect(r.instance.tool).toBe(tool as never)
      // It reports by the shell call into its own bridge folder, not by tools it does not have.
      const header = await readFile(join(f.home, 'instances', `${r.instance.id}.header.md`), 'utf8')
      expect(header).toContain('internal job-call --dir')
      expect(header).not.toContain('mcp__job__')
    }
  })

  test('claude keeps its tool server and the agent\'s flags', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tool: 'claude' })
    if (!r.ok) throw new Error(r.error)
    expect(words(r)).toContain('--strict-mcp-config')
    expect(words(r)).toContain('--model opus')
    expect(r.instance.tool).toBe('claude')
  })

  test('with no --tool it runs on the tool of the agent itself', async () => {
    const f = await fixture({ declared: { BOT_HARNESS: 'codex' } })
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    expect(r.instance.tool).toBe('codex')
    expect(agentTool({ BOT_HARNESS: 'grok' })).toBe('grok')
    expect(agentTool({})).toBe('claude')
  })

  test('an unknown tool is refused with the list', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tool: 'emacs' })
    expect(r).toMatchObject({ ok: false })
    expect(JSON.stringify(r)).toContain('claude, codex, grok, antigravity')
  })

  test('--tool with --tier is refused', async () => {
    const f = await fixture()
    expect((await f.svc.start({ agent: 'helperbot', task: 'x', tool: 'codex', tier: 'small' })).ok).toBe(false)
  })

  test('a model, when given, is a flag of that tool', () => {
    expect(otherToolArgs({ tool: 'codex', bin: 'codex', model: 'm1', prompt: 'P' }).slice(-3)).toEqual(['-m', 'm1', 'P'])
    expect(otherToolArgs({ tool: 'antigravity', bin: 'agy', model: 'm1', prompt: 'P' }).slice(-3)).toEqual(['--model', 'm1', 'P'])
  })
})

describe('the agent lookup', () => {
  test('finds an agent declared in <home>/bots whose folder is somewhere else', async () => {
    const home = await mkdtemp(join(tmpdir(), 'instance-lookup-'))
    const away = await mkdtemp(join(tmpdir(), 'instance-brain-'))
    dirs.push(home, away)
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(join(away, 'backlog'), { recursive: true })
    await writeFile(join(away, 'AGENTS.md'), '# demobot\n')
    await writeFile(join(home, 'bots', 'demobot.env'), `BOT_DIR=${away}\nBOT_HARNESS=codex\nBOT_CMD=\n`)
    const sessions = new Map<string, { cwd: string; command: string[] }>()
    const svc = createInstanceService({
      home, claudeBin: 'claude', selfRun: ['seeyourai'], log: () => {}, bins: { codex: 'codex' }, brainHead: async () => 'abc1234',
      mail: { send: async () => {}, replies: async () => [] },
      tmux: { has: async s => sessions.has(s), start: async (s, x) => { sessions.set(s, x); return true }, kill: async s => sessions.delete(s), type: async () => true },
    })
    const r = await svc.start({ agent: 'demobot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    expect(sessions.get(r.instance.session)?.cwd).toBe(away)
    expect(r.instance.tool).toBe('codex')
    expect((await svc.start({ agent: 'nobody', task: 'x' })).ok).toBe(false)
  })
})

describe('--fork-session', () => {
  test('is refused for a tool that cannot resume a Claude session, and nothing starts', async () => {
    const f = await fixture()
    for (const tool of ['codex', 'grok', 'antigravity']) {
      const r = await f.svc.start({ agent: 'helperbot', task: 'x', tool, forkSession: 'a1b2c3d4-e5f6' })
      expect(r).toMatchObject({ ok: false })
      expect(JSON.stringify(r)).toContain('cannot resume or fork')
    }
    expect(f.sessions.size).toBe(0)
    expect(toolRefusal('claude', { forkSession: 'a1b2c3d4' })).toBeNull()
  })

  test('still works on claude', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tool: 'claude', forkSession: 'a1b2c3d4-e5f6' })
    expect(r.ok).toBe(true)
  })

  test('with a tier, only Claude Code routes are tried', async () => {
    const asked: Array<string | undefined> = []
    const f = await fixture({ pick: async (_t, h) => { asked.push(h); return { ok: true, computer: 'c', local: true, harness: 'claude', model: 'sonnet', tier: 'workhorse', reason: 'r' } } })
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tier: 'workhorse', forkSession: 'a1b2c3d4-e5f6' })
    expect(r.ok).toBe(true)
    expect(asked).toEqual(['claude'])
  })
})

describe('--tier', () => {
  const cand = (extra: object = {}) => [{ computer: 'c', local: true, available: true, harnesses: ['claude', 'codex', 'grok', 'antigravity'] as const, busy: 0, ...extra }]
  const pick = (extra: object) => async (tier: string): Promise<Placement> => pickPlacement({ tier }, cand(extra) as never)

  test('takes the tier route: the workhorse tier tries Codex first, with that route\'s model', async () => {
    const f = await fixture({ pick: pick({}) })
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tier: 'workhorse' })
    if (!r.ok) throw new Error(r.error)
    expect(r.instance).toMatchObject({ tool: 'codex', tier: 'workhorse' })
    expect(words(r)).toContain('codex ')
  })

  test('skips a tool with no plan left', async () => {
    const f = await fixture({ pick: pick({ outOfCredit: { codex: 'out of credit', grok: 'out of credit' } }) })
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', tier: 'workhorse' })
    if (!r.ok) throw new Error(r.error)
    expect(r.instance.tool).toBe('antigravity')
    const again = await fixture({ pick: pick({ outOfCredit: { codex: 'x', grok: 'x', antigravity: 'x' } }) })
    const c = await again.svc.start({ agent: 'helperbot', task: 'x', tier: 'workhorse' })
    if (!c.ok) throw new Error(c.error)
    // The last route is Claude Code's, and its own model replaces the agent's.
    expect(c.instance).toMatchObject({ tool: 'claude', model: 'sonnet' })
    expect(words(c)).toContain('--model sonnet')
    expect(words(c)).not.toContain('--model opus')
  })

  test('never picks Fable: no tier route names it', async () => {
    for (const tier of ['frontier', 'flagship', 'workhorse', 'small']) {
      const p = pickPlacement({ tier }, cand() as never)
      expect(JSON.stringify(p)).not.toMatch(/fable/i)
    }
  })

  test('an unknown tier and a tier with nothing usable are refused plainly', async () => {
    const f = await fixture({ pick: pick({}) })
    expect(JSON.stringify(await f.svc.start({ agent: 'helperbot', task: 'x', tier: 'huge' }))).toContain('unknown tier')
    const none = await fixture({ pick: async () => ({ ok: false, error: 'no tool of that tier has plan left' }) })
    expect(await none.svc.start({ agent: 'helperbot', task: 'x', tier: 'small' })).toEqual({ ok: false, error: 'no tool of that tier has plan left' })
  })

  test('the local tier (Ollama) is not a tool an instance can use', async () => {
    const f = await fixture({ pick: async () => ({ ok: true, computer: 'c', local: true, harness: 'ollama', model: null, tier: 'local', reason: 'r' }) })
    expect(JSON.stringify(await f.svc.start({ agent: 'helperbot', task: 'x', tier: 'local' }))).toContain('cannot use')
  })
})

describe('the CLI and the shell call', () => {
  test('instance start passes --tool and --tier, and prints the tool', async () => {
    const f = await fixture()
    let out = ''
    const code = await runInstanceCli(['start', 'helperbot', '--task', 'x', '--tool', 'grok'], { home: f.home, env: {}, cwd: f.home, write: s => { out += s }, service: f.svc })
    expect(code).toBe(0)
    expect(out).toContain('tool:    Grok Build')
  })

  test('parseInstanceTool takes the names people use', () => {
    expect(['agy', 'Codex', 'grok-build', 'claude-code', 'x'].map(parseInstanceTool)).toEqual(['antigravity', 'codex', 'grok', 'claude', null])
  })

  test('job-call sends the call through the bridge and prints the answer', async () => {
    const sent: unknown[] = []
    const bridge = { sleep: async () => {}, pollMs: 0 }
    // A tiny runner on the bridge folder.
    const dir = await mkdtemp(join(tmpdir(), 'job-call-'))
    dirs.push(dir)
    const { bridgeRunner } = await import('../src/workers/tool-bridge.ts')
    const runner = bridgeRunner(dir, async c => { sent.push(c); return { ok: true, change: 'c1' } })
    const pump = setInterval(() => { void runner.tick() }, 5)
    try {
      const r = await runJobCall(dir, JSON.stringify({ tool: 'propose', kind: 'note', name: 'tomato', content: 'c' }), { bridge })
      expect(r.code).toBe(0)
      expect(r.out).toContain('Queued for your agent as c1')
      expect(sent).toEqual([{ tool: 'propose', kind: 'note', name: 'tomato', content: 'c', op: undefined }].map(x => ({ ...x })).map(x => JSON.parse(JSON.stringify(x))))
    } finally { clearInterval(pump) }
    expect((await runJobCall(dir, 'not json')).code).toBe(2)
    expect((await runJobCall(dir, '{"tool":"rm"}')).code).toBe(2)
  })
})
