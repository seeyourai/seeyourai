// Telling the server how far this person has read, so the message's notification goes on their other devices
// (POST /api/notify/read, notifications/read-marks.ts). Pure: the clock and the sending are given; useReadReport.ts is the page's.
//
// A chat on a screen is not a chat someone read: a computer left open on a chat shows every answer to an empty room. So what a
// chat shows is told only once the page is USED (a tap, a key, the mouse) while it shows it, or within AT_HAND_MS of that. Until
// then the notification stays. This device's own unread count (chat-seen.ts) does not wait for it.

import { markCovers, type ReadMark } from '../notifications/view.ts'

/** Someone who touched the page this recently is still looking at it. */
export const AT_HAND_MS = 10_000
/** After a send that failed, the next try is not sooner than this. */
export const RETRY_MS = 5_000
const MOST = 200

export interface ReadReporter {
  /** A chat on screen shows its thread up to this message. */
  saw(m: ReadMark): void
  /** The chat is no longer on screen: what nobody was there for stays unread. */
  left(bot: string, thread: string): void
  /** The person did something on the page. */
  used(): void
  /** The person says these are read (Mark all read). */
  read(marks: readonly ReadMark[]): void
}

export function createReadReporter(d: {
  /** Resolves true when the server took it or never will (an older one), false when it is worth another try. */
  post: (marks: ReadMark[]) => Promise<boolean>
  now: () => number
}): ReadReporter {
  const keyOf = (m: Pick<ReadMark, 'bot' | 'thread'>) => `${m.bot}\n${m.thread}`
  const ms = (m: ReadMark | undefined) => (m ? Date.parse(m.ts) || 0 : -1)
  /** Shown, and nobody was there yet. */
  const waiting = new Map<string, ReadMark>()
  /** Read, and not told yet. */
  const queue = new Map<string, ReadMark>()
  const told = new Map<string, ReadMark>()
  let lastUse = -Infinity
  let failedAt = -Infinity
  let sending = false

  const add = (to: Map<string, ReadMark>, m: ReadMark) => { if (ms(m) >= ms(to.get(keyOf(m)))) to.set(keyOf(m), m) }

  async function send(): Promise<void> {
    if (sending || !queue.size || d.now() - failedAt < RETRY_MS) return
    sending = true
    const batch = [...queue.values()].slice(0, MOST)
    for (const m of batch) queue.delete(keyOf(m))
    const ok = await d.post(batch).catch(() => false)
    sending = false
    if (ok) for (const m of batch) add(told, m)
    else { failedAt = d.now(); for (const m of batch) if (!queue.has(keyOf(m))) queue.set(keyOf(m), m) }
    if (ok && queue.size) void send()
  }
  const flush = () => {
    for (const m of waiting.values()) add(queue, m)
    waiting.clear()
    void send()
  }

  return {
    saw(m) {
      const known = told.get(keyOf(m))
      if (known?.id === m.id || ms(m) < ms(known) || queue.get(keyOf(m))?.id === m.id) return
      add(waiting, m)
      if (d.now() - lastUse <= AT_HAND_MS) flush()
    },
    left(bot, thread) { waiting.delete(keyOf({ bot, thread })) },
    used() {
      lastUse = d.now()
      if (waiting.size || queue.size) flush()
    },
    read(marks) {
      for (const m of marks) if (ms(m) > ms(told.get(keyOf(m)))) add(queue, m)
      failedAt = -Infinity
      void send()
    },
  }
}

/** Is a shown notification (its `data`, sw.js) of a message one of these marks covers? */
export function isRead(data: unknown, marks: readonly ReadMark[]): boolean {
  const d = data as Partial<Record<keyof ReadMark, unknown>> | null | undefined
  if (typeof d?.bot !== 'string' || typeof d.thread !== 'string' || typeof d.id !== 'string' || typeof d.ts !== 'string') return false
  const msg = { thread: d.thread, id: d.id, ts: d.ts }
  return marks.some(m => m.bot === d.bot && markCovers(m, msg))
}
