// The chat view's history rules, as plain functions (no DOM, no clock of their own):
//   day lines    a quiet "Today" / "Yesterday" / "Mon 23 Nov" between messages of different local days
//   older pages  a page read from the server is put in front of what the page holds, never twice
//   new line     where the "New messages" line goes, and what the jump button counts
//   jump button  when it shows: scrolled up more than about one screen
//
// Pure and import-free, so the tests compile it.

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The local calendar day of a time, as a sortable key ("2026-12-06"); '' when it is not a time. */
export function dayKey(ts: string | number | Date): string {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "Today", "Yesterday", else "Mon 23 Nov" (the year added when it is not this one). `now` is injected. */
export function dayLabel(ts: string | number | Date, now: Date): string {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return ''
  const key = dayKey(d)
  if (key === dayKey(now)) return 'Today'
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (key === dayKey(yesterday)) return 'Yesterday'
  const plain = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
  return d.getFullYear() === now.getFullYear() ? plain : `${plain} ${d.getFullYear()}`
}

export type WithDays<T> = { kind: 'day'; key: string; label: string } | { kind: 'row'; row: T }

/**
 * The rows with a day line before the first row of each local day (the oldest row too, as a
 * messenger does). A row with no readable time stays with the day before it.
 */
export function withDayLines<T>(rows: readonly T[], tsOf: (row: T) => string | undefined, now: Date): WithDays<T>[] {
  const out: WithDays<T>[] = []
  let day = ''
  for (const row of rows) {
    const ts = tsOf(row)
    const k = ts ? dayKey(ts) : ''
    if (k && k !== day) {
      day = k
      out.push({ kind: 'day', key: `day-${k}`, label: dayLabel(ts!, now) })
    }
    out.push({ kind: 'row', row })
  }
  return out
}

/**
 * An older page put in front of the lines held: only the ones not held yet, in the page's order.
 * `fresh` is how many were new; none means the page found nothing older (the start is reached).
 */
export function prependPage<L extends { id: string }>(held: readonly L[], page: readonly L[]): { lines: L[]; fresh: number } {
  const have = new Set(held.map(l => l.id))
  const add = page.filter(l => !have.has(l.id))
  return { lines: add.length ? [...add, ...held] : [...held], fresh: add.length }
}

/** What the page knows of the start of the conversation: unknown until the first look comes back. */
export type MoreState = 'unknown' | 'more' | 'start'

/** After a page: more only if the server says so and the page held something new (an older peer that ignores paging answers with lines we hold). */
export const moreAfterPage = (hasMore: boolean | undefined, fresh: number): MoreState => (hasMore === true && fresh > 0 ? 'more' : 'start')

/** After the first look at the thread: the server's word, or (an older peer that does not say) a full look means there may be more. */
export const moreAfterLook = (hasMore: boolean | undefined, got: number, lookSize: number): MoreState =>
  hasMore === undefined ? (got >= lookSize ? 'more' : 'start') : hasMore ? 'more' : 'start'

/** The first message from the other side that is newer than `seenAt` (when this device last saw the chat): where the "New messages" line goes. */
export function firstUnread<L extends { id: string; ts: string; direction: 'in' | 'out' }>(lines: readonly L[], seenAt: string | undefined): string | null {
  const seen = Date.parse(seenAt ?? '')
  if (!Number.isFinite(seen)) return null
  const first = lines.find(l => l.direction === 'out' && Date.parse(l.ts) > seen)
  return first?.id ?? null
}

/**
 * Lines that came in at the end since `prevLastId` (the newest line held before). They are the
 * ones the reader missed when the view is scrolled up or the page is hidden. Lines of our own
 * (`in`) are not counted. When `prevLastId` is not in `lines` (a reload), nothing is counted.
 */
export function arrivals<L extends { id: string; direction: 'in' | 'out' }>(lines: readonly L[], prevLastId: string | null): L[] {
  if (!prevLastId) return []
  const at = lines.findIndex(l => l.id === prevLastId)
  if (at < 0) return []
  return lines.slice(at + 1).filter(l => l.direction === 'out')
}

/** The jump button shows once the reader is more than about one screen above the newest message. */
export const showsJump = (fromBottom: number, viewHeight: number): boolean => viewHeight > 0 && fromBottom > viewHeight

/** What the jump button says beside its arrow: nothing, the number missed, or "99+". */
export const jumpCount = (n: number): string => (n <= 0 ? '' : n > 99 ? '99+' : String(n))
