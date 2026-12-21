// The decide layer (lib/decide/) and the note picker's choice of way. The claude way runs a FAKE
// `claude` script on a temporary PATH; the real one is never started. Ollama is a stand-in fetch.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answerSchema, decide, picksFrom, systemOf, type DecideRequest } from '../src/reminders/decide/decide.ts'
import { claudeArgs, claudeEnv, claudeWay, readClaudeAnswer } from '../src/reminders/decide/claude.ts'
import { ollamaBody, ollamaWay, privateAddress, OLLAMA_FIRST_LIMIT_MS, OLLAMA_LIMIT_MS } from '../src/reminders/decide/ollama.ts'
import { chooseWay, parseSettings, pickerDir, readPickLog, readToday, runPick, summarize, systemText, numberNotes, noteList, type PickLine, type RunDeps } from '../src/reminders/picker.ts'
import { formatSummary } from '../src/reminders/cli.ts'

const MSG = 'please remember how we release the framework'
let root = ''
let botDir = ''
let bin = ''
let home = ''

const note = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\nBody.\n`
const thread = (): string => JSON.stringify({ direction: 'in', text: MSG, id: 'msg1', ts: '2026-01-01T00:00:02Z' })
const owner = { id: 'msg1', thread: 'main', role: 'owner' }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'decide-'))
  botDir = join(root, 'helperbot')
  bin = join(root, 'bin')
  home = join(root, 'home')
  for (const d of [join(botDir, 'memory'), bin, home]) mkdirSync(d, { recursive: true })
  writeFileSync(join(botDir, 'memory', 'release-steps.md'), note('release-steps', 'How a release is cut and checked'))
  writeFileSync(join(botDir, 'memory', 'chat-style.md'), note('chat-style', 'How the owner likes replies: short'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A fake `claude` that writes down what it got (in $HOME) and runs `body`. */
function fakeClaude(body: string): void {
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
env > "$HOME/env.txt"; pwd > "$HOME/cwd.txt"; ls -A | wc -l >> "$HOME/cwd.txt"; printf '%s\\n' "$@" > "$HOME/args.txt"
${body}
`)
  chmodSync(join(bin, 'claude'), 0o755)
}
const ANSWER = (notes: string, extra = '') => `cat > "$HOME/stdin.txt"; echo '{"type":"result","subtype":"success","is_error":false,"result":"","structured_output":{"notes":${notes}},"usage":{"input_tokens":12,"output_tokens":7,"cache_creation_input_tokens":0,"cache_read_input_tokens":900},"total_cost_usd":0.00042${extra}}'`

const agentEnv = (): Record<string, string> => ({
  PATH: `${bin}:/usr/bin:/bin`, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'agent-login'),
  ANTHROPIC_API_KEY: 'LEAK-api-key', ANTHROPIC_BASE_URL: 'http://LEAK', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'LEAK-entry',
  BOT_NAME: 'LEAK-bot', SEEYOURAI_AGENT_SESSION: 'LEAK-session', TELEGRAM_BOT_TOKEN: 'LEAK-token', NOTE_PICKER: 'log',
})

const req: DecideRequest = { instructions: 'Pick notes.', label: 'notes', options: [{ n: 1, text: 'a: one' }, { n: 2, text: 'b: two' }], message: MSG, max: 3 }
const way = (over: Partial<Parameters<typeof claudeWay>[0]> = {}) => claudeWay({ model: 'haiku', systemFile: join(root, 'system.txt'), key: botDir, env: agentEnv(), tmp: root, ...over })

describe('decide: the shared parts', () => {
  test('the system part is the instructions and the numbered list; the schema allows at most max numbers', () => {
    expect(systemOf(req)).toBe('Pick notes.\n\nNotes:\n1. a: one\n2. b: two')
    expect(answerSchema('notes', 3)).toMatchObject({ required: ['notes'], properties: { notes: { maxItems: 3 } } })
    expect(picksFrom([2, 9, 2, 1, 'x'], new Set([1, 2]), 3)).toEqual([2, 1])
    expect(picksFrom('2', new Set([1, 2]), 3)).toBeNull()
  })
  test('the note picker\'s list is the same text as before the layer', () => {
    const list = noteList([{ file: 'a.md', head: note('a', 'one') }, { file: 'b.md', head: note('b', 'two') }])
    expect(systemText(numberNotes(null, list, 'd'), list)).toMatch(/pick_notes[\s\S]*\n\nNotes:\n1\. a: one\n2\. b: two$/)
  })
})

