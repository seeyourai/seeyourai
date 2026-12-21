// A bot's own default voice, from its `memory/page.json`:
//   { "voice": { "name": "kokoro:af_heart", "pitch": 1.1, "rate": 0.95 } }
// The name must be installed on this computer, pitch and rate are clamped, and a missing, oversized,
// escaping or unparseable file means no preference. botDir must never come from a request.

import { open, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'

const PAGE_FILE = 'page.json'
export const PAGE_MAX_BYTES = 16 * 1024
const PITCH: readonly [number, number] = [0.5, 2]
const RATE: readonly [number, number] = [0.5, 2]

export interface BotVoice {
  /** An installed voice id, or null = the host's default voice. */
  name: string | null
  pitch: number | null
  rate: number | null
}

const NONE: BotVoice = { name: null, pitch: null, rate: null }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** Own fields only, on a null prototype: nothing is read off a prototype chain. */
const plain = (v: unknown): Record<string, unknown> => Object.assign(Object.create(null) as Record<string, unknown>, isObj(v) ? v : {})

/** Out of range is clamped; not a number is no preference. */
const num = (v: unknown, [lo, hi]: readonly [number, number]): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null

/** The voice section of an already parsed page.json (or of anything at all). Never throws. */
export function voiceOf(page: unknown, installedVoices: readonly string[]): BotVoice {
  const v = plain(plain(page).voice)
  const name = typeof v.name === 'string' && installedVoices.includes(v.name.trim()) ? v.name.trim() : null
  return { name, pitch: num(v.pitch, PITCH), rate: num(v.rate, RATE) }
}

/** <botDir>/memory/page.json parsed, or null when there is no usable one. */
async function readPage(botDir: string): Promise<unknown> {
  // The REAL memory dir is <real bot dir>/memory — a memory/ that is itself a
  // symlink to somewhere else does not count as inside.
  const memDir = join(await realpath(botDir), 'memory')
  const real = await realpath(join(botDir, 'memory', PAGE_FILE))
  if (!real.startsWith(memDir + sep)) return null
  const st = await stat(real)
  if (!st.isFile() || st.size > PAGE_MAX_BYTES) return null
  // Read through a capped buffer: the file may grow between stat and read.
  const fh = await open(real, 'r')
  try {
    const buf = Buffer.alloc(PAGE_MAX_BYTES + 1)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    if (bytesRead > PAGE_MAX_BYTES) return null
    return JSON.parse(buf.subarray(0, bytesRead).toString('utf8').replace(/^﻿/, ''))
  } finally {
    await fh.close()
  }
}

export async function botVoice(botDir: string, installedVoices: string[]): Promise<BotVoice> {
  try {
    return voiceOf(await readPage(botDir), installedVoices)
  } catch {
    return NONE
  }
}
