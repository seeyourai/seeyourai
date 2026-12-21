// When a process started, read the same way whatever the reader's time zone and language: so a
// pid reused after a reboot is not taken for the process that had it.

import { readFileSync } from 'node:fs'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `ps -o lstart` as printed under LC_ALL=C TZ=UTC ("Tue Dec  2 04:15:03 2026"), in seconds since the epoch. */
export function parseLstartUtc(s: string): number | null {
  const m = /^[A-Z][a-z]{2}\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(s.trim())
  const mon = m ? MONTHS.indexOf(m[1] ?? '') : -1
  if (!m || mon < 0) return null
  return Date.UTC(Number(m[6]), mon, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) / 1000
}

/** What processStart reads; injectable for tests. */
export interface StartSources {
  platform?: NodeJS.Platform
  /** `ps -o lstart= -p <pid>` under LC_ALL=C TZ=UTC; null = no such process. */
  ps?: (pid: number) => string | null
  readFile?: (path: string) => string
  /** Clock ticks per second (getconf CLK_TCK). */
  hz?: () => number
}

function psLstartUtc(pid: number): string | null {
  // The same answer whatever the caller's time zone and language: the dashboard and the job it
  // starts (launchd gives it no TZ) must agree on it, or a live lock reads as another process's.
  const r = Bun.spawnSync(['ps', '-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, stdout: 'pipe', stderr: 'ignore' })
  return r.exitCode === 0 ? r.stdout.toString().trim() || null : null
}

let ticksPerSecond: number | undefined
function clockTicks(): number {
  if (ticksPerSecond === undefined) {
    let n = NaN
    try { n = Number(Bun.spawnSync(['getconf', 'CLK_TCK'], { stdout: 'pipe', stderr: 'ignore' }).stdout.toString().trim()) } catch { /* below */ }
    ticksPerSecond = n > 0 ? n : 100
  }
  return ticksPerSecond
}

/**
 * When a process started, in seconds since the epoch; null = cannot be told. Linux: its start in
 * clock ticks after boot (/proc/<pid>/stat field 22) plus the boot time (/proc/stat btime).
 * Elsewhere: `ps -o lstart` in UTC. Either way independent of the reader's time zone and locale.
 */
export function processStart(pid: number, src: StartSources = {}): number | null {
  try {
    if ((src.platform ?? process.platform) === 'linux') {
      const read = src.readFile ?? (p => readFileSync(p, 'utf8'))
      const stat = read(`/proc/${pid}/stat`)
      // Field 2, the name, is in parentheses and may hold spaces and ')': count from the last ')'.
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/) // from field 3
      const ticks = Number(fields[22 - 3])
      const boot = Number(/^btime\s+(\d+)\s*$/m.exec(read('/proc/stat'))?.[1])
      const hz = (src.hz ?? clockTicks)()
      return Number.isFinite(ticks) && Number.isFinite(boot) && hz > 0 ? boot + ticks / hz : null
    }
    const out = (src.ps ?? psLstartUtc)(pid)
    return out ? parseLstartUtc(out) : null
  } catch {
    return null
  }
}