describe('the claude way', () => {
  test('the command line holds the flags and nothing of the message; the message goes on stdin', () => {
    const args = claudeArgs('/x/claude', 'haiku', '/abs/system.txt', '{"s":1}')
    expect(args).toEqual(['/x/claude', '-p', '--model', 'haiku', '--effort', 'low', '--system-prompt-file', '/abs/system.txt', '--tools', '', '--strict-mcp-config',
      '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json', '--json-schema', '{"s":1}'])
  })
  test('the environment keeps the login and drops API keys, session marks and channel tokens', () => {
    const env = claudeEnv(agentEnv())
    expect(env.CLAUDE_CONFIG_DIR).toBe(join(home, 'agent-login'))
    expect(Object.keys(env).filter(k => k.startsWith('ANTHROPIC_'))).toEqual([])
    expect(JSON.stringify(env)).not.toContain('LEAK')
  })
  test('an answer is read: picks, tokens, no bill, the estimate beside it', async () => {
    fakeClaude(ANSWER('[2, 7, 1]'))
    const r = await decide(way(), req, { key: botDir })
    expect(r).toMatchObject({ ok: true, picks: [2, 1], usd: 0, usdEstimate: 0.00042, via: 'claude', tokens: { input: 12, output: 7, cacheWrite: 0, cacheRead: 900 } })
    // stdin carried the message; the command line, the files and the environment did not
    expect(readFileSync(join(home, 'stdin.txt'), 'utf8')).toBe(MSG)
    const args = readFileSync(join(home, 'args.txt'), 'utf8')
    expect(args).not.toContain('release the framework')
    expect(args).toContain('--json-schema')
    expect(args).toContain(join(root, 'system.txt'))
    const env = readFileSync(join(home, 'env.txt'), 'utf8')
    expect(env).not.toContain('LEAK')
    expect(env).not.toMatch(/^ANTHROPIC_/m)
    expect(env).not.toMatch(/^CLAUDECODE=/m)
    expect(env).toContain(`CLAUDE_CONFIG_DIR=${join(home, 'agent-login')}`)
    // an empty folder of our own, outside the agent's folder
    const [cwd, n] = readFileSync(join(home, 'cwd.txt'), 'utf8').trim().split('\n')
    expect(n!.trim()).toBe('0')
    expect(cwd!.startsWith(botDir)).toBe(false)
    // the system part: owner-only, and the same bytes on the next call with the same list
    const sys = join(root, 'system.txt')
    expect(statSync(sys).mode & 0o077).toBe(0)
    expect(readFileSync(sys, 'utf8')).toBe(systemOf(req))
    expect(readFileSync(sys, 'utf8')).not.toContain(MSG)
    const before = statSync(sys).mtimeMs
    await Bun.sleep(20)
    await decide(way(), req, { key: botDir })
    expect(statSync(sys).mtimeMs).toBe(before)
  })
  test('an unreadable answer, a refused one, a non-zero exit and no claude are plain failures', async () => {
    fakeClaude('cat >/dev/null; echo not json')
    expect(await decide(way(), req, { key: botDir })).toMatchObject({ ok: false, kind: 'unreadable', why: 'got an answer it could not read', usd: 0 })
    fakeClaude(`cat >/dev/null; echo '{"type":"result","subtype":"success","is_error":false,"structured_output":{"other":[1]}}'`)
    expect(await decide(way(), req, { key: botDir })).toMatchObject({ ok: false, kind: 'unreadable' })
    fakeClaude(ANSWER('[1]') + '; exit 3')
    expect(await decide(way(), req, { key: botDir })).toMatchObject({ ok: false, kind: 'failed', why: 'failed (exit 3)' })
    fakeClaude(`cat >/dev/null; echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}'; exit 1`)
    const auth = await decide(way(), req, { key: botDir })
    expect(auth).toMatchObject({ ok: false, kind: 'refused' })
    expect((auth as { why: string }).why).toContain('not signed in')
    rmSync(join(bin, 'claude'))
    expect(await way().ready()).toContain('not on the agent\'s PATH')
  })
  test('a hang is ended at the limit, with the child it started', async () => {
    fakeClaude(`cat >/dev/null; sleep 60 & echo $! > "$HOME/child.pid"; sleep 60`)
    const w = way()
    expect(await w.ready()).toBeNull()
    const t0 = Date.now()
    const r = await decide(w, req, { key: botDir, limitMs: 1500 })
    expect(Date.now() - t0).toBeLessThan(10_000) // far from the 60 s it would take
    expect(r).toMatchObject({ ok: false, kind: 'timeout' })
    const child = Number(readFileSync(join(home, 'child.pid'), 'utf8'))
    let gone = ''
    for (let i = 0; i < 40 && !gone; i++) {
      await Bun.sleep(25)
      try { process.kill(child, 0) } catch (e) { gone = (e as { code?: string }).code ?? 'error' }
    }
    expect(gone).toBe('ESRCH')
  })
  test('two at once for one agent: the second is skipped, not queued; another agent is not held up', async () => {
    fakeClaude(`cat >/dev/null; sleep 0.4; echo '{"type":"result","subtype":"success","is_error":false,"structured_output":{"notes":[1]},"usage":{}}'`)
    const a = way(), b = way()
    await a.ready(); await b.ready()
    const [r1, r2, r3] = await Promise.all([decide(a, req, { key: botDir }), decide(b, req, { key: botDir }), decide(way({ key: join(root, 'otherbot'), systemFile: join(root, 'other-system.txt') }), req, { key: join(root, 'otherbot') })])
    expect(r1).toMatchObject({ ok: true, picks: [1] })
    expect(r2).toMatchObject({ ok: false, kind: 'busy' })
    expect(r3).toMatchObject({ ok: true, picks: [1] }) // another agent runs beside it
  })
  test('readClaudeAnswer takes only structured_output', () => {
    expect(readClaudeAnswer('{"result":"[1]","usage":{}}', new Set([1]), 'notes', 3)).toMatchObject({ why: expect.any(String) })
  })
})

