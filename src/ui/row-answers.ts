// What a waiting row shows while the owner's answer to it is on its way, and after: a spinner on the pressed button, then
// "Added to Helper Bot's instructions" for a moment, or the refusal. Kept per row, so the other rows stay usable, and kept
// apart from the list the page polls: a refused row leaves that list, and the owner must still see why.
// No React here (the hook is useRowAnswers in components/LearningReview.tsx), so the tests run it as it is.

export type RowButton = 'accept' | 'decline' | 'keep' | 'drop'

/** What to say about one press. Without them the row is only switched off while it runs. */
export interface AnswerWords {
  button: RowButton
  /** "Adding…" */
  doing: string
  /** "Added to Helper Bot's instructions", from what the dashboard answered. */
  done: (result: unknown) => string
  /** "Not added" */
  failed: string
}

export interface RowAnswer {
  phase: 'busy' | 'done' | 'refused'
  button?: RowButton
  text: string
  /** What to do next (a refusal). */
  next?: string
  /** The row is not in the list any more: only the message is left to read. */
  gone?: true
}

/** How long the row says "Added to ..." before it goes. */
export const DONE_MS = 2500

const LABEL: Record<RowButton, string> = { accept: 'Accept', decline: 'Decline', keep: 'Keep', drop: 'Drop' }
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`)

/** Why it was refused, and what to do next, in plain words. */
export function refusalWords(e: unknown, words?: Pick<AnswerWords, 'button' | 'failed'>): { text: string; next: string } {
  const failed = words?.failed ?? 'That did not work'
  const again = words ? `press ${LABEL[words.button]} again` : 'try again'
  const said = e instanceof Error ? e.message : String(e)
  // An answer from the dashboard carries its HTTP status (api.ts ApiError).
  const status = e instanceof Error && 'status' in e ? Number(e.status) : 0
  if (status) {
    if (status === 401 || status === 403) return { text: sentence(`${failed}: ${said}`), next: `Sign in as the owner on this dashboard, then ${again}.` }
    if (status >= 500) return { text: sentence(`${failed}: ${said}`), next: `Something went wrong on the computer. Wait a moment, then ${again}.` }
    if (/press \w+ again/i.test(said)) return { text: sentence(`${failed}: ${said}`), next: '' }
    const clear = words?.button === 'accept' ? ', or press Decline to clear it' : ''
    return { text: sentence(`${failed}: ${said}`), next: `When that is fixed, ${again}${clear}.` }
  }
  if (e instanceof TypeError && /fetch|network|load failed/i.test(said)) return { text: 'The dashboard did not answer, so this may not be saved.', next: `Check the connection, then ${again}.` }
  return { text: sentence(`${failed}: ${said}`), next: `You can ${again}.` }
}

interface Kept<R> { row: R; at: number; answer: RowAnswer | null }

export interface RowAnswers<R> {
  /** Run one press on a row. */
  act: (key: string, run: () => Promise<unknown>, words?: AnswerWords) => Promise<void>
  /** The rows to draw: the polled ones, without those just answered, and with those that left the list but still have something to say, each at its old place. */
  rows: (polled: readonly R[]) => R[]
  of: (key: string) => RowAnswer | undefined
  /** The owner has read it. */
  dismiss: (key: string) => void
}

export function rowAnswers<R>(o: { keyOf: (r: R) => string; changed: () => void; reload: () => void; later?: (fn: () => void, ms: number) => void }): RowAnswers<R> {
  const later = o.later ?? ((fn, ms) => { setTimeout(fn, ms) })
  /** `answer: null`: answered and shown; the row stays out even while the page still has the old list. */
  const kept = new Map<string, Kept<R>>()
  let drawn: R[] = []
  let listed = new Set<string>()
  const set = (key: string, answer: RowAnswer | null) => { const k = kept.get(key); if (k) { kept.set(key, { ...k, answer }); o.changed() } }
  return {
    act: async (key, run, words) => {
      if (kept.get(key)?.answer?.phase === 'busy') return
      const at = drawn.findIndex(r => o.keyOf(r) === key)
      if (at < 0) return
      kept.set(key, { row: drawn[at]!, at, answer: { phase: 'busy', text: words?.doing ?? '', ...(words ? { button: words.button } : {}) } })
      o.changed()
      try {
        const result = await run()
        if (words) { set(key, { phase: 'done', text: words.done(result) }); later(() => set(key, null), DONE_MS) }
        else { kept.delete(key); o.changed() }
      } catch (e) {
        set(key, { phase: 'refused', ...(words ? { button: words.button } : {}), ...refusalWords(e, words) })
      }
      o.reload()
    },
    rows: polled => {
      listed = new Set(polled.map(o.keyOf))
      const out = polled.filter(r => { const k = kept.get(o.keyOf(r)); return !k || k.answer !== null })
      for (const [key, k] of [...kept].sort((a, b) => a[1].at - b[1].at)) if (k.answer && !listed.has(key)) out.splice(Math.min(k.at, out.length), 0, k.row)
      return (drawn = out)
    },
    of: key => {
      const a = kept.get(key)?.answer
      return a ? (a.phase === 'refused' && !listed.has(key) ? { ...a, gone: true } : a) : undefined
    },
    dismiss: key => set(key, null),
  }
}
