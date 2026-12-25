// Starting a cloud session: one call to a routine's API trigger. It has no idempotency key, so the answer is sorted into three:
// a session started; nothing started (the call was refused); or unknown, where one may have started and only the claim on the
// status branch can say (protocol.ts). The answer's own words are never passed on: an error page could repeat the token.

import type { CloudFetch } from './accounts.ts'

export const SESSION_ID_RE = /^session_[A-Za-z0-9]{1,80}$/
/** The link to a session, made here from its id: an address from an answer is never used. */
export const sessionLink = (session: string): string => `https://claude.ai/code/${session}`

/** A session's id as it is kept here, from either way Claude writes it: `session_...`, or `cse_...` as a session knows itself. */
export function sessionIdOf(raw: unknown): string | null {
  const m = typeof raw === 'string' ? /^(?:session|cse)_([A-Za-z0-9]{1,80})$/.exec(raw) : null
  return m ? `session_${m[1]}` : null
}

/** The id the answer names: its own field, else the last part of its address. Only the id is taken, never the address. */
function namedIn(b: Record<string, unknown>): string | null {
  const own = sessionIdOf(b.claude_code_session_id)
  if (own || typeof b.claude_code_session_url !== 'string') return own
  try { return sessionIdOf(new URL(b.claude_code_session_url).pathname.split('/').filter(Boolean).pop()) } catch { return null }
}

/** What an answer that names no session looked like, for the log: names, a type, a length and a prefix. Never a value. */
function shapeOf(b: unknown): string {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'not a JSON object'
  const names = Object.keys(b).slice(0, 10).map(k => /^[A-Za-z0-9_]+$/.test(k) ? k.slice(0, 40) : '(other)')
  const id = (b as Record<string, unknown>).claude_code_session_id
  const prefix = typeof id === 'string' ? /^([A-Za-z]{1,12})[_-]/.exec(id)?.[1] : undefined
  const about = id === undefined ? 'absent' : typeof id !== 'string' ? (id === null ? 'null' : typeof id) : `string of ${id.length}, ${prefix ? `prefix ${prefix}` : 'no prefix'}`
  return `fields ${names.join(', ') || 'none'}; claude_code_session_id ${about}`
}

export type FireResult =
  | { is: 'started'; session: string }
  | { is: 'refused'; reason: string; /** A 429: ask again no sooner than this. */ retryAfterMs?: number; /** Claude's answer named the plan's usage limit. */ planSpent?: true }
  | { is: 'unknown'; reason: string; /** The answer's shape, when it named no session. */ shape?: string }

// How a refusal for a used-up plan is worded is not documented: these are the words Claude uses for that limit elsewhere. An
// answer without them is read by its status alone.
const PLAN_SPENT_RE = /usage limit|usage credits|plan(?:'s)? limit|out of (?:extra )?usage/i
async function namesThePlan(r: Response): Promise<boolean> {
  const b = await r.json().catch(() => null) as { error?: { message?: unknown } } | null
  return typeof b?.error?.message === 'string' && PLAN_SPENT_RE.test(b.error.message)
}

export async function fireRoutine(o: { fetch: CloudFetch; address: string; token: string; text: string }): Promise<FireResult> {
  let r: Response
  try {
    r = await o.fetch(o.address, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${o.token}`, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ text: o.text }),
    })
  } catch { return { is: 'unknown', reason: 'no answer to the start call' } }
  const s = Number(r.headers.get('retry-after'))
  const after = Number.isFinite(s) && s > 0 ? Math.min(s, 6 * 3600) * 1000 : undefined
  if ((r.status === 429 || r.status === 400) && await namesThePlan(r)) return { is: 'refused', reason: 'Claude refused the start: the plan is used up', planSpent: true, ...(after ? { retryAfterMs: after } : {}) }
  if (r.status === 429) return { is: 'refused', reason: 'Claude answered 429 (too many starts)', retryAfterMs: after ?? 60_000 }
  if ([400, 401, 403, 404].includes(r.status)) return { is: 'refused', reason: `Claude refused the start (${r.status}${r.status === 401 || r.status === 403 ? ': check the routine\'s token' : r.status === 404 ? ': check the routine\'s address' : ''})` }
  if (!r.ok) return { is: 'unknown', reason: `the start call answered ${r.status}` }
  const b = await r.json().catch(() => null) as unknown
  const session = b && typeof b === 'object' ? namedIn(b as Record<string, unknown>) : null
  return session ? { is: 'started', session } : { is: 'unknown', reason: 'the start call\'s answer named no session', shape: shapeOf(b) }
}
