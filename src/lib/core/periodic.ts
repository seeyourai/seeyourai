// Something done every so often inside a long-running program.

const toStderr = (line: string): void => void process.stderr.write(`${line}\n`)

/** What startPeriodic keeps time by; a test passes a fake one. */
export interface IntervalClock {
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(timer: unknown): void
}
const realClock: IntervalClock = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: t => clearInterval(t as ReturnType<typeof setInterval>),
}

/** Run `fn` every `everyMs`, never two at once; a failure is reported and the next run still happens. Returns stop(). */
export function startPeriodic(fn: () => Promise<unknown>, everyMs: number, report: (line: string) => void = toStderr, clock: IntervalClock = realClock): () => void {
  let running = false
  const timer = clock.setInterval(() => {
    if (running) return
    running = true
    void (async () => {
      try {
        await fn()
      } catch (err) {
        report(`daemon: periodic check failed: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        running = false
      }
    })()
  }, everyMs)
  ;(timer as { unref?: () => void }).unref?.()
  return () => clock.clearInterval(timer)
}
