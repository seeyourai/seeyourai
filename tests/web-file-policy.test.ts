// What a bot may send with the web channel's `reply { files }`. The copy runs
// with the channel server's rights, so for a locked-down bot it must not reach
// anything the bot itself couldn't: only its own folder, no dot-names, no way
// out through a link.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { allowsPath, declarationRestricted, describePolicy, resolveFilePolicy, RESTRICTED_FLAG_RE, type FilePolicy } from '../channels/web/file-policy.ts'
import { copyOutboundFiles } from '../channels/web/outbound.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { isRestrictedBot, RESTRICTED_FLAG_RE as SRC_FLAG_RE } from '../src/lib/core/restricted.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let botDir: string
let out: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'web-policy-')))
  home = join(root, 'harness')
  botDir = join(home, 'provisioned', 'app-1')
  out = join(home, 'channels', 'app-1', 'web', 'attachments')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  mkdirSync(join(home, 'bots'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function declare(bot: string, text: string): string {
  const p = join(home, 'bots', `${bot}.env`)
  writeFileSync(p, text)
  return p
}
const envFor = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ BOT_NAME: 'app-1', BOT_DIR: botDir, SEEYOURAI_HOME: home, ...over })
const inside = (): FilePolicy => ({ kind: 'inside', root: botDir })

const HAND_BUILT = "BOT_DIR=/x\nBOT_CMD='claude --restricted --tools Read'\n"
const PROVISIONED = "BOT_CMD='claude'\nPROVISIONED=1\nPROVISIONED_PROFILE=restricted\n"
const OPEN = "# claude --restricted would lock this down\nBOT_CMD='claude --dangerously-skip-permissions'\n"

describe('which bots are restricted', () => {
  test('both markers: the flag in BOT_CMD, or the provisioning profile', () => {
    expect(declarationRestricted(HAND_BUILT)).toBe(true)
    expect(declarationRestricted(PROVISIONED)).toBe(true)
    expect(declarationRestricted(OPEN)).toBe(false)
    expect(declarationRestricted("BOT_CMD='claude --restricted-something'\n")).toBe(false)
    expect(declarationRestricted('')).toBeNull()
    expect(declarationRestricted('# only a comment\n')).toBeNull()
  })

  test('the channel and the harness agree', () => {
    expect(RESTRICTED_FLAG_RE.source).toBe(SRC_FLAG_RE.source)
    for (const cmd of ['claude --restricted', 'sh -c "claude --restricted"', 'claude --restricted; true', '--restricted', 'claude --restricted=1', 'claude', 'claude --unrestricted', 'claude --restricted-x']) {
      for (const extra of ['', 'PROVISIONED=1\n', 'PROVISIONED=0\n', 'PROVISIONED_PROFILE=restricted\n']) {
        const text = `BOT_CMD='${cmd}'\n${extra}`
        const raw = parseEnvFile(text)
        expect([text, declarationRestricted(text)]).toEqual([text, isRestrictedBot(raw, raw.BOT_CMD!)])
      }
    }
  })

  test('the harness exports BOT_RESTRICTED to the agent, both ways', async () => {
    for (const [name, text, want] of [['r', HAND_BUILT, '1'], ['p', PROVISIONED, '1'], ['o', OPEN, '0']] as const) {
      const p = declare(name, text.replace('BOT_DIR=/x\n', '') + `BOT_DIR=${botDir}\n`)
      const ctx = await resolveBotContext({
        selfHarnessDir: root, botEnvPath: p, botNameOverride: name,
        env: { SEEYOURAI_HOME: home, PATH: process.env.PATH, BOT_RESTRICTED: want === '1' ? '0' : '1' },
      })
      expect(ctx.childEnv.BOT_RESTRICTED).toBe(want)
      expect(ctx.restricted).toBe(want === '1')
    }
  })
})

