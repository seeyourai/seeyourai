// How a message reaches a bot's session: pushed by Claude Code's channels feature, or typed
// into its tmux pane at the input box ("typed delivery"; the channel servers' side of it is
// BOT_CHANNEL_DELIVERY=inject). An organization can turn channels off. Claude Code then still
// starts the channel servers and their tools work, but it drops every message they push, so
// the bot looks alive and hears nothing. Its MCP logs say so, one line per server and launch.
//
// Pure: the setting (BOT_DELIVERY), reading those log lines, the record of a fallback, the
// choice for a launch and the words shown for it. The I/O is in src/channels/delivery-record.ts.

export type DeliverySetting = 'auto' | 'channels' | 'typed'
export type DeliveryMode = 'channels' | 'typed'

/** BOT_DELIVERY in a bot's .env. Unset is auto; a value we don't know is auto, and said. */
export function deliverySetting(raw: Readonly<Record<string, string | undefined>>): { setting: DeliverySetting; error?: string } {
  const v = (raw.BOT_DELIVERY ?? '').trim()
  if (v === '') return { setting: 'auto' }
  if (v === 'auto' || v === 'channels' || v === 'typed') return { setting: v }
  return { setting: 'auto', error: `BOT_DELIVERY '${v}' is not auto, channels or typed (using auto)` }
}

/** Claude Code's own name for why it skipped a server's channel (2.1.x), or `other`. */
export type SkipKind = 'capability' | 'era' | 'provider' | 'disabled' | 'policy' | 'session' | 'marketplace' | 'allowlist' | 'other'

/** Channels can't work in this Claude Code, for this account: fall back. A reason we don't
 *  know yet is here too: its messages are dropped all the same. */
export const UNAVAILABLE: readonly SkipKind[] = ['era', 'provider', 'disabled', 'policy', 'other']
/** Our launch command or plugin set-up is wrong: say so, don't paper over it. */
export const CONFIG_ERROR: readonly SkipKind[] = ['session', 'marketplace', 'allowlist']

const KINDS: [SkipKind, RegExp][] = [
  ['capability', /did not declare claude\/channel capability/],
  ['era', /negotiated a modern protocol revision/],
  ['provider', /not available on third-party providers/],
  ['disabled', /channels feature is not currently available/],
  ['policy', /not enabled by org policy/],
  ['session', /not in --channels list/],
  ['marketplace', /^you asked for plugin:/],
  ['allowlist', /approved channels (list|allowlist)/],
]

export type LogLine = { state: 'registered' } | { state: 'skipped'; kind: SkipKind; reason: string } | null

/** One line of a server's MCP log. null: not about channels. */
export function classifyLogLine(line: string): LogLine {
  let debug: unknown
  try {
    debug = JSON.parse(line)?.debug
  } catch {
    return null // half written, or not JSON
  }
  if (typeof debug !== 'string') return null
  if (debug === 'Channel notifications registered') return { state: 'registered' }
  const m = /^Channel notifications skipped: (.*)$/s.exec(debug)
  if (!m) return null
  const reason = m[1]!.trim()
  return { state: 'skipped', kind: KINDS.find(([, re]) => re.test(reason))?.[0] ?? 'other', reason }
}

export type ChannelCheck =
  | { outcome: 'registered' }
  | { outcome: 'unavailable' | 'config-error'; kind: SkipKind; reason: string; server: string }
  /** `waiting`: the servers with no word yet. */
  | { outcome: 'unknown'; waiting: string[] }

/**
 * What the logs of one launch say, for the servers that are channels of this bot. A server's
 * last word counts (it can reconnect). Unavailable is about Claude Code, not the server, so
 * one says it for all (`capability` only means that server is no channel); a config error is the server's own and outranks it. Absence is never
 * an answer: a server with nothing yet is `unknown`.
 */
export function classifyChannelLogs(logs: readonly { server: string; lines: readonly string[] }[], servers: readonly string[]): ChannelCheck {
  const last = new Map<string, Exclude<LogLine, null>>()
  for (const { server, lines } of logs) {
    for (const line of lines) {
      const c = classifyLogLine(line)
      if (c) last.set(server, c)
    }
  }
  const said = [...last.entries()]
  const skipped = (kinds: readonly SkipKind[]) => said.find(([, c]) => c.state === 'skipped' && kinds.includes(c.kind))
  for (const [outcome, kinds] of [['config-error', CONFIG_ERROR], ['unavailable', UNAVAILABLE]] as const) {
    const hit = skipped(kinds)
    if (hit && hit[1].state === 'skipped') return { outcome, kind: hit[1].kind, reason: hit[1].reason, server: hit[0] }
  }
  // A server that declares no channel has none to wait for.
  const answered = (c?: Exclude<LogLine, null>) => c?.state === 'registered' || (c?.state === 'skipped' && c.kind === 'capability')
  const waiting = servers.filter(s => !answered(last.get(s)))
  return waiting.length || !servers.length ? { outcome: 'unknown', waiting } : { outcome: 'registered' }
}

/** What the watchdog keeps in `.watchdog/channel-delivery.json` about the last launch with channels. */
export interface DeliveryRecord {
  outcome: 'unavailable' | 'config-error'
  kind: SkipKind
  /** Claude Code's own words. */
  reason: string
  server: string
  /** `claude --version` when it was seen; absent = could not be read. */
  claudeVersion?: string
  /** ISO time it was seen. */
  at: string
}

