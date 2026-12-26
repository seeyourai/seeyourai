// The small files that say who was told of something, so it is said once. Going quiet by mistake is the worst they can do,
// so a doubtful one (empty, damaged, from the future) counts as "nobody was told yet", and one that cannot be written
// stops no message: it is then said again now and then, never every minute.

import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from './atomic-write.ts'

/** After a try that failed, or whose end was never written down, the next one. */
export const TRY_AGAIN_MS = 10 * 60_000

// The markers this process could not write.
const unwritten = new Set<string>()

/** The text; null when there is none. One that is there and cannot be read is as doubtful as an empty one: ''. */
export const readMarker = (file: string): Promise<string | null> =>
  readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? null : ''))

/** Whole or not at all. False when it could not be written: then ask `mayRepeat` before telling. */
export async function writeMarker(file: string, text: string): Promise<boolean> {
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFileAtomic(file, text)
    unwritten.delete(file)
    return true
  } catch {
    unwritten.add(file)
    return false
  }
}

export async function clearMarker(file: string): Promise<boolean> {
  try {
    await rm(file, { force: true })
    unwritten.delete(file)
    return true
  } catch {
    unwritten.add(file)
    return false
  }
}

/** Is there a marker in this folder that this process could not write? */
export const unwrittenIn = (dir: string): boolean => [...unwritten].some(f => dirname(f) === dir)

/** The object in it; null when it holds none. */
export function markerObject(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** A time that has been; undefined for anything else, the future too (the clock was set back). */
export const past = (v: unknown, now: number): number | undefined => (typeof v === 'number' && v <= now ? v : undefined)

/** The same for a marker that is only a time. */
export const pastStamp = (text: string | null, now: number): number | undefined => (text?.trim() ? past(Number(text), now) : undefined)

/** Was it tried only just now? */
export const justTried = (tried: unknown, now: number): boolean => {
  const at = past(tried, now)
  return at !== undefined && now - at < TRY_AGAIN_MS
}

/**
 * With nowhere to write that it was said, the clock alone says when to say it: two minutes of every 61. Not of every 60,
 * or work that comes round every few minutes could miss them for ever.
 */
export const mayRepeat = (now: number): boolean => Math.floor(now / 60_000) % 61 < 2
