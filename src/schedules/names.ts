// The few names and limits of schedules that the dashboard's browser code uses too. Pure: no files and no node: imports,
// so the page and the server say the same words. tests/layers.test.ts keeps it that way.

export { HEARTBEAT_KEY, HEARTBEAT_LABELS, HEARTBEAT_SETTINGS, heartbeatError, parseHeartbeat } from './heartbeat.ts'
export type { HeartbeatSetting } from './heartbeat.ts'
import { parseAtFrontmatter, parseCronFrontmatter } from './file.ts'

export { MAX_PROMPT_BYTES_SAVED, WARN_PROMPT_BYTES } from './limits.ts'

/** The name the built-in nightly memory pass goes by in the run list. A schedule file of this name is the owner's own. */
export const DREAMING_NAME = 'built-in-dreaming'
/** A schedule's name as it is shown on screen. Its file, id and commands keep the name itself. */
export const scheduleLabel = (name: string): string => (name === DREAMING_NAME ? 'Nightly memory tidy-up' : name)

/** How a bot's due schedules reach it (SCHEDULE_DELIVERY). */
export type Delivery = 'type' | 'tracked' | 'channel'
/** What the owner wrote: `type`, `tracked` or `channel`; null when unset or unknown. */
const chosenDelivery = (raw: Readonly<Record<string, string | undefined>>): Delivery | null => {
  const v = (raw.SCHEDULE_DELIVERY ?? '').trim().toLowerCase()
  return v === 'type' || v === 'tracked' || v === 'channel' ? v : null
}

/**
 * How due schedules reach the agent. The owner's SCHEDULE_DELIVERY wins, `type` included. Unset: an agent with a
 * heartbeat (HEARTBEAT is anything but `off`; blank is `auto`) gets `tracked`, so a tick waits until it is idle and
 * is followed; an agent without one is typed at once, as before.
 */
export const deliveryOf = (raw: Readonly<Record<string, string | undefined>>): Delivery => {
  const chosen = chosenDelivery(raw)
  if (chosen) return chosen
  return (raw.HEARTBEAT ?? '').trim().toLowerCase() === 'off' ? 'type' : 'tracked'
}

/** Does this schedule file run on its own (a `cron:` or `at:` line)? */
export const runsOnItsOwn = (text: string): boolean => parseCronFrontmatter(text) !== null || parseAtFrontmatter(text) !== null
