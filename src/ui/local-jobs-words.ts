// The words the Computers page shows for "Jobs on this computer": the Auto share and the room it leaves now.

export const autoWords = (s: { memoryPct: number; cpuPct: number; room: number | null }): string =>
  `Auto: up to ${s.memoryPct}% memory, ${s.cpuPct}% CPU${s.room === null ? ' (one at a time: memory and load could not be read)' : ` (room for ${s.room} now)`}`

/** A share typed by the owner: a whole number 10-95, else null (not sent). */
export const shareOf = (text: string): number | null => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isInteger(n) && n >= 10 && n <= 95 ? n : null
}
