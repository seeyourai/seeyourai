// How loud a clip is over time, worked out in the browser, for a host that does not
// send it along. A bonus: whatever goes wrong, the answer is null, and it never rejects.

import type { SpeechEnvelope } from './speaker.ts'

/** Decoding a longer clip is not worth it (a piece of speech is a sentence). */
const MAX_BYTES = 8_000_000
const WINDOW_MS = 20
/** Loudness needs no more; a low rate keeps the decoded clip small. */
const RATE = 8000

/** Loudness per window, 0..1; the loudest window is 1. All zero for silence. */
export function loudness(samples: ArrayLike<number>, rate: number, windowMs = WINDOW_MS): SpeechEnvelope {
  const n = Math.max(1, Math.round((rate * windowMs) / 1000))
  const out: number[] = []
  for (let i = 0; i < samples.length; i += n) {
    const end = Math.min(samples.length, i + n)
    let sum = 0
    for (let j = i; j < end; j++) sum += samples[j]! * samples[j]!
    out.push(Math.sqrt(sum / (end - i)))
  }
  const max = out.reduce((a, b) => Math.max(a, b), 0)
  // (Hiss is not speech: nothing is blown up to full size that is hardly there.)
  return { windowMs, envelope: out.map(v => (max < 0.004 ? 0 : Math.round((v / max) * 1000) / 1000)) }
}

export async function clipEnvelope(clip: Blob): Promise<SpeechEnvelope | null> {
  try {
    if (!clip.size || clip.size > MAX_BYTES) return null
    const bytes = await clip.arrayBuffer() // (a copy: the clip itself stays playable)
    const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes)
    return audio.length ? loudness(audio.getChannelData(0), audio.sampleRate) : null
  } catch { return null }
}
