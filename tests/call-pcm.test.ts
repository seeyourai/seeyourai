// lib/call/pcm: the call's audio cut into meter readings by the sample clock, and a clip
// wrapped as a WAV the voice service takes.

import { describe, expect, test } from 'bun:test'
import { createFramer, READING_SAMPLES, s16ToFloat, wavFromPcm } from '../src/lib/call/pcm.ts'
import { parseWav } from '../src/lib/voice/wav-envelope.ts'
import { chunks, speech } from './call-audio.ts'

describe('call pcm', () => {
  test('s16le → floats', () => {
    const b = new Uint8Array([0x00, 0x80, 0xff, 0x7f, 0x00, 0x00])
    expect(Array.from(s16ToFloat(b))).toEqual([-1, 32767 / 32768, 0])
  })

  test('a clip as WAV is 16 kHz mono 16-bit, every sample kept', () => {
    const pcm = speech(250)
    const w = parseWav(wavFromPcm(pcm))
    expect(w).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16, format: 1, dataOffset: 44, dataLength: pcm.length })
    expect(w.frames).toBe(4000)
  })

  test('readings are timed by the samples, whatever the frame sizes, and nothing is lost', () => {
    const audio = speech(1000)
    const f = createFramer()
    const readings = chunks(audio, 777).flatMap(c => f.push(c)) // odd sizes split samples in half
    expect(READING_SAMPLES).toBe(528)
    expect(readings.length).toBe(Math.floor(16_000 / 528))
    expect(readings[0]!.t).toBe(33)
    expect(readings.at(-1)!.t).toBe(readings.length * 33)
    // The readings' bytes are the stream's bytes, in order.
    const joined = new Uint8Array(readings.length * 1056)
    readings.forEach((r, i) => joined.set(r.pcm, i * 1056))
    expect(joined).toEqual(audio.slice(0, joined.length))
    expect(f.ms).toBe(readings.length * 33)
  })
})