describe('resolveFilePolicy', () => {
  test('restricted if EITHER the env marker or the declaration says so', () => {
    const open = declare('app-1', OPEN)
    expect(resolveFilePolicy(envFor({ BOT_RESTRICTED: '1', BOT_ENV: open }))).toEqual(inside())
    const locked = declare('app-1', HAND_BUILT)
    expect(resolveFilePolicy(envFor({ BOT_ENV: locked }))).toEqual(inside()) // older watchdog: no marker
    expect(resolveFilePolicy(envFor({ BOT_RESTRICTED: '0', BOT_ENV: locked }))).toEqual(inside())
    expect(resolveFilePolicy(envFor())).toEqual(inside()) // BOT_ENV missing: found by name
  })
  test('an unrestricted bot keeps sending anything', () => {
    const open = declare('app-1', OPEN)
    expect(resolveFilePolicy(envFor({ BOT_ENV: open }))).toEqual({ kind: 'any' })
    expect(resolveFilePolicy(envFor({ BOT_RESTRICTED: '0', BOT_ENV: open }))).toEqual({ kind: 'any' })
    expect(resolveFilePolicy({ BOT_RESTRICTED: '0' })).toEqual({ kind: 'any' })
  })
  test('a bot on a local model asks before it reads, so its reply is held to its folder', () => {
    const open = declare('app-1', OPEN)
    const env = envFor({ BOT_ENV: open, BOT_RESTRICTED: '0', BOT_PROVIDER: 'ollama' })
    expect(resolveFilePolicy(env)).toEqual(inside())
    // Typed delivery alone (channels off for the organization) limits nothing.
    expect(resolveFilePolicy(envFor({ BOT_ENV: open, BOT_RESTRICTED: '0', BOT_CHANNEL_DELIVERY: 'inject' }))).toEqual({ kind: 'any' })
    expect(resolveFilePolicy({ ...env, BOT_PROVIDER_ALLOW_BYPASS: '0' })).toEqual(inside())
    expect(resolveFilePolicy({ ...env, BOT_PROVIDER_ALLOW_BYPASS: '1' })).toEqual({ kind: 'any' })
  })
  test('an Ollama bot as the harness launches it is held to its folder, unless it may act without asking', async () => {
    const policyOf = async (lines: string[]) => {
      const envPath = declare('app-1', `BOT_DIR=${botDir}\nBOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=qwen3:8b\n${lines.join('\n')}\n`)
      const ctx = await resolveBotContext({ selfHarnessDir: root, botEnvPath: envPath, botNameOverride: 'app-1', env: { SEEYOURAI_HOME: home, PATH: process.env.PATH } })
      expect(ctx.provider?.error).toBeUndefined()
      return resolveFilePolicy(ctx.childEnv)
    }
    expect(await policyOf([])).toEqual(inside())
    expect(await policyOf(["BOT_CMD='claude --dangerously-skip-permissions'", 'BOT_PROVIDER_ALLOW_BYPASS=1'])).toEqual({ kind: 'any' })
  })
  test('can’t tell → closed', () => {
    expect(resolveFilePolicy(envFor())).toEqual(inside()) // no marker, no declaration
    expect(resolveFilePolicy({}).kind).toBe('none')
    expect(resolveFilePolicy(envFor({ BOT_DIR: undefined })).kind).toBe('none')
    expect(resolveFilePolicy(envFor({ BOT_DIR: join(root, 'missing') })).kind).toBe('none')
  })
  test("another bot's inherited BOT_ENV doesn't unlock this one", () => {
    const other = declare('other', OPEN)
    declare('app-1', HAND_BUILT)
    expect(resolveFilePolicy(envFor({ BOT_ENV: other }))).toEqual(inside())
  })
  test('a BOT_DIR that contains the home or the harness home is no boundary', () => {
    for (const d of ['/', homedir(), dirname(homedir()), home, root]) {
      expect([d, resolveFilePolicy(envFor({ BOT_RESTRICTED: '1', BOT_DIR: d })).kind]).toEqual([d, 'none'])
    }
  })
  test('the limit is stated in words, and only when there is one', () => {
    expect(describePolicy({ kind: 'any' })).toBe('')
    expect(describePolicy(inside())).toContain(botDir)
    expect(describePolicy({ kind: 'none', why: 'x' })).toContain('cannot send files')
  })
})

describe('allowsPath', () => {
  test('strictly inside, and no dot-name on the way', () => {
    expect(allowsPath(inside(), join(botDir, 'memory', 'a.png'))).toBe(true)
    expect(allowsPath(inside(), botDir)).toBe(false)
    expect(allowsPath(inside(), `${botDir}-2/a.png`)).toBe(false)
    for (const p of ['.env', '.mcp.json', '.watchdog/log', '.git/config', 'memory/.hidden/a.png', 'memory/.a.png']) {
      expect([p, allowsPath(inside(), join(botDir, p))]).toEqual([p, false])
    }
    expect(allowsPath({ kind: 'none', why: '' }, join(botDir, 'a.png'))).toBe(false)
  })
})

