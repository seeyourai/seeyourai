// A bot on Pi (`pi`, npm @earendil-works/pi-coding-agent), the pure half: its private config folder,
// the Ollama endpoint it is pointed at, its launch command and its environment. Experimental
// (docs/AGENT-TOOLS.md#pi).
//
// What Pi is: a minimal coding agent with a short system prompt, four tools (read, bash, edit, write)
// and no permission prompts, which suits small local models. What this file does not do: Pi has no
// seeyourai hooks here, so nothing tells the watchdog when it is busy or idle, and no mail or web
// channel is wired in. The agent is started with its instructions and talked to in its terminal.
//
// Where it reads its instructions: AGENTS.md or CLAUDE.md in the folder (and the folders above it).
// It does not follow `@file` imports, so each launch writes AGENTS.override.md, which replaces both in
// the same folder (harness/shared/assemble-instructions.ts, target 'agents-override').

import type { EnvRecord } from '../../lib/core/env-file.ts'
import { providerUrl } from '../shared/model-server.ts'

/** Folder under the agent's state dir that is its PI_CODING_AGENT_DIR: settings, models.json, sessions. */
export const PI_AGENT_DIR = 'pi-agent'
export const PI_MODELS_FILE = 'models.json'
/** The provider name the models.json entry and `--provider` use. */
export const PI_PROVIDER = 'ollama'

export interface PiLocalModel {
  url: string
  model: string
  contextTokens?: number
}

/** BOT_PROVIDER_URL / BOT_PROVIDER_MODEL / BOT_PROVIDER_CONTEXT as a Pi agent reads them. null = no local model declared. */
export function piLocalModelOf(raw: EnvRecord): { local: PiLocalModel | null; error?: string } {
  const model = (raw.BOT_PROVIDER_MODEL ?? '').trim()
  if (!model) return { local: null }
  if (/[\s\x00-\x1f\x7f]/.test(model) || model.startsWith('-')) return { local: null, error: `BOT_PROVIDER_MODEL '${model}' is not a model name` }
  const endpoint = providerUrl(raw)
  if (endpoint.error) return { local: null, error: endpoint.error }
  const ctx = (raw.BOT_PROVIDER_CONTEXT ?? '').trim()
  if (ctx && !/^[1-9]\d{2,8}$/.test(ctx)) return { local: null, error: `BOT_PROVIDER_CONTEXT '${ctx}' is not a token count` }
  return { local: { url: endpoint.url, model, ...(ctx ? { contextTokens: Number(ctx) } : {}) } }
}

/**
 * `models.json` for the agent's private Pi folder: Ollama through its OpenAI-compatible `/v1`
 * endpoint, with Pi's documented dummy key (Ollama ignores it). Without a local model there is
 * nothing to write and Pi keeps its own provider list.
 */
export function renderPiModels(local: PiLocalModel | null): string | null {
  if (!local) return null
  const entry: Record<string, unknown> = { id: local.model }
  if (local.contextTokens) entry.contextWindow = local.contextTokens
  const models = {
    providers: {
      [PI_PROVIDER]: { baseUrl: `${local.url}/v1`, api: 'openai-completions', apiKey: 'ollama', models: [entry] },
    },
  }
  return `${JSON.stringify(models, null, 2)}\n`
}

/** The model a launch command names (`--model <id>`); null = none. */
export function piModelOf(botCmd: string): string | null {
  return /(?:^|\s)--model(?:=|\s+)([^\s'"]+)/.exec(botCmd)?.[1] ?? null
}

/**
 * The launch command: BOT_CMD, plus `--provider ollama --model <id>` for a declared local model
 * unless BOT_CMD already names a model (the owner's choice wins).
 */
export function piLaunchCmd(botCmd: string, local: PiLocalModel | null): string {
  if (!local || piModelOf(botCmd) || /(?:^|\s)--provider(?:=|\s)/.test(botCmd)) return botCmd
  return `${botCmd} --provider ${PI_PROVIDER} --model ${local.model}`
}

/**
 * What Pi is started with. Its config folder is private to the agent, so the owner's own `~/.pi` (their
 * logins and models) is neither read nor changed. No update or catalog traffic from a running agent.
 * There is no Telegram for it: the token is removed and the state folder points at an empty one.
 */
export function applyPiEnv(env: Record<string, string>, stateDir: string): void {
  env.PI_CODING_AGENT_DIR = `${stateDir}/${PI_AGENT_DIR}`
  env.PI_OFFLINE = '1'
  env.PI_SKIP_VERSION_CHECK = '1'
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
  env.TELEGRAM_STATE_DIR = `${stateDir}/no-telegram`
}

export const PI_INSTALL = 'npm install -g --ignore-scripts @earendil-works/pi-coding-agent'

/**
 * Is `pi` there to launch? `which` is the lookup (Bun.which on the agent's PATH). Only a plain `pi`
 * command is checked: a BOT_CMD that names its own program path or wraps it is the owner's to get right.
 */
export function piAvailable(botCmd: string, which: (bin: string) => string | null): { ok: true } | { ok: false; reason: string } {
  const first = botCmd.trim().split(/\s+/)[0] ?? ''
  if (first !== 'pi' || which('pi')) return { ok: true }
  return { ok: false, reason: `pi is not installed on this computer (install it with: ${PI_INSTALL})` }
}
