// Loudness envelope of a WAV, for `speak?envelope=1` of the app talk API: a talking face needs
// "how loud is it now" without decoding the audio twice.
//
// RMS per window (20 ms by default), normalized so the LOUDEST window of this clip is 1: engines
// peak at different levels, and on an absolute scale a mouth would never fully open. Windows
// below NOISE_FLOOR (about -60 dBFS) are 0, so gaps between words close it.

export interface WavInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  /** 1 = integer PCM, 3 = IEEE float. */
  format: 1 | 3
  /** Byte offset and length of the sample data. */
  dataOffset: number
  dataLength: number
  /** Sample frames (one sample per channel each). */
  frames: number
}

export interface Envelope {
  sampleRate: number
  durationMs: number
  windowMs: number
  /** One value per window, 0..1, rounded to 3 decimals. The last window may be partial. */
  envelope: number[]
}

/** RMS below this (linear, full scale = 1) counts as silence: ~-60 dBFS. */
export const NOISE_FLOOR = 0.001

export class WavError extends Error {}

const ascii = (b: Uint8Array, at: number, s: string): boolean => {
  if (b.length < at + s.length) return false
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false
  return true
}

/** Parse a RIFF/WAVE header (walking chunks, so LIST/fact chunks are skipped). Throws WavError. */
export function parseWav(bytes: Uint8Array): WavInfo {
  if (!ascii(bytes, 0, 'RIFF') || !ascii(bytes, 8, 'WAVE')) throw new WavError('not a RIFF/WAVE file')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let off = 12
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null
  while (off + 8 <= bytes.length) {
    const size = dv.getUint32(off + 4, true)
    const body = off + 8
    if (ascii(bytes, off, 'fmt ')) {
      if (size < 16 || body + 16 > bytes.length) throw new WavError('truncated fmt chunk')
      let format = dv.getUint16(body, true)
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
      if (format === 0xfffe && size >= 26 && body + 26 <= bytes.length) format = dv.getUint16(body + 24, true)
      fmt = { format, channels: dv.getUint16(body + 2, true), sampleRate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) }
    } else if (ascii(bytes, off, 'data')) {
      if (!fmt) throw new WavError('data chunk before fmt chunk')
      if (fmt.format !== 1 && fmt.format !== 3) throw new WavError(`unsupported WAV format ${fmt.format} (PCM or float only)`)
      const okBits = fmt.format === 1 ? [8, 16, 24, 32] : [32]
      if (!okBits.includes(fmt.bits)) throw new WavError(`unsupported sample size ${fmt.bits} bits`)
      if (fmt.channels < 1 || fmt.sampleRate < 1) throw new WavError('bad channel count or sample rate')
      // A streamed writer may leave the size as 0 or 0xFFFFFFFF: trust the file's real length.
      const avail = bytes.length - body
      const length = size === 0 || size > avail ? avail : size
      const frameBytes = (fmt.bits / 8) * fmt.channels
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        bitsPerSample: fmt.bits,
        format: fmt.format as 1 | 3,
        dataOffset: body,
        dataLength: length - (length % frameBytes),
        frames: Math.floor(length / frameBytes),
      }
    }
    off = body + size + (size % 2) // chunks are word-aligned
  }
  throw new WavError('no data chunk')
}

/** One sample as -1..1. */
function sampleAt(dv: DataView, at: number, info: WavInfo): number {
  if (info.format === 3) return dv.getFloat32(at, true)
  switch (info.bitsPerSample) {
    case 8: return (dv.getUint8(at) - 128) / 128
    case 16: return dv.getInt16(at, true) / 32768
    case 24: {
      const v = dv.getUint8(at) | (dv.getUint8(at + 1) << 8) | (dv.getInt8(at + 2) << 16)
      return v / 8388608
    }
    default: return dv.getInt32(at, true) / 2147483648
  }
}

/** RMS per `windowMs` window, 0..1, all channels pooled. A trailing partial window is kept, so
 *  the envelope covers the whole clip. */
export function wavEnvelope(bytes: Uint8Array, windowMs = 20): Envelope {
  const info = parseWav(bytes)
  const windowFrames = Math.max(1, Math.round((info.sampleRate * windowMs) / 1000))
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const bps = info.bitsPerSample / 8
  const frameBytes = bps * info.channels
  const count = Math.ceil(info.frames / windowFrames)
  const rms = new Array<number>(count)
  let peak = 0
  for (let w = 0; w < count; w++) {
    const start = w * windowFrames
    const end = Math.min(info.frames, start + windowFrames)
    let sum = 0
    let n = 0
    for (let f = start; f < end; f++) {
      const base = info.dataOffset + f * frameBytes
      for (let c = 0; c < info.channels; c++) {
        const s = sampleAt(dv, base + c * bps, info)
        sum += s * s
        n++
      }
    }
    const r = n ? Math.sqrt(sum / n) : 0
    rms[w] = r
    if (r > peak) peak = r
  }
  const envelope = rms.map(r => (peak < NOISE_FLOOR || r < NOISE_FLOOR ? 0 : Math.round(Math.min(1, r / peak) * 1000) / 1000))
  return {
    sampleRate: info.sampleRate,
    durationMs: Math.round((info.frames / info.sampleRate) * 1000),
    windowMs,
    envelope,
  }
}
