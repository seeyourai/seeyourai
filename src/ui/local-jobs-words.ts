// The words the Computers page shows for "Jobs on this computer": the Auto share and count, and the room they leave now.

import { localShareWords, MAX_LOCAL_AT_ONCE } from '../lib/core/local-worker.ts'

export const autoWords = (s: { memoryPct: number; cpuPct: number; maxAtOnce?: number; room: number | null }): string =>
  `${localShareWords(s)}${s.room === null ? ' (one at a time: memory and load could not be read)' : ` (room for ${s.room} now)`}`

/** A share typed by the owner: a whole number 10-95, else null (not sent). */
export const shareOf = (text: string): number | null => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isInteger(n) && n >= 10 && n <= 95 ? n : null
}

/** A count of jobs at once typed by the owner: a whole number 1-16, else null (not sent). */
export const atOnceOf = (text: string): number | null => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= MAX_LOCAL_AT_ONCE ? n : null
}
