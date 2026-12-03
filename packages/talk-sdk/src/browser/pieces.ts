// Speak the pieces of ONE reply (sentences.ts) in order, fetching one ahead and never more: the
// host renders one at a time. Rendering, playing and the clock are injected; imports nothing.
//
// ONE VOICE: when the host answers with its fallback engine, the rest of the reply is asked for
// in that engine too.
//
// NEVER QUIETLY SHORTER: a piece that fails quickly is tried once more, then skipped (`skip:
// false`: never skipped). When nothing has sounded yet, two in a row fail, it was the last, the
// host was slow to fail or refused (4xx, or `retry: false` on what it threw), a clip will not
// play, or nothing was heard for MAX_GAP_MS, what is left goes back to the caller to be said
// another way.
//
// PATIENT: a host that has not answered is at work, and waiting beats changing the voice.

/** A piece that failed is asked for again after this long. */
export const RETRY_AFTER_MS = 300
/** Only a failure that came within this is worth asking again for. */
export const QUICK_MS = 2000
/** The longest silence until the rest is given back: time for the host to start its engine and
 *  to render somebody else's longest text first (30 s each, at most). */
export const MAX_GAP_MS = 75_000

export interface RenderedPiece<C> {
  /** Whatever play() takes: a Blob, or the audio and its envelope. */
  clip: C
  /** The engine that spoke it (X-Voice-Engine). */
  engine?: string | null
  /** It is not the engine that was asked for (X-Voice-Fallback is there). */
  fellBack?: boolean
}

export interface PieceOutputs<C> {
  /**
   * Render one piece: the `index`th `of` them. `engine`: stay with this one (null = the voice's
   * own). Reject with the HTTP status as `status` when there is one; with `retry: false` (or a
   * 4xx status) it is not asked for again.
   */
  render(text: string, o: { engine: string | null; signal: AbortSignal; index: number; of: number }): Promise<RenderedPiece<C>>
  /** Play it; resolves when it has ended. Stopping the sound on abort is the page's. */
  play(clip: C): Promise<void>
  /** The first clip is about to sound. Once per reply. */
  onStart?(): void
  /** Infinity = wait however long it takes (there is no other way to say it). */
  maxGapMs?: number
  /**
   * A piece that cannot be had after its retry is stepped over when the next one can (true, the
   * default). false: never; what is left, from that piece on, goes back to the caller.
   */
  skip?: boolean
  setTimeout?(fn: () => void, ms: number): unknown
  clearTimeout?(t: unknown): void
}

/**
 * Resolves with what is left to be said ([] = all of it was said, or `signal` was
 * aborted). After an abort it settles at once, whatever render() and play() do.
 */
export async function playPieces<C>(pieces: readonly string[], out: PieceOutputs<C>, signal: AbortSignal): Promise<string[]> {
  const setT = out.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearT = out.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  if (signal.aborted) return []
  // Ours to abort as well: giving up must not leave a fetch running.
  const ac = new AbortController()
  let engine: string | null = null
  let sounded = false

  /** `p`, or null once aborted or after `ms`. */
  const orNull = <T>(p: Promise<T>, ms = Infinity): Promise<T | null> => new Promise((resolve, reject) => {
    const timer = ms === Infinity ? null : setT(() => settle(() => resolve(null)), ms)
    const off = () => settle(() => resolve(null))
    const settle = (fn: () => void) => {
      if (timer !== null) clearT(timer)
      ac.signal.removeEventListener('abort', off)
      fn()
    }
    if (ac.signal.aborted) { off(); return }
    ac.signal.addEventListener('abort', off)
    p.then(v => settle(() => resolve(v)), e => settle(() => reject(e)))
  })

  /** 'again': it failed in a way that may be over soon. null: not worth asking on. */
  const attempt = async (i: number): Promise<RenderedPiece<C> | 'again' | null> => {
    let quick = true
    const timer = setT(() => { quick = false }, QUICK_MS)
    try {
      const r = await orNull((async () => out.render(pieces[i]!, { engine, signal: ac.signal, index: i, of: pieces.length }))())
      if (!r) return null
      if (r.fellBack && r.engine) engine = r.engine
      return r
    } catch (err) {
      const { status, retry } = (err ?? {}) as { status?: unknown; retry?: unknown }
      const refused = retry === false || (typeof status === 'number' && status >= 400 && status < 500)
      return quick && !refused ? 'again' : null
    } finally { clearT(timer) }
  }
  const fetchOne = async (i: number): Promise<RenderedPiece<C> | 'again' | null> => {
    const first = await attempt(i)
    if (first !== 'again') return first
    await orNull(new Promise<void>(() => {}), RETRY_AFTER_MS)
    return ac.signal.aborted ? null : attempt(i)
  }
  /** Piece `i`, or the one after it if only that can be had (and skipping is allowed). */
  const fetchFrom = async (i: number): Promise<{ at: number; piece: RenderedPiece<C> } | null> => {
    for (let at = i; at < Math.min(pieces.length, sounded && out.skip !== false ? i + 2 : i + 1); at++) {
      const piece = await fetchOne(at)
      if (piece === null) return null
      if (piece !== 'again') return { at, piece }
    }
    return null
  }

  const abort = () => ac.abort()
  signal.addEventListener('abort', abort)
  try {
    let i = 0 // the first piece not said yet
    let ahead = fetchFrom(0)
    while (i < pieces.length) {
      const got = await orNull(ahead, out.maxGapMs ?? MAX_GAP_MS)
      if (signal.aborted) return []
      if (!got) return pieces.slice(i)
      if (!sounded) { sounded = true; try { out.onStart?.() } catch { /* a page's bug is not ours */ } }
      if (signal.aborted) return []
      i = got.at
      const playing = orNull((async () => out.play(got.piece.clip))()).then(() => true, () => false)
      ahead = fetchFrom(i + 1)
      const played = await playing
      if (!played) return pieces.slice(i)
      i++
    }
    return []
  } finally {
    signal.removeEventListener('abort', abort)
    ac.abort()
  }
}
