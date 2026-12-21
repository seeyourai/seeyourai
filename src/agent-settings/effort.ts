// Which reasoning effort a bot runs at, as CONFIGURED. Claude Code does not write the effort
// into its transcripts, so this cannot be observed; it is Claude Code's own order, replayed.
//
// From https://code.claude.com/docs/en/model-config ("Adjust effort level"), first match wins:
//   "1. The CLAUDE_CODE_EFFORT_LEVEL environment variable
//    2. A level you pick in the session, such as with /effort, the /model picker, or applyFlagSettings()
//    3. Launching with --effort
//    4. Your settings: the level you saved for the model or an effortLevel key, with the precedence
//       between them and across settings files stated at modelSettings
//    5. The model's default effort: Fable 5.2, Opus 5.5, Sonnet 5.5, and Haiku 5.5 default to medium,
//       and Opus 4.7 defaults to xhigh. Other models in the effort levels table default to high."
// Step 2 happens inside the session and cannot be seen from here: the UI says so.
//
// From https://code.claude.com/docs/en/settings-reference ("effortLevel", "modelSettings"):
//   "Within the same settings file, Claude Code uses a model's saved level rather than this key."
//   "Across files, Claude Code resolves each model separately: the highest-precedence settings file
//    that sets either an effortLevel for that model or a top-level effortLevel that applies to that
//    model decides, so an effortLevel in managed settings outranks a level you saved in user settings."
//   "To set a default effort level for every model, add the effortLevel key to project, local, or
//    managed settings, or to the settings you pass with the --settings flag. In your user settings
//    file, ~/.claude/settings.json, Claude Code ignores this key for Opus 5.5, Sonnet 5.5, Haiku 5.5,
//    Fable 5.2, and newer models."
// And https://code.claude.com/docs/en/settings ("Settings precedence"), highest first: managed,
// command line (--settings), project local, shared project, user. Managed settings are not read here.
//
// So the answer depends on the MODEL: `modelSettings` is keyed by it, the user-scope exception is
// by it, and so is the default. The model is the one observed on the bot's newest turn, else its
// `--model`, else the `model` its settings name; with none of those, the answer is "unknown".

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { cmdArgs, flagValue, modelOf } from './command.ts'
import { words } from '../lib/core/command-words.ts'
import { bareModel, defaultEffort, friendlyModel, isCurrentGeneration } from '../lib/claude/model-name.ts'

export interface EffortSetting {
  /** `low` … `max`, or `unknown` when the model is not known and nothing model-free sets one. */
  level: string
  /** Where it comes from: "environment", "launch command", "--settings file", "bot settings", "saved for this model in …",
   *  "your Claude settings", "Claude default for Opus 5.5", or "model not known yet". */
  source: string
}

/** The levels a settings file may hold (`max` is not accepted there). */
const SETTINGS_LEVELS = new Set(['low', 'medium', 'high', 'xhigh'])

const level = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null)

export type Scope = 'settings-flag' | 'bot' | 'user'

