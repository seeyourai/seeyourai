// Settings → Runs on: which tools this computer has, a switch between them, and switching back.
// Over the real web route, against real .env files; what the computer has is injected.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { applyHarnessToEnv, readHarnessState, stockClaudeCmd, type HarnessProbe, type HarnessState } from '../src/commands/bot-harness.ts'
import { hasSplitChannelFlags } from '../src/lib/channels/channel-health.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { setSdkKey } from '../src/lib/harness/sdk-auth.ts'
import { mkdtempSync } from './tmp'

const CLAUDE_CMD = 'claude --model opus --strict-mcp-config --mcp-config .mcp.json --channels plugin:telegram@claude-plugins-official'
let home: string
let env: string
let have: Set<string>
let ollamaUp: boolean
let route: ReturnType<typeof webRoute>
const probe: HarnessProbe = { which: bin => (have.has(bin) ? `/usr/bin/${bin}` : null), ollama: async () => ollamaUp }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-harness-'))
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, 'bot'), { recursive: true })
  writeFileSync(join(home, 'bot', '.mcp.json'), '{"mcpServers":{"web":{"command":"bun"}}}')
  env = join(home, 'bots', 'helperbot.env')
  have = new Set(['claude', 'agy', 'grok', 'codex'])
  ollamaUp = true
  route = webRoute({ port: 0, botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: '/opt/bh', hasSession: async () => false, botAdmin: { harnessProbe: probe } })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const declare = (...lines: string[]) => writeFileSync(env, [`BOT_DIR=${home}/bot`, ...lines, ''].join('\n'))
const file = () => readFileSync(env, 'utf8')
const vars = () => parseEnvFile(file())
const call = async (path: string, init?: RequestInit, ctx?: Parameters<typeof route>[1]) => {
  const r = (await route(new Request(`http://localhost${path}`, init), ctx))!
  return { status: r.status, body: (await r.json()) as Record<string, any> }
}
const get = async () => (await call('/api/bot/helperbot/harness')).body as unknown as HarnessState
const post = (body: unknown, ctx?: Parameters<typeof route>[1]) => call('/api/bot/helperbot/harness', { method: 'POST', body: JSON.stringify(body) }, ctx)

describe('what this computer has', () => {
  test('lists the six, the current one, and why one is out', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    have.delete('grok')
    have.delete('codex')
    ollamaUp = false
    const s = await get()
    expect(s.current).toBe('claude-code')
    expect(s.harnesses.map(h => [h.id, h.available])).toEqual([['claude-code', true], ['claude-agent-sdk', false], ['antigravity', true], ['grok', false], ['codex', false], ['ollama', false]])
    expect(s.harnesses.find(h => h.id === 'grok')!.reason).toBe('Grok Build is not installed on this computer.')
    expect(s.harnesses.find(h => h.id === 'codex')!.reason).toBe('Codex is not installed on this computer.')
    expect(s.harnesses.find(h => h.id === 'ollama')!.reason).toBe('Ollama is not running on this computer.')
    expect(s.harnesses.find(h => h.id === 'claude-agent-sdk')!.reason).toBe('Save an Anthropic API key for this agent first.')
    expect(s.usesTelegram).toBe(true)
  })

  test('lists the @imports in CLAUDE.md, which Antigravity does not follow, and writes nothing', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    writeFileSync(join(home, 'bot', 'CLAUDE.md'), '# Notes\n@PURPOSE.md\n  @memory/MEMORY.md\nmail me@example.com\n@PURPOSE.md\n')
    expect((await get()).imports).toEqual(['PURPOSE.md', 'memory/MEMORY.md'])
    expect(readFileSync(join(home, 'bot', 'CLAUDE.md'), 'utf8')).toContain('@PURPOSE.md')
    rmSync(join(home, 'bot', 'CLAUDE.md'))
    expect((await get()).imports).toEqual([])
  })

  test('reads the current tool from BOT_HARNESS and the provider keys', async () => {
    declare('BOT_HARNESS=grok')
    expect((await get()).current).toBe('grok')
    declare('BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny:1b')
    expect((await get()).current).toBe('ollama')
  })
})

