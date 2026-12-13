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

// ---- the routes: which tool and model a tier tries, in order ----------------------

/** One way to run a tier: a tool and a model id (null = the tool's own default model). */
export interface TierRoute { harness: JobHarness; model: string | null }
export type TierRoutes = Record<Tier, TierRoute[]>

/**
 * The order each tier is tried in, until the owner reorders it. Routine tiers (run, build) try the other providers first so
 * the Claude plan is kept for judgement; judgement tiers try Claude first. Only Claude Code's own aliases are named: Codex,
 * Grok Build and Antigravity name their models differently on every account, so their routes take the tool's default.
 * Frontier is Opus too: Fable is never picked by a tier, only when a model is named (--model fable).
 */
export const TIER_ROUTES: Readonly<TierRoutes> = {
  small: [{ harness: 'grok', model: null }, { harness: 'codex', model: null }, { harness: 'antigravity', model: null }, { harness: 'claude', model: 'haiku' }],
  workhorse: [{ harness: 'codex', model: null }, { harness: 'grok', model: null }, { harness: 'antigravity', model: null }, { harness: 'claude', model: 'sonnet' }],
  flagship: [{ harness: 'claude', model: 'opus' }, { harness: 'codex', model: null }],
  frontier: [{ harness: 'claude', model: 'opus' }],
  local: [{ harness: 'ollama', model: null }],
}

const ROUTE_HARNESSES: readonly JobHarness[] = ['claude', 'antigravity', 'grok', 'codex', 'ollama']

/** Is this route one the caller can use now? (installed and signed in, as the caller knows it). */
export type RouteUsable = (r: TierRoute) => boolean
/** With nothing known about the computer, only the tools that need no sign-in check are assumed: Claude Code (as before) and Ollama. */
const assumed: RouteUsable = r => r.harness === 'claude' || r.harness === 'ollama'

/** The first route of a tier that is usable. */
export function firstRoute(tier: Tier, usable: RouteUsable = assumed, routes: Readonly<TierRoutes> = TIER_ROUTES): TierRoute | null {
  return routes[tier].find(usable) ?? null
}

/** The harness a tier runs on when a job names none: the first route that is installed and signed in. Local is Ollama. */
export function harnessForTier(tier: Tier, usable?: RouteUsable, routes?: Readonly<TierRoutes>): JobHarness {
  return firstRoute(tier, usable, routes)?.harness ?? (tier === 'local' ? 'ollama' : 'claude')
}

/** Model ids of Claude Code per tier from the defaults: what tierOfModel answers from. */
const CLAUDE_MODELS: Partial<Record<Tier, string>> = Object.fromEntries(TIERS.flatMap(t => { const r = TIER_ROUTES[t].find(x => x.harness === 'claude' && x.model); return r ? [[t, r.model]] : [] }))

/** The tier a word names (any case, surrounding space ignored), or null. */
export function parseTier(raw: string): Tier | null {
  const t = raw.trim().toLowerCase()
  return (TIERS as readonly string[]).includes(t) ? (t as Tier) : null
}

/** Why a word is not a tier, in the words a person can act on. */
export const unknownTierText = (raw: string): string => `unknown tier ${JSON.stringify(raw)} (${TIERS.join(', ')})`

/**
 * The model id a tier means for a tool: its first route for that tool. null = none known, or the tool's own default
 * (see routeFor to tell them apart). Without a tool: the first usable route's model.
 */
export function modelForTier(tier: Tier, harness?: JobHarness, usable?: RouteUsable, routes: Readonly<TierRoutes> = TIER_ROUTES): string | null {
  const r = harness ? routes[tier].find(x => x.harness === harness) : firstRoute(tier, usable, routes)
  return r?.model ?? null
}

/** The first route of a tier for one tool, or null when the tier has none for it. */
export const routeFor = (tier: Tier, harness: JobHarness, routes: Readonly<TierRoutes> = TIER_ROUTES): TierRoute | null => routes[tier].find(x => x.harness === harness) ?? null

/** The tier a Claude Code model id belongs to, when it is one of the listed ones. */
export function tierOfModel(model: string, harness: JobHarness = 'claude'): Tier | null {
  if (harness !== 'claude') return null
  // Two tiers can share an id (Frontier and Flagship are both Opus): the plainer one is the answer.
  return [...TIERS].reverse().find(t => CLAUDE_MODELS[t] === model) ?? null
}

