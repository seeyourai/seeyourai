// Synthetic WAV builder for tests (envelope math, fake speech engines).

/** A WAV from float samples (interleaved when channels > 1). */
export function makeWav(samples: number[] | Float32Array, opts: { sampleRate?: number; channels?: number; bits?: 16 | 24 | 32; float?: boolean; extraChunk?: boolean } = {}): Uint8Array {
  const sr = opts.sampleRate ?? 24000
  const ch = opts.channels ?? 1
  const bits = opts.float ? 32 : (opts.bits ?? 16)
  const bps = bits / 8
  const extra = opts.extraChunk ? 8 + 4 : 0
  const dataLen = samples.length * bps
  const buf = new ArrayBuffer(44 + extra + dataLen)
  const dv = new DataView(buf)
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(at + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); dv.setUint32(4, 36 + extra + dataLen, true); str(8, 'WAVE')
  str(12, 'fmt '); dv.setUint32(16, 16, true)
  dv.setUint16(20, opts.float ? 3 : 1, true); dv.setUint16(22, ch, true)
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * bps, true)
  dv.setUint16(32, ch * bps, true); dv.setUint16(34, bits, true)
  let off = 36
  if (opts.extraChunk) { str(off, 'LIST'); dv.setUint32(off + 4, 4, true); str(off + 8, 'INFO'); off += 12 }
  str(off, 'data'); dv.setUint32(off + 4, dataLen, true); off += 8
  for (const s of samples) {
    const c = Math.max(-1, Math.min(1, s))
    if (opts.float) dv.setFloat32(off, c, true)
    else if (bits === 16) dv.setInt16(off, Math.round(c * 32767), true)
    else if (bits === 24) { const v = Math.round(c * 8388607); dv.setUint8(off, v & 0xff); dv.setUint8(off + 1, (v >> 8) & 0xff); dv.setInt8(off + 2, v >> 16) }
    else dv.setInt32(off, Math.round(c * 2147483647), true)
    off += bps
  }
  return new Uint8Array(buf)
}
