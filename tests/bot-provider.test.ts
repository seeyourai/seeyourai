// The admin page's "Runs on": what it reads, what it refuses, and that a save is
// all of it or none. Over the real web routes, against real .env files and a fake
// Ollama.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachmentsRule, listProviderModels, suggestProviderCmd, THINKING_OFF, type ModelList, type ProviderState } from '../src/commands/bot-provider.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { authSetPassword } from '../src/commands/auth.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { deniesReply, resolveProvider } from '../src/lib/bot/provider.ts'
import { gatherFleet } from '../src/commands/fleet.ts'
import { contextOnPick } from '../src/ui/provider-pick.ts'
import { mkdtempSync } from './tmp'

const GOOD_CMD = 'claude --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react'
const TEXT_CMD = 'claude --strict-mcp-config --mcp-config .mcp.json --disallowedTools mcp__web__reply,mcp__web__react'
let home: string
/** What lets pip read what is sent in chat. */
const photos = () => `"Read(/${home}/channels/pip/web/attachments/**)"`
const good = () => `${GOOD_CMD} ${photos()}`
const text = () => TEXT_CMD.replace('--disallowedTools', `--allowedTools ${photos()} --disallowedTools`)
let env: string
let route: ReturnType<typeof webRoute>

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-prov-ui-'))
  for (const d of ['bots', 'bot/.claude', 'other']) mkdirSync(join(home, d), { recursive: true })
  env = join(home, 'bots', 'pip.env')
  route = webRoute({ port: 0, botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: '/opt/bh', hasSession: async () => false })
  writeFileSync(join(home, 'bot', '.mcp.json'), '{"mcpServers":{"web":{"command":"bun"}}}')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const declare = (...lines: string[]) => writeFileSync(env, [`BOT_DIR=${home}/bot`, ...lines, ''].join('\n'))
const file = () => readFileSync(env, 'utf8')
const call = async (path: string, init?: RequestInit, ctx?: Parameters<typeof route>[1]) => {
  const r = (await route(new Request(`http://localhost${path}`, init), ctx))!
  return { status: r.status, body: (await r.json()) as Record<string, unknown> }
}
const get = async () => (await call('/api/bot/pip/provider')).body as unknown as ProviderState
const post = (body: unknown, ctx?: Parameters<typeof route>[1]) => call('/api/bot/pip/provider', { method: 'POST', body: JSON.stringify(body) }, ctx)
const save = async (c: Record<string, unknown>) => post({ rev: (await get()).rev, ...c })
const ollama = (c: Record<string, unknown> = {}) => save({ provider: 'ollama', model: 'tiny:1b', context: '40960', replies: 'tool', ...c })
const refused = async (c: Record<string, unknown>, why: RegExp | string) => {
  const before = file()
  const r = await ollama(c)
  expect([r.status, String(r.body.error)]).toEqual([400, expect.stringMatching(why)])
  expect(file()).toBe(before)
  expect(readdirSync(join(home, 'bots'))).toEqual(['pip.env'])
}

