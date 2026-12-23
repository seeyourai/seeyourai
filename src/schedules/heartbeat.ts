// The heartbeat: a schedule every agent gets, so it looks around and moves what is waiting
// without being chased. It is an ordinary file, `schedules/heartbeat.md`, written by the
// framework (commands/bot-folder.ts provisionHeartbeat). This module is the pure part: the
// setting, the cadence, the cron, the file text, and what to do with a file that is already there.

import { NEW_WORK_RULE } from '../brain/soul.ts'
import { parseFrontmatterKey } from './file.ts'

/** The agent's own setting, in its .env. */
export const HEARTBEAT_KEY = 'HEARTBEAT'
/** The schedule's name: `schedules/heartbeat.md`. */
export const HEARTBEAT_NAME = 'heartbeat'
/** On the first line of the body of the file we write. Take it out and the file is yours: it is never rewritten. */
export const HEARTBEAT_MARKER = '<!-- Managed by seeyourai: heartbeat. Delete this line to edit the file yourself; it is then never rewritten. -->'

export const HEARTBEAT_SETTINGS = ['off', '1h', '2h', '4h', '6h', 'auto'] as const
export type HeartbeatSetting = (typeof HEARTBEAT_SETTINGS)[number]
/** What actually runs: a setting that is not `auto`, and not `off`. */
export type HeartbeatCadence = '1h' | '2h' | '4h' | '6h'

export const HEARTBEAT_LABELS: Record<HeartbeatSetting, string> = {
  off: 'Off', '1h': 'Every hour', '2h': 'Every 2 hours', '4h': 'Every 4 hours', '6h': 'Every 6 hours', auto: 'Auto',
}

/** The setting named by `value`, or null when it is not one. Blank is `auto` (the default). Case and spaces do not matter. */
export function parseHeartbeat(value: string | undefined): HeartbeatSetting | null {
  const t = (value ?? '').trim().toLowerCase()
  if (t === '') return 'auto'
  return (HEARTBEAT_SETTINGS as readonly string[]).includes(t) ? (t as HeartbeatSetting) : null
}

/** The message for a value that is refused, or null when it is fine. */
export const heartbeatError = (value: string): string | null =>
  parseHeartbeat(value) ? null : `HEARTBEAT must be one of ${HEARTBEAT_SETTINGS.join(', ')} (got "${value.trim()}")`

/** Owner messages in the last 7 days at or over which `auto` runs hourly, then every 4 hours. */
export const AUTO_HOURLY_AT = 20
export const AUTO_4H_AT = 3

/** What `auto` picks from the owner's messages to this agent in the last 7 days. */
export function autoCadence(ownerMessages7d: number): HeartbeatCadence {
  return ownerMessages7d >= AUTO_HOURLY_AT ? '1h' : ownerMessages7d >= AUTO_4H_AT ? '4h' : '6h'
}

/** The line that says why `auto` picked what it did. */
export function autoWhy(count: number, picked: HeartbeatCadence): string {
  const n = `${count} message${count === 1 ? '' : 's'} from you in the last 7 days`
  return `${n}: ${picked === '1h' ? 'every hour' : picked === '4h' ? 'every 4 hours' : 'every 6 hours'}`
}

const fnv1a = (s: string): number => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/** The minute past the hour this agent's heartbeat falls on: fixed per agent, so a fleet does not all wake at once. */
export const heartbeatMinute = (agent: string): number => fnv1a(agent) % 60

/** The cron for a cadence. */
export function heartbeatCron(cadence: HeartbeatCadence, minute = 0): string {
  return cadence === '1h' ? `${minute} * * * *` : `${minute} */${cadence.slice(0, -1)} * * *`
}

export const HEARTBEAT_PROMPT = `Heartbeat. Nobody asked you for anything right now.

1. Look around: your owner's recent messages, your board, running work (jobs, workers, other instances), and your memory.
2. Finish what is finished: verify it, close its card, say what shipped.
3. Move what is waiting: started work, answers, follow-ups. ${NEW_WORK_RULE} Act, then tell: ask first only at one-way doors (spending money, messaging someone new, deleting what cannot come back, publishing anything private, security trade-offs, product decisions not yet made).
4. Tell your owner in one short message only if something real happened: what you did, and how to undo it.

Quiet hours: if it is the owner's night, send no message, but still do the work and leave a note on your board for the morning.`

/** The text of `schedules/heartbeat.md` for a cron. */
export function heartbeatText(cron: string): string {
  return `---\ncron: ${cron}\n---\n${HEARTBEAT_MARKER}\n\n${HEARTBEAT_PROMPT}\n`
}

/** Is this file one we wrote and still own: it carries the marker. */
export const isManagedHeartbeat = (text: string): boolean => text.includes(HEARTBEAT_MARKER)

/** Fingerprints of what follows the cron in the files earlier releases wrote. */
const OLD_BODIES: readonly number[] = [0xee3bf73a]

/** A file exactly as an earlier release wrote it: only the cron is its own, so it takes today's text. */
const isOldText = (text: string): boolean => OLD_BODIES.includes(fnv1a(text.replace(/^---\ncron: [^\n]*\n---\n/, '')))

export type HeartbeatAction = 'write' | 'remove' | 'keep'

/**
 * What to do with the schedule file. `existing` is its text (null = none), `cron` the wanted cron (null = off).
 * A file without our marker is the owner's and is never touched; one of ours is rewritten when its cron
 * differs or it still holds an earlier release's text untouched, or removed when the heartbeat is off.
 */
export function heartbeatAction(existing: string | null, cron: string | null): HeartbeatAction {
  if (existing === null) return cron === null ? 'keep' : 'write'
  if (!isManagedHeartbeat(existing)) return 'keep'
  if (cron === null) return 'remove'
  return parseFrontmatterKey(existing, 'cron')?.trim() === cron && !isOldText(existing) ? 'keep' : 'write'
}

export interface HeartbeatPlan {
  setting: HeartbeatSetting
  /** What runs; null when off. */
  cadence: HeartbeatCadence | null
  /** The messages `auto` counted, when it did. */
  count?: number
  /** The line the dashboard shows beside Auto. */
  why: string
}

/** The setting made into what runs. A bad value falls back to `auto`, as the default does. */
export function planHeartbeat(value: string | undefined, ownerMessages7d: number): HeartbeatPlan {
  const setting = parseHeartbeat(value) ?? 'auto'
  if (setting === 'off') return { setting, cadence: null, why: 'Off: the agent only works when something comes to it.' }
  if (setting !== 'auto') return { setting, cadence: setting, why: `Set by you: ${HEARTBEAT_LABELS[setting].toLowerCase()}.` }
  const cadence = autoCadence(ownerMessages7d)
  return { setting, cadence, count: ownerMessages7d, why: `Auto picked ${autoWhy(ownerMessages7d, cadence)}.` }
}
