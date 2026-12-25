// Starting a cloud session: one call to a routine's API trigger. It has no idempotency key, so the answer is sorted into three:
// a session started; nothing started (the call was refused); or unknown, where one may have started and only the claim on the
// status branch can say (protocol.ts). The answer's own words are never passed on: an error page could repeat the token.

import type { CloudFetch } from './accounts.ts'

export const SESSION_ID_RE = /^session_[A-Za-z0-9]{1,80}$/
/** The link to a session, made here from its id: an address from an answer is never used. */
export const sessionLink = (session: string): string => `https://claude.ai/code/${session}`

export type FireResult =
  | { is: 'started'; session: string }
  | { is: 'refused'; reason: string; /** A 429: ask again no sooner than this. */ retryAfterMs?: number }
  | { is: 'unknown'; reason: string }

export async function fireRoutine(o: { fetch: CloudFetch; address: string; token: string; text: string }): Promise<FireResult> {
  let r: Response
  try {
    r = await o.fetch(o.address, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${o.token}`, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ text: o.text }),
    })
  } catch { return { is: 'unknown', reason: 'no answer to the start call' } }
  if (r.status === 429) {
    const s = Number(r.headers.get('retry-after'))
    return { is: 'refused', reason: 'Claude answered 429 (too many starts)', retryAfterMs: Number.isFinite(s) && s > 0 ? Math.min(s, 6 * 3600) * 1000 : 60_000 }
  }
  if ([400, 401, 403, 404].includes(r.status)) return { is: 'refused', reason: `Claude refused the start (${r.status}${r.status === 401 || r.status === 403 ? ': check the routine\'s token' : r.status === 404 ? ': check the routine\'s address' : ''})` }
  if (!r.ok) return { is: 'unknown', reason: `the start call answered ${r.status}` }
  const b = await r.json().catch(() => null) as { claude_code_session_id?: unknown } | null
  const id = b?.claude_code_session_id
  return typeof id === 'string' && SESSION_ID_RE.test(id) ? { is: 'started', session: id } : { is: 'unknown', reason: 'the start call\'s answer named no session' }
}

/** Send a text into a running session. Not built yet: a job's question ends it (runner.ts), and `job say` does not reach it. */
export async function sendToSession(_session: string, _text: string): Promise<{ ok: false; error: string }> {
  return { ok: false, error: 'messages into a cloud session are not built yet' }
}
