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

export type QueueWindow =
  | { kind: 'now' }
  | { kind: 'daily'; from: string; until: string }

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

export interface QueueJobRef { id: string; card: string; title: string; at: number }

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
  jobs: QueueJobRef[]
  /** The access the owner's start had (absent on a run made before this was kept). */
  access?: QueueAccess
  skipped: { card: string; reason: string }[]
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