/** Channels are tried again this long after they were found off. */
export const RETRY_CHANNELS_MS = 24 * 3600_000

/** Does a record of channels being off still hold for a launch now? `why` says why not. */
export function recordStands(rec: DeliveryRecord, o: { claudeVersion?: string; now: number }): { stands: boolean; why?: string } {
  if (rec.outcome !== 'unavailable') return { stands: false, why: 'not a record of channels being off' }
  if (rec.claudeVersion && o.claudeVersion && rec.claudeVersion !== o.claudeVersion) return { stands: false, why: `Claude Code is now ${o.claudeVersion} (was ${rec.claudeVersion})` }
  const at = Date.parse(rec.at)
  if (!Number.isFinite(at) || o.now - at >= RETRY_CHANNELS_MS || at > o.now) return { stands: false, why: 'it was found more than 24 hours ago' }
  return { stands: true }
}

export interface LaunchDelivery {
  mode: DeliveryMode
  /** For the watchdog log. */
  why: string
  /** Read the MCP logs after the launch; `fallback`: and switch to typed if channels are off. */
  check: 'fallback' | 'report' | 'none'
}

/** How the next launch delivers. `record` must already be one that stands (recordStands). */
export function chooseDelivery(o: { setting: DeliverySetting; provider?: string; record?: DeliveryRecord; /** The computer's check (channels-check.ts), when it still stands and says off. */ computerOff?: { reason: string; at: string } }): LaunchDelivery {
  if (o.provider) return { mode: 'typed', why: `it runs on ${o.provider}`, check: 'none' }
  if (o.setting === 'typed') return { mode: 'typed', why: 'BOT_DELIVERY=typed', check: 'none' }
  if (o.setting === 'channels') return { mode: 'channels', why: 'BOT_DELIVERY=channels', check: 'report' }
  if (o.record?.outcome === 'unavailable') return { mode: 'typed', why: `channels were found off at ${o.record.at}: ${o.record.reason}`, check: 'none' }
  if (o.computerOff) return { mode: 'typed', why: `channels are off on this computer (checked ${o.computerOff.at}): ${o.computerOff.reason}`, check: 'none' }
  return { mode: 'channels', why: 'BOT_DELIVERY=auto', check: 'fallback' }
}

/** Plain words for why channels can't work. */
export function unavailableText(kind: SkipKind, reason: string): string {
  switch (kind) {
    case 'policy':
      return 'channels off for your organization (set channelsEnabled: true in managed settings)'
    case 'disabled':
      return 'channels are not available in this Claude Code'
    case 'provider':
      return 'channels do not work on a third-party provider'
    case 'era':
      return 'this Claude Code has no way to push channel messages to the session'
    default:
      return reason
  }
}

export interface DeliveryStatus {
  mode: DeliveryMode
  /** One short line: `delivery: typed — …`. */
  text: string
  /** Messages are being lost, or the launch command is wrong. */
  error?: boolean
}

/** What doctor, status and the dashboard say about a bot. From its .env and its record. */
export function deliveryStatus(o: { raw: Readonly<Record<string, string | undefined>>; provider?: string; record?: DeliveryRecord | null; /** The computer's default, followed when the agent sets none. */ computer?: DeliverySetting; computerOff?: boolean }): DeliveryStatus {
  const { setting, error } = (o.raw.BOT_DELIVERY ?? '').trim() === '' && o.computer ? { setting: o.computer, error: undefined } : deliverySetting(o.raw)
  if (o.provider) return { mode: 'typed', text: `delivery: typed — runs on ${o.provider}` }
  const rec = o.record ?? undefined
  if (error) return { mode: setting === 'typed' ? 'typed' : 'channels', text: `delivery: ${error}`, error: true }
  if (setting === 'typed') return { mode: 'typed', text: (o.raw.BOT_DELIVERY ?? '').trim() === '' ? 'delivery: typed — set for all agents on this computer' : 'delivery: typed — set by BOT_DELIVERY=typed' }
  if (setting === 'auto' && o.computerOff && !rec) return { mode: 'typed', text: 'delivery: typed — channels are off on this computer' }
  if (rec?.outcome === 'config-error') return { mode: 'channels', text: `delivery: channels — error: ${rec.server}: ${rec.reason}`, error: true }
  if (rec?.outcome === 'unavailable') {
    const why = unavailableText(rec.kind, rec.reason)
    if (setting === 'channels') return { mode: 'channels', text: `delivery: channels — but ${why}, so messages are lost (set BOT_DELIVERY=auto)`, error: true }
    return { mode: 'typed', text: `delivery: typed — ${why}` }
  }
  return { mode: 'channels', text: 'delivery: channels' }
}

/** Rewrites `env` in place: the channel servers type into the bot's pane instead of pushing. */
export function applyTypedDelivery(env: Record<string, string>, o: { tmuxSession: string; injectCmd: string }): void {
  env.BOT_CHANNEL_DELIVERY = 'inject'
  env.BOT_TMUX_SESSION = o.tmuxSession
  env.BOT_INJECT_CMD = o.injectCmd
}
