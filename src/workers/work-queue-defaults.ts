// The queue's defaults and caps, apart from the rules so the dashboard's page can use them without the job store.

export const READY_LABEL = 'ready'

export const DEFAULT_SLOTS = 2
export const MAX_SLOTS = 6
export const DEFAULT_MAX_JOBS = 10
export const CAP_MAX_JOBS = 100
export const DEFAULT_MAX_USD = 10
export const CAP_MAX_USD = 1000
export const DEFAULT_STOP_AT_PLAN = 90
/** With the window `now`, how long it works unless told otherwise. */
export const DEFAULT_NOW_HOURS = 8
export const CAP_HOURS = 24
export const OVERNIGHT = { from: '22:00', until: '07:00' } as const
/** When the day of a run that stays on begins, local time: its limits count from here, and its summary comes (quiet hours just ended). */
export const DAY_FROM = OVERNIGHT.until

export type QueueWindow =
  | { kind: 'now' }
  | { kind: 'daily'; from: string; until: string }
  /** On until the owner stops it: it waits for cards, and its limits are per day. */
  | { kind: 'always' }

export interface QueueOptions {
  bot: string
  slots: number
  window: QueueWindow
  maxJobs: number
  /** Most hours it works from when it starts taking cards; null = until the window closes. */
  maxHours: number | null
  maxUsd: number
  /** Stop taking cards when the weekly plan has been used this far (percent). */
  stopAtPlan: number
  /** Optional runner override chosen for this queue run ('claude-code' or 'agent-sdk'). */
  runner?: 'claude-code' | 'agent-sdk'
}

export type StopReason = 'jobs' | 'money' | 'hours' | 'window' | 'plan' | 'stopped' | 'empty' | 'access' | 'expired'

export interface QueueJobRef { id: string; card: string; title: string; at: number; /** A run that stays on: a daily summary named it while it was still running. */ told?: true }

/** What a run that stays on waits for: a limit of the day, room in the weekly plan, or a ready card. */
export type QueueWait = Extract<StopReason, 'jobs' | 'money' | 'plan' | 'empty'>

/** What the owner's start had, noted once: a run ends only when one of these CHANGES, not when the starting session ends (the terminal command signs out at once). */
export interface QueueAccess { signIn: boolean; terminal: boolean; revoked: string }

export interface QueueRun {
  id: string
  options: QueueOptions
  /** The owner who started it allowed API-key jobs (they were at an owner session). */
  apiKey: boolean
  startedAt: number
  state: 'waiting' | 'working' | 'ending' | 'ended'
  /** When it began taking cards, and when it must stop taking them. */
  workStartedAt?: number
  deadline?: { at: number; reason: 'window' | 'hours' }
  /** Its jobs; of a run that stays on, those no daily summary has told the end of. */
  jobs: QueueJobRef[]
  /** The access the owner's start had (absent on a run made before this was kept). */
  access?: QueueAccess
  /** `was`: what the card said then (a run that stays on looks again when that changes, or the next day). */
  skipped: { card: string; reason: string; was?: string }[]
  /** A run that stays on: its day (when it began), the cards taken in it, and its jobs made before it (their money is not this day's). */
  today?: { from: number; jobs: number; before?: string[] }
  /** A run that stays on: jobs a summary told the end of, so they are no longer in `jobs`. */
  told?: string[]
  /** A run that stays on: what each card it started said then. It is left alone until it says something else. */
  tried?: { card: string; was: string }[]
  /** A run that stays on: why it takes no card now. */
  waits?: QueueWait
  stopReason?: StopReason
  endedAt?: number
  /** The summary: not yet, held for the morning, sent, or nobody could be reached. */
  summary: 'none' | 'held' | 'sent' | 'unreached'
}

/** How much of its week the Claude account that a computer's jobs use has used (percent); null = not known. */
export interface PlanUse { computer: string; used: number | null }

export interface QueueStatus {
  run: QueueRun | null
  words: string
  open: number
  committedUsd: number
  /** Weekly plan used (percent), the most of `plans`; null = not known for any. */
  plan: number | null
  /** The same for each computer the run's jobs use (this one before there are any), `used` null = not known. */
  plans?: PlanUse[]
  /** How many ready cards the asked agent has right now. */
  ready?: number
}
