// What every harness shares for the model chooser in a bot's Settings (ui/components/BotSettings.tsx
// ModelEffortPanel): the shape of a model list, a list kept in memory that is read again at most
// once a minute, and writing the chosen model into BOT_CMD. Claude Code lists its own aliases
// (ui/botcmd.ts), Antigravity runs `agy models` (agy-models.ts) and Grok Build runs `grok models`
// (grok-models.ts). Codex reads its CLI catalog (codex-models.ts). A choice applies on the bot's next restart.

export interface ModelChoice {
  /** What the tool's model flag takes, e.g. "opus" or "gemini-4-hydrogen-medium". */
  id: string
  /** The tool's own name for it. */
  label: string
  /** Reasoning levels advertised by the model, if the harness offers them. */
  efforts?: string[]
}

export interface ModelList {
  models: ModelChoice[]
  /** When the list was read; null = never. */
  at: string | null
  /** Why the last try to list them failed. */
  error?: string
}

/** How often a tool's model list may be read at most, whatever the page asks. */
export const MODELS_EVERY_MS = 60_000

/** One list per process: `refresh` reads it again, at most once per MODELS_EVERY_MS; a failure keeps the last list and says why. */
export function createModelListCache(run: () => Promise<string>, parse: (text: string) => ModelChoice[], empty: string, now: () => number = Date.now) {
  let list: ModelList = { models: [], at: null }
  let tried: number | null = null
  let inflight: Promise<ModelList> | null = null
  return {
    async get(refresh: boolean): Promise<ModelList> {
      if (inflight) return inflight
      const due = tried === null || (refresh && now() - tried >= MODELS_EVERY_MS)
      if (!due) return list
      inflight = (async () => {
        tried = now()
        try {
          const models = parse(await run())
          list = models.length ? { models, at: new Date(now()).toISOString() } : { ...list, error: empty }
        } catch (err) {
          list = { ...list, error: err instanceof Error ? err.message : String(err) }
        }
        return list
      })().finally(() => {
        inflight = null
      })
      return inflight
    },
  }
}

/** A model id a launch command can carry: no shell syntax rides in on it. `[1m]` (Claude's 1M context) is allowed. */
export function isModelId(id: string): boolean {
  return /^[A-Za-z0-9._[\]-]{1,100}$/.test(id)
}

/**
 * BOT_CMD with its model set to `model` (taken out for ''), written as `flag` (`--model` or `-m`),
 * the rest kept as written. The old one is removed first (`-m` too when writing `-m`, since grok takes both), so it cannot linger.
 */
export function withModelFlag(botCmd: string, flag: '--model' | '-m', model: string): string {
  if (model && !isModelId(model)) throw new Error(`not a model name: ${model}`)
  const old = flag === '-m' ? '--model|-m' : '--model'
  const without = botCmd.replace(new RegExp(`\\s+(?:${old})(?:=|\\s+)(?:'[^']*'|"[^"]*"|\\S+)`, 'g'), '').trim()
  if (!model) return without
  const v = /[[\]]/.test(model) ? `'${model}'` : model // BOT_CMD runs through sh -c: `opus[1m]` is a glob
  const sp = without.search(/\s/)
  return sp < 0 ? `${without} ${flag} ${v}` : `${without.slice(0, sp)} ${flag} ${v}${without.slice(sp)}`
}

// The model strings Claude Code accepts. A bare alias means the newest of that tier; `[1m]`
// picks the 1M-context variant. Also the /model completion.
export const MODEL_CHOICES: { value: string; label: string }[] = [
  { value: 'opus[1m]', label: 'opus[1m] — newest Opus, 1M context (recommended)' },
  { value: 'opus', label: 'opus — newest Opus' },
  { value: 'sonnet[1m]', label: 'sonnet[1m] — newest Sonnet, 1M context' },
  { value: 'sonnet', label: 'sonnet — newest Sonnet' },
  { value: 'haiku', label: 'haiku — newest Haiku' },
  { value: 'fable', label: 'fable — most capable, ~2× Opus token cost' },
  { value: 'opusplan', label: 'opusplan — Opus to plan, Sonnet to execute' },
  { value: 'claude-opus-5', label: 'claude-opus-5 (pinned)' },
  { value: 'claude-opus-4-8', label: 'claude-opus-4-8 (pinned)' },
  { value: 'claude-sonnet-5', label: 'claude-sonnet-5 (pinned)' },
  { value: 'claude-fable-5', label: 'claude-fable-5 (pinned)' },
  { value: 'claude-haiku-4-5', label: 'claude-haiku-4-5 (pinned)' },
]

/** The model a launch command names, `-m <id>` or `--model <id>`; null = the program chooses. */
export function shortModelOf(botCmd: string): string | null {
  return /(?:^|\s)(?:-m|--model)(?:=|\s+)([^\s'"]+)/.exec(botCmd)?.[1] ?? null
}

/** Claude's models, as the list a Claude program offers (no program is asked). */
export const CLAUDE_MODEL_LIST: ModelList = { models: MODEL_CHOICES.map(c => ({ id: c.value, label: c.label })), at: null }
