// Tests for the Fleet control-room aggregator (src/agents/fleet.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherBriefs, gatherFleet } from '../src/agents/fleet.ts'
import { channelsFromCmd, effortOf } from '../src/agent-settings/command.ts'
import { mkdtemp } from './tmp'

describe('channelsFromCmd', () => {
  test('extracts the human channel names from a BOT_CMD', () => {
    const cmd =
      "claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail --chrome --remote-control"
    expect(channelsFromCmd(cmd)).toEqual(['telegram', 'mail', 'chrome', 'remote-control'])
  })
  test('web channel + no chrome', () => {
    expect(channelsFromCmd('claude --remote-control --dangerously-load-development-channels server:web')).toEqual([
      'web',
      'remote-control',
    ])
  })
  test("seeyourai's own Telegram channel is Telegram too", () => {
    expect(channelsFromCmd('claude --dangerously-load-development-channels server:mail server:telegram')).toEqual(['telegram', 'mail'])
  })
  test('plain bot has no channels', () => {
    expect(channelsFromCmd('claude --model claude-haiku-4-5')).toEqual([])
  })
})

describe('effortOf', () => {
  test('reads both --effort spellings', () => {
    expect(effortOf('claude --model claude-opus-5 --effort low')).toBe('low')
    expect(effortOf('claude --effort=XHIGH')).toBe('xhigh') // normalized
  })
  test('unset is null (the fleet shows the inherited default in words, never a guessed level)', () => {
    expect(effortOf('claude --model claude-opus-5')).toBeNull()
  })
})

