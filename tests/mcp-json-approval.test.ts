// Claude Code's startup question about a project's .mcp.json servers, and how a bot's own
// channel servers are kept approved (src/lib/channels/mcp-json-approval.ts).

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { approveInSettings, ensureOwnServersApproved, ownServerNames, rejectedIn } from '../src/lib/channels/mcp-json-approval.ts'
import { analyzePrompt, looksBlockedOnPrompt } from '../src/lib/bot/prompt-detect.ts'
import { decideClear } from '../src/commands/idle-clear.ts'
import { classify } from '../src/lib/bot/bot-readiness.ts'
import { autoAcceptStartupPrompts, type StartupPane } from '../src/commands/startup-prompts.ts'
import { mkdtempSync } from './tmp'

const ours = (name: string) => ({ command: '/opt/seeyourai/bin/seeyourai', args: ['internal', 'channel', name] })
const MCP = JSON.stringify({ mcpServers: { mail: ours('mail'), web: ours('web'), telegram: ours('telegram'), other: { command: 'other-server' } } })
const CMD = 'claude --permission-mode auto --dangerously-load-development-channels server:mail server:web'

// As Claude Code 2.1.339 draws it (tmux capture-pane), names invented.
const MCP_DIALOG = `
────────────────────────────────────────────────────────────────────────────────
  3 new MCP servers found in this project

  Select any you wish to enable.

  MCP servers may execute code or access system resources. All tool calls require approval. Learn more in the MCP documentation.

  ❯ [✔] mail
    [✔] web
    [✔] telegram

       Enable selected

  Space to select · Esc to reject all
`

// The one-server form of the same question (2.1.339): its default row keeps the server OFF.
const MCP_DIALOG_ONE = `
────────────────────────────────────────────────────────────────────────────────
  New MCP server found in this project: web
  MCP servers may execute code or access system resources. All tool calls
  require approval. Learn more in the MCP documentation.
    Use this MCP server
    Use this and all future MCP servers in this project
  ❯ Continue without using this MCP server
  Enter to confirm · Esc to reject
`

describe('ownServerNames', () => {
  test('the server: channels BOT_CMD loads, whose .mcp.json entry is ours', () => {
    expect(ownServerNames(CMD, MCP)).toEqual(['mail', 'web'])
    expect(ownServerNames('claude --channels server:mail,server:telegram', MCP)).toEqual(['mail', 'telegram'])
  })
  test('never a server that is not ours, even under a channel name', () => {
    const hand = JSON.stringify({ mcpServers: { mail: { command: 'some-other-mail' }, web: ours('web') } })
    expect(ownServerNames(CMD, hand)).toEqual(['web'])
  })
  test('nothing for a plugin channel, a missing or broken .mcp.json, or --strict-mcp-config', () => {
    expect(ownServerNames('claude --channels plugin:telegram@claude-plugins-official', MCP)).toEqual([])
    expect(ownServerNames(CMD, null)).toEqual([])
    expect(ownServerNames(CMD, '{ nope')).toEqual([])
    expect(ownServerNames(`${CMD} --strict-mcp-config --mcp-config .mcp.json`, MCP)).toEqual([])
  })
})

