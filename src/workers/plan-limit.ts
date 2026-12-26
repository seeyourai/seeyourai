// Did Claude Code end because its plan hit a limit (and when is it back?), or because its sign-in is refused? Read on the worker from
// the stream it prints: only the structured signs count (the `rate_limit` or `authentication_failed` error on its own turn, the
// `rate_limit_event`), never the model's words. Pure.
//
// The reset time comes from a tool on another computer: it is read strictly, and what leaves here is a number or nothing. The
// primary checks that number again (cleanReset), and no words of the tool go any further than the job's result, as before.

import type { KeyError } from '../api-keys/view.ts'

/** A reset further away than this is refused: no plan window is longer than a week. */
export const RESET_MAX_MS = 7 * 24 * 3600_000
/** A time of day with no date that has only just passed is not tomorrow's. */
const JUST_PASSED_MS = 10 * 60_000

/** What the end report of a job says of it. */
export interface PlanLimit { /** When the plan is back (ms), when the tool said so. */ resetsAt?: number; /** No limit: the sign-in it ran on was refused (expired, signed out). */ signIn?: true; /** No plan at all: its run on an API key was stopped. */ key?: KeyStop }

/** What the API ended a run on a key with. */
export type { KeyError } from '../api-keys/view.ts'
/** Why a run on a key ended before its job was done: an error of the API, or the cap of one job (the key itself is good). */
export type KeyStop = 'credit' | 'wrong' | 'error' | 'cap'

/** Read only on an error of the API itself, never in the model's words. The credit, or the month's limit of the workspace, is used up. */
const NO_CREDIT = /credit balance is too low|reached your specified (?:workspace )?API usage limits/i
/** What the job itself asked for was too much, or not allowed: any key would say the same. */
const JOBS_OWN = /prompt is too long|exceeds? (?:the )?(?:context|maximum)|exceed context limit|(?:image|pdf|file|request|document)\b.{0,60}(?:exceeds?|too large|too many)|content filtering|usage policy/i
/** The API was not reached. */
const NOT_REACHED = /connection error|connection was|timed out|timeout|fetch failed|socket hang up|network error|\bE(?:NOTFOUND|AI_AGAIN|CONN[A-Z]+|TIMEDOUT|HOSTUNREACH|NETUNREACH|PIPE)\b/i

const keyError = (kind: unknown, said: string): KeyError => {
  if (kind === 'billing_error' || NO_CREDIT.test(said)) return 'credit'
  if (kind === 'authentication_failed') return 'wrong'
  if (kind === 'max_output_tokens' || (kind === 'invalid_request' && JOBS_OWN.test(said))) return 'job'
  if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'server_error' || (kind === 'unknown' && NOT_REACHED.test(said))) return 'busy'
  return 'error'
}
const statusError = (n: number): KeyError => (n === 401 ? 'wrong' : n === 402 ? 'credit' : n === 408 || n === 429 || n >= 500 ? 'busy' : 'error')

/**
 * The same for a job on an API key: give it every line the Agent SDK prints. `ended()`: the error of the API that its last turn ended on, or
 * null; a kind not known here is an error too. `answered()`: did the key get it one real answer? A later turn that worked clears an error.
 */
export function watchKey(): { line(line: string): void; ended(): KeyError | null; answered(): boolean } {
  let hit: KeyError | null = null
  let answered = false
  return {
    line(line) {
      if (!line.includes('"assistant"') && !line.includes('"result"')) return
      let o: Record<string, unknown>
      try { o = JSON.parse(line) as Record<string, unknown> } catch { return }
      if (!o || typeof o !== 'object') return
      if (o.type === 'result' && o.is_error === true && typeof o.api_error_status === 'number') hit ??= statusError(o.api_error_status)
      if (o.type !== 'assistant' || o.parent_tool_use_id) return
      if (o.error === undefined || o.error === null) { hit = null; answered = true; return }
      const content = (o.message as { content?: unknown } | undefined)?.content
      hit = keyError(o.error, (Array.isArray(content) ? content : []).map(c => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : '')).join('\n').slice(0, 2000))
    },
    ended: () => hit,
    answered: () => answered,
  }
}

/** A reset time worth believing: a whole number of ms, still to come, at most a week away. */
export const cleanReset = (v: unknown, now: number): number | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > now && v - now <= RESET_MAX_MS ? v : undefined

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "resets 8pm (America/New_York)", "resets Dec 25, 8:30pm (UTC)", "resets Dec 25 at 8pm (...)", and nothing looser. */
const RESETS = /\bresets (?:([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?(?:,| at) )?(?:at )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([A-Za-z]+(?:[/_+-][A-Za-z0-9]+){0,5})\)/g

interface Wall { y: number; mo: number; d: number; h: number; mi: number }
const wallAt = (ms: number, zone: string): Wall | null => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms))
    const n = (t: string) => Number(parts.find(p => p.type === t)?.value)
    return { y: n('year'), mo: n('month'), d: n('day'), h: n('hour'), mi: n('minute') }
  } catch { return null }
}
const utcOf = (w: Wall): number => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi)

