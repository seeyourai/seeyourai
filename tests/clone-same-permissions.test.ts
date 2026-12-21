import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneNoteWithFiles } from '../src/instances/clone-files.ts'
import { channelsOf } from '../src/channels/command.ts'
import { channelServerNames, cloneMcpConfig, instanceArgs, INSTANCE_TOOLS, keptLaunch, splitTools } from '../src/workers/instance.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const toolServer = { command: 'run', args: ['job-tools'] }
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'clone-perm-')))
const servers = (json: string) => (JSON.parse(json) as { mcpServers: Record<string, unknown> }).mcpServers
const flag = (a: string[], f: string) => a[a.indexOf(f) + 1]!

describe('clone MCP servers', () => {
  test('keeps the original servers from --mcp-config and .mcp.json, drops channels, adds the job server', () => {
    const d = dir()
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { browser: { command: 'b' }, web: { command: 'w' }, mail: { command: 'm' }, notes: { command: 'n' } } }))
    writeFileSync(join(d, 'extra.json'), JSON.stringify({ mcpServers: { charts: { command: 'c' }, chatbridge: { command: 'x' } } }))
    const botCmd = `claude --dangerously-skip-permissions --mcp-config ${join(d, 'extra.json')} --dangerously-load-development-channels server:web server:mail --channels plugin:telegram@demo-market`
    expect(channelServerNames(botCmd)).toEqual(new Set(['web', 'mail']))
    const s = servers(cloneMcpConfig({ botCmd, agentDir: d, toolServer }))
    expect(Object.keys(s).sort()).toEqual(['browser', 'charts', 'chatbridge', 'job', 'notes'])
  })
  test('a strict agent does not gain its folder .mcp.json', () => {
    const d = dir()
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { extra: { command: 'e' } } }))
    writeFileSync(join(d, 'only.json'), JSON.stringify({ mcpServers: { only: { command: 'o' } } }))
    const s = servers(cloneMcpConfig({ botCmd: `claude --strict-mcp-config --mcp-config ${join(d, 'only.json')}`, agentDir: d, toolServer }))
    expect(Object.keys(s).sort()).toEqual(['job', 'only'])
  })
  test('an unreadable --mcp-config refuses; a missing .mcp.json is fine', () => {
    const d = dir()
    expect(() => cloneMcpConfig({ botCmd: `claude --mcp-config ${join(d, 'gone.json')}`, agentDir: d, toolServer })).toThrow('does not start')
    expect(Object.keys(servers(cloneMcpConfig({ agentDir: d, toolServer })))).toEqual(['job'])
  })
  test('instanceArgs stays strict, with the config inline or as the given file', () => {
    const d = dir()
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { browser: { command: 'b' } } }))
    const a = instanceArgs({ bin: 'claude', botCmd: 'claude --dangerously-skip-permissions', agentDir: d, headerFile: '/h', toolServer })
    expect(a).toContain('--strict-mcp-config')
    expect(Object.keys(servers(flag(a, '--mcp-config'))).sort()).toEqual(['browser', 'job'])
    expect(flag(instanceArgs({ bin: 'claude', headerFile: '/h', toolServer, mcpFile: '/run/i-1.mcp.json' }), '--mcp-config')).toBe('/run/i-1.mcp.json')
  })
})

describe('clone allowed tools', () => {
  test('the original allowed tools plus the job tools, minus a channel server tools', () => {
    const botCmd = 'claude --dangerously-load-development-channels server:web --allowedTools mcp__web__reply,mcp__notes__read "Read(/demo/**)" Bash'
    const a = instanceArgs({ bin: 'claude', botCmd, headerFile: '/h', toolServer })
    const allowed = flag(a, '--allowedTools').split(',')
    expect(allowed).toEqual(['mcp__notes__read', 'Read(/demo/**)', 'Bash', ...INSTANCE_TOOLS])
    expect(a.filter(x => x === '--allowedTools').length).toBe(1)
  })
  test('an agent with no allowed tools gets the job tools', () => {
    expect(flag(instanceArgs({ bin: 'claude', botCmd: 'claude', headerFile: '/h', toolServer }), '--allowedTools')).toBe(INSTANCE_TOOLS.join(','))
  })
})

