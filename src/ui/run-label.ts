// What a bot runs, as one compact line for Home: "Claude · Opus 5.5 · high", "Ollama · qwen3.5:2b",
// "Antigravity · Gemini 4 Hydrogen".
// The model is the one its newest turn used (a provider bot: the one it declares). On a narrow
// screen the effort goes first, then the provider word; the model stays.

import { friendlyModel } from '../lib/claude/model-name.ts'
import { authTitle, authWords, type AuthInfo } from '../lib/claude/auth-kind.ts'
import { permissionTitle, permissionWords, type PermissionSummary } from '../lib/bot/permission-label.ts'

export interface RunInput {
  remote?: unknown
  provider?: { name: string }
  /** Another agent tool than Claude Code: its name leads the line, never "Claude". */
  harness?: string
  /** The declared model: `--model`, a provider's model, or 'system-default'. */
  model?: string | null
  observedModel?: string
  effort?: string | null
  effortSetting?: { level: string; source?: string }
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
  // Its effort is part of the id and is left out: "Antigravity · Gemini 4 Hydrogen" already fills a phone's line.
  if (b.harness === 'antigravity') return { provider: 'Antigravity', model: agyModel(raw).model, effort: '' }
  if (b.harness === 'grok') return { provider: 'Grok Build', model: raw ? friendlyModel(raw) : '', effort: '' }
  if (b.harness === 'pi') return { provider: 'Pi (experimental)', model: raw ? friendlyModel(raw) : '', effort: '' }
  if (b.harness === 'codex') return { provider: 'Codex', model: raw ? friendlyModel(raw) : '', effort: '' }
  if (b.harness === 'claude-agent-sdk') return { provider: 'Agent SDK', model: raw ? friendlyModel(raw) : '', effort: '' }
  if (b.remote && !raw) return null
  // Only a model that is not a Claude one names its own provider; a remote one cannot be told otherwise.
  if (b.remote && !/^claude|^(opus|sonnet|haiku|fable)\b/.test(raw)) return { provider: '', model: friendlyModel(raw), effort: '' }
  const effort = b.effortSetting?.level ?? b.effort ?? ''
  return { provider: 'Claude', model: friendlyModel(raw), effort: NONE.has(effort) ? '' : effort }
}

const AGY_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

/** An id agy reports, as its own model list words it: "gemini-4-hydrogen-medium" → "Gemini 4 Hydrogen", effort "medium". Another id stays as it is. */
export function agyModel(id: string): { model: string; effort: string } {
  const parts = id.split('-')
  if (parts[0] !== 'gemini' || parts.length < 3 || !parts.every(p => /^[a-z0-9.]+$/.test(p))) return { model: id ? friendlyModel(id) : '', effort: '' }
  const effort = AGY_EFFORTS.has(parts[parts.length - 1]!) ? parts.pop()! : ''
  return { model: parts.map(cap).join(' '), effort }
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

/** An observed model older than this is shown muted: the bot may have changed since. */
export const STALE_MS = 24 * 3_600_000

export interface RunNote {
  /** "Claude · Opus 5.5 · medium", with "set: " in front of a model that is only declared, not yet seen. */
  text: string
  /** The long form: where the model is from, how old it is, where the effort comes from. */
  title: string
  /** Declared and not seen, or seen long ago: shown quieter, never as current. */
  stale: boolean
}

/** The bot page's line beside its status, with how it answers permission prompts last ("· auto mode").
 *  null = nothing to say (an older computer, or nothing known). */
export function runNote(b: RunInput & { observedModelAt?: string; permissions?: PermissionSummary; auth?: AuthInfo }, now = Date.now()): RunNote | null {
  const parts = runParts(b)
  const perm = permissionWords(b.permissions)
  // Plan or API key: only for Claude Code itself, so never beside another tool's or a local model's name.
  const auth = parts?.provider === 'Claude' ? authWords(b.auth) : null
  const tail = [auth, perm].filter(Boolean).join(' · ')
  if (!parts || (!parts.model && !parts.effort)) return tail ? { text: tail, title: [authTitle(b.auth), permissionTitle(b.permissions)].filter(Boolean).join(' '), stale: false } : null
  const seen = !!b.observedModel
  const age = seen && b.observedModelAt ? now - Date.parse(b.observedModelAt) : 0
  const old = seen && Number.isFinite(age) && age > STALE_MS
  const declared = !seen && !b.provider && !!parts.model
  const text = `${declared ? 'set: ' : ''}${[runLabel(parts), auth, perm].filter(Boolean).join(' · ')}`
  const how = b.provider ? 'The model this agent declares.'
    : seen ? (old ? `Last seen ${Math.round(age / 3_600_000)} h ago; it may have changed.` : 'The model its latest turn used.')
    : parts.model ? 'Not seen yet: this is the model its launch command names.' : ''
  const src = b.effortSetting?.source
  const eff = parts.effort ? `Effort is the configured setting${src ? ` (${src})` : ''}, unless changed in the session.` : ''
  return { text, title: [how, eff, auth ? authTitle(b.auth) : '', permissionTitle(b.permissions)].filter(Boolean).join(' '), stale: old || declared }
}