/** That wall-clock minute in that zone. Null: no such zone or no such minute (Feb 30, an hour the clocks skip). Of one that comes twice, the later. */
function atWall(w: Wall, zone: string): number | null {
  const want = utcOf(w)
  const found: number[] = []
  // The zone's offset around that time, on both sides of a change of the clocks.
  for (const near of [want - 24 * 3600_000, want, want + 24 * 3600_000]) {
    const there = wallAt(near, zone)
    if (!there) return null
    const ms = want - (utcOf(there) - near)
    const back = wallAt(ms, zone)
    if (back && back.y === w.y && back.mo === w.mo && back.d === w.d && back.h === w.h && back.mi === w.mi) found.push(ms)
  }
  return found.length ? Math.max(...found) : null
}

/** The reset time in the notice, or undefined: none, no time zone, nonsense, past, more than a week away, or two that differ. */
export function resetInText(text: string, now: number): number | undefined {
  const times = new Set<number>()
  for (const m of text.slice(0, 2000).matchAll(RESETS)) {
    const [, month, day, year, hour, minute, half, zone] = m as unknown as string[]
    const h12 = Number(hour), mi = Number(minute ?? 0)
    const today = wallAt(now, zone!)
    if (h12 < 1 || h12 > 12 || mi > 59 || !today) return undefined
    const h = (h12 % 12) + (half === 'pm' ? 12 : 0)
    let at: number | null
    if (month) {
      const mo = MONTHS.indexOf(month) + 1
      if (!mo) return undefined
      // No year: this one, or the next when the date is over (a limit in the last days of December).
      const tries = (year ? [Number(year)] : [today.y, today.y + 1]).map(y => atWall({ y, mo, d: Number(day), h, mi }, zone!))
      at = tries.find(t => cleanReset(t, now) !== undefined) ?? null
    } else {
      at = atWall({ ...today, h, mi }, zone!)
      if (at !== null && at <= now) {
        if (now - at < JUST_PASSED_MS) return undefined
        const next = new Date(Date.UTC(today.y, today.mo - 1, today.d + 1))
        at = atWall({ y: next.getUTCFullYear(), mo: next.getUTCMonth() + 1, d: next.getUTCDate(), h, mi }, zone!)
      }
    }
    const ok = cleanReset(at, now)
    if (ok === undefined) return undefined
    times.add(ok)
  }
  return times.size === 1 ? [...times][0] : undefined
}

/**
 * Give it every line Claude Code prints. `ended()`: the limit or the refused sign-in its last turn ended on, or null when it did not. A helper it
 * started inside itself says nothing here, and any later turn that worked clears it.
 */
export function watchPlanLimit(now: () => number): { line(line: string): void; ended(): PlanLimit | null; /** Was it the week of one model only (Opus, say)? The rest of the plan may have room. */ oneModel(): boolean } {
  let hit: PlanLimit | null = null
  /** From the last `rate_limit_event`: when the plan that refused is back. */
  let said: number | undefined
  let model = false
  return {
    line(line) {
      if (!line.includes('"rate_limit') && !line.includes('"authentication_failed"') && !(hit && line.includes('"assistant"'))) return
      let o: Record<string, unknown>
      try { o = JSON.parse(line) as Record<string, unknown> } catch { return }
      if (!o || typeof o !== 'object') return
      if (o.type === 'rate_limit_event') {
        const i = o.rate_limit_info as { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown } | undefined
        // In seconds, as the API's own header has it.
        said = i && i.status === 'rejected' && typeof i.resetsAt === 'number' ? i.resetsAt * 1000 : undefined
        model = i?.status === 'rejected' && typeof i.rateLimitType === 'string' && /^seven_day_(?!overage)[a-z]+$/.test(i.rateLimitType)
        return
      }
      if (o.type !== 'assistant' || o.parent_tool_use_id) return
      if (o.error === 'authentication_failed') { hit = { signIn: true }; return }
      if (o.error !== 'rate_limit') { hit = null; return }
      const content = (o.message as { content?: unknown } | undefined)?.content
      const text = (Array.isArray(content) ? content : []).map(c => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : '')).join('\n')
      const at = resetInText(text, now())
      hit = at === undefined ? {} : { resetsAt: at }
    },
    oneModel: () => !!hit && !hit.signIn && model,
    ended() {
      if (!hit || hit.signIn) return hit
      const at = cleanReset(said, now()) ?? cleanReset(hit.resetsAt, now())
      return at === undefined ? {} : { resetsAt: at }
    },
  }
}
