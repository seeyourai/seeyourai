// The note picker's SHOW part (NOTE_PICKER=show, docs/BRAIN.md "The note picker"). An owner's message
// waits a moment (SHOW_WAIT_MS at most) for the picker; what it picks goes to the agent as a block
// added after the message, inside the same delivery. The message itself always goes, once, in order,
// unchanged: a pick that is slow, fails, is stopped or finds nothing only means no block.
//
// No imports: the evaluation hook (evals/unasked/hook.ts) takes its first line from here, so the suite
// tests the words that ship. The picker itself is lib/bot/note-picker.ts; the channel that waits is
// channels/web/server.ts, through NoteHolder below.

/** Longest a message waits for its pick before it goes without one. */
export const SHOW_WAIT_MS = 4000
/** A note shown once is not shown again for this long, in one session of the channel. */
export const SHOW_REPEAT_MS = 20 * 60_000
/** Descriptions are cut at this many characters (the list the picker gets is cut the same). */
export const DESCRIPTION_CUT = 220
const SLUG_CUT = 120

/** The first line of the block, the wording tested by evals/unasked. */
export const SHOW_FIRST_LINE = 'Saved notes of yours that may matter here (found by a quick search, not checked). Open one before you rely on it, and use it only where it applies: what the folder you are working in says for itself, such as its README, wins over a general note.'
/** The fence around the block: it is the framework's, not the person's. */
export const SHOW_START = '--- added by seeyourai, not written by the person ---'
export const SHOW_END = '--- end of what seeyourai added ---'

export interface ShownNote { slug: string; description: string }

// Line breaks of every kind become a space; then C0/C1 controls, DEL, zero-width, bidirectional
// controls, the Arabic letter mark and the BOM go. `<` and `>` are swapped for look-alikes, so nothing
// can close the <channel> envelope or open another.
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/g
const CONTROL = /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g

/** One line of text written by someone else (a note's description or name), safe to put in the block. */
export function cleanLine(s: string, cut: number): string {
  return String(s).replace(BREAKS, ' ').replace(CONTROL, '').replace(/</g, '‹').replace(/>/g, '›').replace(/\s+/g, ' ').trim().slice(0, cut).trim()
}

/** The block for these notes; '' when there are none. */
export function showBlock(notes: readonly ShownNote[]): string {
  const lines = notes.map(n => {
    const slug = cleanLine(n.slug, SLUG_CUT)
    const d = cleanLine(n.description, DESCRIPTION_CUT)
    return slug ? `- memory/${slug}.md${d ? `: ${d}` : ''}` : ''
  }).filter(Boolean)
  return lines.length ? [SHOW_START, SHOW_FIRST_LINE, ...lines, SHOW_END].join('\n') : ''
}

/** The text delivered: the message exactly as it is, then the block (if any) after a blank line. */
export function withBlock(content: string, block: string): string {
  return block ? `${content}\n\n${block}` : content
}

/** The notes of `picks` not shown within SHOW_REPEAT_MS before `now`. */
export function freshNotes(shownAt: ReadonlyMap<string, number>, picks: readonly ShownNote[], now: number, repeatMs = SHOW_REPEAT_MS): ShownNote[] {
  return picks.filter(p => {
    const t = shownAt.get(p.slug)
    return t === undefined || now - t >= repeatMs
  })
}

// What the dashboard's call page puts after spoken words (packages/talk-sdk/src/browser/conversation.ts,
// SPOKEN_SUFFIX; lib/talk/talk-journal.ts matches it the same way, by shape).
const SPOKEN = /\n\n\(spoken on [^\n]*\)\s*$/

/** A message spoken on a call in the dashboard: never held up. (A chat app's call says source_place="call".) */
export function isSpoken(text: string): boolean {
  return SPOKEN.test(text)
}

// ---- the wait ---------------------------------------------------------------------------------------

/** What the holder tells the picker about its picks, for the log line. */
export interface PickView { shown: string[]; late: boolean }

