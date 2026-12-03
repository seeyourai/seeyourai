// Keep the screen on until the returned function is called: nobody touches it while
// talking hands-free, and a screen that goes dark ends live talk. The browser takes
// the lock back when it likes, so it is asked for again. Imports nothing.

const AGAIN_MS = 5000

export function domAwake(): () => void {
  let on = true
  let lock: WakeLockSentinel | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = async () => {
    clearTimeout(timer)
    if (!on || lock || document.hidden || !navigator.wakeLock) return
    try {
      const l = await navigator.wakeLock.request('screen')
      if (!on || lock) { void l.release().catch(() => { /* */ }); return }
      lock = l
      l.addEventListener('release', () => { if (lock === l) { lock = null; later() } })
    } catch { later() } // battery saver: without it the screen just sleeps as usual
  }
  const later = () => { clearTimeout(timer); if (on) timer = setTimeout(() => void ask(), AGAIN_MS) }
  const visible = () => void ask()
  document.addEventListener('visibilitychange', visible)
  void ask()
  return () => {
    on = false
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', visible)
    const l = lock
    lock = null
    void l?.release().catch(() => { /* */ })
  }
}
