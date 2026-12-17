// The every-minute tick, run by the daemon while it is up. The LaunchAgent / crontab line stays as the
// fallback that starts the daemon after a reboot and ticks when the daemon is down. Both may tick the
// same minute: the tick lock (.watchdog/tick.lock) and the fired minute (.watchdog/tick-minute) make the
// second one fire nothing (tick.ts), so a schedule fires once.
//
// The tick runs as its own process (`seeyourai tick`, the same command the LaunchAgent runs), so a tick that
// throws, hangs or crashes cannot take the daemon down; one that runs past the timeout is killed.

export const DAEMON_TICK_TIMEOUT_MS = 5 * 60_000

export interface DaemonTickDeps {
  /** Runs one tick; resolves with its exit code. Must stop the tick when `signal` aborts. */
  run: (signal: AbortSignal) => Promise<number>
  timeoutMs?: number
  log?: (line: string) => void
}

export interface DaemonTick {
  /** One tick now. Never throws; a tick still running is not started again. Resolves true when it ran and exited 0. */
  tick(): Promise<boolean>
}

export function createDaemonTick(d: DaemonTickDeps): DaemonTick {
  const log = d.log ?? (() => {})
  let running = false
  let saidSkipped = false
  return {
    async tick() {
      if (running) {
        if (!saidSkipped) { saidSkipped = true; log('daemon tick: the last one is still running, skipped') }
        return false
      }
      saidSkipped = false
      running = true
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? DAEMON_TICK_TIMEOUT_MS)
      try {
        const run = d.run(ctl.signal)
        const stopped = new Promise<'timeout'>(r => ctl.signal.addEventListener('abort', () => r('timeout'), { once: true }))
        const code = await Promise.race([run, stopped])
        if (code === 'timeout') { log(`daemon tick: gave up after ${Math.round((d.timeoutMs ?? DAEMON_TICK_TIMEOUT_MS) / 1000)} s`); void run.catch(() => {}); return false }
        if (code !== 0) { log(`daemon tick: exited ${code}`); return false }
        return true
      } catch (err) {
        log(`daemon tick: ${err instanceof Error ? err.message : String(err)}`)
        return false
      } finally {
        clearTimeout(timer)
        running = false
      }
    },
  }
}

/** Calls `fn` at the start of every minute (aligned to the clock), until the returned stop() is called. */
export function everyMinute(fn: () => void, now: () => number = Date.now, wait: (ms: number, f: () => void) => { stop(): void } = (ms, f) => { const t = setTimeout(f, ms); t.unref?.(); return { stop: () => clearTimeout(t) } }): () => void {
  let stopped = false
  let current: { stop(): void } | null = null
  const arm = () => {
    if (stopped) return
    // A little past the boundary so the tick's own clock reads the new minute.
    current = wait(60_000 - (now() % 60_000) + 250, () => { arm(); try { fn() } catch { /* fn is failure-isolated by its caller */ } })
  }
  arm()
  return () => { stopped = true; current?.stop() }
}

/** The real run: spawn `<command...>` with SEEYOURAI_TICK_SOURCE=daemon; killed when `signal` aborts. */
export function spawnTick(command: string[], env: Record<string, string | undefined> = process.env, seeyouraiHome?: string): (signal: AbortSignal) => Promise<number> {
  return async signal => {
    // Its own process group, so a restart of the daemon (launchd kills the daemon's group) does not kill a
    // tick halfway; on timeout the whole group goes, not only the launcher script.
    const proc = Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true, env: { ...env, SEEYOURAI_TICK_SOURCE: 'daemon', ...(seeyouraiHome ? { SEEYOURAI_HOME: seeyouraiHome } : {}) } })
    const kill = () => {
      try { process.kill(-proc.pid, 'SIGKILL') } catch { /* already gone */ }
      try { proc.kill('SIGKILL') } catch { /* already gone */ }
    }
    signal.addEventListener('abort', kill, { once: true })
    return await proc.exited
  }
}
