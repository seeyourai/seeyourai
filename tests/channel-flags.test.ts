// Turning one channel on or off in BOT_CMD (lib/bot/channel-flags.ts), which the dashboard's
// Telegram switch writes: every other word must stay where it was.

import { describe, expect, test } from 'bun:test'
import { channelArgs, channelsOf, hasChannel, setChannel, TELEGRAM_CHANNEL as TG } from '../src/lib/bot/channel-flags.ts'
import { declaredChannels } from '../src/lib/channels/channel-status.ts'
import { buildBotCmd } from '../src/ui/botcmd.ts'

const DEV = '--dangerously-load-development-channels'

describe('setChannel: on', () => {
  test('beside server: channels, into the one development flag, a trailing flag kept where it was', () => {
    const cmd = `claude --dangerously-skip-permissions ${DEV} server:mail server:web --remote-control`
    expect(setChannel(cmd, TG, true)).toBe(`claude --dangerously-skip-permissions ${DEV} ${TG} server:mail server:web --remote-control`)
  })

  test('with no channels at all: --channels at the end', () => {
    expect(setChannel("claude --model 'opus[1m]' -n bot", TG, true)).toBe(`claude --model 'opus[1m]' -n bot --channels ${TG}`)
  })

  test('beside another plugin: comma-joined in --channels', () => {
    expect(setChannel('claude --channels plugin:foo@x --effort high', TG, true)).toBe(`claude --channels plugin:foo@x,${TG} --effort high`)
  })

  test('an empty BOT_CMD is still a command', () => {
    expect(setChannel('claude', TG, true)).toBe(`claude --channels ${TG}`)
  })

  test('words before claude (an env prefix) stay first', () => {
    expect(setChannel(`FOO=1 claude ${DEV} server:web`, TG, true)).toBe(`FOO=1 claude ${DEV} ${TG} server:web`)
  })

  test('the broken two-flag form comes out as ONE flag', () => {
    const cmd = `claude --channels plugin:foo@x ${DEV} server:mail --dangerously-skip-permissions`
    expect(setChannel(cmd, TG, true)).toBe(`claude ${DEV} plugin:foo@x ${TG} server:mail --dangerously-skip-permissions`)
  })
})

describe('setChannel: off', () => {
  test('the only channel: the flag goes too', () => {
    expect(setChannel(`claude --channels ${TG} --remote-control`, TG, false)).toBe('claude --remote-control')
  })

  test('among others: they stay, in their flag', () => {
    expect(setChannel(`claude ${DEV} ${TG} server:mail server:web -n x`, TG, false)).toBe(`claude ${DEV} server:mail server:web -n x`)
    expect(setChannel(`claude --channels plugin:foo@x,${TG}`, TG, false)).toBe('claude --channels plugin:foo@x')
  })

  test('from another marketplace too, and in the --channels= spelling', () => {
    expect(setChannel('claude --channels=plugin:telegram@elsewhere,plugin:foo@x', TG, false)).toBe('claude --channels plugin:foo@x')
  })
})

test('already so: the command comes back exactly as it was', () => {
  const on = `claude  --channels ${TG}   -n x`
  expect(setChannel(on, TG, true)).toBe(on)
  const off = `claude  ${DEV} server:mail`
  expect(setChannel(off, TG, false)).toBe(off)
})

test('hasChannel reads both flags, quotes and other marketplaces', () => {
  expect(hasChannel(`claude ${DEV} '${TG}' server:web`, TG)).toBe(true)
  expect(hasChannel('claude --channels plugin:telegram@mine', TG)).toBe(true)
  expect(hasChannel('claude --channels plugin:telegramish@x server:telegram', TG)).toBe(false)
  expect(hasChannel('claude', TG)).toBe(false)
  expect(channelsOf(`claude --channels a,b ${DEV} c d --x`)).toEqual(['a', 'b', 'c', 'd'])
})

test('what it writes is what the server reads back, and what the editor would build', () => {
  const cmd = setChannel(`claude ${DEV} server:mail server:web`, TG, true)
  expect(declaredChannels(cmd).map(c => c.spec)).toEqual([TG, 'server:mail', 'server:web'])
  expect(cmd).toBe(buildBotCmd('claude', '', new Set(), [TG, 'server:mail', 'server:web'], []))
  expect(channelArgs([TG, TG, ' '])).toEqual(['--channels', TG])
})
