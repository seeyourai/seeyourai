// Does Claude Code's channels feature work on THIS computer? Found out once, without an agent,
// by starting a throwaway Claude Code with one do-nothing channel server (channels/probe) and
// reading what its MCP log says (the same lines the watchdog reads after a launch,
// channels/delivery.ts). The answer is kept per computer (src/channels/check-file.ts),
// and so is the delivery default every agent follows unless it sets BOT_DELIVERY itself.
//
// Pure: what a probe run means, the default, the choice and the words shown for it.

import { classifyChannelLogs, deliverySetting, unavailableText, type DeliverySetting, type SkipKind } from './delivery.ts'

/** What one probe run left behind. A run that did not reach Claude Code's word is never `lines`. */
export type ProbeRun =
  | { kind: 'lines'; lines: string[] }
  /** `install`: the command that installs it here. */
  | { kind: 'claude-missing'; install: string }
  | { kind: 'tmux-missing'; install: string }
  /** Claude Code stopped at its first-time setup (theme, sign-in). */
  | { kind: 'not-set-up' }
  | { kind: 'timeout' }
  | { kind: 'crashed'; detail: string }

/** `allowed`; `off`: Claude Code said so (an organization's policy, a third-party provider, ...); `unknown`: no answer. */
export interface ChannelsCheck {
  state: 'allowed' | 'off' | 'unknown'
  /** off: Claude Code's reason, by kind and in its own words. */
  kind?: SkipKind
  reason?: string
  /** unknown: why there is no answer. */
  detail?: string
  /** unknown because a program is not installed; `detail` says how to install it. */
  missing?: 'claude' | 'tmux'
  claudeVersion?: string
  /** ISO time. */
  at: string
}

export const PROBE_SERVER = 'probe'

/** What a run means. A crash, a timeout or a missing program is `unknown`, never `off`. */
export function classifyProbe(run: ProbeRun, o: { at: string; claudeVersion?: string }): ChannelsCheck {
  const base = { at: o.at, ...(o.claudeVersion ? { claudeVersion: o.claudeVersion } : {}) }
  const unknown = (detail: string): ChannelsCheck => ({ state: 'unknown', detail, ...base })
  switch (run.kind) {
    case 'claude-missing': return { ...unknown(`Claude Code was not found on this computer. Install it in a terminal, then check again: ${run.install}`), missing: 'claude' }
    case 'tmux-missing': return { ...unknown(`tmux was not found, and agents need it to run. Install it in a terminal, then check again: ${run.install}`), missing: 'tmux' }
    case 'not-set-up': return unknown('Claude Code has not been set up here yet: run claude once')
    case 'timeout': return unknown('Claude Code did not answer in time')
    case 'crashed': return unknown(`the check did not run: ${run.detail}`)
  }
  const c = classifyChannelLogs([{ server: PROBE_SERVER, lines: run.lines }], [PROBE_SERVER])
  if (c.outcome === 'registered') return { state: 'allowed', ...base }
  if (c.outcome === 'unavailable') return { state: 'off', kind: c.kind, reason: c.reason, ...base }
  if (c.outcome === 'config-error') return unknown(`Claude Code skipped the check's own channel: ${c.reason}`)
  return unknown('Claude Code said nothing about channels')
}

export const CHECK_STANDS_MS = 7 * 24 * 3600_000

/** Does a check of "off" still hold for a launch now: the same Claude Code, and under a week old. */
export function checkStands(c: ChannelsCheck | null | undefined, o: { claudeVersion?: string; now: number }): boolean {
  if (c?.state !== 'off') return false
  if (c.claudeVersion && o.claudeVersion && c.claudeVersion !== o.claudeVersion) return false
  const at = Date.parse(c.at)
  return Number.isFinite(at) && at <= o.now && o.now - at < CHECK_STANDS_MS
}

/** The computer's default (DELIVERY_DEFAULT in its config): unset or unknown is auto. */
export const DELIVERY_DEFAULT_KEY = 'DELIVERY_DEFAULT'
export function computerDefault(config: Readonly<Record<string, string | undefined>>): DeliverySetting {
  const v = (config[DELIVERY_DEFAULT_KEY] ?? '').trim()
  return v === 'channels' || v === 'typed' ? v : 'auto'
}

/** An agent's own BOT_DELIVERY wins; with none, it follows the computer. */
export function effectiveSetting(raw: Readonly<Record<string, string | undefined>>, computer: DeliverySetting): { setting: DeliverySetting; error?: string; own: boolean } {
  const own = (raw.BOT_DELIVERY ?? '').trim() !== ''
  const r = deliverySetting(raw)
  return own ? { ...r, own } : { setting: computer, own }
}

/** The line shown for the check, in plain words. */
export function checkText(c: ChannelsCheck | null | undefined, now: number): string {
  if (!c) return 'Not checked yet'
  const when = ageText(now - Date.parse(c.at))
  if (c.state === 'allowed') return `Allowed, checked ${when}`
  if (c.state === 'off') return `Turned off by your organization, checked ${when}${c.kind && c.kind !== 'policy' ? ` (${unavailableText(c.kind, c.reason ?? '')})` : ''}`
  return `Could not tell, checked ${when}: ${c.detail ?? 'no answer'}`
}

/** After an update, only what the owner must act on: channels are off, or a program is missing. Null: say nothing. */
export function afterUpdateText(c: ChannelsCheck, now: number): string | null {
  if (c.state === 'off') return `Claude Code channels: ${checkText(c, now)}`
  return c.missing ? c.detail! : null
}

function ageText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 90_000) return 'just now'
  if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} min ago`
  if (ms < 36 * 3600_000) return `${Math.round(ms / 3600_000)} h ago`
  return `${Math.round(ms / 86400_000)} days ago`
}

/** What /api/channels-check answers. */
export interface ChannelsCheckState {
  check: ChannelsCheck | null
  /** The line to show for it. */
  text: string
  /** All agents on this computer that set no BOT_DELIVERY of their own. */
  delivery: DeliverySetting
  running: boolean
  isOwner: boolean
}

/**
 * The settings the throwaway Claude Code starts with: no hooks, and every plugin the user has switched on
 * switched off, so their own scripts and plugin servers never run in a folder nobody is watching.
 */
export function probeSettings(userPlugins: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ disableAllHooks: true, enabledPlugins: Object.fromEntries(Object.keys(userPlugins).map(k => [k, false])) })
}

/** The shell line that runs the throwaway Claude Code and ends it after `seconds` whatever happens to its parent. */
export function selfKilling(command: string, seconds: number): string {
  // The command stays in the foreground (it needs the terminal); a timer in the background ends the shell's children.
  return `( sleep ${seconds}; pkill -TERM -P $$ ) >/dev/null 2>&1 & ${command}`
}
