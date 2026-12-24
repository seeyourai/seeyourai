// One turn of the model in a Claude Code transcript: when, what it said, and whether it failed.

export interface AssistantTurn {
  /** ISO timestamp of the record. */
  ts: string
  /** Record uuid when present — the error turn's identity. */
  uuid?: string
  /** The error kind (`authentication_failed`, `rate_limit`, ...) or null if the turn succeeded. */
  error: string | null
  /** First text content of the turn, for the alert body. */
  text: string
  /** Size of the context this turn was answered with: input + cache read + cache write tokens. Absent or 0 = unknown. */
  contextTokens?: number
  /** The provider's safety filter stopped this answer (`stop_reason: 'refusal'`, never the words): one answer, not a failing agent. */
  filtered?: true
  /** Set by newestAssistantTurn on a filtered turn: the answers stopped since the last finished one, this one included. */
  inARow?: number
}

const stopOf = (rec: unknown) => (rec as { message?: { stop_reason?: unknown } }).message?.stop_reason

/** One parsed transcript record -> an assistant turn, or null if it isn't one. */
export function assistantTurnFromRecord(rec: unknown): AssistantTurn | null {
  if (!rec || typeof rec !== 'object') return null
  const r = rec as Record<string, unknown>
  if (r.type !== 'assistant') return null
  if (typeof r.timestamp !== 'string' || !r.timestamp) return null
  let error: string | null = null
  if (typeof r.error === 'string' && r.error) error = r.error
  else if (r.error) error = 'api_error' // set, but not a string — still an error turn
  else if (r.isApiErrorMessage === true) error = 'api_error'
  let text = ''
  const content = (r.message as { content?: unknown } | undefined)?.content
  if (Array.isArray(content)) {
    text = content
      .map(c => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : ''))
      .filter(Boolean)
      .join(' ')
  } else if (typeof content === 'string') {
    text = content
  }
  const u = (r.message as { usage?: Record<string, unknown> } | undefined)?.usage
  const num = (k: string) => (u && typeof u[k] === 'number' && Number.isFinite(u[k] as number) ? (u[k] as number) : 0)
  const contextTokens = num('input_tokens') + num('cache_read_input_tokens') + num('cache_creation_input_tokens')
  const filtered = stopOf(rec) === 'refusal'
  return { ts: r.timestamp, uuid: typeof r.uuid === 'string' ? r.uuid : undefined, error, text, ...(contextTokens > 0 && !error ? { contextTokens } : {}), ...(filtered ? { filtered } : {}) }
}

/**
 * The newest assistant turn in a chunk of JSONL, scanning backwards. `truncated`: the chunk
 * starts mid-file, so its first line is dropped. `<synthetic>`-model lines, which
 * observed-model.ts skips, are the error turns wanted here.
 */
export function newestAssistantTurn(chunk: string, truncated: boolean): AssistantTurn | null {
  const lines = chunk.split('\n')
  if (truncated) lines.shift()
  let newest: AssistantTurn | null = null
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    // Cheap gate on the record-type VALUE only, never on error text. A line that
    // passes is parsed and checked structurally below.
    if (!line.includes('"assistant"')) continue
    let rec: unknown
    try {
      rec = JSON.parse(line)
    } catch {
      continue // partial line (file being appended to live)
    }
    const turn = assistantTurnFromRecord(rec)
    if (!turn) continue
    if (!newest) {
      if (!turn.filtered) return turn
      newest = { ...turn, inARow: 1 }
    } else if (turn.filtered) newest.inARow!++
    // Tool calls on the way to an answer do not break a run of stopped answers; a finished answer does.
    else if (stopOf(rec) === 'end_turn') break
  }
  return newest
}
