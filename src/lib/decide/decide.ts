// Decide: one small model call that chooses a few numbered options for a message, with the ways to
// make that call behind one interface. The note picker (lib/bot/note-picker.ts) is the first user and
// knows nothing about which way ran: it gets numbers, token counts, a cost, a time and the way's name.
//
// The ways:
//   api     Anthropic's API with a key file (decide/api.ts). Billed per token.
//   claude  `claude -p` with the Claude Code login the agent already has (decide/claude.ts). On a plan.
//   ollama  An Ollama server's /api/chat (decide/ollama.ts). The owner's own computer.
//
// Every way gets the same text: the caller's instructions, then the numbered options under a title,
// as the system part (the same bytes while the options do not change, so it stays cached), and the
// message as the user part.

export interface DecideOption { n: number; text: string }

export interface DecideRequest {
  instructions: string
  /** What the options are, plural and lowercase ("notes"): the list's title, the answer's field. */
  label: string
  options: DecideOption[]
  /** The text to decide for. Sent as the user part only: never on a command line or in a file. */
  message: string
  max: number
}

export interface Tokens { input: number; output: number; cacheWrite: number; cacheRead: number }

export type Via = 'api' | 'claude' | 'ollama'

export interface Decided {
  ok: true
  picks: number[]
  tokens: Tokens
  /** Dollars billed. 0 on a plan or on the owner's own computer. */
  usd: number
  /** What the call would have cost on the API, when the way says (claude -p does). Not a bill. */
  usdEstimate?: number
  ms: number
  via: Via
  /** This call loaded the model first (Ollama), with its own longer time limit. */
  firstLoad?: boolean
}

export interface NotDecided {
  ok: false
  /** busy: another call of this way for the same caller was running, so nothing was sent. */
  kind: 'busy' | 'timeout' | 'refused' | 'unreadable' | 'failed'
  /** Plain words for the owner's log. Never the message, the options or a key. */
  why: string
  /** Dollars that may have been billed all the same (an API call that timed out). */
  usd: number
  ms: number
  via: Via
  firstLoad?: boolean
}

export type DecideResult = Decided | NotDecided

/** One way to make the call. `ready` checks what it needs (a key, a binary, an address) and says why not. */
export interface DecideWay {
  via: Via
  /** Billed per call: the caller keeps a money limit. Otherwise it keeps a plain count. */
  billed: boolean
  /** At most one call at a time per caller key: one more is skipped ("busy"), not queued. */
  oneAtATime: boolean
  ready(): Promise<string | null>
  run(call: WayCall): Promise<DecideResult>
}

export interface WayCall {
  system: string
  user: string
  label: string
  max: number
  offered: ReadonlySet<number>
  /** Overrides the way's own time limit (tests). */
  limitMs?: number
}

const title = (label: string): string => label.charAt(0).toUpperCase() + label.slice(1)

/** The system part: the instructions, then the numbered list. Same options, same bytes. */
export function systemOf(req: Pick<DecideRequest, 'instructions' | 'label' | 'options'>): string {
  return `${req.instructions}\n\n${title(req.label)}:\n${req.options.map(o => `${o.n}. ${o.text}`).join('\n')}`
}

/** The JSON schema of an answer: `{ <label>: [numbers] }`, at most `max`. */
export function answerSchema(label: string, max: number): Record<string, unknown> {
  return {
    type: 'object',
    properties: { [label]: { type: 'array', items: { type: 'integer' }, maxItems: max } },
    required: [label],
    additionalProperties: false,
  }
}

/** Only offered numbers, once each, at most `max`, in the model's order. null when it is not a list. */
export function picksFrom(list: unknown, offered: ReadonlySet<number>, max: number): number[] | null {
  if (!Array.isArray(list)) return null
  const picks: number[] = []
  for (const v of list) {
    if (typeof v === 'number' && Number.isInteger(v) && offered.has(v) && !picks.includes(v)) picks.push(v)
    if (picks.length >= max) break
  }
  return picks
}

export const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

const running = new Set<string>()

/**
 * One decision. `key` names the caller (an agent's folder): a way that runs one at a time skips a
 * second call with the same key while the first runs. Never throws.
 */
export async function decide(way: DecideWay, req: DecideRequest, o: { key: string; limitMs?: number }): Promise<DecideResult> {
  const slot = `${way.via}\n${o.key}`
  if (way.oneAtATime && running.has(slot)) return { ok: false, kind: 'busy', why: 'another call was still running', usd: 0, ms: 0, via: way.via }
  if (way.oneAtATime) running.add(slot)
  const t0 = Date.now()
  try {
    return await way.run({
      system: systemOf(req), user: req.message, label: req.label, max: req.max,
      offered: new Set(req.options.map(x => x.n)), limitMs: o.limitMs,
    })
  } catch (e) {
    return { ok: false, kind: 'failed', why: `failed (${e instanceof Error ? e.name : 'error'})`, usd: 0, ms: Date.now() - t0, via: way.via }
  } finally {
    if (way.oneAtATime) running.delete(slot)
  }
}