describe('gatherFleet', () => {
  let home: string

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'syai-fleet-'))
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  test('a provider bot with the web server takes typed web messages; others do not', async () => {
    const make = async (name: string, provider: boolean, web: boolean) => {
      const dir = join(home, 'brains', name)
      await mkdir(dir, { recursive: true })
      await mkdir(join(home, 'bots'), { recursive: true })
      await writeFile(join(dir, 'CLAUDE.md'), `# ${name}\n`)
      if (web) await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'x' } } }))
      const lines = [`BOT_DIR=${dir}`, "BOT_CMD='claude'"]
      if (provider) lines.push('BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny')
      await writeFile(join(home, 'bots', `${name}.env`), lines.join('\n') + '\n')
    }
    await make('local', true, true)
    await make('localnoweb', true, false)
    await make('plain', false, true)
    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false })
    const typed = (n: string) => fleet.bots.find(b => b.bot === n)!.typedWeb
    expect(typed('local')).toBe(true)
    expect(typed('localnoweb')).toBeUndefined()
    expect(typed('plain')).toBeUndefined()
    // What the Talk page warns from: the web server set up or not, whatever BOT_CMD names.
    const web = (n: string) => fleet.bots.find(b => b.bot === n)!.webServer
    expect(web('plain')).toBe(true)
    expect(web('localnoweb')).toBe(false)
    expect(fleet.bots.find(b => b.bot === 'plain')!.delivery).toEqual({ mode: 'channels', text: 'delivery: channels' })
    expect(fleet.bots.find(b => b.bot === 'local')!.delivery).toEqual({ mode: 'typed', text: 'delivery: typed — runs on ollama' })
    // Reached on web through .mcp.json, which BOT_CMD does not name: web is still one of its
    // channels, declared and checked, so the card shows it.
    const local = fleet.bots.find(b => b.bot === 'local')!
    expect(local.channels).toEqual(['web'])
    expect(local.channelStates.map(c => c.name)).toEqual(['web'])
    for (const n of ['localnoweb', 'plain']) {
      const b = fleet.bots.find(x => x.bot === n)!
      expect([n, b.channels, b.channelStates.length]).toEqual([n, [], 0])
    }
  })

  test('a bot that found channels off for its organization: typed, and said why', async () => {
    const dir = join(home, 'brains', 'corp')
    await mkdir(join(dir, '.watchdog'), { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(dir, 'CLAUDE.md'), '# corp\n')
    await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'x' } } }))
    await writeFile(join(home, 'bots', 'corp.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    await writeFile(join(dir, '.watchdog', 'channel-delivery.json'), JSON.stringify({ outcome: 'unavailable', kind: 'policy', reason: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)', server: 'web', at: new Date().toISOString() }))
    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false })
    const corp = fleet.bots.find(b => b.bot === 'corp')!
    expect(corp.delivery).toEqual({ mode: 'typed', text: 'delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)' })
    expect(corp.typedWeb).toBe(true)
    expect(corp.channels).toEqual(['web'])
  })

  needs('tmux').test('reports declared bots with model, channels and running state', async () => {
    // a declared bot whose brain dir looks like a bot (has CLAUDE.md + schedules)
    const botDir = join(home, 'brains', 'alpha')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# alpha\n')
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(
      join(home, 'bots', 'alpha.env'),
      [
        `BOT_DIR=${botDir}`,
        "BOT_CMD='claude --model claude-opus-4-8 --channels plugin:telegram@claude-plugins-official --remote-control'",
      ].join('\n') + '\n',
    )

    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false })
    expect(fleet.totals.bots).toBe(1)
    expect(fleet.totals.running).toBe(0)
    const bot = fleet.bots.find(b => b.bot === 'alpha')!
    expect(bot.model).toBe('claude-opus-4-8')
    expect(bot.channels).toEqual(['telegram', 'remote-control'])
    expect(bot.running).toBe(false)
    expect(bot.uptimeSince).toBeNull() // not running → no uptime
    expect(bot.effort).toBe('session-default') // no --effort in this BOT_CMD
    // Declared vs OBSERVED must never collapse into each other: this bot claims
    // Telegram, but nothing is running, so its channel state cannot say green.
    expect(bot.channels).toContain('telegram')
    expect(bot.channelStates.every(c => c.health !== 'connected')).toBe(true)
    expect(bot.channelStates.find(c => c.name === 'telegram')?.health).toBe('not-connected')
  })

  test('effort reaches the fleet row', async () => {
    const botDir = join(home, 'brains', 'tick')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# tick\n')
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(
      join(home, 'bots', 'tick.env'),
      `BOT_DIR=${botDir}\nBOT_CMD='claude --model claude-haiku-4-5-20251001 --effort low'\n`,
    )
    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false })
    expect(fleet.bots.find(b => b.bot === 'tick')!.effort).toBe('low')
  })

  test('running bots sort before stopped ones', async () => {
    await mkdir(join(home, 'bots'), { recursive: true })
    for (const name of ['up', 'down']) {
      const d = join(home, 'brains', name)
      await mkdir(join(d, 'schedules'), { recursive: true })
      await writeFile(join(d, 'CLAUDE.md'), '# x\n')
      await writeFile(join(home, 'bots', `${name}.env`), `BOT_DIR=${d}\nBOT_CMD='claude'\n`)
    }
    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async s => s === 'up' })
    expect(fleet.bots[0]!.bot).toBe('up')
    expect(fleet.bots[0]!.running).toBe(true)
  })

  test('gatherBriefs is the fleet list without the costly reads: same bots, same brief fields', async () => {
    await mkdir(join(home, 'bots'), { recursive: true })
    for (const [name, cmd] of [['zed', "claude --model claude-opus-4-8 --effort low"], ['amy', 'claude --dangerously-load-development-channels server:web'], ['bob', 'claude']]) {
      const d = join(home, 'brains', name!)
      await mkdir(d, { recursive: true })
      await writeFile(join(d, 'CLAUDE.md'), '# x\n')
      if (name === 'amy') await writeFile(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'x' } } }))
      await writeFile(join(home, 'bots', `${name}.env`), `BOT_DIR=${d}\nBOT_EMOJI=${name === 'zed' ? '🦓' : ''}\nBOT_PICTURE=${name === 'zed' ? 'emoji:🦓:teal' : name === 'bob' ? 'emoji:not-one:teal' : ''}\nBOT_CMD='${cmd}'\n`)
    }
    const opts = { claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false }
    const [briefs, fleet] = await Promise.all([gatherBriefs(opts), gatherFleet(opts)])
    expect(briefs.bots.map(b => b.bot)).toEqual(['amy', 'bob', 'zed']) // by name, running first
    for (const b of briefs.bots) {
      const row = fleet.bots.find(f => f.bot === b.bot)!
      // effortSetting and observedModel come from the daemon's model cache, which fills off the
      // request path: whichever of the two reads peeks after a refresh sees it, so leave them out.
      const { uptimeSince, costToday, costMonth, lastActive, scheduleCount, activeAgents, observedModel, observedModelAt, modelsToday, effortSetting, ...rest } = row
      const { effortSetting: _e, observedModel: _m, observedModelAt: _a, ...brief } = b
      expect(brief).toEqual(rest)
    }
    expect(briefs.bots.find(b => b.bot === 'zed')).toMatchObject({ emoji: '🦓', picture: 'emoji:🦓:teal', model: 'claude-opus-4-8', effort: 'low' })
    // A value that does not check out (a hand-edited .env) is no picture, not a broken one.
    expect(briefs.bots.find(b => b.bot === 'bob')!.picture).toBe('')
    expect(briefs.bots.find(b => b.bot === 'amy')).toMatchObject({ webServer: true, channels: ['web'] })
  })
})