describe('copyOutboundFiles for a restricted bot', () => {
  const put = (p: string, text = 'x') => {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, text)
    return p
  }
  const refused = (src: string, policy = inside()) => {
    const good = put(join(botDir, 'memory', 'good.png'))
    expect(() => copyOutboundFiles(out, 'app', [good, src], policy)).toThrow(/can't be sent/)
    expect(existsSync(out) ? readdirSync(out) : []).toEqual([]) // nothing copied, not even the good one
  }

  test('a file in its own folder is sent', () => {
    const [o] = copyOutboundFiles(out, 'app', [put(join(botDir, 'memory', 'a.png'), 'hello')], inside())
    expect(readFileSync(o!.path, 'utf8')).toBe('hello')
  })
  test('outside, or ../ out of it', () => {
    const secret = put(join(root, 'secret.txt'), 'SECRET')
    refused(secret)
    refused(`${botDir}/memory/../../../../secret.txt`)
    refused('/etc/hosts')
    refused(put(`${botDir}-2/a.png`))
  })
  test('dot files and dot folders inside it', () => {
    refused(put(join(botDir, '.env')))
    refused(put(join(botDir, '.mcp.json')))
    refused(put(join(botDir, '.watchdog', 'claude-debug.log')))
    refused(put(join(botDir, 'memory', '.x', 'a.png')))
  })
  test('links out of it: a symlinked file, a symlinked folder, a hard link', () => {
    const secret = put(join(root, 'elsewhere', 'secret.png'), 'SECRET')
    symlinkSync(secret, join(botDir, 'memory', 'link.png'))
    refused(join(botDir, 'memory', 'link.png'))
    symlinkSync(dirname(secret), join(botDir, 'memory', 'dir'))
    refused(join(botDir, 'memory', 'dir', 'secret.png'))
    linkSync(secret, join(botDir, 'memory', 'hard.png'))
    refused(join(botDir, 'memory', 'hard.png'))
  })
  test('a link to one of its own dot files', () => {
    put(join(botDir, '.mcp.json'))
    symlinkSync(join(botDir, '.mcp.json'), join(botDir, 'memory', 'm.png'))
    refused(join(botDir, 'memory', 'm.png'))
  })
  test('a folder, and a FIFO (which must not hang)', () => {
    refused(join(botDir, 'memory'))
    execFileSync('mkfifo', [join(botDir, 'memory', 'pipe')])
    refused(join(botDir, 'memory', 'pipe'))
    expect(() => copyOutboundFiles(out, 'app', [join(botDir, 'memory', 'pipe')], { kind: 'any' })).toThrow(/regular file/)
  })
  test('a refusal does not say whether the file exists', () => {
    const msg = (p: string) => {
      try {
        copyOutboundFiles(out, 'app', [p], inside())
        return 'sent'
      } catch (e) {
        return String((e as Error).message).replace(p, 'PATH')
      }
    }
    expect(msg(put(join(root, 'secret.txt')))).toBe(msg(join(root, 'nope.txt')))
  })
  test('a bot with no usable folder sends nothing', () => {
    refused(join(botDir, 'memory', 'good.png'), { kind: 'none', why: 'this bot has no BOT_DIR' })
  })
  test('an unrestricted bot is unchanged: anywhere, links included', () => {
    const f = put(join(root, 'elsewhere', 'a.png'), 'bytes')
    symlinkSync(f, join(root, 'l.png'))
    for (const p of [f, join(root, 'l.png'), put(join(root, '.hidden', 'b.png'), 'bytes')]) {
      expect(readFileSync(copyOutboundFiles(out, 'app', [p], { kind: 'any' })[0]!.path, 'utf8')).toBe('bytes')
    }
  })
})

// The real server over stdio, so the policy is proven wired to the tool.
describe('channels/web/server.ts', () => {
  async function talk(env: NodeJS.ProcessEnv, files: string[]) {
    const proc = Bun.spawn(['bun', join(import.meta.dir, '..', 'channels', 'web', 'server.ts')], {
      env: { PATH: process.env.PATH, HOME: root, ...(env.BOT_NAME ? { SEEYOURAI_AGENT_SESSION: env.BOT_NAME } : {}), ...env } as Record<string, string>,
      stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
    })
    const send = (m: unknown) => void proc.stdin.write(JSON.stringify(m) + '\n')
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'reply', arguments: { text: 'hi', thread: 'voice', files } } })
    await proc.stdin.flush()
    const got = new Map<number, any>()
    let buf = ''
    const dec = new TextDecoder()
    const timer = setTimeout(() => proc.kill(), 8000)
    for await (const chunk of proc.stdout) {
      buf += dec.decode(chunk)
      const lines = buf.split('\n')
      buf = lines.pop()!
      for (const l of lines) if (l.trim()) { const m = JSON.parse(l); if (m.id) got.set(m.id, m.result) }
      if (got.has(3)) break
    }
    clearTimeout(timer)
    proc.kill()
    await proc.exited
    return { init: got.get(1), tools: got.get(2), reply: got.get(3) }
  }
  const thread = () => join(home, 'channels', 'app-1', 'web', 'threads', 'voice.jsonl')

  test('restricted: says the limit, refuses an outside file, and records nothing', async () => {
    const env = envFor({ BOT_ENV: declare('app-1', HAND_BUILT) })
    const secret = join(root, 'secret.txt')
    writeFileSync(secret, 'SECRET')
    const r = await talk(env, [secret])
    expect(r.init.instructions).toContain(`only send files from inside ${botDir}`)
    expect(r.tools.tools[0].inputSchema.properties.files.description).toContain(`inside ${botDir}`)
    expect(r.reply.isError).toBe(true)
    expect(existsSync(thread())).toBe(false)
    expect(existsSync(out) ? readdirSync(out) : []).toEqual([])
  }, 15000)

  test('unrestricted: no limit mentioned, the file goes', async () => {
    const env = envFor({ BOT_ENV: declare('app-1', OPEN), BOT_RESTRICTED: '0' })
    const f = join(root, 'pic.png')
    writeFileSync(f, 'PNG')
    const r = await talk(env, [f])
    expect(r.init.instructions).not.toContain('only send files')
    expect(r.reply.isError).toBeUndefined()
    expect(readFileSync(thread(), 'utf8')).toContain('[attached image: ')
  }, 15000)
})
