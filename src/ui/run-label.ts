// What a bot runs, as one compact line for Home: "Claude · Opus 5.5 · high", "Ollama · qwen3.5:2b".
// The model is the one its newest turn used (a provider bot: the one it declares). On a narrow
// screen the effort goes first, then the provider word; the model stays.

import { friendlyModel } from '../lib/claude/model-name.ts'

export interface RunInput {
  remote?: unknown
  provider?: { name: string }
  /** The declared model: `--model`, a provider's model, or 'system-default'. */
  model?: string | null
  observedModel?: string
  effort?: string | null
  effortSetting?: { level: string }
}

export interface RunParts { provider: string; model: string; effort: string }

const NONE = new Set(['', 'unknown', 'default', 'session-default', 'system-default'])
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** null = nothing to say (a bot on another computer whose data carries no model). */
export function runParts(b: RunInput): RunParts | null {
  if (b.provider) {
    const model = NONE.has(b.model ?? '') ? '' : friendlyModel(b.model!)
    return { provider: cap(b.provider.name), model, effort: '' }
  }
  const raw = b.observedModel || (NONE.has(b.model ?? '') ? '' : b.model!)
  if (b.remote && !raw) return null
  // Only a model that is not a Claude one names its own provider; a remote one cannot be told otherwise.
  if (b.remote && !/^claude|^(opus|sonnet|haiku|fable)\b/.test(raw)) return { provider: '', model: friendlyModel(raw), effort: '' }
  const effort = b.effortSetting?.level ?? b.effort ?? ''
  return { provider: 'Claude', model: friendlyModel(raw), effort: NONE.has(effort) ? '' : effort }
}

/** How many pieces to give up: 0 none, 1 the effort, 2 the provider word as well. */
export type Drop = 0 | 1 | 2

export function runLabel(p: RunParts, drop: Drop = 0): string {
  const pieces = [
    { t: p.provider, dropAt: p.model ? 2 : 99 },
    { t: p.model, dropAt: 99 },
    { t: p.effort, dropAt: 1 },
  ]
  return pieces.filter(x => x.t && drop < x.dropAt).map(x => x.t).join(' · ')
}
