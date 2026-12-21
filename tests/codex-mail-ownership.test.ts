// A Codex agent's mail server does not run under its pane. The Codex TUI talks to a shared
// app-server daemon (reparented to launchd, long-lived), and the daemon starts the MCP servers:
//
//     launchd -> codex app-server daemon -> seeyourai internal channel mail   (BOT_NAME=helperbot)
//     tmux pane -> watchdog -> codex TUI                                      (no children)
//
// Its server runs in hook delivery: each record is written to the agent's inbox folder before it
// is claimed (inbox -> seen), and the agent's Stop hook hands it over. So it is the agent's when
// its environment binds it to that inbox, wherever it runs. These tests pin down:
//   1. the ownership check calls such a server `owned`, not HIJACKED;
//   2. one bound to anything else is still `foreign`, and an unreadable one `undetermined`;
//   3. a launch stops this agent's servers left bound to something else, and nothing more;
//   4. a mail server a Codex client started without hook delivery claims nothing.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkOwnership } from '../src/mail/ownership.ts'
import { envBindsHook, hookInboxOf } from '../src/lib/core/hook-inbox.ts'
import { isChannelServerCommand, isStaleServerEnv, stopStaleChannelServers, type AgentBinding } from '../src/channels/stale-servers.ts'
import { envHas, type ProcRow } from '../src/lib/core/proc.ts'
import { clientDropsChannels } from '../channels/agent-inbox.ts'
import { buildMail } from '../channels/mail/mail.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

const HOME = '/home/demo/.seeyourai'
const INBOX = `${HOME}/agents/helperbot/.watchdog/agent-inbox`
const MAIL = `${HOME}/mail`

/** As `ps eww` prints it: the command, then every entry, on one line. */
const psEnv = (cmd: string, env: Record<string, string>) => [cmd, ...Object.entries(env).map(([k, v]) => `${k}=${v}`)].join(' ')
const boundEnv = (over: Record<string, string> = {}) =>
  psEnv('/opt/seeyourai/bin/seeyourai internal channel mail', {
    BOT_AGENT_INBOX: INBOX, BOT_CHANNEL_DELIVERY: 'hook', BOT_DIR: `${HOME}/agents/helperbot`, BOT_MAIL_DIR: MAIL, BOT_NAME: 'helperbot', SEEYOURAI_HOME: HOME, ...over,
  })

describe('envHas: one whole entry', () => {
  test('matches an entry in a ps line and in /proc environ', () => {
    expect(envHas(boundEnv(), 'BOT_NAME', 'helperbot')).toBe(true)
    expect(envHas('A=1\0BOT_NAME=helperbot\0B=2', 'BOT_NAME', 'helperbot')).toBe(true)
  })
  test('a longer value, or a key that ends the same, does not match', () => {
    expect(envHas(boundEnv({ BOT_NAME: 'helperbot2' }), 'BOT_NAME', 'helperbot')).toBe(false)
    expect(envHas('X_BOT_NAME=helperbot', 'BOT_NAME', 'helperbot')).toBe(false)
  })
  test('a value with spaces matches as a whole', () => {
    expect(envHas(psEnv('cmd', { BOT_AGENT_INBOX: '/demo dir/agent-inbox', Z: '1' }), 'BOT_AGENT_INBOX', '/demo dir/agent-inbox')).toBe(true)
  })
  test('regex characters in a value are literal', () => {
    expect(envHas('P=/a.b', 'P', '/a.b')).toBe(true)
    expect(envHas('P=/axb', 'P', '/a.b')).toBe(false)
  })
})

describe('hook binding', () => {
  test('hookInboxOf reads a launch environment', () => {
    expect(hookInboxOf({ BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: INBOX })).toBe(INBOX)
    expect(hookInboxOf({ BOT_AGENT_INBOX: INBOX })).toBeNull()
    expect(hookInboxOf({ BOT_CHANNEL_DELIVERY: 'inject' })).toBeNull()
  })
  test('needs the bot, hook delivery and the inbox', () => {
    expect(envBindsHook(boundEnv(), 'helperbot', INBOX)).toBe(true)
    expect(envBindsHook(boundEnv(), 'otherbot', INBOX)).toBe(false)
    expect(envBindsHook(boundEnv({ BOT_CHANNEL_DELIVERY: 'inject' }), 'helperbot', INBOX)).toBe(false)
    expect(envBindsHook(boundEnv({ BOT_AGENT_INBOX: '/elsewhere/agent-inbox' }), 'helperbot', INBOX)).toBe(false)
  })
})