/** Tier + tool resolved for a job: what runs, and why not when it cannot. */
export function resolveTier(rawTier: string, harness?: JobHarness, usable?: RouteUsable, routes: Readonly<TierRoutes> = TIER_ROUTES): { ok: true; tier: Tier; harness: JobHarness; model: string | null } | { ok: false; error: string } {
  const tier = parseTier(rawTier)
  if (!tier) return { ok: false, error: unknownTierText(rawTier) }
  const h = harness ?? harnessForTier(tier, usable, routes)
  if (!routeFor(tier, h, routes) && h !== 'ollama') return { ok: false, error: `no ${TIER_NAMES[tier]} model is known for ${h}: name one with --model` }
  return { ok: true, tier, harness: h, model: modelForTier(tier, h, undefined, routes) }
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

// ---- the owner's routes ---------------------------------------------------------

export const TIER_ROUTE_KEYS: Record<Tier, string> = {
  frontier: 'TIER_ROUTES_FRONTIER', flagship: 'TIER_ROUTES_FLAGSHIP', workhorse: 'TIER_ROUTES_WORKHORSE', small: 'TIER_ROUTES_SMALL', local: 'TIER_ROUTES_LOCAL',
}

/** Plan-aware placement is opt-in in the install config. */
export function readAutoMode(config: Readonly<Record<string, string | undefined>>): boolean {
  return config.AUTO_MODE?.trim().toLowerCase() === 'on'
}

/** A route as the owner writes it: `codex`, `claude:haiku`. */
export const routeText = (r: TierRoute): string => (r.model ? `${r.harness}:${r.model}` : r.harness)
export const routesText = (rs: readonly TierRoute[]): string => rs.map(routeText).join(', ')

/** "grok, codex, claude:haiku" as routes, or the plain reason it is not. Fable is in no default; an owner who types it into a route has asked for it by name. */
export function parseRoutesText(raw: string): { routes: TierRoute[] } | { error: string } {
  const out: TierRoute[] = []
  for (const part of raw.split(/[,\n]/).map(x => x.trim()).filter(Boolean)) {
    const [h, m, ...more] = part.split(':').map(x => x.trim())
    const harness = ROUTE_HARNESSES.find(x => x === (h === 'agy' || h === 'gemini' ? 'antigravity' : h?.toLowerCase()))
    if (!harness || more.length) return { error: `${JSON.stringify(part)} is not a route: write a tool (${ROUTE_HARNESSES.join(', ')}), or tool:model` }
    if (m !== undefined && !/^[A-Za-z0-9._[\]-]{1,100}$/.test(m)) return { error: `${JSON.stringify(m)} is not a model name` }
    if (!out.some(x => x.harness === harness && x.model === (m || null))) out.push({ harness, model: m || null })
  }
  if (!out.length) return { error: 'a tier needs at least one route' }
  return { routes: out }
}

/** The routes the install config says; a missing or bad line reads as its default. */
export function readTierRoutes(config: Readonly<Record<string, string | undefined>>): TierRoutes {
  const out: TierRoutes = { ...TIER_ROUTES }
  for (const t of TIERS) {
    const v = config[TIER_ROUTE_KEYS[t]]
    const p = v ? parseRoutesText(v) : null
    if (p && 'routes' in p) out[t] = p.routes
  }
  return out
}

/** A change to the routes: a tier left out stays; null puts its default back. Each value is a list of routes, or the text form. */
export function parseTierRoutesPatch(body: unknown): { patch: Partial<Record<Tier, string | null>> } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send an object with the routes to change' }
  const patch: Partial<Record<Tier, string | null>> = {}
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    const tier = parseTier(k)
    if (!tier || k !== tier) return { error: `${k} is not a tier (${TIERS.join(', ')})` }
    if (v === null) { patch[tier] = null; continue }
    const text = typeof v === 'string' ? v : Array.isArray(v) ? v.map(x => (x && typeof x === 'object' ? routeText(x as TierRoute) : String(x))).join(',') : null
    if (text === null) return { error: `${k} is a list of routes, or null` }
    const p = parseRoutesText(text)
    if ('error' in p) return { error: `${k}: ${p.error}` }
    patch[tier] = routesText(p.routes)
  }
  if (!Object.keys(patch).length) return { error: 'nothing to change' }
  return { patch }
}

/** What GET /api/model-tiers answers: each tier with its note, its routes in order and the model it means per tool. */
export interface TierInfo { id: Tier; name: string; note: string; defaultNote: string; models: Partial<Record<JobHarness, string>>; routes: TierRoute[]; defaultRoutes: TierRoute[] }
export function tierInfos(notes: Record<Tier, string>, routes: Readonly<TierRoutes> = TIER_ROUTES): TierInfo[] {
  return TIERS.map(id => ({
    id, name: TIER_NAMES[id], note: notes[id], defaultNote: DEFAULT_TIER_NOTES[id],
    models: Object.fromEntries(routes[id].filter(r => r.model).map(r => [r.harness, r.model!]).filter((e, i, all) => all.findIndex(x => x[0] === e[0]) === i)),
    routes: routes[id], defaultRoutes: TIER_ROUTES[id],
  }))
}
