// The channel flags of a launch command (BOT_CMD): which channels it loads, and the one edit
// that turns a channel on or off. No imports, because the dashboard's bundle uses it too
// (ui/botcmd.ts builds the whole command from it).

/** What a launch with typed delivery adds to its environment (delivery.ts has no imports either). */
export { applyTypedDelivery } from './delivery.ts'

export const CHANNELS_FLAG = '--channels'
export const DEV_CHANNELS_FLAG = '--dangerously-load-development-channels'

/** The Telegram channel, as BOT_CMD names it. */
export const TELEGRAM_CHANNEL = 'plugin:telegram@claude-plugins-official'

/** seeyourai's own Telegram channel (channels/telegram): the plugin, built in. Either one is Telegram. */
export const OWN_TELEGRAM_CHANNEL = 'server:telegram'

/**
 * The words that load these channels. Duplicates are dropped, first one kept. plugin: specs
 * alone go in `--channels a,b`; with any server: channel, ALL go behind the development flag,
 * because with both flags Claude Code silently drops the `--channels` entries.
 */
export function channelArgs(channels: readonly string[]): string[] {
  const uniq: string[] = []
  for (const c of channels) { const s = c.trim(); if (s && !uniq.includes(s)) uniq.push(s) }
  const plugins = uniq.filter(c => c.startsWith('plugin:'))
  const dev = uniq.filter(c => !c.startsWith('plugin:'))
  if (dev.length) return [DEV_CHANNELS_FLAG, ...plugins, ...dev]
  if (plugins.length) return [CHANNELS_FLAG, plugins.join(',')]
  return []
}

/** `plugin:telegram@a` and `plugin:telegram@b` are the same channel from another marketplace. */
const sameChannel = (a: string, b: string): boolean => a.replace(/@.*$/, '') === b.replace(/@.*$/, '')

export const isTelegramChannel = (spec: string): boolean =>
  spec === OWN_TELEGRAM_CHANNEL || sameChannel(spec, TELEGRAM_CHANNEL)

