// The shapes of the owner's API keys as the page sees them, and what it may ask to change. No key is ever in them: its last 4 characters only.

import type { KeyStanding } from '../ai-setup/view.ts'

/** When a key's credit runs out: at the end of that day (UTC). `monthly`: that day of every month, so its month begins again the day after. */
export interface KeyDate { on: string; monthly?: true }

/**
 * What the API ended a run on a key with: no credit, no key it knows, too much to do (or not reached), something about the job itself, or any
 * other error, which may be the key's.
 */
export type KeyError = 'credit' | 'wrong' | 'busy' | 'job' | 'error'

export interface ApiKeyView extends KeyStanding {
  /** The last 4 characters of the key. */
  last4: string
  workspaceId?: string
  expires?: KeyDate
  /** "Use it up": before the accounts, spread over the days left. */
  useUp: boolean
  /** Of `usedUsd`: set aside for jobs that run now. */
  runningUsd: number
  running: number
  /** The names of the computers that may use it. */
  computers: string[]
}

export interface ApiKeysAnswer {
  keys: ApiKeyView[]
  max: number
  /** Every computer a key can be given to, and whether agents' jobs may use one there. `ownKey`: it has a jobs key file of its own. `old`: its release cannot be sent a key. */
  computers: { name: string; here?: true; agents: boolean; ownKey?: true; old?: true }[]
  /** The list or the count of what was used cannot be read: no key is used until the owner sees to it. */
  problem?: { what: 'list' | 'count'; text: string }
}

export type ApiKeyChange =
  | { do: 'add'; name: string; key: string; workspaceId?: string; amountUsd: number; expires?: KeyDate; useUp?: boolean; computers: string[] }
  | { do: 'change'; id: string; name?: string; key?: string; /** '' takes it away. */ workspaceId?: string; amountUsd?: number; /** null takes it away. */ expires?: KeyDate | null; useUp?: boolean; on?: boolean; computers?: string[] }
  | { do: 'order'; ids: string[] }
  | { do: 'remove'; id: string }
  /** Its credit is there again, or the key works after all. */
  | { do: 'good'; id: string }
  /** "Jobs may use API keys" on that computer, for jobs an agent starts. */
  | { do: 'agents'; computer: string; on: boolean }
  /** Take this computer's old jobs key file into the list. */
  | { do: 'move-old'; name: string; amountUsd: number }
  /** The count of what was used cannot be read: begin it again at 0. */
  | { do: 'recount' }