describe('checkOwnership for a Codex agent', () => {
  // pane 100 -> watchdog 200 -> codex TUI 300; daemon 50 -> launchd; mail server 60 -> daemon.
  const PARENTS = new Map<number, number>([[100, 1], [200, 100], [300, 200], [50, 1], [60, 50]])
  let mailDir: string
  beforeEach(() => {
    mailDir = mkdtempSync(join(tmpdir(), 'syai-codex-own-'))
    mkdirSync(join(mailDir, 'helperbot'), { recursive: true })
    writeFileSync(join(mailDir, 'helperbot', 'presence.json'), JSON.stringify({ ts: new Date().toISOString(), pid: 60, host: 'demo-host' }))
  })
  afterEach(() => rmSync(mailDir, { recursive: true, force: true }))
  const check = (readEnv: (pid: number) => Promise<string | null>, hookInbox: string | null = INBOX) =>
    checkOwnership(mailDir, 'helperbot', [100], { parents: PARENTS, hookInbox, readEnv })

  test("the daemon's server, bound to this agent's inbox, is owned: no HIJACKED", async () => {
    const asked: number[] = []
    const r = await check(async pid => (asked.push(pid), boundEnv()))
    expect(r.verdict).toBe('owned')
    expect(r.detail).not.toContain('HIJACKED')
    expect(asked).toEqual([60])
  })

  test('one bound to another inbox is foreign, and says why', async () => {
    const r = await check(async () => boundEnv({ BOT_AGENT_INBOX: '/elsewhere/agent-inbox' }))
    expect(r.verdict).toBe('foreign')
    expect(r.detail).toContain(INBOX)
  })

  test('one without hook delivery (it would push to a client that drops it) is foreign', async () => {
    expect((await check(async () => boundEnv({ BOT_CHANNEL_DELIVERY: '' }))).verdict).toBe('foreign')
  })

  test("another agent's server is foreign", async () => {
    expect((await check(async () => boundEnv({ BOT_NAME: 'otherbot' }))).verdict).toBe('foreign')
  })

  test('an environment that cannot be read is undetermined, never an accusation', async () => {
    expect((await check(async () => null)).verdict).toBe('undetermined')
  })

  test('a Claude Code agent (no hook inbox) keeps the session rule: outside the pane is foreign', async () => {
    let read = false
    const r = await check(async () => ((read = true), boundEnv()), null)
    expect(r.verdict).toBe('foreign')
    expect(read).toBe(false)
  })

  test('a server under the pane needs no environment read', async () => {
    writeFileSync(join(mailDir, 'helperbot', 'presence.json'), JSON.stringify({ ts: new Date().toISOString(), pid: 300 }))
    let read = false
    expect((await check(async () => ((read = true), null))).verdict).toBe('owned')
    expect(read).toBe(false)
  })
})

