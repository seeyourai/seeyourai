// Is a person using this computer now? By the last key or mouse input, never by who is signed in. Only how long ago it was is read:
// not which key, app, window or person.
//
//   macOS: HIDIdleTime of IOHIDSystem, from `ioreg`: no permission and no prompt. It is the time since the last input that came through the
//     system's input devices, so what a job does inside its own headless browser does not count.
//   Linux: GNOME's idle time, over the session bus, with systemd's `busctl`. Another desktop, or none, cannot be told.
//
// Cannot tell = nobody is there.

import { execCapture } from '../lib/core/proc.ts'
import { IN_USE_MS } from './in-use.ts'

/** It is read at most this often. */
export const LOOK_AT_PERSON_MS = 30_000

/** `ioreg`: how long ago the last input was, in ms (it says nanoseconds), or null. */
export function idleFromIoreg(text: string): number | null {
  const ns = /"HIDIdleTime" = (\d{1,20})\b/.exec(text)?.[1]
  return ns === undefined ? null : Math.floor(Number(ns) / 1e6)
}

/** `busctl`: "t 5321" is 5321 ms, or null. */
export function idleFromBusctl(text: string): number | null {
  const ms = /^t (\d{1,15})$/.exec(text.trim())?.[1]
  return ms === undefined ? null : Number(ms)
}

/** How long ago the last key or mouse input was here, in ms; null when it cannot be told. */
export async function lastInputAgo(os: NodeJS.Platform = process.platform): Promise<number | null> {
  const read = async (cmd: string[], parse: (text: string) => number | null) => {
    const r = await execCapture(cmd, { timeoutMs: 10_000, maxBytes: 256 * 1024 })
    return r.code === 0 ? parse(r.stdout) : null
  }
  if (os === 'darwin') return read(['/usr/sbin/ioreg', '-c', 'IOHIDSystem', '-r', '-k', 'HIDIdleTime', '-d', '1'], idleFromIoreg)
  // Never started for this question: a computer without GNOME just has no answer.
  if (os === 'linux') return read(['busctl', '--user', '--auto-start=no', 'call', 'org.gnome.Mutter.IdleMonitor', '/org/gnome/Mutter/IdleMonitor/Core', 'org.gnome.Mutter.IdleMonitor', 'GetIdletime'], idleFromBusctl)
  return null
}

export interface PersonWatch {
  /** Since when a person has been using this computer, or null. Reads it when the last reading is LOOK_AT_PERSON_MS old. */
  look(): Promise<number | null>
  /** The same, as it was last seen: reads nothing. */
  since(): number | null
  /** Not asked for any more: nothing is known. */
  forget(): void
}

export function watchPerson(o: { ago: () => Promise<number | null>; now: () => number }): PersonWatch {
  let readAt = -Infinity
  let last: number | null = null
  let since: number | null = null
  return {
    look: async () => {
      const t = o.now()
      if (t >= readAt && t - readAt < LOOK_AT_PERSON_MS) return since
      readAt = t
      const ago = await o.ago().catch(() => null)
      // A reading that failed (a very busy computer) changes nothing: the last input it knows of still runs out by itself.
      if (ago !== null && ago >= 0) {
        const input = t - ago
        if (last === null || since === null || input - last >= IN_USE_MS) since = input
        last = input
      }
      if (last === null || t - last >= IN_USE_MS) since = null
      return since
    },
    since: () => since,
    forget: () => { readAt = -Infinity; last = since = null },
  }
}
