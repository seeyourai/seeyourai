// The phone call's audio, as it arrives on /ws/call: PCM s16le, 16 kHz, mono, in frames of any
// size. Cut into meter readings the turn detector knows (LEVEL_EVERY_MS each), timed by the
// SAMPLE COUNT, not by when the bytes arrived: a network burst is not a burst of speech.

import { LEVEL_EVERY_MS } from '../../../packages/talk-sdk/src/browser/level.ts'

export const CALL_SAMPLE_RATE = 16_000
/** Bytes per sample (s16le). */
const BYTES = 2
/** Samples per reading: the browser meter's cadence, so turns.ts sees what it sees in live talk. */
export const READING_SAMPLES = Math.round((CALL_SAMPLE_RATE * LEVEL_EVERY_MS) / 1000)

/** s16le bytes (an even number) → floats in -1..1. */
export function s16ToFloat(pcm: Uint8Array): Float32Array {
  const n = pcm.length >> 1
  const dv = new DataView(pcm.buffer, pcm.byteOffset, n * BYTES)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * BYTES, true) / 32768
  return out
}

/** A RIFF/WAVE file around s16le mono PCM: what the voice service's transcribe() takes. */
export function wavFromPcm(pcm: Uint8Array, sampleRate = CALL_SAMPLE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length)
  const dv = new DataView(out.buffer)
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  ascii(0, 'RIFF')
  dv.setUint32(4, 36 + pcm.length, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  dv.setUint32(16, 16, true)
  dv.setUint16(20, 1, true) // PCM
  dv.setUint16(22, 1, true) // mono
  dv.setUint32(24, sampleRate, true)
  dv.setUint32(28, sampleRate * BYTES, true)
  dv.setUint16(32, BYTES, true)
  dv.setUint16(34, 16, true)
  ascii(36, 'data')
  dv.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return out
}

export interface Reading {
  /** The reading's own bytes (s16le), for the clip. */
  pcm: Uint8Array
  /** Its loudness, as level.ts measures it. */
  samples: Float32Array
  /** ms since the call's first sample, at the END of this reading. */
  t: number
}

/** Bytes in, whole readings out. Keeps a partial reading (and an odd byte) for the next push. */
export function createFramer(sampleRate = CALL_SAMPLE_RATE, samplesPerReading = READING_SAMPLES) {
  const size = samplesPerReading * BYTES
  let carry = new Uint8Array(0)
  let samples = 0
  return {
    push(bytes: Uint8Array): Reading[] {
      const all = carry.length ? concat([carry, bytes]) : bytes
      const out: Reading[] = []
      let at = 0
      for (; at + size <= all.length; at += size) {
        const pcm = all.slice(at, at + size)
        samples += samplesPerReading
        out.push({ pcm, samples: s16ToFloat(pcm), t: (samples * 1000) / sampleRate })
      }
      carry = all.slice(at)
      return out
    },
    /** ms of audio taken so far (whole readings). */
    get ms(): number { return (samples * 1000) / sampleRate },
  }
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
