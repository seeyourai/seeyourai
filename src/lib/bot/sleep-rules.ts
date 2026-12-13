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
 * Why this agent may not sleep, or null when it may. Claude Code's stock Telegram plugin and Remote
 * Control are refused: both reach the agent only through its running session, and nothing outside it
 * can wake it for them. seeyourai's own Telegram channel (`server:telegram`) may sleep: the service
 * polls Telegram while the agent sleeps and wakes it (lib/channels/telegram-sleep-watch.ts).
 */
export function sleepRefusal(botCmd: string, harnessKind = 'claude-code'): string | null {
  if (usesStockTelegram(botCmd)) {
    return "Sleep is off for an agent with Claude Code's Telegram plugin: the plugin hears messages only while the session runs, so a sleeping agent would miss them. Switch it to the built-in Telegram channel first (Settings → Telegram → Use the built-in channel; docs/TELEGRAM.md), or turn Telegram off."
  }
  if (/(^|\s)--remote-control(\s|=|$)/.test(botCmd)) {
    return 'Sleep is off for an agent with Remote Control: the Claude app reaches it only while its session runs, so a sleeping agent could not be reached from there. Take --remote-control out of its launch command first.'
  }
  if (!SLEEPS.has(harnessKind)) return 'Sleep works only for agents that run Claude Code.'
  return null
}

/** The Settings line. */
export function sleepSummary(raw: string | undefined, refusal: string | null): string {
  if (refusal) return 'Sleep when idle: not available'
  const m = sleepMinutes(raw)
  if (!m) return 'Sleep when idle: off'
  const words = m % 60 === 0 && m >= 60 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`
  return `Sleep when idle: after ${words}`
}

/** configSet refused SLEEP_AFTER_MINUTES: the message says why (sleepRefusal). */
export class SleepRefusedError extends Error {}
