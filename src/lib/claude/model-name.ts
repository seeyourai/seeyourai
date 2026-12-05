// A model id as a person says it: `claude-opus-5-5` is "Opus 5.5". Anything this does not
// recognise comes back as the raw id, so a new family is shown, just not prettily.

const FAMILIES = 'opus|sonnet|haiku|fable'

/** The same id without its decoration: no `claude-`, `[1m]` tag or date stamp. How settings files key a model. */
export function bareModel(id: string): string {
  return id.trim().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '')
}

/** `claude-opus-5-5` -> family opus, version [5, 5]; null for anything not of that shape (an alias, a local model). */
export function parseModel(id: string | null | undefined): { family: string; version: [number, number] } | null {
  if (!id) return null
  const core = bareModel(id).replace(/^claude-/, '')
  const m = new RegExp(`^(${FAMILIES})-(\\d+)(?:-(\\d+))?$`).exec(core) ?? /^(\d+)(?:-(\d+))?-(opus|sonnet|haiku)$/.exec(core)
  if (!m) return null
  const modern = FAMILIES.split('|').includes(m[1]!)
  return modern
    ? { family: m[1]!, version: [Number(m[2]), Number(m[3] ?? 0)] }
    : { family: m[3]!, version: [Number(m[1]), Number(m[2] ?? 0)] }
}

const atLeast = (v: [number, number], major: number, minor: number): boolean => v[0] > major || (v[0] === major && v[1] >= minor)

/** Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2 and newer: the models whose top-level `effortLevel` in USER settings is ignored. */
export function isCurrentGeneration(id: string | null | undefined): boolean {
  const m = parseModel(id)
  if (!m) return false
  return m.family === 'fable' ? atLeast(m.version, 5, 2) : atLeast(m.version, 5, 5)
}

/** The effort a model runs at when nothing sets one: `medium` for the current generation, `xhigh` for Opus 4.7, else `high`. */
export function defaultEffort(id: string | null | undefined): string {
  if (isCurrentGeneration(id)) return 'medium'
  const m = parseModel(id)
  return m?.family === 'opus' && m.version[0] === 4 && m.version[1] === 7 ? 'xhigh' : 'high'
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

export function friendlyModel(id: string | null | undefined): string {
  if (!id) return ''
  // Drop the vendor prefix, a context-window tag (`[1m]`) and a trailing date stamp.
  const core = bareModel(id).replace(/^claude-/, '')
  const modern = new RegExp(`^(${FAMILIES})-(\\d+)(?:-(\\d+))?$`).exec(core) // opus-5-5
  if (modern) return `${cap(modern[1]!)} ${modern[2]}${modern[3] ? `.${modern[3]}` : ''}`
  const legacy = new RegExp(`^(\\d+)(?:-(\\d+))?-(${FAMILIES})$`).exec(core) // 3-5-sonnet
  if (legacy) return `${cap(legacy[3]!)} ${legacy[1]}${legacy[2] ? `.${legacy[2]}` : ''}`
  return id
}

/** "Opus 5.5 · high": the model and, when one is set, the effort. Either alone when the other is unknown. */
export function modelEffortLine(model: string | null | undefined, effort: string | null | undefined): string {
  const e = effort && effort !== 'default' && effort !== 'session-default' && effort !== 'unknown' ? effort : ''
  return [friendlyModel(model), e].filter(Boolean).join(' · ')
}