describe('the note picker, by way', () => {
  function deps(env: Record<string, string>, over: Partial<RunDeps> = {}): { d: RunDeps; warns: string[]; calls: string[] } {
    const warns: string[] = []
    const calls: string[] = []
    const d: RunDeps = {
      botDir, settings: parseSettings({ NOTE_PICKER: 'log', ...env }),
      fetch: async u => { calls.push(u); return { ok: true, status: 200, json: async () => ({ message: { content: '{"notes":[1]}' }, prompt_eval_count: 300, eval_count: 5 }) } },
      now: () => Date.parse('2026-03-10T12:00:00Z'), threadTail: thread, session: new Set(), warn: w => warns.push(w),
      env: agentEnv(), tmp: root, ...over,
    }
    return { d, warns, calls }
  }

  test('auto: the key file when set (refused = a warning, never Claude Code), else Claude Code', async () => {
    fakeClaude(`touch "$HOME/ran"; ${ANSWER('[1]')}`)
    expect((chooseWay(deps({ NOTE_PICKER_KEY_FILE: join(root, 'key') }).d) as { via: string }).via).toBe('api')
    expect((chooseWay(deps({}).d) as { via: string }).via).toBe('claude')
    const refused = deps({ NOTE_PICKER_KEY_FILE: join(root, 'missing-key') })
    expect(await runPick(refused.d, owner)).toBeNull()
    expect(refused.warns).toEqual(['the key file cannot be read'])
    expect(existsSync(join(home, 'ran'))).toBe(false)
  })
  test('an agent on another model or another tool skips with one clear warning', async () => {
    for (const env of [{ BOT_PROVIDER: 'ollama' }, { NOTE_PICKER_AGENT_TOOL: 'codex' }, { NOTE_PICKER_AGENT_TOOL: 'codex', NOTE_PICKER_VIA: 'claude' }] as Record<string, string>[]) {
      const h = deps(env)
      expect(await runPick(h.d, owner)).toBeNull()
      expect(h.warns).toHaveLength(1)
      expect(h.warns[0]).toContain('does not run on Claude Code')
    }
  })
  test('via claude: logged with the way, $0 billed, the estimate beside it, counted for the day', async () => {
    fakeClaude(ANSWER('[2]'))
    const h = deps({})
    const line = await runPick(h.d, owner)
    expect(line).toMatchObject({ via: 'claude', picked: ['release-steps'], usd: 0, usdEstimate: 0.00042 })
    expect(readToday(botDir, Date.parse('2026-03-10T13:00:00Z'))).toMatchObject({ calls: 1, busy: 0 })
    expect(readFileSync(join(pickerDir(botDir), 'picks.jsonl'), 'utf8')).not.toContain(MSG)
    expect(existsSync(join(pickerDir(botDir), 'spend.json'))).toBe(false)
    expect(statSync(join(pickerDir(botDir), 'system.txt')).mode & 0o077).toBe(0)
  })
  test('the daily count stops it and says so once; a message during a call is skipped and counted', async () => {
    fakeClaude(ANSWER('[1]'))
    const h = deps({ NOTE_PICKER_DAILY_CALLS: '1' })
    expect(await runPick(h.d, owner)).not.toBeNull()
    expect(await runPick(h.d, owner)).toBeNull()
    expect(await runPick(h.d, owner)).toBeNull()
    expect(h.warns.filter(w => w.includes('for today'))).toHaveLength(1)

    rmSync(pickerDir(botDir), { recursive: true })
    fakeClaude(`sleep 0.4; ${ANSWER('[1]')}`)
    const b = deps({})
    const [x, y] = await Promise.all([runPick(b.d, owner), runPick(b.d, owner)])
    expect([x, y].filter(Boolean)).toHaveLength(1)
    expect(readToday(botDir, Date.parse('2026-03-10T13:00:00Z'))).toMatchObject({ calls: 1, busy: 1 })
    expect(b.warns).toEqual([])
  })
  test('note-picks shows each way apart with its median time', () => {
    const l = (via: 'api' | 'claude' | undefined, ms: number, extra: Partial<PickLine> = {}): PickLine => ({ ts: '2026-03-10T00:00:00Z', id: 'x', thread: 'main', picked: [], repeated: 0, ms, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, usd: 0, ...(via ? { via } : {}), ...extra })
    const s = summarize([l(undefined, 700), l('api', 800), l('api', 900), l('claude', 2400, { usdEstimate: 0.001 }), l('claude', 2600, { usdEstimate: 0.001 })], 0.01, 10, { day: '2026-03-10', calls: 2, busy: 1, firstLoads: 0 })
    expect(s.byWay).toEqual([
      { via: 'api', count: 3, medianMs: 800, usdEstimate: 0, firstLoads: 0 },
      { via: 'claude', count: 2, medianMs: 2500, usdEstimate: 0.002, firstLoads: 0 },
    ])
    const out = formatSummary(s)
    expect(out).toContain('API (key file, billed): 3, median 800ms')
    expect(out).toContain('Claude Code (the plan, no bill): 2, median 2500ms')
    expect(out).toContain('1 message skipped while a call ran')
    expect(readPickLog(botDir)).toEqual([])
  })
})

