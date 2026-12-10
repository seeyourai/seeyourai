import { describe, expect, test } from 'bun:test'
import { buildBotCmd, KNOWN_CHANNELS, parseBotCmd } from '../src/ui/botcmd.ts'
import { declaredPluginChannels } from '../src/lib/channels/channel-health.ts'

const TELEGRAM = 'plugin:telegram@claude-plugins-official'
const CHANNELS = [TELEGRAM, 'server:mail', 'server:web']

// The dashboard's BOT_CMD editor regenerates the whole command on every save,
// so whatever it emits IS the bot's launch line. Emitting the wrong shape here
// silently un-reaches a bot — and then channel-health restart-loops it for the
// channel it was told to load but never got.
describe('buildBotCmd channel flags', () => {
  test('the Telegram checkbox defaults to the built-in server and reads existing plugin specs', () => {
    const spec = KNOWN_CHANNELS.find(c => c.label === 'Telegram')!.spec
    expect(buildBotCmd('claude', '', new Set(), [spec], []))
      .toBe('claude --dangerously-load-development-channels server:telegram')
    const p = parseBotCmd(`claude --channels='${TELEGRAM}'`)
    expect(p.channels).toEqual([TELEGRAM])
    expect(buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest)).toBe(`claude --channels ${TELEGRAM}`)
  })

  test('a mix of plugin: and server: goes in ONE flag, never two', () => {
    const cmd = buildBotCmd('claude', '', new Set(), CHANNELS, [])
    expect(cmd).toContain(`--dangerously-load-development-channels ${TELEGRAM} server:mail server:web`)
    // The killer: both flags present means Claude Code drops the --channels side.
    expect(cmd).not.toContain('--channels')
  })

  test('plugin-only channels still use the approved --channels flag', () => {
    const cmd = buildBotCmd('claude', '', new Set(), [TELEGRAM], [])
    expect(cmd).toContain(`--channels ${TELEGRAM}`)
    expect(cmd).not.toContain('--dangerously-load-development-channels')
  })

  test('server-only channels are unchanged', () => {
    const cmd = buildBotCmd('claude', '', new Set(), ['server:mail'], [])
    expect(cmd).toContain('--dangerously-load-development-channels server:mail')
    expect(cmd).not.toContain('--channels')
  })

  test('REGRESSION: re-saving the broken two-flag form repairs it', () => {
    // The two-flag form an older editor emitted.
    const broken = `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web --dangerously-skip-permissions`
    const p = parseBotCmd(broken)
    expect(p.channels).toEqual(CHANNELS) // parsing already merges both flags
    const rebuilt = buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest)
    expect(rebuilt).toContain(`--dangerously-load-development-channels ${TELEGRAM} server:mail server:web`)
    expect(rebuilt).not.toContain('--channels')
  })

  test('repeated saves reach a fixpoint instead of drifting', () => {
    // Every dashboard save is a parse→build cycle, so the output must settle.
    // (The first pass legitimately normalizes: known bool flags move out of
    // `rest` into canonical flag order.)
    const rebuild = (cmd: string) => {
      const p = parseBotCmd(cmd)
      return buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest)
    }
    const first = rebuild(
      buildBotCmd('claude', 'claude-opus-4-8', new Set(), CHANNELS, ['--remote-control']),
    )
    expect(rebuild(first)).toBe(first)
    expect(rebuild(rebuild(first))).toBe(first)
    // …and the channels survive every cycle.
    expect(parseBotCmd(first).channels).toEqual(CHANNELS)
    expect(parseBotCmd(first).model).toBe('claude-opus-4-8')
  })

  // Effort is the per-bot reasoning dial. It has to survive the editor the same
  // way --model does; if a save silently dropped it, a bot pinned to `low` would
  // drift back to the session default and nothing would report the change.
  test('--effort round-trips through parse → build', () => {
    const p = parseBotCmd('claude --model claude-opus-5 --effort low --dangerously-skip-permissions')
    expect(p.effort).toBe('low')
    expect(p.rest).toEqual([]) // first-class, not dumped in the advanced field
    expect(buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest, p.effort)).toContain('--effort low')
  })

  test('the --effort=high spelling parses too, and normalizes to the spaced form', () => {
    const p = parseBotCmd('claude --effort=high')
    expect(p.effort).toBe('high')
    expect(buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest, p.effort)).toBe('claude --effort high')
  })

  test('effort survives repeated saves', () => {
    const rebuild = (cmd: string) => {
      const p = parseBotCmd(cmd)
      return buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest, p.effort)
    }
    const first = rebuild(buildBotCmd('claude', 'claude-opus-5', new Set(), CHANNELS, [], 'medium'))
    expect(rebuild(first)).toBe(first)
    expect(parseBotCmd(first).effort).toBe('medium')
    expect(parseBotCmd(first).channels).toEqual(CHANNELS)
  })

  test('no effort selected emits no flag at all — the session default is a real choice', () => {
    expect(buildBotCmd('claude', '', new Set(), [], [])).not.toContain('--effort')
  })

  test('channel-health can still see the plugin channel the editor emits', () => {
    // Cross-module invariant: if these two disagree, the health check either
    // goes blind or cries wolf.
    const cmd = buildBotCmd('claude', '', new Set(), CHANNELS, [])
    expect(declaredPluginChannels(cmd).map(c => c.name)).toEqual(['telegram'])
  })
})
