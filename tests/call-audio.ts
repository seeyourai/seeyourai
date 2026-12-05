// Synthetic phone audio for the call tests: PCM s16le 16 kHz mono, deterministic.
// Speech is a 220 Hz tone whose loudness rises and falls in syllables (8 a second), which is
// what turns.ts takes for talking; the room is a faint steady hiss; a cough is one short burst.

const RATE = 16_000

function pcm(ms: number, sample: (i: number) => number): Uint8Array {
  const n = Math.round((RATE * ms) / 1000)
  const out = new Uint8Array(n * 2)
  const dv = new DataView(out.buffer)
  for (let i = 0; i < n; i++) dv.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(sample(i) * 32767))), true)
  return out
}

/** A seeded hiss, so every run hears the same room. */
function hiss(seed: number) {
  let s = seed
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x7fffffff) * 2 - 1 }
}

export const room = (ms: number, level = 0.002, seed = 7): Uint8Array => {
  const r = hiss(seed)
  return pcm(ms, () => r() * level)
}

export const speech = (ms: number, loud = 0.3): Uint8Array => {
  const r = hiss(11)
  return pcm(ms, i => {
    const t = i / RATE
    const syllable = (t * 8) % 1 < 0.6 ? 1 : 0.08 // loud for 75 ms, soft for 50 ms
    return Math.sin(2 * Math.PI * 220 * t) * loud * syllable + r() * 0.002
  })
}

export const cough = (): Uint8Array => speech(180, 0.4)

/** Bytes cut into frames like a phone sends them (~40 ms each, odd sizes on purpose). */
export function chunks(bytes: Uint8Array, size = 1283): Uint8Array[] {
  const out: Uint8Array[] = []
  for (let at = 0; at < bytes.length; at += size) out.push(bytes.slice(at, at + size))
  return out
}