describe('save', () => {
  test('to Ollama: every key at once; comments, order, secrets and other lines stay; mode 600', async () => {
    const lines = ['# my bot', `BOT_CMD='${good()}'`, '', '# BOT_PROVIDER=ollama', "TELEGRAM_BOT_TOKEN='1:a b'", 'odd line']
    declare(...lines)
    chmodSync(env, 0o644)
    const before = file()
    expect(await ollama({ replies: 'fallback' })).toEqual({ status: 200, body: { ok: true, changed: true, keys: ['BOT_PROVIDER', 'BOT_PROVIDER_MODEL', 'BOT_PROVIDER_CONTEXT', 'BOT_PROVIDER_REPLY_FALLBACK'] } })
    expect(file()).toBe(`${before}BOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=tiny:1b\nBOT_PROVIDER_CONTEXT=40960\nBOT_PROVIDER_REPLY_FALLBACK=1\n`)
    expect(statSync(env).mode & 0o777).toBe(0o600)
    expect(await get()).toMatchObject({ provider: 'ollama', model: 'tiny:1b', context: '40960', replies: 'fallback', notes: [] })
    // Again: nothing to do, nothing written.
    const ino = statSync(env).ino
    expect((await ollama({ replies: 'fallback' })).body).toEqual({ ok: true, changed: false, keys: [] })
    expect(statSync(env).ino).toBe(ino)
    // Smaller changes leave the rest alone, an empty context is no key at all, and the reply tool alone is written as 0.
    await ollama({ model: 'other', context: '' })
    expect(file()).toBe(`${before}BOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=other\nBOT_PROVIDER_REPLY_FALLBACK=0\n`)
    // And back: as it was.
    expect((await save({ provider: 'claude' })).body.changed).toBe(true)
    expect(file()).toBe(before)
  })

  test('back to Claude takes every provider key out, also the ones this page does not set, and is never an ordinary bot with leftovers', async () => {
    declare('BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m', 'BOT_PROVIDER_URL=http://127.0.0.1:9', `BOT_CLAUDE_CONFIG_DIR=${home}/cfg`, 'BOT_PROVIDER_ALLOW_BYPASS=1', 'BOT_PROVIDER_CONTEXT=40960', 'BOT_PROVIDER_REPLY_FALLBACK=0', 'BOT_TURN_LOOKS_RUNNING_MS=3600000', `BOT_CMD='${GOOD_CMD}'`)
    await save({ provider: 'claude' })
    expect(file()).toBe(`BOT_DIR=${home}/bot\nBOT_CMD='${GOOD_CMD}'\n`)
    expect(resolveProvider({ raw: parseEnvFile(file()), ambient: {}, seeyouraiHome: home, botName: 'pip', botCmd: 'claude' })).toBeUndefined()
    // Leftovers alone (a launch error) go too.
    declare('BOT_PROVIDER=', 'BOT_PROVIDER_MODEL=m')
    expect(await get()).toMatchObject({ provider: 'ollama', refused: expect.stringContaining('BOT_PROVIDER is not set') })
    expect(await get()).not.toHaveProperty('error') // the page reads a body with `error` as a failed request
    await save({ provider: 'claude' })
    expect(file()).toBe(`BOT_DIR=${home}/bot\n`)
  })

  test('back to Claude takes out the thinking-off setup put there, and only that', async () => {
    const model = ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m']
    declare(...model, `BOT_CMD='${THINKING_OFF} ${GOOD_CMD}'`)
    expect((await save({ provider: 'claude' })).body).toMatchObject({ changed: true })
    expect(file()).toBe(`BOT_DIR=${home}/bot\nBOT_CMD='${GOOD_CMD}'\n`)
    for (const own of ['CLAUDE_CODE_EXTRA_BODY={} claude', `A=1 ${THINKING_OFF} claude`, `${THINKING_OFF}x claude`]) {
      declare(...model, `BOT_CMD='${own}'`)
      await save({ provider: 'claude' })
      expect(file()).toBe(`BOT_DIR=${home}/bot\nBOT_CMD='${own}'\n`)
    }
    // On Claude already: somebody's own.
    declare(`BOT_CMD='${THINKING_OFF} claude'`)
    expect((await save({ provider: 'claude' })).body).toEqual({ ok: true, changed: false, keys: [] })
    // With text replies: both at once, as the page shows it.
    declare(...model, 'BOT_PROVIDER_REPLY_FALLBACK=1', `BOT_CMD='${THINKING_OFF} claude --disallowedTools mcp__web__reply,mcp__web__react'`)
    expect((await get()).mute?.cmd).toBe('claude')
    await save({ provider: 'claude', applySuggestedCmd: true })
    expect(file()).toBe(`BOT_DIR=${home}/bot\nBOT_CMD=claude\n`)
  })

  test('an ordinary bot saved as Claude is not touched', async () => {
    declare('BOT_CMD=claude')
    const ino = statSync(env).ino
    expect((await save({ provider: 'claude' })).body).toEqual({ ok: true, changed: false, keys: [] })
    expect(statSync(env).ino).toBe(ino)
  })

  test('writes through a symlink, and keeps allow-bypass and a declared URL', async () => {
    declare('BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m', 'BOT_PROVIDER_URL=http://127.0.0.1:9', 'BOT_PROVIDER_ALLOW_BYPASS=1', "BOT_CMD='claude --dangerously-skip-permissions'")
    const target = join(home, 'other', 'real.env')
    writeFileSync(target, file())
    rmSync(env)
    symlinkSync(target, env)
    expect((await ollama()).status).toBe(200)
    expect(readFileSync(target, 'utf8')).toContain('BOT_PROVIDER_MODEL=tiny:1b')
    expect(parseEnvFile(file())).toMatchObject({ BOT_PROVIDER_URL: 'http://127.0.0.1:9', BOT_PROVIDER_ALLOW_BYPASS: '1' })
  })

  test('what launch refuses is refused, with its reason, and nothing is written', async () => {
    declare(`BOT_CMD='${GOOD_CMD}'`)
    await refused({ model: '' }, 'BOT_PROVIDER_MODEL is required')
    await refused({ model: '--flag' }, 'is not a model name')
    await refused({ model: 'a b' }, 'is not a model name')
    await refused({ model: 'm\nBOT_CMD=evil' }, 'single line')
    await refused({ model: 'm\u0000' }, 'single line')
    await refused({ model: { a: 1 } }, 'must be text')
    await refused({ context: '32k' }, 'is not a token count')
    await refused({ context: '4096\nX=1' }, 'single line')
    await refused({ replies: 'yes' }, 'tool, fallback or text')
    await refused({ applySuggestedCmd: 'yes' }, 'true or false')
    for (const [cmd, why] of [
      ['claude --dangerously-skip-permissions', 'skips permissions'],
      ['claude --permission-mode auto', 'auto permission mode'],
      ['ANTHROPIC_BASE_URL=http://x claude', 'must not set ANTHROPIC_'],
      ['cd /tmp; claude', 'one plain command'],
    ] as const) {
      declare(`BOT_CMD='${cmd}'`)
      expect((await get()).blocker).toContain(why)
      await refused({}, why)
    }
    declare(`BOT_CMD='${GOOD_CMD}'`, 'BOT_PROVIDER_URL=http://u:p@host')
    await refused({}, 'must not carry credentials')
    declare(`BOT_CMD='${GOOD_CMD}'`)
    writeFileSync(join(home, 'bot/.claude/settings.json'), '{"env":{"ANTHROPIC_BASE_URL":"x"}}')
    await refused({}, 'overrides ANTHROPIC_BASE_URL')
    writeFileSync(join(home, 'bot/.claude/settings.json'), '{"disableAllHooks":true}')
    await refused({ replies: 'fallback' }, 'disableAllHooks')
    expect((await ollama()).status).toBe(200)
    // The bot's own config dir counts as well: its launch would stop there.
    declare(`BOT_CMD='${GOOD_CMD}'`)
    mkdirSync(join(home, 'providers/pip/claude'), { recursive: true })
    writeFileSync(join(home, 'providers/pip/claude/.claude.json'), '{oops')
    await refused({}, 'not valid JSON')
  })

  test('a key set twice, a changed file, an unknown provider', async () => {
    declare('BOT_PROVIDER_MODEL=a', 'BOT_PROVIDER_MODEL=b')
    await refused({}, 'set 2 times')
    declare('BOT_CMD=claude')
    const { rev } = await get()
    declare("BOT_CMD='claude --chrome'")
    const r = await post({ provider: 'ollama', model: 'm', rev })
    expect([r.status, r.body.error]).toEqual([409, expect.stringContaining('changed')])
    expect(file()).not.toContain('PROVIDER')
    expect((await save({ provider: 'openai' })).status).toBe(400)
    expect((await post(null)).status).toBe(400)
  })

  test('BOT_CMD changes only when asked to, in the same write', async () => {
    declare("BOT_CMD='claude --dangerously-skip-permissions --channels plugin:x@y'")
    const s = await get()
    expect(s.suggestedCmd).toBe(good())
    await refused({}, 'skips permissions')
    expect((await ollama({ applySuggestedCmd: true })).status).toBe(200)
    expect(parseEnvFile(file()).BOT_CMD).toBe(good())
    // A refused save does not change it either.
    declare("BOT_CMD='claude --dangerously-skip-permissions'")
    await refused({ applySuggestedCmd: true, model: '' }, 'required')
    // A command that is not ours to rewrite gets no offer.
    declare(`BOT_CMD='${GOOD_CMD}'`)
    expect((await get()).notes).toEqual([expect.stringContaining('pictures and files')])
    for (const cmd of ['./start.sh', 'cd x && claude']) {
      declare(`BOT_CMD='${cmd}'`)
      expect((await get()).suggestedCmd).toBeUndefined()
      await refused({ applySuggestedCmd: true }, /plain/)
    }
  })
})