/** One settings file, parsed; null when absent or not a JSON object. */
export function parseSettings(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const settingsLevel = (v: unknown): string | null => {
  const l = level(v)
  return l && SETTINGS_LEVELS.has(l) ? l : null
}

/** What one file says about `model`: the level saved for it, else (where it applies) the top-level one. */
function fromFile(file: Record<string, unknown>, model: string | null, scope: Scope): { level: string; saved: boolean } | null {
  if (model) {
    const saved = file.modelSettings as Record<string, { effortLevel?: unknown } | null> | undefined
    const want = bareModel(model)
    const key = saved && typeof saved === 'object' ? Object.keys(saved).find(k => k === model || bareModel(k) === want) : undefined
    const l = key ? settingsLevel(saved![key]?.effortLevel) : null
    if (l) return { level: l, saved: true }
  }
  const top = settingsLevel(file.effortLevel)
  if (!top) return null
  // User scope: ignored for the current generation. With no model known it cannot be told, so it does not count.
  if (scope === 'user' && (!model || isCurrentGeneration(model))) return null
  return { level: top, saved: false }
}

/** The value of `NAME=` among the plain `VAR=value` words that lead a launch command. */
export function envPrefix(botCmd: string, name: string): string | null {
  for (const w of words(botCmd) ?? []) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w)
    if (!m) break
    if (m[1] === name) return m[2]!.replace(/^(['"])(.*)\1$/, '$2')
  }
  return null
}

/** The `--settings` value of a launch command: a path, or inline JSON. */
export function settingsFlag(botCmd: string): string | null {
  const ws = words(botCmd) ?? []
  const i = ws.findIndex(w => w === '--settings' || w.startsWith('--settings='))
  if (i < 0) return null
  const raw = ws[i] === '--settings' ? ws[i + 1] : ws[i]!.slice('--settings='.length)
  return raw ? raw.replace(/^(['"])([\s\S]*)\1$/, '$2') : null
}

export interface EffortInput {
  /** The model observed on the bot's newest turn, if any. */
  observedModel?: string | null
  botCmd?: string | null
  /** CLAUDE_CODE_EFFORT_LEVEL from the bot's env file (the launch command's own prefix is read from botCmd). */
  envLevel?: string | null
  /** Contents of the `--settings` file or inline JSON, the bot folder's .claude/settings.local.json and settings.json, ~/.claude/settings.json. */
  settingsFlag?: string | null
  botSettingsLocal?: string | null
  botSettings?: string | null
  userSettings?: string | null
}

/** Pure: file contents are passed in (null = no such file). */
export function resolveEffort(i: EffortInput): EffortSetting {
  const botCmd = i.botCmd ?? ''
  // Highest precedence first.
  const files: { scope: Scope; name: string; file: Record<string, unknown> | null }[] = [
    { scope: 'settings-flag', name: '--settings file', file: parseSettings(i.settingsFlag) },
    { scope: 'bot', name: 'agent settings', file: parseSettings(i.botSettingsLocal) },
    { scope: 'bot', name: 'agent settings', file: parseSettings(i.botSettings) },
    { scope: 'user', name: 'your Claude settings', file: parseSettings(i.userSettings) },
  ]
  const model = i.observedModel || modelOf(botCmd) || files.map(f => f.file?.model).find((m): m is string => typeof m === 'string' && !!m) || null
  // A model alias ("opus") names no version, so it is no better than none.
  const known = model && /\d/.test(model) ? model : null

  const env = level(i.envLevel) ?? level(envPrefix(botCmd, 'CLAUDE_CODE_EFFORT_LEVEL'))
  if (env) return { level: env, source: 'environment' }
  const flag = level(flagValue(cmdArgs(botCmd), '--effort'))
  if (flag) return { level: flag, source: 'launch command' }

  for (const f of files) {
    const hit = f.file && fromFile(f.file, known, f.scope)
    if (hit) return { level: hit.level, source: hit.saved ? `saved for this model in ${f.name === '--settings file' ? 'the --settings file' : f.name}` : f.name }
  }
  if (!known) return { level: 'unknown', source: 'model not known yet' }
  return { level: defaultEffort(known), source: `Claude default for ${friendlyModel(known)}` }
}

const readOrNull = (file: string): Promise<string | null> => readFile(file, 'utf8').then(t => t, () => null)

/** resolveEffort over the real files. `claudeHome` defaults to CLAUDE_CONFIG_DIR or ~/.claude. */
export async function readEffort(o: {
  botDir: string
  botCmd?: string | null
  /** The bot's env file as a record, for CLAUDE_CODE_EFFORT_LEVEL. */
  env?: Record<string, string>
  observedModel?: string | null
  claudeHome?: string
}): Promise<EffortSetting> {
  const home = o.claudeHome ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))
  const flag = settingsFlag(o.botCmd ?? '')
  const flagText = !flag ? null : flag.trimStart().startsWith('{') ? flag
    : await readOrNull(isAbsolute(flag) ? flag : flag.startsWith('~/') ? join(homedir(), flag.slice(2)) : resolve(o.botDir, flag))
  const [botSettingsLocal, botSettings, userSettings] = await Promise.all([
    readOrNull(join(o.botDir, '.claude', 'settings.local.json')),
    readOrNull(join(o.botDir, '.claude', 'settings.json')),
    readOrNull(join(home, 'settings.json')),
  ])
  return resolveEffort({
    observedModel: o.observedModel, botCmd: o.botCmd, envLevel: o.env?.CLAUDE_CODE_EFFORT_LEVEL,
    settingsFlag: flagText, botSettingsLocal, botSettings, userSettings,
  })
}