describe('clone file sending', () => {
  const setup = () => { const b = dir(); const outbox = join(b, 'o'); const agent = join(b, 'agent'); const other = join(b, 'other'); const att = join(b, 'att'); for (const x of [outbox, agent, other, att]) mkdirSync(x); return { b, outbox, agent, other, att } }
  const send = (s: ReturnType<typeof setup>, files: string[], policy?: Parameters<typeof cloneNoteWithFiles>[0]['policy']) => cloneNoteWithFiles({ attachmentsDir: s.att, thread: 't', text: 'x', files, roots: [s.outbox], ...(policy ? { policy } : {}), outbox: s.outbox })
  test('an unrestricted original lets the clone send from anywhere, a link out of the outbox still works as the original would', () => {
    const s = setup(); const f = join(s.other, 'a.png'); writeFileSync(f, PNG)
    expect(send(s, [f], { kind: 'any' }).copies.length).toBe(1)
  })
  test('a restricted original: its folder and the outbox, not elsewhere, not dot-names, not links out', () => {
    const s = setup(); const policy = { kind: 'inside' as const, root: s.agent }
    const inA = join(s.agent, 'a.png'); const inO = join(s.outbox, 'o.png'); const out = join(s.other, 'x.png'); const dot = join(s.agent, '.hid.png')
    for (const f of [inA, inO, out, dot]) writeFileSync(f, PNG)
    expect(send(s, [inA, inO], policy).copies.length).toBe(2)
    expect(() => send(s, [out], policy)).toThrow()
    expect(() => send(s, [dot], policy)).toThrow()
    const l = join(s.agent, 'l.png'); symlinkSync(out, l)
    expect(() => send(s, [l], policy)).toThrow()
  })
  test('an original that cannot send files still lets the clone use its outbox', () => {
    const s = setup(); const f = join(s.outbox, 'o.png'); writeFileSync(f, PNG)
    expect(send(s, [f], { kind: 'none', why: 'this agent has no BOT_DIR' }).copies.length).toBe(1)
    const g = join(s.other, 'x.png'); writeFileSync(g, PNG)
    expect(() => send(s, [g], { kind: 'none', why: 'this agent has no BOT_DIR' })).toThrow('BOT_DIR')
  })
})

describe('a clone never loads a channel server (it would read the original\'s mail)', () => {
  const mk = (mcp: Record<string, unknown>) => { const d = dir(); writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: mcp })); return d }
  const mailSpec = { command: 'bun', args: ['/demo/channels/mail/server.ts'] }
  const home = () => dir()
  test('(a) a channel switched off in BOT_CMD is still dropped, by name', () => {
    const d = mk({ mail: { command: 'whatever' }, web: mailSpec, telegram: { command: 't' }, browser: { command: 'b' } })
    const s = servers(cloneMcpConfig({ botCmd: 'claude --dangerously-skip-permissions', agentDir: d, toolServer, claudeHome: home() }))
    expect(Object.keys(s).sort()).toEqual(['browser', 'job'])
  })
  test('(b) the = flag forms name channels', () => {
    expect(channelServerNames('claude --dangerously-load-development-channels=server:mail')).toEqual(new Set(['mail']))
    expect(channelServerNames('claude --dangerously-load-development-channels=server:a server:b')).toEqual(new Set(['a', 'b']))
    expect(channelServerNames('claude --dangerously-load-development-channels server:a --channels=server:c')).toEqual(new Set(['a', 'c']))
    expect(channelServerNames('claude --channels=plugin:telegram@demo-market,server:d')).toEqual(new Set(['d']))
    expect(channelServerNames('claude --channels server:e')).toEqual(new Set(['e']))
    expect(channelsOf('claude --dangerously-load-development-channels="server:mail"')).toEqual(['server:mail'])
    const d = mk({ notes: { command: 'n' }, chatx: { command: 'c' } })
    const s = servers(cloneMcpConfig({ botCmd: 'claude --dangerously-skip-permissions --dangerously-load-development-channels=server:chatx', agentDir: d, toolServer, claudeHome: home() }))
    expect(Object.keys(s).sort()).toEqual(['job', 'notes'])
  })
  test('(c) a renamed key that still runs a channel server is dropped', () => {
    const d = mk({ inbox: mailSpec, hub: { command: '/usr/bin/demo', args: ['internal', 'channel', 'web'] }, relay: { command: 'bun', args: ['channels/telegram/server.ts'] }, mine: { command: 'bun', args: ['/demo/channels-extra/server.ts'] } })
    const s = servers(cloneMcpConfig({ botCmd: 'claude --dangerously-skip-permissions', agentDir: d, toolServer, claudeHome: home() }))
    expect(Object.keys(s).sort()).toEqual(['job', 'mine'])
    const a = instanceArgs({ bin: 'claude', botCmd: 'claude --dangerously-skip-permissions --allowedTools mcp__inbox__incoming_mail mcp__mine__x', agentDir: d, headerFile: '/h', toolServer, claudeHome: home() })
    expect(flag(a, '--allowedTools').split(',')).toEqual(['mcp__mine__x', ...INSTANCE_TOOLS])
  })
})