export interface HolderDeps {
  waitMs: number
  repeatMs?: number
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
  /**
   * Runs the pick for one message. Calls `onPicked` (once, before writing its log line) with what it
   * picked, and logs what that returns. May resolve without calling it (nothing sent, limit reached,
   * a failure). May throw or reject: that is a pick of nothing.
   */
  pick: (meta: Record<string, string>, onPicked: (picks: ShownNote[]) => PickView) => Promise<unknown>
  /** A wait ended: deliver now. Called on its own, never from inside `take`. */
  wake: () => void
  log?: (s: string) => void
}

interface Wait { key: string; thread: string; timer: unknown; ended: boolean }

/**
 * One message at a time waits for its pick. While it waits, nothing of this agent is delivered (the
 * caller asks `waiting` first): nothing overtakes it. When the wait ends (picks, nothing, a failure, or
 * the time is up) the caller is woken and delivers that message first (`due`), with its block. The
 * messages that came meanwhile then go without a pick of their own, until the caller has nothing left
 * to deliver (`idle`): no message waits for two picks in a row.
 */
export class NoteHolder {
  private open: Wait | null = null
  private ready: { key: string; thread: string; block: string } | null = null
  private after = false
  private readonly shownAt = new Map<string, number>()
  private settle: (() => void)[] = []

  constructor(private readonly d: HolderDeps) {}

  /** A message is waiting for its pick: deliver nothing now. */
  get waiting(): boolean { return this.open !== null }
  /** The message whose wait ended and that has not gone out yet: deliver it before any other. */
  get due(): { key: string; thread: string } | null { return this.ready ? { key: this.ready.key, thread: this.ready.thread } : null }

  /**
   * What to deliver for this message now, or null: it waits for its pick (the caller stops there and
   * leaves it unread, so a restart delivers it). `mayWait`: the picker would look at it (an owner's
   * typed message, not spoken on a call). `held`: it waited, so it needs no pick of its own after.
   */
  take(key: string, thread: string, content: string, meta: Record<string, string>, mayWait: boolean): { text: string; held: boolean } | null {
    if (this.ready?.key === key) return { text: withBlock(content, this.ready.block), held: true }
    if (this.open) return null
    if (!mayWait || this.after) return { text: content, held: false }
    this.begin(key, thread, meta)
    return null
  }

  /** The message went out. After one that waited, the ones that came meanwhile go without a wait. */
  delivered(key: string): void {
    if (this.ready?.key !== key) return
    this.ready = null
    this.after = true
  }

  /** Nothing is left to deliver: the next message may wait for its pick again. A due message not seen is let go. */
  idle(): void {
    if (this.open) return
    this.after = false
    this.ready = null
  }

  /** Resolves when no message is waiting. */
  settled(): Promise<void> {
    return this.open ? new Promise(r => this.settle.push(r)) : Promise.resolve()
  }

  private begin(key: string, thread: string, meta: Record<string, string>): void {
    const w: Wait = { key, thread, timer: null, ended: false }
    this.open = w
    const end = (block: string, how: string): void => {
      if (w.ended) return
      w.ended = true
      this.d.clearTimer(w.timer)
      this.open = null
      this.ready = { key, thread, block }
      this.d.log?.(`note pick for ${key.replace(/\n/g, ' ')}: ${how}`)
      const s = this.settle
      this.settle = []
      queueMicrotask(() => {
        for (const r of s) r()
        this.d.wake()
      })
    }
    w.timer = this.d.setTimer(() => end('', 'not in time, delivered without it'), this.d.waitMs)
    const onPicked = (picks: ShownNote[]): PickView => {
      if (w.ended) return { shown: [], late: true }
      const now = this.d.now()
      const fresh = freshNotes(this.shownAt, picks, now, this.d.repeatMs)
      const block = showBlock(fresh)
      const shown = block ? fresh.map(p => p.slug) : []
      for (const s of shown) this.shownAt.set(s, now)
      end(block, shown.length ? `${shown.length} shown` : 'nothing to show')
      return { shown, late: false }
    }
    let p: Promise<unknown>
    try {
      p = Promise.resolve(this.d.pick(meta, onPicked))
    } catch {
      p = Promise.resolve()
    }
    p.then(() => end('', 'no pick'), () => end('', 'the pick failed'))
  }
}
