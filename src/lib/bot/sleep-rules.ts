// Sleeping agents: the rules that need no file system, shared by the tick, the watchdog, the
// config write (CLI and dashboard) and the Settings page. docs/design/sleeping-agents.md.

import { usesStockTelegram } from './channel-flags.ts'

/** Minutes idle before the agent's session is stopped; 0 or unset = never (the default). */
export const SLEEP_KEY = 'SLEEP_AFTER_MINUTES'

/**
 * awake: the agent runs (or nothing about sleep is known). sleeping: the tick decided to stop it
 * and the watchdog is stopping it; channel servers hold deliveries. asleep: stopped, the watchdog
 * waits for a reason to launch it. waking: launched again, not yet at its input box.
 */
export type SleepState = 'awake' | 'sleeping' | 'asleep' | 'waking'
export const SLEEP_STATES: readonly SleepState[] = ['awake', 'sleeping', 'asleep', 'waking']

/** SLEEP_AFTER_MINUTES as a number; anything that is not a positive number is 0 (off). */
export function sleepMinutes(raw: string | undefined): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** The launch tools whose watchdog can stop and relaunch the agent on its own. */
const SLEEPS = new Set(['claude-code'])

/**
 * Why this agent may not sleep, or null when it may. Claude Code's stock Telegram plugin is refused
 * always: it reaches the agent only through its running session, and nothing outside it can wake it.
 * seeyourai's own Telegram channel (`server:telegram`) may sleep: the service polls Telegram while the
 * agent sleeps and wakes it (lib/channels/telegram-sleep-watch.ts).
 *
 * Remote Control is refused only for AUTOMATIC sleep (the idle timer, SLEEP_AFTER_MINUTES): the owner
 * turned Remote Control on to reach the agent from the Claude app, so the timer must not take that
 * away unasked. An EXPLICIT sleep (`explicit: true`: a person's menu click, the CLI or the API) is
 * allowed; see sleepNote for what to tell them.
 */
export function sleepRefusal(botCmd: string, harnessKind = 'claude-code', o: { explicit?: boolean } = {}): string | null {
  if (usesStockTelegram(botCmd)) {
    return "Sleep is off for an agent with Claude Code's Telegram plugin: the plugin hears messages only while the session runs, so a sleeping agent would miss them. Switch it to the built-in Telegram channel first (Settings → Telegram → Use the built-in channel; docs/TELEGRAM.md), or turn Telegram off."
  }
  if (!o.explicit && hasRemoteControl(botCmd)) {
    return 'Sleep when idle is off for an agent with Remote Control: the Claude app reaches it only while its session runs, so an agent that slept on its own could not be reached from there. Take --remote-control out of its launch command first, or put it to sleep by hand.'
  }
  if (!SLEEPS.has(harnessKind)) return 'Sleep works only for agents that run Claude Code.'
  return null
}

/** Remote Control (`--remote-control`) is in the launch command. */
export function hasRemoteControl(botCmd: string): boolean {
  return /(^|\s)--remote-control(\s|=|$)/.test(botCmd)
}

/** What to say next to an explicit sleep for an agent with Remote Control; null when there is nothing to say. */
export const REMOTE_CONTROL_SLEEP_NOTE = "The Claude app can't reach it while asleep"
export function sleepNote(botCmd: string): string | null {
  return hasRemoteControl(botCmd) ? REMOTE_CONTROL_SLEEP_NOTE : null
}

/** The Settings line. */
export function sleepSummary(raw: string | undefined, refusal: string | null): string {
  if (refusal) return 'Sleep when idle: not available'
  const m = sleepMinutes(raw)
  if (!m) return 'Sleep when idle: off'
  const words = m % 60 === 0 && m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`
  return `Sleep when idle: after ${words}`
}

/** configSet or an explicit sleep refused: the message says why (sleepRefusal). */
export class SleepRefusedError extends Error {}

/**
 * Who may put which agent to sleep from a command line. `caller` is the agent whose session runs the
 * command (null: the owner at a terminal). An agent may sleep itself; only the lead may sleep another.
 * The caller comes from the session's BOT_NAME, which any process can set: this is a rule for agents
 * that behave, not a lock against one that does not.
 */
export function sleepPermission(caller: string | null, target: string, lead: string | null): { ok: true; self: boolean } | { ok: false; reason: string } {
  if (!caller) return { ok: true, self: false }
  if (caller === target) return { ok: true, self: true }
  if (lead && caller === lead) return { ok: true, self: false }
  return { ok: false, reason: `Only the lead agent can put another agent to sleep, and ${caller} is not the lead. Ask your owner, or the lead agent.` }
}