describe('the original\'s project-server approvals', () => {
  const setup = (settings: Record<string, unknown>, file = 'settings.local.json') => {
    const d = dir(); mkdirSync(join(d, '.claude'))
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { a: { command: 'a' }, b: { command: 'b' }, c: { command: 'c' } } }))
    writeFileSync(join(d, '.claude', file), JSON.stringify(settings))
    return d
  }
  const names = (d: string, botCmd = 'claude') => Object.keys(servers(cloneMcpConfig({ botCmd, agentDir: d, toolServer, claudeHome: dir() }))).sort()
  test('only approved servers load, and a disabled one never does', () => {
    expect(names(setup({ enabledMcpjsonServers: ['a', 'b'], disabledMcpjsonServers: ['b'] }))).toEqual(['a', 'job'])
  })
  test('enableAllProjectMcpServers approves all but the disabled', () => {
    expect(names(setup({ enableAllProjectMcpServers: true, disabledMcpjsonServers: ['c'] }, 'settings.json'))).toEqual(['a', 'b', 'job'])
  })
  test('nothing approved means none of the project servers', () => {
    expect(names(setup({}))).toEqual(['job'])
  })
  test('a launch that skips permissions loads them, minus the disabled', () => {
    expect(names(setup({ disabledMcpjsonServers: ['a'] }), 'claude --dangerously-skip-permissions')).toEqual(['b', 'c', 'job'])
  })
  test('the user settings count too', () => {
    const d = setup({}); const h = dir()
    writeFileSync(join(h, 'settings.json'), JSON.stringify({ enabledMcpjsonServers: ['c'] }))
    expect(Object.keys(servers(cloneMcpConfig({ botCmd: 'claude', agentDir: d, toolServer, claudeHome: h }))).sort()).toEqual(['c', 'job'])
  })
})

describe('allowed tool rules with spaces', () => {
  test('commas split outside parentheses only', () => {
    expect(splitTools('Bash(git status:*),Read Edit,Bash(a, b)')).toEqual(['Bash(git status:*)', 'Read', 'Edit', 'Bash(a, b)'])
    expect(keptLaunch(`claude --allowedTools "Bash(git status:*)" "Bash(git log:*),Read"`).allowedTools).toEqual(['Bash(git status:*)', 'Bash(git log:*)', 'Read'])
  })
})

describe('a restricted agent', () => {
  test('is refused a clone', async () => {
    const { createInstanceService } = await import('../src/instances/instances.ts')
    const svc = createInstanceService({ home: dir(), tmux: { has: async () => false, kill: async () => {}, type: async () => {} } as never, mail: { send: async () => {}, replies: async () => [] }, claudeBin: 'claude', selfRun: ['seeyourai'], log: () => {}, botInfo: async () => ({ dir: dir(), botCmd: 'claude --restricted', restricted: true }), brainHead: async () => 'abc' })
    const r = await svc.start({ agent: 'helperbot', task: 'x' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('restricted agent')
  })
})

describe('a clone\'s files are removed with it', () => {
  test('removeInstanceFiles takes the MCP config and the outbox', async () => {
    const { removeInstanceFiles } = await import('../src/instances/instance-defaults.ts')
    const { existsSync } = await import('node:fs')
    const home = dir(); const idir = join(home, 'instances'); mkdirSync(join(idir, 'i-aaaaaaaa.outbox'), { recursive: true })
    writeFileSync(join(idir, 'i-aaaaaaaa.mcp.json'), '{}'); writeFileSync(join(idir, 'i-aaaaaaaa.outbox', 'a.png'), PNG)
    await removeInstanceFiles(home, 'i-aaaaaaaa', { keepRecord: true })
    expect(existsSync(join(idir, 'i-aaaaaaaa.mcp.json'))).toBe(false)
    expect(existsSync(join(idir, 'i-aaaaaaaa.outbox'))).toBe(false)
  })
})
