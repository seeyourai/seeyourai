// Integration tests for the CLI dispatcher: run src/cli.ts as a real
// subprocess (as a user would) against a throwaway SEEYOURAI_HOME, exercising
// the verbs that don't need tmux/git side effects. The tmux-driving verbs
// (run/launch/restart) are covered by launch-bot-restart.test.ts.

import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { can } from './helpers/capabilities.ts'
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtemp } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')

let home: string
// Point every CLI subprocess at a private tmux server so `list`'s has-session
// probe never sees this machine's real sessions. The socket dir must be SHORT
// (tmux appends `/tmux-<uid>/default`, and a Unix socket path can't exceed
// ~104 bytes) — a short `/tmp` prefix keeps us well under it.
let sockDir: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-cli-'))
  sockDir = await mkdtemp('/tmp/bhc-')
})
afterEach(async () => {
  await killTestServer(sockDir)
  await rm(home, { recursive: true, force: true })
  await rm(sockDir, { recursive: true, force: true })
})

interface Run {
  code: number
  stdout: string
  stderr: string
}

async function cli(args: string[], env: Record<string, string> = {}): Promise<Run> {
  const proc = Bun.spawn(['bun', CLI, ...args], {
    env: { ...process.env, SEEYOURAI_HOME: home, TMUX_TMPDIR: sockDir, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}

describe('seeyourai CLI', () => {
  test('version prints an identifier', async () => {
    const r = await cli(['version'])
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/^seeyourai /)
  })

  test('--help is the short list, and says where the rest is', async () => {
    const r = await cli(['--help'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('seeyourai setup')
    expect(r.stdout).toContain('seeyourai agent new [name]')
    expect(r.stdout).not.toContain('seeyourai agent run <agent>')
    expect(r.stdout).toContain('seeyourai --help all')
    expect(r.stdout.split('\n').length).toBeLessThan(50)
    expect((await cli([])).stdout).toBe(r.stdout)
  })

  test('--help all lists the verbs', async () => {
    const r = await cli(['--help', 'all'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('seeyourai agent run <agent>')
    expect(r.stdout).toContain('seeyourai agent add <name>')
  })

  test('update --version: a release, with or without its v; anything else is refused before anything is done', async () => {
    const bad = await cli(['update', '--check', '--version', 'nonsense'])
    expect(bad.code).toBe(1)
    expect(bad.stderr).toContain('--version takes a release, like v2026.12.1 or 2026.12.1')
    expect(bad.stderr).toContain('nothing was changed')
    const both = await cli(['update', '--check', '--version', '2026.12.1', '--latest'])
    expect(both.code).toBe(1)
    expect(both.stderr).toContain('usage: seeyourai update')
  })

  test('no args prints usage and exits non-zero', async () => {
    const r = await cli([])
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('manage and drive agents')
  })

  test('unknown verb exits non-zero with a message', async () => {
    const r = await cli(['frobnicate'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("unknown command 'frobnicate'")
  })

  test('list is empty on a fresh home', async () => {
    const r = await cli(['list'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('(no agents')
  })

  test('add → list → config → remove lifecycle', async () => {
    const add = await cli(['add', 'demo', '--repo', 'https://example.com/d.git', '--no-alias'])
    expect(add.code).toBe(0)
    expect(add.stdout).toContain('created')

    const list = await cli(['list'])
    expect(list.stdout).toContain('demo')
    expect(list.stdout).toContain('stopped')

    // secret masking on config list
    await cli(['config', 'demo', 'set', 'TELEGRAM_BOT_TOKEN=supersecret'])
    const masked = await cli(['config', 'demo', 'list'])
    expect(masked.stdout).toContain('••••• (use --reveal)')
    expect(masked.stdout).not.toContain('supersecret')
    const revealed = await cli(['config', 'demo', 'list', '--reveal'])
    expect(revealed.stdout).toContain('supersecret')

    const get = await cli(['config', 'demo', 'get', 'BOT_REPO'])
    expect(get.stdout.trim()).toBe('https://example.com/d.git')

    const rm = await cli(['remove', 'demo'])
    expect(rm.stdout).toContain('removed')
    expect((await cli(['list'])).stdout).toContain('(no agents')
  })

  test('add refuses to clobber an existing bot', async () => {
    await cli(['add', 'dup', '--no-alias'])
    const again = await cli(['add', 'dup', '--no-alias'])
    expect(again.code).toBe(1)
    expect(again.stderr).toContain('already exists')
  })

  test('message → mail log round-trip through the file mailbox', async () => {
    await cli(['add', 'demo', '--no-alias'])
    // --from must be a REGISTERED identity; "dashboard" is the reserved operator.
    const sent = await cli(['message', 'demo', 'hello world', '--from', 'dashboard'])
    expect(sent.code).toBe(0)
    expect(sent.stdout).toContain('sent to demo')

    const log = await cli(['mail', 'log', '--bot', 'demo'])
    expect(log.code).toBe(0)
    expect(log.stdout).toContain('dashboard -> demo')
    expect(log.stdout).toContain('hello world')
  })

  test('mail log is graceful when no traffic exists', async () => {
    const r = await cli(['mail', 'log'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('no matching mail messages')
  })

  test('inbox: a peek never mints a mailbox; --register is required', async () => {
    // Peeking an unknown participant must NOT create anything (no phantom mailbox
    // that could shadow a real participant), and must say how to register.
    const peek = await cli(['inbox', 'test-mailbox'])
    expect(peek.code).toBe(1)
    expect(peek.stderr).toContain('no mail participant')
    expect(peek.stderr).toContain('--register')
    expect(existsSync(join(home, 'mail', 'test-mailbox'))).toBe(false)

    // --register is the deliberate act that brings it into existence.
    const reg = await cli(['inbox', 'test-mailbox', '--register'])
    expect(reg.code).toBe(0)
    expect(existsSync(join(home, 'mail', 'test-mailbox', 'inbox'))).toBe(true)
  })

  test('alias writes an executable wrapper on PATH', async () => {
    const bindir = join(home, 'mybin')
    const r = await cli(['alias', 'demo', '--bindir', bindir])
    expect(r.code).toBe(0)
    const link = join(bindir, 'demo')
    expect((await stat(link)).mode & 0o111).not.toBe(0)
    expect(await readFile(link, 'utf8')).toContain("run 'demo'")
  })

  test('run on an unknown bot fails clearly', async () => {
    const r = await cli(['run', 'ghost'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("unknown agent 'ghost'")
  })

  test('run clones/errors when the bot dir is missing and no repo is set', async () => {
    const missing = join(home, 'not-cloned')
    await cli(['add', 'demo', '--dir', missing, '--no-alias'])
    const r = await cli(['run', 'demo'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('agent dir missing and no BOT_REPO')
  })
})

// Noun-first commands. The flat spelling of each is what cron lines, service files and
// schedules run, so both must reach the same command, with the same result.
describe('noun-first commands', () => {
  test('help is grouped by noun, and lists bot commands under the bot noun only', async () => {
    const r = await cli(['--help', 'all'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('Agents: seeyourai agent <verb>')
    for (const line of ['seeyourai agent restart <agent>', 'seeyourai agent list', 'seeyourai agent new [name]', 'seeyourai agent logs <agent>', 'seeyourai agent config <agent>',
      'seeyourai mail doctor', 'seeyourai daemon [status', 'seeyourai auth [status', 'seeyourai app create', 'seeyourai dashboard [--port N]']) {
      expect(r.stdout).toContain(line)
    }
    expect(r.stdout).toContain('seeyourai bot <verb>')
    // The flat aliases work, but help does not list them.
    expect(r.stdout).not.toMatch(/^ {2}seeyourai (restart|logs|list|new|config|attach|peek|status|info) /m)
  })

  test('agent restart <agent> and bot restart <agent> route as restart <agent> does', async () => {
    const noun = await cli(['agent', 'restart', 'ghost'])
    const alias = await cli(['bot', 'restart', 'ghost'])
    const flat = await cli(['restart', 'ghost'])
    expect(noun.stderr).toContain("unknown agent 'ghost'")
    expect(noun).toEqual(flat)
    expect(alias).toEqual(noun)
  })

  test('bot config, on a declared bot, is the config command', async () => {
    await cli(['bot', 'add', 'demo', '--repo', 'https://example.com/d.git', '--no-alias'])
    const noun = await cli(['bot', 'config', 'demo', 'get', 'BOT_REPO'])
    expect(noun.code).toBe(0)
    expect(noun.stdout.trim()).toBe('https://example.com/d.git')
    expect(noun).toEqual(await cli(['config', 'demo', 'get', 'BOT_REPO']))
    expect((await cli(['bot', 'list'])).stdout).toContain('demo')
  })

  test('bot add says the bot it declares has no channels, and how to give it them', async () => {
    const dir = join(home, 'mine')
    await mkdir(dir)
    const r = await cli(['bot', 'add', 'demo', '--dir', dir, '--no-alias'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('demo has no channels')
    expect(r.stdout).toContain('seeyourai mail setup demo')
    expect(r.stdout).toContain(`seeyourai agent new demo --dir ${dir}`)
    expect(existsSync(join(dir, '.mcp.json'))).toBe(false)
    const repo = await cli(['bot', 'add', 'other', '--repo', 'https://example.com/d.git', '--no-alias'])
    expect(repo.stdout).toContain('seeyourai mail setup other  (once it is cloned)')
    expect(repo.stdout).not.toContain('agent new')
  })

  test('bot status counts the web server a bot on a local model loads from .mcp.json', async () => {
    const dir = join(home, 'pip')
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(dir)
    await writeFile(join(home, 'bots', 'pip.env'), `BOT_DIR=${dir}\nBOT_CMD='claude --strict-mcp-config --mcp-config .mcp.json'\nBOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=big\nBOT_PROVIDER_CONTEXT=65536\n`)
    const status = async () => JSON.parse((await cli(['bot', 'status', 'pip', '--json'])).stdout).bots[0].channels.map((c: { name: string }) => c.name)
    expect(await status()).toEqual([])
    await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'bun', args: ['/x/channels/web/server.ts'] } } }))
    expect(await status()).toEqual(['web'])
  })

  test('bot list is list', async () => {
    await cli(['add', 'demo', '--no-alias'])
    const noun = await cli(['bot', 'list'])
    expect(noun.code).toBe(0)
    expect(noun.stdout).toContain('demo')
    expect(noun).toEqual(await cli(['list']))
  })

  test('the old flat commands still work, with no warning', async () => {
    const add = await cli(['add', 'flat', '--no-alias'])
    expect(add.code).toBe(0)
    expect(add.stderr).toBe('')
    const list = await cli(['list'])
    expect(list.code).toBe(0)
    expect(list.stdout).toContain('flat')
    expect(list.stderr).toBe('')
    const restart = await cli(['restart', 'ghost'])
    expect(restart.stderr).toContain("unknown agent 'ghost'")
    expect(restart.stderr).not.toContain('unknown command')
  })

  test('a flat command\'s help is its line under the noun', async () => {
    const flat = await cli(['restart', '--help'])
    expect(flat.code).toBe(0)
    expect(flat.stdout).toContain('seeyourai agent restart <agent>')
    expect(flat.stdout).not.toContain('seeyourai agent list')
    expect(flat).toEqual(await cli(['agent', 'restart', '--help']))
    expect(flat).toEqual(await cli(['bot', 'restart', '--help']))
    expect((await cli(['help', 'restart'])).stdout).toBe(flat.stdout)
  })

  test('agent and bot alone print the agent commands and exit 1; --help exits 0', async () => {
    const bare = await cli(['agent'])
    expect(bare.code).toBe(1)
    expect(bare.stdout).toContain('seeyourai agent restart <agent>')
    expect(bare.stdout).not.toContain('seeyourai mail doctor')
    expect(await cli(['bot'])).toEqual(bare)
    const help = await cli(['agent', '--help'])
    expect(help.code).toBe(0)
    expect(help.stdout).toBe(bare.stdout)
    expect(await cli(['bot', '--help'])).toEqual(help)
  })

  test('an unknown bot verb says which there are', async () => {
    const r = await cli(['bot', 'frobnicate'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("unknown bot command 'frobnicate'")
    expect(r.stderr).toContain('restart')
  })

  test('a bad flag points at the noun form of the help', async () => {
    const r = await cli(['bot', 'restart', 'ghost', '--bogus'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('See:  seeyourai agent restart --help')
  })
})

// With a tmux whose sessions are files and a launchctl that only writes down, so
// nothing real can be found or ended.
describe('stop and remove', () => {
  // So that no command starts a dashboard.
  // Where no port can be opened, the commands are told there is no dashboard instead.
  const healthz = can('listen') ? Bun.serve({ port: 0, hostname: 'localhost', fetch: () => Response.json({ service: 'seeyourai' }) }) : null
  afterAll(() => void healthz?.stop(true))

  async function stubs(killDoes = ':') {
    const bin = join(home, 'stubs')
    await mkdir(bin)
    const up = join(home, 'session')
    const bodies = {
      tmux: `case "$1" in has-session) [ -f ${up} ];; kill-session) rm -f ${up}; ${killDoes};; display-message) exit 1;; esac`,
      launchctl: `echo "$*" >> ${home}/launchctl; case "$1" in print) [ ! -f ${home}/out ];; bootout) touch ${home}/out;; esac`,
    }
    for (const [n, b] of Object.entries(bodies)) {
      await writeFile(join(bin, n), `#!/bin/bash\n${b}\n`)
      await chmod(join(bin, n), 0o755)
    }
    await mkdir(join(home, 'bots'))
    await writeFile(join(home, 'bots', 'demo.env'), `BOT_DIR=${home}\nBOT_CMD=claude\n`)
    await writeFile(up, '')
    return { env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, TMUX: '', SEEYOURAI_PORT: String(healthz?.port ?? 'off') }, up }
  }

  test('stop says when something brings it back', async () => {
    const { env, up } = await stubs(`(sleep 2; touch ${join(home, 'session')}) >/dev/null 2>&1 &`)
    const r = await cli(['stop', 'demo'], env)
    expect(r.stdout).toContain('is running again. If nobody started it')
    expect(r.code).toBe(2)
    expect(existsSync(up)).toBe(true)
  }, 30_000)

  test('and when nothing does', async () => {
    const { env } = await stubs()
    // Watched for 1s, not 12: bot-lifecycle.test.ts times the 12 by a fake clock.
    const r = await cli(['stop', 'demo'], { ...env, SEEYOURAI_STOP_WATCH_MS: '1000' })
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
  }, 30_000)

  test.skipIf(process.platform !== 'darwin')('a plain remove takes what would launch it along', async () => {
    const { env, up } = await stubs()
    const agents = join(home, 'Library', 'LaunchAgents')
    await mkdir(agents, { recursive: true })
    await writeFile(join(agents, 'x.plist'), '<plist><dict><key>Label</key><string>com.example.demo</string><key>ProgramArguments</key><array><string>seeyourai</string><string>launch</string><string>demo</string></array></dict></plist>')
    const r = await cli(['remove', 'demo'], env)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('x.plist.removed')
    expect(r.stdout).toContain('demo is still running')
    expect(await readFile(join(home, 'launchctl'), 'utf8')).toContain('bootout gui/')
    expect(existsSync(join(agents, 'x.plist'))).toBe(false)
    expect(existsSync(join(home, 'bots', 'demo.env'))).toBe(false)
    expect(existsSync(up)).toBe(true)
  })

  test('--help all marks command scopes, .env rewrites, and restart requirements', async () => {
    const r = await cli(['--help', 'all'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain("[this agent's folder]")
    expect(r.stdout).toContain("[this agent's config]")
    expect(r.stdout).toContain('[whole computer]')
    expect(r.stdout).toContain('rewrites <agent>.env outside its folder')
    expect(r.stdout).toContain('needs a restart')
  })

  test('schedules --help includes key schedule reference points', async () => {
    const r = await cli(['schedules', '--help'])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('schedules/<name>.md')
    expect(r.stdout).toContain('cron:')
    expect(r.stdout).toContain('enabled: false')
    expect(r.stdout).toContain('seeyourai tick')
    expect(r.stdout).toContain('SCHEDULE_DELIVERY')
    expect(r.stdout).toContain('rewrites <agent>.env outside its folder')
    expect(r.stdout).toContain('needs a restart')
  })
})
