// Claude Code 2.1.346 never starts the Telegram plugin named in --dangerously-load-development-channels.
// New agents get server:telegram; an old BOT_CMD is untouched; status explains the silent case.
import { describe, expect, test } from 'bun:test'
import { channelArgs, setTelegramChannel, TELEGRAM_CHANNEL as PLUGIN } from '../src/lib/bot/channel-flags.ts'
import { declaredChannels, explainPluginDevFlag, resolveChannelStates, PLUGIN_DEV_FLAG_BROKEN_FROM } from '../src/lib/channels/channel-status.ts'

const SAYS = (v: string) =>
  `Claude Code ${v} doesn't start the Telegram plugin from --dangerously-load-development-channels. ` +
  'Switch this agent to the built-in server:telegram (same token and access list): docs/TELEGRAM.md#switching-an-agent-to-servertelegram'

const states = (cmd: string, v: string | undefined) =>
  explainPluginDevFlag(resolveChannelStates(new Set([1]), declaredChannels(cmd), [{ pid: 1, ppid: 0, command: 'claude' }]), cmd, v)
const telegram = (cmd: string, v?: string) => states(cmd, v).find(c => c.name === 'telegram')!

const DEV_PLUGIN = `claude ${channelArgs([PLUGIN, 'server:mail', 'server:web']).join(' ')}`

describe('new agents', () => {
  test('mail + Telegram gives server:telegram, not the plugin', () => {
    const cmd = setTelegramChannel('claude --dangerously-load-development-channels server:mail', true)
    expect(cmd).toBe('claude --dangerously-load-development-channels server:mail server:telegram')
    expect(cmd).not.toContain('plugin:')
  })
  test('an existing BOT_CMD with the plugin is left as it is', () => {
    expect(setTelegramChannel(DEV_PLUGIN, true)).toBe(DEV_PLUGIN)
  })
})

describe('status explanation', () => {
  test('threshold is one constant', () => expect(PLUGIN_DEV_FLAG_BROKEN_FROM).toBe('2.1.346'))
  test('plugin in the dev flag, no process, 2.1.346: says why', () => {
    const c = telegram(DEV_PLUGIN, '2.1.346')
    expect(c.health).toBe('not-connected')
    expect(c.detail).toBe(SAYS('2.1.346'))
  })
  test('newer versions compare numerically (2.1.1000 > 2.1.346)', () => {
    expect(telegram(DEV_PLUGIN, '2.1.1000').detail).toBe(SAYS('2.1.1000'))
  })
  test('2.1.345: the usual detail', () => {
    expect(telegram(DEV_PLUGIN, '2.1.345').detail).toContain('declared in BOT_CMD but no process')
  })
  test('unknown version: the usual detail', () => {
    expect(telegram(DEV_PLUGIN, undefined).detail).toContain('declared in BOT_CMD but no process')
  })
  test('plugin in --channels alone: no special message', () => {
    expect(telegram(`claude --channels ${PLUGIN}`, '2.1.346').detail).toContain('declared in BOT_CMD but no process')
  })
  test('server:telegram: no special message', () => {
    expect(telegram('claude --dangerously-load-development-channels server:mail server:telegram', '2.1.346').detail).toContain('declared in BOT_CMD but no process')
  })
})