describe('switching', () => {
  test('to Antigravity: BOT_HARNESS, its own launch command and model; the Claude command is kept as a comment', async () => {
    declare('# my bot', `BOT_CMD='${CLAUDE_CMD}'`, 'TELEGRAM_BOT_TOKEN=1:abc')
    const r = await post({ harness: 'antigravity', model: 'gemini-4-hydrogen-medium' })
    expect(r.body).toMatchObject({ ok: true, changed: true, current: 'antigravity', model: 'gemini-4-hydrogen-medium', restart: true })
    expect(vars()).toMatchObject({ BOT_HARNESS: 'antigravity', BOT_CMD: 'agy --model gemini-4-hydrogen-medium --dangerously-skip-permissions', TELEGRAM_BOT_TOKEN: '1:abc' })
    expect(file()).toContain('# my bot')
    expect(file()).toContain('# was claude-code: BOT_CMD=')
    expect((await get()).previous['claude-code']).toEqual({ model: 'opus' })
  })

  test('switching back brings the old launch command and model back', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await post({ harness: 'grok', model: 'grok-4' })
    expect(vars()).toMatchObject({ BOT_HARNESS: 'grok', BOT_CMD: expect.stringContaining('grok-4') })
    const back = await post({ harness: 'claude-code' })
    expect(back.body).toMatchObject({ current: 'claude-code', model: 'opus' })
    expect(vars().BOT_CMD).toBe(CLAUDE_CMD)
    expect('BOT_HARNESS' in vars()).toBe(false)
    // and Grok Build remembers its model for the next time
    const again = await post({ harness: 'grok' })
    expect(again.body.model).toBe('grok-4')
  })

  test('switching to Codex and back round-trips BOT_HARNESS, BOT_CMD, and model', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const toCodex = await post({ harness: 'codex', model: 'gpt-5.4' })
    expect(toCodex.body).toMatchObject({ ok: true, changed: true, current: 'codex', model: 'gpt-5.4', restart: true })
    expect(vars()).toMatchObject({ BOT_HARNESS: 'codex', BOT_CMD: 'codex -m gpt-5.4 --dangerously-bypass-approvals-and-sandbox --no-alt-screen' })
    const back = await post({ harness: 'claude-code' })
    expect(back.body).toMatchObject({ current: 'claude-code', model: 'opus' })
    expect(vars().BOT_CMD).toBe(CLAUDE_CMD)
    expect('BOT_HARNESS' in vars()).toBe(false)
    const again = await post({ harness: 'codex' })
    expect(again.body.model).toBe('gpt-5.4')
  })

  test('between two other tools, each keeps its own command', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await post({ harness: 'antigravity', model: 'gemini-4-hydrogen-medium' })
    await post({ harness: 'grok' })
    expect(vars()).toMatchObject({ BOT_HARNESS: 'grok', BOT_CMD: expect.stringMatching(/^grok /) })
    expect((await post({ harness: 'antigravity' })).body.model).toBe('gemini-4-hydrogen-medium')
  })

  test('to Ollama takes BOT_HARNESS out and writes the provider keys; back from it takes them out and keeps the model', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await post({ harness: 'grok' })
    const r = await post({ harness: 'ollama', model: 'tiny:1b' })
    expect(r.status).toBe(200)
    expect(vars()).toMatchObject({ BOT_PROVIDER: 'ollama', BOT_PROVIDER_MODEL: 'tiny:1b' })
    expect('BOT_HARNESS' in vars()).toBe(false)
    await post({ harness: 'antigravity' })
    expect('BOT_PROVIDER' in vars()).toBe(false)
    expect('BOT_PROVIDER_MODEL' in vars()).toBe(false)
    expect((await get()).previous.ollama).toEqual({ model: 'tiny:1b' })
    const again = await post({ harness: 'ollama' })
    expect(again.body).toMatchObject({ current: 'ollama', model: 'tiny:1b' })
  })

  test('Ollama with no model named and none remembered is refused, and the file is as it was', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    const r = await post({ harness: 'ollama' })
    expect([r.status, r.body.error]).toEqual([400, expect.stringContaining('model')])
    expect(file()).toBe(before)
  })

  test('the same tool again is no change; a model on it is', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    expect((await post({ harness: 'claude-code' })).body).toMatchObject({ changed: false, restart: false })
    expect(file()).toBe(before)
    expect((await post({ harness: 'claude-code', model: 'sonnet' })).body.model).toBe('sonnet')
  })
})

describe('the model list of the tool being switched to', () => {
  test('?harness= answers for that tool, not the bot\'s own; a wrong one is refused', async () => {
    declare('BOT_HARNESS=grok')
    const claude = await call('/api/bot/helperbot/model?choices=1&harness=claude-code')
    expect(claude.body.choices.models.map((m: { id: string }) => m.id)).toContain('opus')
    expect((await call('/api/bot/helperbot/model?choices=1&harness=gemini')).status).toBe(400)
  })
})

