// Loudness envelope math on synthetic PCM (lib/voice/wav-envelope).

import { describe, expect, test } from 'bun:test'
import { NOISE_FLOOR, parseWav, WavError, wavEnvelope } from '../src/lib/voice/wav-envelope.ts'
import { makeWav } from './fixtures/wav.ts'

const tone = (n: number, sr: number, amp = 1, hz = 440) => Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr))
const silence = (n: number) => new Array<number>(n).fill(0)

describe('wavEnvelope', () => {
  test('silence is all zeros', () => {
    const e = wavEnvelope(makeWav(silence(24000)))
    expect(e.envelope.length).toBe(50)
    expect(e.envelope.every(v => v === 0)).toBe(true)
  })

  test('a full-scale tone is ~1 in every window', () => {
    const e = wavEnvelope(makeWav(tone(24000, 24000)))
    expect(e.envelope.length).toBe(50)
    for (const v of e.envelope) expect(v).toBeGreaterThan(0.98)
    expect(Math.max(...e.envelope)).toBe(1)
  })

  test('window count is ceil(frames / window) and duration is exact', () => {
    // 20 ms at 24 kHz = 480 frames. 1 s = 50 windows; 1 s + 1 frame = 51.
    expect(wavEnvelope(makeWav(tone(24000, 24000))).durationMs).toBe(1000)
    expect(wavEnvelope(makeWav(tone(24001, 24000))).envelope.length).toBe(51)
    expect(wavEnvelope(makeWav(tone(479, 24000))).envelope.length).toBe(1)
    // 22.05 kHz: 441 frames per window; 0.5 s = 11025 frames = 25 windows.
    const e = wavEnvelope(makeWav(tone(11025, 22050), { sampleRate: 22050 }))
    expect(e.envelope.length).toBe(25)
    expect(e.sampleRate).toBe(22050)
    expect(e.durationMs).toBe(500)
    expect(wavEnvelope(makeWav([])).envelope).toEqual([])
  })

  test('silence then tone: zeros, then ~1, normalized per clip', () => {
    // A quiet tone (-12 dBFS) still normalizes to 1: the loudest window of the clip.
    const e = wavEnvelope(makeWav([...silence(4800), ...tone(4800, 24000, 0.25)]))
    expect(e.envelope.length).toBe(20)
    expect(e.envelope.slice(0, 10).every(v => v === 0)).toBe(true)
    for (const v of e.envelope.slice(10)) expect(v).toBeGreaterThan(0.98)
  })

  test('a half-amplitude section reads ~0.5 against a full one', () => {
    const e = wavEnvelope(makeWav([...tone(4800, 24000, 1), ...tone(4800, 24000, 0.5)]))
    for (const v of e.envelope.slice(10)) expect(v).toBeCloseTo(0.5, 1)
  })

  test('noise below the floor is silence', () => {
    const e = wavEnvelope(makeWav(tone(4800, 24000, NOISE_FLOOR / 2)))
    expect(e.envelope.every(v => v === 0)).toBe(true)
  })

  test('stereo, 24-bit, 32-bit float and an extra chunk all parse', () => {
    const stereo = tone(9600, 24000).flatMap(s => [s, s])
    expect(wavEnvelope(makeWav(stereo, { channels: 2 })).envelope.length).toBe(20)
    expect(Math.min(...wavEnvelope(makeWav(tone(4800, 24000), { bits: 24 })).envelope)).toBeGreaterThan(0.98)
    expect(Math.min(...wavEnvelope(makeWav(tone(4800, 24000), { float: true })).envelope)).toBeGreaterThan(0.98)
    const info = parseWav(makeWav(tone(480, 24000), { extraChunk: true }))
    expect(info.frames).toBe(480)
  })

  test('a streamed data size (0xFFFFFFFF) falls back to the real length', () => {
    const w = makeWav(tone(960, 24000))
    new DataView(w.buffer).setUint32(40, 0xffffffff, true)
    expect(parseWav(w).frames).toBe(960)
  })

  test('not a WAV is a WavError', () => {
    expect(() => wavEnvelope(new Uint8Array([1, 2, 3]))).toThrow(WavError)
    expect(() => wavEnvelope(new TextEncoder().encode('RIFF....WAVEjunkjunk'))).toThrow(WavError)
  })
})
