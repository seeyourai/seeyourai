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

/** One Claude account of a computer (claude-accounts.ts), as the dashboard and a worker's report show it. No email, no folder. */
export interface ClaudeAccountView {
  id: string
  name: string
  /** The sign-in the computer already had. */
  first: boolean
  /** New jobs and clones there use it. */
  primary: boolean
  /** null = Claude Code did not say. */
  signedIn: boolean | null
  plan: string | null
  /** null = not known. */
  usage: ProviderLimitWindow[] | null
}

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

/** GET /api/claude-accounts. */
export interface ClaudeAccountsAnswer {
  accounts: ClaudeAccountView[]
  max: number
  /** This visitor may change them. */
  canChange: boolean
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