describe('refusals', () => {
  test('an unknown tool, and one this computer does not have', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    expect((await post({ harness: 'gemini' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
    have.delete('agy')
    const r = await post({ harness: 'antigravity' })
    expect([r.status, r.body.error]).toEqual([409, 'Antigravity is not installed on this computer.'])
    ollamaUp = false
    expect((await post({ harness: 'ollama', model: 'tiny:1b' })).status).toBe(409)
    expect(file()).toBe(before)
  })

  test('a model that is not a model name', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    expect((await post({ harness: 'grok', model: 'x; rm -rf /' })).status).toBe(400)
    expect(file()).toBe(before)
  })

  test('without full access: neither read nor switch, and nothing is written', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    expect((await call('/api/bot/helperbot/harness', undefined, { access: 'login' })).status).toBe(403)
    expect((await post({ harness: 'grok' }, { access: 'login' })).status).toBe(403)
    expect(file()).toBe(before)
  })

  test('an unknown bot', async () => {
    expect((await call('/api/bot/nobody/harness')).status).toBe(404)
  })

  test('applyHarnessToEnv with remember: false leaves no Claude launch line behind', () => {
    const { text } = applyHarnessToEnv(`BOT_ID=bot_1\nBOT_CMD='${CLAUDE_CMD}'\n`, 'antigravity', { remember: false })
    expect(parseEnvFile(text)).toMatchObject({ BOT_ID: 'bot_1', BOT_HARNESS: 'antigravity', BOT_CMD: 'agy --dangerously-skip-permissions' })
    expect(text).not.toContain('claude')
    expect(text).not.toContain('# was')
  })
})

describe('switching back to Claude Code never leaves it without its channels', () => {
  const LIVE = `BOT_DIR=/srv/helperbot\nBOT_CMD='${CLAUDE_CMD} --dangerously-load-development-channels server:mail server:web'\nTELEGRAM_BOT_TOKEN=123:abc\n`
  const back = (text: string) => parseEnvFile(applyHarnessToEnv(text, 'claude-code').text)

  test('Claude to Antigravity to Claude to Codex and back keeps the same channels', () => {
    const want = parseEnvFile(LIVE).BOT_CMD
    let t = applyHarnessToEnv(LIVE, 'antigravity').text
    expect(parseEnvFile(t).BOT_HARNESS).toBe('antigravity')
    t = applyHarnessToEnv(t, 'grok').text // another tool in between must not lose the Claude line
    expect(back(t).BOT_CMD).toBe(want)
    expect(back(t).BOT_HARNESS).toBeUndefined()
  })

  test('an older commented BOT_CMD line is restored too', () => {
    const t = `BOT_DIR=/srv/helperbot\nBOT_HARNESS=antigravity\n# BOT_CMD='claude --channels plugin:telegram@claude-plugins-official'\nTELEGRAM_BOT_TOKEN=123:abc\n`
    expect(back(t).BOT_CMD).toBe('claude --channels plugin:telegram@claude-plugins-official')
  })

  test('with nothing saved, the stock command with this agent\'s channels is written, never nothing', () => {
    const t = `BOT_DIR=/srv/helperbot\nBOT_HARNESS=antigravity\nTELEGRAM_BOT_TOKEN=123:abc\n`
    const r = applyHarnessToEnv(t, 'claude-code')
    const cmd = parseEnvFile(r.text).BOT_CMD!
    expect(cmd).toBe(stockClaudeCmd(parseEnvFile(t)))
    expect(cmd).toContain('server:mail')
    expect(cmd).toContain('server:web')
    expect(cmd).toContain('server:telegram')
    expect(hasSplitChannelFlags(cmd)).toBe(false)
    expect(r.notes.join(' ')).toContain('standard one')
    expect(stockClaudeCmd({})).not.toContain('telegram')
  })

  test('a model sent with the switch is applied on top of the restored or stock command, not a bare claude', () => {
    const t = `BOT_DIR=/srv/helperbot\nBOT_HARNESS=antigravity\nTELEGRAM_BOT_TOKEN=123:abc\n`
    const cmd = parseEnvFile(applyHarnessToEnv(t, 'claude-code', { model: 'opus' }).text).BOT_CMD!
    expect(cmd).toContain('--model opus')
    expect(applyHarnessToEnv(t, 'claude-code', { model: 'opus' }).notes.join(' ')).toContain('--model opus')
    expect(cmd).toContain('server:mail')
    expect(cmd).toContain('server:telegram')
  })

  test('the commented line: last one wins, needs channels, never brings back bypass mode', () => {
    const base = 'BOT_DIR=/srv/helperbot\nBOT_HARNESS=antigravity\n'
    const two = `${base}# BOT_CMD='claude --channels plugin:a@m'\n# BOT_CMD='claude --channels plugin:telegram@claude-plugins-official'\n`
    expect(back(two).BOT_CMD).toBe('claude --channels plugin:telegram@claude-plugins-official')
    const none = `${base}# BOT_CMD='claude --model opus'\n`
    expect(back(none).BOT_CMD).toContain('server:mail') // no channels in it: stock instead
    const bypass = `${base}# BOT_CMD='claude --dangerously-skip-permissions --channels plugin:telegram@claude-plugins-official'\n`
    const r = applyHarnessToEnv(bypass, 'claude-code')
    expect(parseEnvFile(r.text).BOT_CMD).not.toContain('--dangerously-skip-permissions')
    expect(r.notes.join(' ')).toContain('Restored the saved Claude Code launch command: claude')
  })
})

describe('the Agent SDK in the same list', () => {
  const saveKey = () => setSdkKey({ seeyouraiHome: home, botsDir: join(home, 'bots'), bot: 'helperbot', botDir: join(home, 'bot') }, 'sk-ant-test-0000')

  test('is refused without a saved key, writing nothing', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    const before = file()
    const r = await post({ harness: 'claude-agent-sdk' })
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('API key')
    expect(file()).toBe(before)
  })

  test('with a key: sets BOT_HARNESS, keeps BOT_CMD as it was, and back restores it unchanged', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await saveKey()
    expect((await get()).harnesses.find(h => h.id === 'claude-agent-sdk')!.available).toBe(true)
    const on = await post({ harness: 'claude-agent-sdk' })
    expect(on.body).toMatchObject({ ok: true, changed: true, current: 'claude-agent-sdk', restart: true })
    expect(vars().BOT_HARNESS).toBe('claude-agent-sdk')
    expect(vars().BOT_CMD).toBe(CLAUDE_CMD)
    expect((await get()).current).toBe('claude-agent-sdk')
    expect((await post({ harness: 'claude-agent-sdk' })).body.changed).toBe(false)
    const back = await post({ harness: 'claude-code' })
    expect(back.body).toMatchObject({ changed: true, current: 'claude-code' })
    expect(vars().BOT_HARNESS).toBeUndefined()
    expect(vars().BOT_CMD).toBe(CLAUDE_CMD)
  })

  test('back to Claude Code from an SDK agent with no launch command writes the stock one with channels, never nothing', async () => {
    declare('BOT_HARNESS=claude-agent-sdk', 'TELEGRAM_BOT_TOKEN=123:demo')
    const r = await post({ harness: 'claude-code' })
    expect(r.status).toBe(200)
    expect(vars().BOT_CMD).toBe(stockClaudeCmd({ TELEGRAM_BOT_TOKEN: '123:demo' }))
    expect(vars().BOT_CMD).toContain('server:mail')
    expect(hasSplitChannelFlags(vars().BOT_CMD!)).toBe(false)
  })

  test('from Antigravity, and to Antigravity and back, the Claude launch command survives', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await saveKey()
    await post({ harness: 'claude-agent-sdk' })
    await post({ harness: 'antigravity' })
    expect(vars().BOT_HARNESS).toBe('antigravity')
    await post({ harness: 'claude-agent-sdk' })
    expect(vars().BOT_CMD).toBe(CLAUDE_CMD)
    expect(vars().BOT_HARNESS).toBe('claude-agent-sdk')
  })

  test('a model cannot be sent with it, and it needs full access like every switch', async () => {
    declare(`BOT_CMD='${CLAUDE_CMD}'`)
    await saveKey()
    expect((await post({ harness: 'claude-agent-sdk', model: 'opus' })).status).toBe(400)
    expect((await post({ harness: 'claude-agent-sdk' }, { access: 'read' } as never)).status).toBe(403)
    expect(vars().BOT_HARNESS).toBeUndefined()
  })
})

describe('an agent on Pi (set by hand)', () => {
  const PI_ENV = 'BOT_HARNESS=pi\nBOT_CMD=pi --no-approve\n'
  test('the Runs on list shows it as Pi (experimental), not Claude Code, and offers no way to it for other agents', async () => {
    const on = await readHarnessState(PI_ENV, probe)
    expect(on.current).toBe('pi')
    expect(on.harnesses.find(h => h.id === 'pi')?.label).toBe('Pi (experimental)')
    const other = await readHarnessState('BOT_CMD=claude\n', probe)
    expect(other.harnesses.some(h => h.id === 'pi')).toBe(false)
  })
  test('saving the page never rewrites a Pi agent, and switching to Pi from elsewhere is refused', () => {
    expect(applyHarnessToEnv(PI_ENV, 'pi').text).toBe(PI_ENV)
    expect(() => applyHarnessToEnv('BOT_CMD=claude\n', 'pi')).toThrow(/by hand/)
  })
})