test('the suggested BOT_CMD', () => {
  expect(suggestProviderCmd(GOOD_CMD, false)).toBe(GOOD_CMD)
  expect(suggestProviderCmd('ENABLE_TOOL_SEARCH=false /usr/bin/claude --model "opus[1m]" --remote-control name --effort low --dangerously-load-development-channels server:web server:b --permission-mode auto -n \'a  b\'', false))
    .toBe("ENABLE_TOOL_SEARCH=false /usr/bin/claude --effort low -n 'a  b' --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react")
  expect(suggestProviderCmd('claude --permission-mode acceptEdits --mcp-config x.json --allowed-tools Read', false)).toBe('claude --permission-mode acceptEdits --mcp-config x.json --allowed-tools Read --strict-mcp-config')
  expect(suggestProviderCmd('claude --dangerously-skip-permissions', true)).toContain('--dangerously-skip-permissions')
  expect(suggestProviderCmd("claude --x 'unbalanced", false)).toBeNull()
  // Text replies, and back. Other denied tools stay; a list we can't take apart is left alone.
  expect(suggestProviderCmd(GOOD_CMD, false, 'text')).toBe(TEXT_CMD)
  expect(suggestProviderCmd(TEXT_CMD, false, 'text')).toBe(TEXT_CMD)
  for (const r of ['tool', 'fallback'] as const) expect(suggestProviderCmd(TEXT_CMD, false, r)).toBe(GOOD_CMD)
  expect(suggestProviderCmd('claude --allowedTools Read mcp__web__reply --disallowedTools Bash', false, 'text'))
    .toBe('claude --allowedTools Read --disallowedTools Bash --strict-mcp-config --mcp-config .mcp.json --disallowedTools mcp__web__reply,mcp__web__react')
  expect(suggestProviderCmd("claude --disallowed-tools=Bash 'mcp__web__reply' --strict-mcp-config --mcp-config .mcp.json", false)).toBe('claude --disallowed-tools=Bash --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react')
  expect(suggestProviderCmd('claude --disallowedTools "Bash(a b),mcp__web__reply"', false)).toBeNull()
  for (const t of ['mcp__web__reply', 'Bash,mcp__web', "'mcp__web__*'", 'Bash "mcp__web__reply"']) expect([t, deniesReply(`claude --disallowedTools ${t} --effort low`)]).toEqual([t, true])
  for (const t of ['--disallowedTools mcp__web__react', '--disallowedTools mcp__webby', '--allowedTools mcp__web__reply', '--disallowedTools Bash --allowedTools mcp__web__reply']) expect([t, deniesReply(`claude ${t}`)]).toEqual([t, false])
  expect(suggestProviderCmd('screen claude', false)).toBeNull()
})