describe('the ollama way', () => {
  const ok = (content = '{"notes":[2]}') => ({ ok: true, status: 200, json: async () => ({ message: { content }, prompt_eval_count: 300, eval_count: 5 }) })
  function make(over: Partial<Parameters<typeof ollamaWay>[0]> = {}, reply: () => Promise<any> = async () => ok()) {
    const calls: { url: string; body: any; redirect?: string }[] = []
    const warns: string[] = []
    const w = ollamaWay({
      url: 'http://127.0.0.1:11434/', model: `demo-model-${Math.random().toString(36).slice(2)}`, context: 8192, keepAlive: '30m',
      fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body), redirect: init.redirect }); return reply() },
      warn: s => warns.push(s), ...over,
    })
    return { w, calls, warns }
  }

  test('the request: no stream, no thinking, temperature 0, the schema as format, the context and keep_alive', async () => {
    const { w, calls } = make()
    expect(await w.ready()).toBeNull()
    const r = await decide(w, req, { key: botDir })
    expect(r).toMatchObject({ ok: true, picks: [2], usd: 0, via: 'ollama', firstLoad: true, tokens: { input: 300, output: 5 } })
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/api/chat')
    expect(calls[0]!.redirect).toBe('manual')
    expect(calls[0]!.body).toMatchObject({ stream: false, think: false, options: { temperature: 0, num_ctx: 8192 }, keep_alive: '30m', format: answerSchema('notes', 3) })
    expect(calls[0]!.body.messages).toEqual([{ role: 'system', content: systemOf(req) }, { role: 'user', content: MSG }])
    // the model is loaded now: the next call is not a first load
    expect(await decide(w, req, { key: botDir })).not.toHaveProperty('firstLoad')
    expect(ollamaBody({ model: 'm', system: 's', user: 'u', label: 'notes', max: 3, context: 1, keepAlive: '5m' })).toHaveProperty('keep_alive', '5m')
    expect(OLLAMA_FIRST_LIMIT_MS).toBeGreaterThan(OLLAMA_LIMIT_MS)
  })
  test('a list too long for the context is not sent: Ollama would cut it without saying so', async () => {
    const { w, calls } = make({ context: 1024 })
    const big = { ...req, options: Array.from({ length: 200 }, (_, i) => ({ n: i + 1, text: `note-${i}: ${'words '.repeat(10)}` })) }
    const r = await decide(w, big, { key: botDir })
    expect(r).toMatchObject({ ok: false, kind: 'refused' })
    expect((r as { why: string }).why).toContain('NOTE_PICKER_OLLAMA_CONTEXT=1024')
    expect(calls).toEqual([])
  })
  test('the first call has the longer limit and is marked; a timeout makes the next one a first load again', async () => {
    const { w } = make({}, () => new Promise(() => {}))
    const r = await decide(w, req, { key: botDir, limitMs: 30 })
    expect(r).toMatchObject({ ok: false, kind: 'timeout', firstLoad: true })
    expect((r as { why: string }).why).toContain('loading the model')
  })
  test('addresses: no setting, a bad one, a model name; one not private is warned about', async () => {
    expect(await make({ url: '' }).w.ready()).toContain('NOTE_PICKER_OLLAMA_URL is not set')
    expect(await make({ url: 'http://user:pw@demo-host:11434' }).w.ready()).toContain('must not carry credentials')
    expect(await make({ model: '' }).w.ready()).toContain('NOTE_PICKER_OLLAMA_MODEL is not set')
    expect(await make({ model: '--evil' }).w.ready()).toContain('not a model name')
    const far = make({ url: 'http://demo-host.example.com:11434' })
    expect(await far.w.ready()).toBeNull()
    expect(far.warns[0]).toContain('in the clear')
    for (const u of ['http://127.0.0.1:11434', 'http://localhost:11434', 'http://[::1]:11434', 'http://100.64.0.10:11434', 'http://demo-host.tail0000.ts.net:11434']) expect(privateAddress(u)).toBe(true)
    for (const u of ['http://192.0.2.10:11434', 'http://demo-host.example.com', 'not a url']) expect(privateAddress(u)).toBe(false)
  })
  test('never chosen by auto; chosen when asked, with the picker logging its way', async () => {
    expect(parseSettings({ NOTE_PICKER_OLLAMA_URL: 'http://127.0.0.1:11434', NOTE_PICKER_OLLAMA_MODEL: 'demo-model' }).via).toBe('auto')
    const warns: string[] = []
    const d: RunDeps = {
      botDir, settings: parseSettings({ NOTE_PICKER: 'log', NOTE_PICKER_VIA: 'ollama', NOTE_PICKER_OLLAMA_URL: 'http://127.0.0.1:11434', NOTE_PICKER_OLLAMA_MODEL: 'demo-model-picker' }),
      fetch: async () => ok('{"notes":[1]}'), now: () => Date.parse('2026-03-10T12:00:00Z'), threadTail: thread, session: new Set(), warn: w => warns.push(w),
    }
    const line = await runPick(d, owner)
    expect(line).toMatchObject({ via: 'ollama', picked: ['chat-style'], usd: 0, firstLoad: true })
    expect(readToday(botDir, Date.parse('2026-03-10T12:00:00Z'))).toMatchObject({ calls: 1, firstLoads: 1 })
    expect(readdirSync(pickerDir(botDir))).not.toContain('spend.json')
    expect(warns).toEqual([])
  })
})