describe('approveInSettings', () => {
  test('the live case: mail was rejected; it comes off the list, everything else stays', () => {
    const live = JSON.stringify({ enabledMcpjsonServers: ['web', 'telegram', 'mail'], disabledMcpjsonServers: ['mail', 'someone-elses'], hooks: { x: 1 } })
    const edit = approveInSettings(live, ['mail', 'web'], { enable: false })!
    expect(edit.changed).toBe(true)
    expect(edit.unrejected).toEqual(['mail'])
    expect(edit.enabled).toEqual([])
    expect(JSON.parse(edit.json)).toEqual({ enabledMcpjsonServers: ['web', 'telegram', 'mail'], disabledMcpjsonServers: ['someone-elses'], hooks: { x: 1 } })
  })
  test('approves by adding, keeping other names; never enableAllProjectMcpServers', () => {
    const edit = approveInSettings(JSON.stringify({ enabledMcpjsonServers: ['other'] }), ['mail', 'web'], { enable: true })!
    expect(edit.enabled).toEqual(['mail', 'web'])
    const doc = JSON.parse(edit.json)
    expect(doc.enabledMcpjsonServers).toEqual(['other', 'mail', 'web'])
    expect('enableAllProjectMcpServers' in doc).toBe(false)
  })
  test('a missing file becomes a new one; an already-right one is not rewritten', () => {
    expect(JSON.parse(approveInSettings(null, ['mail'], { enable: true })!.json)).toEqual({ enabledMcpjsonServers: ['mail'] })
    const right = JSON.stringify({ enabledMcpjsonServers: ['mail'], disabledMcpjsonServers: [] })
    expect(approveInSettings(right, ['mail'], { enable: true })).toEqual({ json: right, changed: false, enabled: [], unrejected: [] })
  })
  test('a file that is not a JSON object is left alone', () => {
    expect(approveInSettings('{ broken', ['mail'], { enable: true })).toBeNull()
    expect(approveInSettings('[1]', ['mail'], { enable: true })).toBeNull()
  })
  test('rejectedIn reads one list', () => {
    expect(rejectedIn(JSON.stringify({ disabledMcpjsonServers: ['web', 'x'] }), ['mail', 'web'])).toEqual(['web'])
    expect(rejectedIn(null, ['mail'])).toEqual([])
  })
})

describe('ensureOwnServersApproved', () => {
  function repo() {
    const root = mkdtempSync(join(tmpdir(), 'mcp-approval-'))
    const botDir = join(root, 'helperbot')
    mkdirSync(join(root, '.claude'), { recursive: true })
    mkdirSync(botDir, { recursive: true })
    writeFileSync(join(botDir, '.mcp.json'), MCP)
    return { root, botDir, user: join(root, 'user-settings.json') }
  }
  const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

  test('a rejection in the git root is undone and logged; the bot folder approves its own', async () => {
    const { root, botDir, user } = repo()
    writeFileSync(join(root, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['web', 'telegram', 'mail'], disabledMcpjsonServers: ['mail'], keep: true }))
    const lines: string[] = []
    const r = await ensureOwnServersApproved(botDir, CMD, { gitRoot: root, userSettings: user }, async l => void lines.push(l))

    expect(r.names).toEqual(['mail', 'web'])
    expect(read(join(root, '.claude', 'settings.local.json'))).toEqual({ enabledMcpjsonServers: ['web', 'telegram', 'mail'], disabledMcpjsonServers: [], keep: true })
    expect(read(join(botDir, '.claude', 'settings.local.json'))).toEqual({ enabledMcpjsonServers: ['mail', 'web'] })
    expect(lines.some(l => l.includes('mail had been switched off by Claude Code\'s startup question') && l.includes('Turned back on'))).toBe(true)

    // Idempotent: a second launch changes nothing.
    const again = await ensureOwnServersApproved(botDir, CMD, { gitRoot: root, userSettings: user })
    expect(again.wrote).toEqual([])
  })

  test('the git root file is never created, and gets no approvals of its own', async () => {
    const { root, botDir, user } = repo()
    await ensureOwnServersApproved(botDir, CMD, { gitRoot: root, userSettings: user })
    expect(existsSync(join(root, '.claude', 'settings.local.json'))).toBe(false)
  })

  test('a bot that is its own repository: one file', async () => {
    const { botDir, user } = repo()
    writeFileSync(join(botDir, '.mcp.json'), MCP)
    mkdirSync(join(botDir, '.claude'))
    writeFileSync(join(botDir, '.claude', 'settings.local.json'), JSON.stringify({ disabledMcpjsonServers: ['web'] }))
    const r = await ensureOwnServersApproved(botDir, CMD, { gitRoot: botDir, userSettings: user })
    expect(r.wrote.length).toBe(1)
    expect(read(join(botDir, '.claude', 'settings.local.json'))).toEqual({ disabledMcpjsonServers: [], enabledMcpjsonServers: ['mail', 'web'] })
  })

  test('a rejection in a file it does not edit is reported, not changed', async () => {
    const { root, botDir, user } = repo()
    const shared = JSON.stringify({ disabledMcpjsonServers: ['mail'] })
    writeFileSync(join(root, '.claude', 'settings.json'), shared)
    writeFileSync(user, JSON.stringify({ disabledMcpjsonServers: ['web'] }))
    const lines: string[] = []
    const r = await ensureOwnServersApproved(botDir, CMD, { gitRoot: root, userSettings: user }, async l => void lines.push(l))
    expect(r.rejectedElsewhere).toEqual([{ path: join(root, '.claude', 'settings.json'), names: ['mail'] }, { path: user, names: ['web'] }])
    expect(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).toBe(shared)
    expect(lines.filter(l => l.includes('does not edit that file')).length).toBe(2)
  })

  test('an unreadable settings file is left as it is, and does not stop the launch', async () => {
    const { botDir, user } = repo()
    mkdirSync(join(botDir, '.claude'))
    writeFileSync(join(botDir, '.claude', 'settings.local.json'), '{ broken')
    const lines: string[] = []
    await ensureOwnServersApproved(botDir, CMD, { gitRoot: null, userSettings: user }, async l => void lines.push(l))
    expect(readFileSync(join(botDir, '.claude', 'settings.local.json'), 'utf8')).toBe('{ broken')
    expect(lines.some(l => l.includes('is not valid JSON'))).toBe(true)
  })
})

