// Waiting in a test: on a signal, never on the clock.
//
// A test that sleeps and then looks is slow when the sleep is long and flaky when it is
// not (a loaded CI runner is slower than any number you pick). So whatever a test waits
// for says when it changed (`ping`), and `until` looks again then, and only then. The
// timeout is a safety net, so that a broken test fails with a message instead of hanging:
// nothing waits it out, so it can be generous.

/** How long `until` waits before it gives up. Nothing passing ever waits this long. */
export const SAFETY_MS = 10_000

export class Changes {
  readonly #waiters = new Set<() => void>()

  /** The thing being watched changed: look again. */
  ping(): void {
    for (const w of [...this.#waiters]) w()
  }

  /** Resolves with what `pred` returns once that is truthy: now, or after a later ping. */
  until<T>(pred: () => T, what: string, ms = SAFETY_MS): Promise<NonNullable<T>> {
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        this.#waiters.delete(check)
      }
      const check = () => {
        try {
          const v = pred()
          if (v) {
            done()
            resolve(v as NonNullable<T>)
          }
        } catch (e) {
          done()
          reject(e)
        }
      }
      const timer = setTimeout(() => {
        done()
        reject(new Error(`timed out after ${ms}ms waiting for ${what}`))
      }, ms)
      this.#waiters.add(check)
      check()
    })
  }
}

/** Read a stream to its end, handing on each chunk as text; resolves at the end. */
export async function readText(stream: ReadableStream<Uint8Array> | null | undefined, onText: (s: string) => void): Promise<void> {
  if (!stream) return
  const dec = new TextDecoder()
  try {
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) onText(dec.decode(chunk, { stream: true }))
  } catch {
    // cancelled when the test ended
  }
}