test('the suggested BOT_CMD lets it read what is sent in chat', () => {
  const rule = '"Read(//h/channels/pip/web/attachments/**)"'
  const sug = (cmd: string, r: 'tool' | 'text' = 'tool', bypass = false) => suggestProviderCmd(cmd, bypass, r, rule)
  expect(sug('claude')).toBe(`${GOOD_CMD} ${rule}`)
  expect(sug('claude', 'text')).toBe(`${TEXT_CMD} --allowedTools ${rule}`)
  expect(sug(GOOD_CMD)).toBe(`${GOOD_CMD} ${rule}`)
  for (const cmd of [`${GOOD_CMD} ${rule}`, `${GOOD_CMD} Read`, `${GOOD_CMD},Read`]) expect(sug(cmd)).toBe(cmd)
  expect(sug(`${GOOD_CMD} ${rule}`, 'text')).toBe(`claude --strict-mcp-config --mcp-config .mcp.json --allowedTools ${rule} --disallowedTools mcp__web__reply,mcp__web__react`)
  expect(sug(`${TEXT_CMD} --allowedTools ${rule}`)).toBe(`${GOOD_CMD} ${rule}`)
  for (const cmd of [`${GOOD_CMD} --allowedTools ${rule}`, `claude --strict-mcp-config --mcp-config .mcp.json --allowedTools Bash ${rule}`]) expect(sug(cmd)).toBe(cmd)
  expect(sug('claude --dangerously-skip-permissions', 'tool', true)).not.toContain('Read(')
  // Back and forth does not pile them up.
  let cmd = 'claude'
  for (let i = 0; i < 6; i++) cmd = sug(cmd, i % 2 ? 'text' : 'tool')!
  expect(cmd.split(rule).length).toBe(2)
  expect(sug(cmd)).toContain(`--allowedTools mcp__web__reply,mcp__web__react ${rule}`)

  expect(attachmentsRule('/h', 'pip')).toBe(rule)
  for (const h of ['/a b', "/a'b", '/a$(x)', '/a"b', '/a)b', '/a*b', 'rel']) expect(attachmentsRule(h, 'pip')).toBeUndefined()
})