const unquote = (v: string): string => v.replace(/^['"]|['"]$/g, '')

/** BOT_CMD's words, with the channels taken out and the place where they stood. */
function splitChannels(cmd: string): { words: string[]; channels: string[]; at: number } {
  const tokens = cmd.trim().split(/\s+/).filter(Boolean)
  const words: string[] = []
  const channels: string[] = []
  let at = -1
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    // --channels takes ONE comma-joined argument, as `--channels a,b` or `--channels=a,b`.
    if (t === CHANNELS_FLAG || t.startsWith(`${CHANNELS_FLAG}=`)) {
      if (at < 0) at = words.length
      let v = t === CHANNELS_FLAG ? '' : t.slice(CHANNELS_FLAG.length + 1)
      if (t === CHANNELS_FLAG && tokens[i + 1] && !tokens[i + 1]!.startsWith('-')) v = tokens[++i]!
      for (const c of v.split(',')) { const s = unquote(c.trim()); if (s) channels.push(s) }
      continue
    }
    // The development flag takes every word up to the next flag.
    if (t === DEV_CHANNELS_FLAG || t.startsWith(`${DEV_CHANNELS_FLAG}=`)) {
      if (at < 0) at = words.length
      if (t !== DEV_CHANNELS_FLAG) { const v = unquote(t.slice(DEV_CHANNELS_FLAG.length + 1)); if (v) channels.push(v) }
      while (i + 1 < tokens.length && !tokens[i + 1]!.startsWith('-')) channels.push(unquote(tokens[++i]!))
      continue
    }
    words.push(t)
  }
  return { words, channels, at }
}

/** The channels BOT_CMD loads, as it names them. */
export function channelsOf(cmd: string): string[] {
  return splitChannels(cmd).channels
}

/** Whether BOT_CMD loads this channel (from any marketplace, for a plugin). */
export function hasChannel(cmd: string, spec: string): boolean {
  return channelsOf(cmd).some(c => sameChannel(c, spec))
}

/**
 * BOT_CMD with one channel turned on or off, and nothing else changed: every other word stays
 * where it was, and the channel flags are rebuilt where the first one stood (at the end when
 * there was none). Off removes the channel from every marketplace. Already so = `cmd` as it is.
 */
export function setChannel(cmd: string, spec: string, on: boolean): string {
  if (hasChannel(cmd, spec) === on) return cmd
  const { words, channels, at } = splitChannels(cmd)
  const next = on ? [...channels, spec] : channels.filter(c => !sameChannel(c, spec))
  words.splice(at < 0 ? words.length : at, 0, ...channelArgs(next))
  return words.join(' ')
}

/** New setups use the built-in server. An already enabled plugin stays in place. */
export function setTelegramChannel(cmd: string, on: boolean): string {
  if (!on) return setChannel(setChannel(cmd, TELEGRAM_CHANNEL, false), OWN_TELEGRAM_CHANNEL, false)
  return channelsOf(cmd).some(isTelegramChannel) ? cmd : setChannel(cmd, OWN_TELEGRAM_CHANNEL, true)
}

/** BOT_CMD loads Claude Code's stock Telegram plugin (it polls only while the agent's session runs). */
export const usesStockTelegram = (cmd: string): boolean => channelsOf(cmd).some(c => sameChannel(c, TELEGRAM_CHANNEL))

/** BOT_CMD loads seeyourai's own Telegram channel (`server:telegram`). */
export const usesOwnTelegram = (cmd: string): boolean => channelsOf(cmd).includes(OWN_TELEGRAM_CHANNEL)

/**
 * BOT_CMD with the stock Telegram plugin swapped for seeyourai's own channel, nothing else changed.
 * No Telegram, or already the own channel = `cmd` as it is. Pure.
 */
export function useOwnTelegramChannel(cmd: string): string {
  if (!usesStockTelegram(cmd)) return cmd
  return setChannel(setChannel(cmd, TELEGRAM_CHANNEL, false), OWN_TELEGRAM_CHANNEL, true)
}

/** The `plugin:` channels a BOT_CMD names inside the development flag (not in `--channels`). */
export function pluginsInDevFlag(cmd: string): string[] {
  const tokens = cmd.trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === `${DEV_CHANNELS_FLAG}` ) { /* words follow */ } else if (tokens[i]!.startsWith(`${DEV_CHANNELS_FLAG}=`)) {
      const c = unquote(tokens[i]!.slice(DEV_CHANNELS_FLAG.length + 1))
      if (c.startsWith('plugin:')) out.push(c)
    } else continue
    while (i + 1 < tokens.length && !tokens[i + 1]!.startsWith('-')) {
      const c = unquote(tokens[++i]!)
      if (c.startsWith('plugin:')) out.push(c)
    }
  }
  return out
}

// Idempotently ensure BOT_CMD loads `server:<name>` as a channel. If the flag is
// absent it's added; if present with other servers, the server is appended; if it
// already loads this server, the command is returned unchanged. Never duplicates
// and never disturbs the rest of the command.
export function ensureChannelFlag(botCmd: string, server = 'mail'): { cmd: string; changed: boolean } {
  const token = `server:${server}`
  const cmd = botCmd.trim() || 'claude'
  if (!cmd.includes(DEV_CHANNELS_FLAG)) {
    return { cmd: `${cmd} ${DEV_CHANNELS_FLAG} ${token}`, changed: true }
  }
  // Already loading development channels — is THIS server among them?
  // The flag's value is the run of `server:*` (and `plugin:*`) tokens after it.
  const re = new RegExp(`${DEV_CHANNELS_FLAG.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}((?:\\s+(?:server|plugin):[^\\s]+)*)`)
  const m = cmd.match(re)
  if (m && new RegExp(`(?:^|\\s)${token}(?:\\s|$)`).test(m[1] ?? '')) {
    return { cmd, changed: false } // already loads it
  }
  // Append the server right after the existing flag's server list.
  if (m) {
    const insertAt = m.index! + m[0].length
    return { cmd: cmd.slice(0, insertAt) + ` ${token}` + cmd.slice(insertAt), changed: true }
  }
  // Fallback (shouldn't hit): flag present but unmatched — append a fresh flag.
  return { cmd: `${cmd} ${DEV_CHANNELS_FLAG} ${token}`, changed: true }
}
