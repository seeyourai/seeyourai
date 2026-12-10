import type { ModelChoice } from '../harness/model-choices.ts'
import type { ProviderLimitWindow } from '../harness/provider-limit-window.ts'

export const AI_TOOLS = ['claude-code', 'codex', 'antigravity', 'ollama', 'grok'] as const
export type AiToolId = (typeof AI_TOOLS)[number]
export type ToolSignIn = { account: string | null; plan: string | null } | null | 'unknown'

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