test('another model keeps the context; only an empty one, sent on purpose, takes it out', async () => {
  const was = [`BOT_CMD='${good()}'`, 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3.5-4b-32k:latest', 'BOT_PROVIDER_CONTEXT=32768', 'BOT_PROVIDER_REPLY_FALLBACK=1']
  declare(...was)
  // Left out: kept.
  expect((await save({ provider: 'ollama', model: 'qwen3.5:4b' })).body).toMatchObject({ changed: true, keys: ['BOT_PROVIDER_MODEL'] })
  expect(parseEnvFile(file())).toMatchObject({ BOT_PROVIDER_MODEL: 'qwen3.5:4b', BOT_PROVIDER_CONTEXT: '32768', BOT_PROVIDER_REPLY_FALLBACK: '1' })
  // Empty, or null: taken out.
  for (const context of ['', null, ' ']) {
    declare(...was)
    expect((await save({ provider: 'ollama', model: 'qwen3.5:4b', context })).status).toBe(200)
    expect(parseEnvFile(file())).not.toHaveProperty('BOT_PROVIDER_CONTEXT')
  }
  // The page: a model that says its num_ctx fills the field in, one that says none (stock) leaves it.
  expect(contextOnPick({ name: 'qwen3.5-4b-32k:latest', numCtx: 32768 }, '')).toBe('32768')
  expect(contextOnPick({ name: 'qwen3.5:4b', numCtx: null }, '32768')).toBe('32768')
  expect(contextOnPick({ name: 'qwen3.5:4b' }, '32768')).toBe('32768')
  expect(contextOnPick(undefined, '32768')).toBe('32768')
  expect(contextOnPick({ name: 'big', numCtx: 65536 }, '32768')).toBe('65536')
})

test('how it answers when nothing is chosen: the fallback; a bot that chose the reply tool keeps it', async () => {
  const runs = () => resolveProvider({ raw: parseEnvFile(file()), ambient: {}, seeyouraiHome: home, botName: 'pip', botCmd: good() })!.replyFallback
  declare(`BOT_CMD='${good()}'`)
  expect((await get()).replies).toBe('fallback') // what the page preselects
  expect((await save({ provider: 'ollama', model: 'tiny:1b', context: '40960' })).status).toBe(200)
  expect(parseEnvFile(file()).BOT_PROVIDER_REPLY_FALLBACK).toBe('1')
  // A bot from before, with no line: shown as what launch runs.
  declare(`BOT_CMD='${good()}'`, 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m')
  expect([(await get()).replies, runs()]).toEqual(['fallback', true])
  // The reply tool said out loud: shown, run, and kept by a save that leaves it out.
  declare(`BOT_CMD='${good()}'`, 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m', 'BOT_PROVIDER_REPLY_FALLBACK=0')
  expect([(await get()).replies, runs()]).toEqual(['tool', false])
  expect((await save({ provider: 'ollama', model: 'tiny:1b' })).status).toBe(200)
  expect(parseEnvFile(file())).toMatchObject({ BOT_PROVIDER_MODEL: 'tiny:1b', BOT_PROVIDER_REPLY_FALLBACK: '0' })
  // Chosen on the page: written either way.
  expect((await save({ provider: 'ollama', model: 'tiny:1b', replies: 'fallback' })).status).toBe(200)
  expect([parseEnvFile(file()).BOT_PROVIDER_REPLY_FALLBACK, runs()]).toEqual(['1', true])
  expect((await save({ provider: 'ollama', model: 'tiny:1b', replies: 'tool' })).status).toBe(200)
  expect([parseEnvFile(file()).BOT_PROVIDER_REPLY_FALLBACK, runs()]).toEqual(['0', false])
})

test('text replies: only together with BOT_CMD, and back again', async () => {
  declare(`BOT_CMD='${good()}'`)
  expect(await get()).toMatchObject({ replies: 'fallback', suggestedTextCmd: text() })
  await refused({ replies: 'text' }, 'take the reply tool away')
  await refused({ replies: 'nope' }, 'choose how it answers')
  expect((await ollama({ replies: 'text', applySuggestedCmd: true })).status).toBe(200)
  expect(parseEnvFile(file())).toMatchObject({ BOT_CMD: text(), BOT_PROVIDER_REPLY_FALLBACK: '1' })
  const s = await get()
  expect([s.replies, s.notes, s.suggestedTextCmd]).toEqual(['text', [], undefined])
  await refused({ replies: 'tool' }, 'only text replies work')
  await refused({ replies: 'fallback' }, 'only text replies work')
  expect((await ollama({ replies: 'fallback', applySuggestedCmd: true })).status).toBe(200)
  expect(await get()).toMatchObject({ replies: 'fallback', notes: [] })
  // Text by hand: no fallback line is the fallback, so text replies, as launch runs it.
  declare(`BOT_CMD='${text()}'`, 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m')
  expect((await get()).replies).toBe('text')
  // Mute by hand: said, and no mode is claimed.
  declare(`BOT_CMD='${text()}'`, 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=m', 'BOT_PROVIDER_REPLY_FALLBACK=0')
  const mute = await get()
  expect([mute.replies, mute.notes]).toEqual([undefined, [expect.stringContaining('nothing it says reaches the chat')]])
})

test('back to Claude from text replies: says it would be mute, and gives the reply tools back only when asked to', async () => {
  const on = ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny:1b', 'BOT_PROVIDER_REPLY_FALLBACK=1']
  const cmd = () => parseEnvFile(file()).BOT_CMD
  const plain = 'claude --strict-mcp-config --mcp-config .mcp.json'
  declare(`BOT_CMD='${TEXT_CMD}'`, ...on)
  expect((await get()).mute).toEqual({ cmd: plain })
  await save({ provider: 'claude' })
  expect([(await get()).provider, cmd()]).toEqual(['claude', TEXT_CMD])
  declare(`BOT_CMD='${TEXT_CMD}'`, ...on)
  expect((await save({ provider: 'claude', applySuggestedCmd: true })).status).toBe(200)
  expect([(await get()).provider, (await get()).mute, cmd()]).toEqual(['claude', undefined, plain])
  // Exactly those two tools: every other flag and denied tool stays.
  declare("BOT_CMD='claude --model opus --disallowedTools Bash mcp__web__reply,mcp__web__react --effort low'", ...on)
  expect((await get()).mute).toEqual({ cmd: 'claude --model opus --disallowedTools Bash --effort low' })
  // Not ours to rewrite: warned of, refused, nothing written.
  for (const c of ['claude --disallowedTools Bash,mcp__web__reply', 'wrap claude --disallowedTools mcp__web__reply']) {
    declare(`BOT_CMD='${c}'`, ...on)
    const before = file()
    expect((await get()).mute).toEqual({})
    expect((await save({ provider: 'claude', applySuggestedCmd: true })).status).toBe(400)
    expect(file()).toBe(before)
  }
  // Nothing taken away: no warning, and the tick changes nothing.
  declare(`BOT_CMD='${good()}'`, ...on)
  expect((await get()).mute).toBeUndefined()
  await save({ provider: 'claude', applySuggestedCmd: true })
  expect(cmd()).toBe(good())
})

test('what else needs doing is said, not done', async () => {
  rmSync(join(home, 'bot', '.mcp.json'))
  declare("BOT_CMD='claude --channels plugin:a@b --remote-control --model opus'")
  const s = await get()
  expect(s.provider).toBe('claude')
  expect(s.notes.join('\n')).toMatch(/channel flags[\s\S]*--remote-control[\s\S]*--model[\s\S]*MCP server found[\s\S]*mcp__web__reply[\s\S]*does not exist/)
  expect(JSON.parse(s.mcpSnippet!).mcpServers.web.args).toEqual(['/opt/bh/channels/web/server.ts'])
  await ollama()
  expect(readdirSync(join(home, 'bot'))).toEqual(['.claude'])
})

describe('access', () => {
  test('unknown bots, wrong methods, and a caller that is only signing in', async () => {
    declare('BOT_CMD=claude')
    expect((await call('/api/bot/nobody/provider')).status).toBe(404)
    expect((await call('/api/bot/nobody/provider/models')).status).toBe(404)
    expect((await call('/api/bot/pip/provider', { method: 'PUT' })).status).toBe(405)
    expect((await call('/api/bot/pip/provider/models', { method: 'POST', body: '{}' })).status).toBe(405)
    const before = file()
    for (const path of ['/api/bot/pip/provider', '/api/bot/pip/provider/models']) expect((await call(path, {}, { access: 'login' })).status).toBe(403)
    expect((await post({ provider: 'ollama', model: 'm', rev: (await get()).rev }, { access: 'login' })).status).toBe(403)
    expect(file()).toBe(before)
  })

  test('outside the perimeter it needs a sign-in, and another web page cannot use it', async () => {
    declare('BOT_CMD=claude')
    await authSetPassword('correct horse battery', { seeyouraiHome: home })
    const start = (trustLoopback: boolean) => startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 't',
      tlsAutoRenew: false, appApiPort: null, peerAccess: { trustLoopback }, deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    } as Parameters<typeof startDaemon>[0])
    const outside = await start(false)
    const inside = await start(true)
    try {
      const u = (s: typeof outside, p: string) => `http://127.0.0.1:${s.port}/api/bot/pip/${p}`
      for (const p of ['provider', 'provider/models']) expect((await fetch(u(outside, p))).status).toBe(403)
      expect((await fetch(u(outside, 'provider'), { method: 'POST', body: '{}' })).status).toBe(403)
      expect((await fetch(u(inside, 'provider'))).status).toBe(200)
      const evil = await fetch(u(inside, 'provider'), { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{"provider":"claude"}' })
      expect(evil.status).toBe(403)
    } finally {
      outside.stop()
      inside.stop()
    }
  }, 20000)
})

describe('installed models', () => {
  let asked: string[]
  let answer: (path: string, req: Request) => Response | Promise<Response>
  let fake: ReturnType<typeof Bun.serve>
  beforeEach(() => {
    asked = []
    fake = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async r => { const p = new URL(r.url).pathname; asked.push(`${r.method} ${p}`); return answer(p, r) } })
    declare('BOT_CMD=claude', `BOT_PROVIDER_URL=http://127.0.0.1:${fake.port}/`)
  })
  afterEach(() => fake.stop(true))
  const models = async (q = '') => (await call(`/api/bot/pip/provider/models${q}`)).body as unknown as ModelList

  test('names, real context, tools and cloud; hostile names are dropped', async () => {
    answer = async (path, r) => {
      if (path === '/api/tags') return Response.json({ models: [{ name: 'a:latest', size: 5, capabilities: ['tools'] }, { name: 'b' }, { name: 'c:cloud', remote_host: 'https://x' }, { name: 'bad\nname' }, { name: '-x' }, { name: 7 }, null] })
      const { model } = (await r.json()) as { model: string }
      if (model === 'a:latest') return Response.json({ parameters: 'num_ctx                        40960\nstop "x"', model_info: { 'q.context_length': 131072 } })
      if (model === 'b') return Response.json({ parameters: 'temperature 1', capabilities: ['completion'], license: 'SECRET' })
      return new Response('no', { status: 500 })
    }
    const l = await models()
    expect(l).toEqual({ ok: true, url: `http://127.0.0.1:${fake.port}`, models: [
      { name: 'a:latest', size: 5, tools: true, numCtx: 40960, maxContext: 131072 },
      { name: 'b', numCtx: null, tools: false },
      { name: 'c:cloud', cloud: true },
    ] })
    expect([...new Set(asked)].sort()).toEqual(['GET /api/tags', 'POST /api/show'])
  })

  test('only the declared address is asked: not one from the request, and no redirect is followed', async () => {
    let elsewhere = 0
    const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { elsewhere++; return Response.json({ models: [] }) } })
    try {
      answer = () => Response.json({ models: [] })
      expect(await models(`?url=http://127.0.0.1:${other.port}`)).toMatchObject({ ok: true, models: [] })
      answer = () => Response.redirect(`http://127.0.0.1:${other.port}/`, 302)
      expect(await models()).toMatchObject({ ok: false, reason: expect.stringContaining('HTTP 302') })
      expect(elsewhere).toBe(0)
      declare('BOT_PROVIDER_URL=file:///etc/passwd')
      expect(await models()).toEqual({ ok: false, reason: 'BOT_PROVIDER_URL must be http(s), not file:' })
      declare('BOT_PROVIDER_URL=http://user:hunter2@127.0.0.1')
      expect(JSON.stringify([await models(), await get()])).not.toContain('hunter2')
    } finally {
      other.stop(true)
    }
  })

  test('not running, silent, not Ollama, too long: says so, soon, without the body', async () => {
    for (const r of [() => new Response('<b>SECRET</b>'), () => new Response('SECRET', { status: 401 }), () => Response.json({ SECRET: 1 }), () => Response.json({ models: 'SECRET'.repeat(500_000) })]) {
      answer = r
      const l = await models()
      expect(l).toMatchObject({ ok: false, reason: expect.stringContaining('Ollama is not running at') })
      expect(JSON.stringify(l)).not.toContain('SECRET')
    }
    answer = () => new Promise(() => {})
    const t = Date.now()
    expect(await listProviderModels(env, 300)).toMatchObject({ ok: false, reason: expect.stringContaining('no answer in 0.3s') })
    // Details that never come do not hold up the list.
    answer = p => (p === '/api/tags' ? Response.json({ models: [{ name: 'a' }] }) : new Promise(() => {}))
    expect(await listProviderModels(env, 300)).toMatchObject({ ok: true, models: [{ name: 'a' }] })
    expect(Date.now() - t).toBeLessThan(3000)
    const url = `http://127.0.0.1:${fake.port}`
    fake.stop(true)
    expect(await models()).toEqual({ ok: false, url, reason: `Ollama is not running at ${url}` })
  })
})

test('the fleet says which bots run on Ollama, and which of those are broken', async () => {
  declare('BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny', `BOT_CMD='${GOOD_CMD}'`)
  writeFileSync(join(home, 'bots', 'broken.env'), `BOT_DIR=${home}/other\nBOT_PROVIDER=ollama\n`)
  mkdirSync(join(home, 'plain'))
  writeFileSync(join(home, 'bots', 'plain.env'), `BOT_DIR=${home}/plain\nBOT_CMD=claude\n`)
  const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false })
  const by = Object.fromEntries(fleet.bots.map(b => [b.bot, b]))
  expect(by.pip!.provider).toEqual({ name: 'ollama' })
  expect(by.broken!.provider).toEqual({ name: 'ollama', error: 'BOT_PROVIDER_MODEL is required' })
  expect('provider' in by.plain!).toBe(false)
}, 30000)

describe('how long a turn that only looks running is given', () => {
  const resolve = (v: string) => resolveProvider({ raw: { BOT_PROVIDER: 'ollama', BOT_PROVIDER_MODEL: 'm', BOT_TURN_LOOKS_RUNNING_MS: v }, ambient: {}, seeyouraiHome: '/h', botName: 'pip', botCmd: 'claude' })!
  test('is the bot\'s own, in ms, within bounds', () => {
    expect([resolve('3600000').looksRunningMs, resolve('3600000').error]).toEqual([3_600_000, undefined])
    expect(resolve('').looksRunningMs).toBeUndefined()
    expect(resolve('').error).toBeUndefined()
    for (const v of ['60000', '90000000', '30m', '-1']) expect([v, resolve(v).error]).toEqual([v, expect.stringContaining('BOT_TURN_LOOKS_RUNNING_MS')])
  })
})
