import type { AccountRefusal } from './account-choice.ts'
import type { ModelChoice } from '../harness/view.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'

export const AI_TOOLS = ['claude-code', 'codex', 'antigravity', 'ollama', 'grok'] as const
export type AiToolId = (typeof AI_TOOLS)[number]
/**
 * `account` is the email (or name) the tool is signed in with and `org` its organisation, when the
 * tool says. Below an Owner session the account is masked (sa•••my@example.com · 3f2a) and the org left out.
 * `org` is absent in reports from computers on an older version.
 */
export type ToolSignIn = { account: string | null; plan: string | null; org?: string | null } | null | 'unknown'

export interface ToolSetup {
  id: AiToolId
  installed: { version: string | null } | null
  signedIn: ToolSignIn
  usage: ProviderLimitWindow[] | null
  models: ModelChoice[]
  problem?: string
}

export interface AiSetup {
  computer: string
  readAt: string
  tools: ToolSetup[]
}

/** One Claude account of a computer (claude-accounts.ts), as the dashboard and a worker's report show it, in the owner's order. No email (a masked name only), no folder. */
export interface ClaudeAccountView {
  id: string
  name: string
  /** The sign-in the computer already had. */
  first: boolean
  /** New jobs and clones there use it now (account-choice.ts). On none when every account is off. */
  primary: boolean
  /** The owner's switch; absent from an older worker, which has none. */
  on?: boolean
  /** null = Claude Code did not say. */
  signedIn: boolean | null
  /** The masked name of who it is signed in as, as the plan meter's samples carry it. null = not known; absent from an older release. */
  account?: string | null
  plan: string | null
  /** null = not known. */
  usage: ProviderLimitWindow[] | null
  /** When `usage` was read. */
  readAt?: string | null
  /** Claude refused a job on it, and it is not known to be over. */
  refused?: AccountRefusal
}

/** What the owner can change about the list, here or on a worker. Read by parseAccountChange (validate.ts). */
export type ClaudeAccountChange =
  /** `use`: first in the order, and on. */
  | { do: 'use' | 'on' | 'off'; id: string }
  /** Every account, in the new order. */
  | { do: 'order'; ids: string[] }
  | { do: 'name'; id: string; name: string }
  /** "Use the next one when one is out". */
  | { do: 'next'; on: boolean }

export type LoginState = 'idle' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed' | 'cancelled' | 'timeout'

export interface LoginView {
  state: LoginState
  /** Where to sign in; only while waiting. */
  url?: string
  /** The last code was not taken; this is why, and another can be pasted. */
  problem?: string
  /** How it ended, one or two sentences. */
  detail?: string
  endsAt?: number
}

/** A few, not a pool: the owner signs each one in by hand. */
export const MAX_CLAUDE_ACCOUNTS = 4

/**
 * What the owner asks of a sign-in on another of their computers (account-sign-in.ts). `login` names one sign-in, made up for each
 * start: a page that still shows an earlier one can neither answer nor end a later one. `add`: a new account with this name ('' = it gets one).
 */
export type SignInOrder =
  | { do: 'start'; login: string; account: string }
  | { do: 'start'; login: string; add: string }
  | { do: 'code'; login: string; code: string }
  | { do: 'look' | 'cancel'; login: string }

/** How that sign-in stands, as the computer it runs on says it. Never the code, nothing of the sign-in itself, and no whole email. */
export interface SignInReport {
  login: string
  account: { id: string; name: string }
  state: LoginState
  /** Only while waiting: Claude's own sign-in page. */
  url?: string
  problem?: string
  detail?: string
  /** Until it ends by itself: a time left, not a time, because two computers' clocks differ. */
  leftMs?: number
  /** Once signed in: who, masked as in the AI setup report, and the plan. */
  who?: { account: string | null; plan: string | null }
}

/** The same, for the owner's page. */
export interface SignInAnswer extends Pick<SignInReport, 'login' | 'account' | 'who'> { view: LoginView }

/** GET /api/claude-accounts. */
export interface ClaudeAccountsAnswer {
  accounts: ClaudeAccountView[]
  max: number
  /** "Use the next one when one is out" is on. */
  next: boolean
  /** This visitor may change them. */
  canChange: boolean
  /** Who each account is signed in as, by account id, when Claude Code says: the owner's own signed-in session only, and only here. */
  emails?: Record<string, string>
  /** The sign-in going on for each added account; only for who may change them (it holds the sign-in link). */
  logins?: Record<string, LoginView>
  /** What runs on an added account now, in words, by account id: it cannot be removed meanwhile. Only for who may change them. */
  inUse?: Record<string, string[]>
}

export interface WorkerHarnessInfo {
  claude: boolean
  antigravity: boolean
  grok: boolean
  codex: boolean
  ollama: boolean
}
