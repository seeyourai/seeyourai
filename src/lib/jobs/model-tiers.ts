// Model tiers: five names for "how capable a model" a job needs, one line each on what it is good at, and what each
// name means for each tool. A job (or a card's Run with) asks for a tier or for a specific model; `modelForTier`
// turns a tier into the model id of the tool that will run it. Automatic choice by need (a later step) uses the
// same function. Pure: the one-line notes the owner edits are kept in the install config (commands/model-tier-routes.ts).
//
// Only ids this code already knows are listed: Claude Code's own aliases (ui/botcmd.ts). Codex, Grok Build and
// Antigravity list their models by running the tool and name them differently on every account, so no id is
// guessed for them: a tier with no model for a tool is refused with the plain reason, and `--model` still works.
// Local models are whatever the computer's Ollama has installed, so Local never names one: the owner's `--model` does.

// No imports: the dashboard compiles this file too. JobHarness (job-store.ts) is this same union.
type JobHarness = 'claude' | 'antigravity' | 'grok' | 'codex' | 'ollama'

export const TIERS = ['frontier', 'flagship', 'workhorse', 'small', 'local'] as const
export type Tier = (typeof TIERS)[number]

export const TIER_NAMES: Record<Tier, string> = {
  frontier: 'Frontier', flagship: 'Flagship', workhorse: 'Workhorse', small: 'Small', local: 'Local',
}

/** What each tier is good at, until the owner writes their own. Short. */
export const DEFAULT_TIER_NOTES: Record<Tier, string> = {
  frontier: 'hardest problems, novel design',
  flagship: 'judgement, review, security, design',
  workhorse: 'building to a clear spec',
  small: 'checks, searches, running tests',
  local: 'private, free, small jobs',
}

/** The harness each tier runs on when a job names none: Local is Ollama, the rest Claude Code (today's default). */
export function harnessForTier(tier: Tier): JobHarness {
  return tier === 'local' ? 'ollama' : 'claude'
}

/** Model ids per tier and tool. Claude Code takes its aliases: the newest of each family. */
const TIER_MODELS: Partial<Record<JobHarness, Partial<Record<Tier, string>>>> = {
  // Frontier is the top Opus too: Fable is never picked by a tier, only when a model is named (--model fable).
  claude: { frontier: 'opus', flagship: 'opus', workhorse: 'sonnet', small: 'haiku' },
}

/** The tier a word names (any case, surrounding space ignored), or null. */
export function parseTier(raw: string): Tier | null {
  const t = raw.trim().toLowerCase()
  return (TIERS as readonly string[]).includes(t) ? (t as Tier) : null
}

/** Why a word is not a tier, in the words a person can act on. */
export const unknownTierText = (raw: string): string => `unknown tier ${JSON.stringify(raw)} (${TIERS.join(', ')})`

/** The model id a tier means for a tool, or null when none is known (the caller says so, or asks for --model). */
export function modelForTier(tier: Tier, harness: JobHarness = 'claude'): string | null {
  return TIER_MODELS[harness]?.[tier] ?? null
}

/** The tier a model id belongs to for a tool, when it is one of the listed ones. */
export function tierOfModel(model: string, harness: JobHarness = 'claude'): Tier | null {
  const m = TIER_MODELS[harness]
  if (!m) return null
  // Two tiers can share an id (Frontier and Flagship are both Opus): the plainer one is the answer.
  return [...TIERS].reverse().find(t => m[t] === model) ?? null
}

/** Tier + tool resolved for a job: what runs, and why not when it cannot. */
export function resolveTier(rawTier: string, harness?: JobHarness): { ok: true; tier: Tier; harness: JobHarness; model: string | null } | { ok: false; error: string } {
  const tier = parseTier(rawTier)
  if (!tier) return { ok: false, error: unknownTierText(rawTier) }
  const h = harness ?? harnessForTier(tier)
  const model = modelForTier(tier, h)
  if (!model && h !== 'ollama') return { ok: false, error: `no ${TIER_NAMES[tier]} model is known for ${h}: name one with --model` }
  return { ok: true, tier, harness: h, model }
}

// ---- the owner's one-line notes -----------------------------------------------

export const TIER_NOTE_KEYS: Record<Tier, string> = {
  frontier: 'TIER_NOTE_FRONTIER', flagship: 'TIER_NOTE_FLAGSHIP', workhorse: 'TIER_NOTE_WORKHORSE', small: 'TIER_NOTE_SMALL', local: 'TIER_NOTE_LOCAL',
}
export const MAX_TIER_NOTE = 80

const cleanNote = (s: string) => s.replace(/[\x00-\x1f\x7f]+/g, ' ').trim()

/** The notes the install config says; a missing or empty one reads as its default. */
export function readTierNotes(config: Readonly<Record<string, string | undefined>>): Record<Tier, string> {
  const out = { ...DEFAULT_TIER_NOTES }
  for (const t of TIERS) {
    const v = cleanNote(config[TIER_NOTE_KEYS[t]] ?? '')
    if (v && v.length <= MAX_TIER_NOTE) out[t] = v
  }
  return out
}

/** A change to the notes: a tier left out stays; null (or empty) puts its default back. */
export function parseTierNotesPatch(body: unknown): { patch: Partial<Record<Tier, string | null>> } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send an object with the notes to change' }
  const b = body as Record<string, unknown>
  const patch: Partial<Record<Tier, string | null>> = {}
  for (const k of Object.keys(b)) {
    const tier = parseTier(k)
    if (!tier || k !== tier) return { error: `${k} is not a tier (${TIERS.join(', ')})` }
    const v = b[k]
    if (v === null) { patch[tier] = null; continue }
    if (typeof v !== 'string') return { error: `${k} is one line of text, or null` }
    const note = cleanNote(v)
    if (note.length > MAX_TIER_NOTE) return { error: `${k} is over ${MAX_TIER_NOTE} characters: keep it to one short line` }
    patch[tier] = note === '' ? null : note
  }
  if (!Object.keys(patch).length) return { error: 'nothing to change' }
  return { patch }
}

/** What GET /api/model-tiers answers: each tier with its note, its default note and the model it means per tool. */
export interface TierInfo { id: Tier; name: string; note: string; defaultNote: string; models: Partial<Record<JobHarness, string>> }
export function tierInfos(notes: Record<Tier, string>): TierInfo[] {
  return TIERS.map(id => ({
    id, name: TIER_NAMES[id], note: notes[id], defaultNote: DEFAULT_TIER_NOTES[id],
    models: Object.fromEntries((Object.keys(TIER_MODELS) as JobHarness[]).flatMap(h => { const m = modelForTier(id, h); return m ? [[h, m]] : [] })),
  }))
}
