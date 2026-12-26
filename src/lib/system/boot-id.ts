// Which start of the computer this is, by the system's own id: the same until it restarts, whatever the clock does.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { uptime } from 'node:os'

const SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The id as the system wrote it, or null for anything that is not one. */
export function parseBootId(text: string | null | undefined): string | null {
  const id = (text ?? '').trim().toLowerCase()
  return SHAPE.test(id) ? id : null
}

/** Null when the system does not say: then nothing counts as "the same start", and the owner hears. */
export function bootId(): string | null {
  try {
    if (process.platform === 'linux') return parseBootId(readFileSync('/proc/sys/kernel/random/boot_id', 'utf8'))
    // By its full path: a service's PATH may not have /usr/sbin.
    if (process.platform === 'darwin') return parseBootId(spawnSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', timeout: 2000 }).stdout)
  } catch { /* not known */ }
  return null
}

/** How long the computer has been on: a time that is the same for every process and that setting the clock does not move. */
export function computerUpMs(): number {
  try {
    // 0 where the system does not say: a time that stands still would make nothing overdue.
    const up = uptime() * 1000
    if (up > 0) return up
  } catch { /* not known */ }
  return Date.now()
}
