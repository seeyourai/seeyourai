// The AI program an agent runs in its session: Claude Code, the Claude Agent SDK, Codex, Grok Build, Antigravity or Pi.
//
//   const tool = harnessFor(raw)                  the program this agent's declaration asks for
//   tool.label, tool.defaultCmd                   its name for people, what to launch
//   tool.status?.(stateDir)                       busy or idle, and the model it says it runs
//   tool.screen?.(pane)                           the question its screen is stuck on
//   tool.model.with(cmd, 'some-model')            its launch command with another model
//
// Ask the program, never which program it is (adapter.ts says what each can answer). ./which.ts only says which one it is (small: for code that must stay light), ./run.ts starts one and keeps it up, ./view.ts is
// for the dashboard page, ./app.ts for the program that puts the pieces together (tests/layers.test.ts).

import type { EnvRecord } from '../lib/core/env-file.ts'
import type { HarnessKind } from '../lib/core/harness-kinds.ts'
import type { HarnessAdapter } from './adapter.ts'
import { PROGRAMS } from './programs.ts'
import { agyModels, createAgyModelCache, runAgyModels } from './antigravity/models.ts'
import { codexModels } from './codex/models.ts'
import { createGrokModelCache, grokModels, runGrokModels } from './grok/models.ts'
import { harnessOf } from './which.ts'
import { ollamaModels } from './shared/ollama-models.ts'

/** The program an agent's declaration asks for. */
export const harnessFor = (raw: EnvRecord): HarnessAdapter => PROGRAMS[harnessOf(raw).harness.kind]
export const harnessNamed = (kind: HarnessKind): HarnessAdapter => PROGRAMS[kind]

/** The models each program or model server offers, asked of it and kept for a while. */
export const modelLists = { codex: codexModels, grok: grokModels, antigravity: agyModels, ollama: ollamaModels }
/** Lists of one's own, asked with other settings: for a check of whether the program is signed in. */
export const freshModels = { grok: createGrokModelCache, antigravity: createAgyModelCache, runGrok: runGrokModels, runAntigravity: runAgyModels }

export type { HarnessAdapter, HarnessStatus } from './adapter.ts'
export { AGENT_INBOX } from './shared/agent-inbox.ts'
export { hookChannels, hookTelegramToken } from './shared/hook-telegram.ts'
/** Where the program itself is on this computer. */
export { findHarnessBin } from './shared/find-bin.ts'
export { DEFAULT_LIMITS_TIMEOUT_MS, runProviderCommand, scrubUsageEnv } from './shared/provider-command.ts'
/** What keeps Grok from reading another program's settings. */
export { COMPAT_ENV } from './grok/program.ts'
// Trusting the agent's own folder, so no program asks at the first start.
export { trustAgyWorkspace } from './antigravity/trust.ts'
export { CODEX_CONFIG_FILE, trustCodexWorkspace } from './codex/program.ts'
export { clearTrustGrant, hasTrustGrant, stateInsideBotDir, writeTrustGrant } from './trust-grant.ts'
export { codexEffortOf, isCodexEffort } from './codex/models.ts'
export { isModelId, type ModelChoice, type ModelList } from './shared/model-choices.ts'
export { endpointProblem, isOllamaModel, OLLAMA_CLOUD_TAG, parseOllamaTags, runOllamaTags, sameOllamaModel } from './shared/ollama-models.ts'
// Claude Code on a local model (Ollama): what an agent's declaration says, and where that Claude Code keeps its files.
export { applyProviderEnv, type BotProvider, declaredProjectsRoot, deniesReply, dropLeakedProviderEnv, PROVIDER_KEYS, providerBotCmd, providerProjectsRoot, replyFallbackOn, resolveProvider, sessionConfigDir } from './claude-code/local-model.ts'
export { DEFAULT_OLLAMA_URL, providerUrl } from './shared/model-server.ts'
export { assertProviderLaunchable } from './claude-code/local-model-launch.ts'
// The Claude Agent SDK's own key and state.
export { keyProblem, readSdkKey, sdkAuthFileOf, sdkKeyConfigured } from './claude-sdk/key.ts'
export { sdkReadiness } from './claude-sdk/ready.ts'
export { isWorkspaceId, parseSdkStatus, SDK_GENERATION, SDK_MODEL_KEY, SDK_STATUS, SDK_WORKSPACE_KEY, type SdkStatus, sdkStatusCurrent, workspaceHeader } from './claude-sdk/program.ts'
export { CLAUDE_MODEL_LIST } from './shared/model-choices.ts'