describe('the .mcp.json question is seen as a question', () => {
  test('blocked, of its own kind, in both forms', () => {
    for (const pane of [MCP_DIALOG, MCP_DIALOG_ONE]) {
      expect(looksBlockedOnPrompt(pane)).toBe(true)
      expect(analyzePrompt(pane)).toMatchObject({ blocked: true, kind: 'mcp-approval' })
    }
  })
  test('idle-clear never types into it (an Enter would answer for the whole repository)', () => {
    expect(decideClear({ pane: MCP_DIALOG, idleMs: 10 * 3_600_000, thresholdMs: 60_000 })).toEqual({ clear: false, reason: 'blocked' })
  })
  test('readiness calls the bot stuck on it', () => {
    expect(classify({ bot: 'helperbot', sessionUp: true, ageSec: 300, pane: MCP_DIALOG, channels: [], log: '[x] launching: claude' })).toMatchObject({ state: 'stuck', stuck: 'mcp-approval' })
  })
  test('the startup poller presses nothing on it, and tells the owner once', async () => {
    const keys: string[] = []
    const told: string[] = []
    const io: StartupPane = { capture: async () => MCP_DIALOG, sendKey: async k => void keys.push(k), alive: () => true, sleep: async () => {} }
    await autoAcceptStartupPrompts({ botDir: '/srv/helperbot', botCmd: CMD, tmuxSession: 'helperbot' }, async () => {}, io, { polls: 3, onUnanswered: async p => void told.push(p.kind) })
    expect(keys).toEqual([])
    expect(told).toEqual(['mcp-approval'])
  })
  test('nothing told when the session is ready', async () => {
    const told: string[] = []
    const io: StartupPane = { capture: async () => '❯ \n', sendKey: async () => {}, alive: () => true, sleep: async () => {} }
    await autoAcceptStartupPrompts({ botDir: '/srv/helperbot', botCmd: 'claude', tmuxSession: 'helperbot' }, async () => {}, io, { polls: 2, onUnanswered: async p => void told.push(p.kind) })
    expect(told).toEqual([])
  })
})
