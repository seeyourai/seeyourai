import type { ModelChoice } from '../harness/model-choices.ts'
import type { ProviderLimitWindow } from '../harness/provider-limit-window.ts'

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

export interface WorkerHarnessInfo {
  claude: boolean
  antigravity: boolean
  grok: boolean
  codex: boolean
  ollama: boolean
}