describe('stale channel servers at a Codex launch', () => {
  const binding: AgentBinding = { bot: 'helperbot', seeyouraiHome: HOME, botMailDir: MAIL, hookInbox: INBOX }
  const row = (pid: number, ppid: number, command: string, stat = 'S'): ProcRow => ({ pid, ppid, pgid: pid, stat, start: 0, command })
  const MAIL_CMD = '/opt/seeyourai/bin/seeyourai internal channel mail'

  test('which commands are channel servers', () => {
    expect(isChannelServerCommand(MAIL_CMD)).toBe(true)
    expect(isChannelServerCommand('/opt/seeyourai/bin/seeyourai internal channel web')).toBe(true)
    expect(isChannelServerCommand('bun --smol /src/seeyourai/channels/mail/server.ts')).toBe(true)
    expect(isChannelServerCommand('/opt/seeyourai/bin/seeyourai internal channel telegram')).toBe(false)
    expect(isChannelServerCommand('/opt/seeyourai/bin/seeyourai internal channel mailer')).toBe(false)
    expect(isChannelServerCommand('vim channels/mail/server.ts.bak')).toBe(false)
  })

  test('only an environment naming this agent on this seeyourai, bound elsewhere, is stale', () => {
    expect(isStaleServerEnv(boundEnv(), binding)).toBe(false)
    expect(isStaleServerEnv(boundEnv({ BOT_AGENT_INBOX: '/old/agent-inbox' }), binding)).toBe(true)
    expect(isStaleServerEnv(boundEnv({ BOT_CHANNEL_DELIVERY: '' }), binding)).toBe(true)
    expect(isStaleServerEnv(boundEnv({ BOT_NAME: 'otherbot', BOT_AGENT_INBOX: '/old' }), binding)).toBe(false)
    expect(isStaleServerEnv(boundEnv({ SEEYOURAI_HOME: '/other/home', BOT_MAIL_DIR: '/other/mail', BOT_AGENT_INBOX: '/old' }), binding)).toBe(false)
    expect(isStaleServerEnv(null, binding)).toBe(false)
  })

  test('stops exactly the stale ones', async () => {
    const SELF = 500
    const rows = [
      row(50, 1, '/demo/codex app-server --listen'),
      row(61, 50, MAIL_CMD), // bound to this inbox: kept
      row(62, 50, MAIL_CMD), // an older inbox: stopped
      row(63, 50, '/opt/seeyourai/bin/seeyourai internal channel web'), // no hook delivery: stopped
      row(64, 50, MAIL_CMD), // another agent: kept
      row(65, 50, MAIL_CMD), // environment unreadable: kept
      row(66, 50, '/demo/node_repl'), // not a channel server, though its env names the bot: kept
      row(67, 50, MAIL_CMD, 'Z'), // a zombie: kept
      row(SELF, 1, 'seeyourai internal watchdog'),
      row(501, SELF, MAIL_CMD), // started by this process: kept
    ]
    const envs: Record<number, string | null> = {
      61: boundEnv(), 62: boundEnv({ BOT_AGENT_INBOX: '/old/agent-inbox' }), 63: boundEnv({ BOT_CHANNEL_DELIVERY: '' }),
      64: boundEnv({ BOT_NAME: 'otherbot', BOT_AGENT_INBOX: '/x' }), 65: null, 66: boundEnv({ BOT_CHANNEL_DELIVERY: '' }),
      67: boundEnv({ BOT_CHANNEL_DELIVERY: '' }), 501: boundEnv({ BOT_CHANNEL_DELIVERY: '' }),
    }
    const killed: number[] = []
    const said: string[] = []
    const stopped = await stopStaleChannelServers(binding, l => void said.push(l), {
      rows: async () => rows, readEnv: async pid => envs[pid] ?? null, kill: pid => void killed.push(pid), selfPid: SELF,
    })
    expect(stopped).toEqual([62, 63])
    expect(killed).toEqual([62, 63])
    expect(said).toHaveLength(2)
    expect(said[0]).toContain('pid 62')
  })

  test('never throws, whatever the process table does', async () => {
    const r = await stopStaleChannelServers(binding, () => {}, { rows: async () => { throw new Error('no ps') } })
    expect(r).toEqual([])
  })
})

describe('a mail server whose client drops channel notifications', () => {
  test('Codex is recognised by name; an unknown client is not', () => {
    expect(clientDropsChannels('codex-mcp-client')).toBe(true)
    expect(clientDropsChannels('claude-code')).toBe(false)
    expect(clientDropsChannels(undefined)).toBe(false)
  })

  let home: string
  let server: ChannelServer | undefined
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-codex-client-'))
  })
  afterEach(async () => {
    await server?.stop()
    server = undefined
    rmSync(home, { recursive: true, force: true })
  })

  test('without hook delivery it claims nothing: the mail stays in the inbox for a pull', async () => {
    const mailRoot = join(home, 'mail')
    const inbox = join(mailRoot, 'helperbot', 'inbox')
    mkdirSync(inbox, { recursive: true })
    const rec = buildMail({ from: 'fixture-peer', to: 'helperbot', subject: 'TEST-FIXTURE', body: 'TEST-FIXTURE-DO-NOT-ACT', conversationId: 'conv-codex' })
    writeFileSync(join(inbox, `1-${rec.id}.json`), JSON.stringify(rec))

    server = startChannelServer('channels/mail/server.ts', {
      PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, BOT_NAME: 'helperbot', BOT_MAIL_DIR: mailRoot, CHANNEL_SWEEP_MS: '5',
      BOT_CHANNEL_DELIVERY: '', BOT_AGENT_INBOX: '',
    })
    const s = server
    await s.logged('mail: up as')
    await s.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '0' } })
    s.initialized()
    await s.logged('drops channel notifications')
    // Several 5ms sweeps have run by the time it has answered twice more.
    await s.settled()
    await s.settled()
    expect(s.delivered()).toEqual([])
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(1)

    // The session can still ask for it.
    const pulled = await s.call('tools/call', { name: 'incoming_mail', arguments: {} })
    expect(JSON.stringify(pulled)).toContain('TEST-FIXTURE')
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(0)
  })
})
