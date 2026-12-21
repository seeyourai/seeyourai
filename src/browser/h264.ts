// Pure H.264 helpers for the live browser video: split an Annex B byte stream into access units
// (one per picture) at NAL boundaries, tell keyframes (IDR) from deltas, read the codec string out
// of the stream's SPS, and frame a picture for the socket (1-byte kind + payload).

/** The 1-byte kind in front of every binary message on the live view socket. */
export const KIND_JPEG = 1
export const KIND_PNG = 2
export const KIND_H264_DELTA = 3
export const KIND_H264_KEY = 4

export type FrameKind = typeof KIND_JPEG | typeof KIND_PNG | typeof KIND_H264_DELTA | typeof KIND_H264_KEY

/** One socket message: the kind byte, then the picture bytes. */
export function withKind(kind: FrameKind, bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 1)
  out[0] = kind
  out.set(bytes, 1)
  return out
}

export interface AccessUnit {
  /** Starts with an IDR picture: a decoder can begin here. */
  key: boolean
  /** Annex B bytes: any SPS/PPS/SEI in front, then the picture's slice. */
  data: Uint8Array
  /** `avc1.PPCCLL` from the SPS carried with this unit, when it has one. */
  codec?: string
}

const NAL_SLICE = 1
const NAL_IDR = 5
const NAL_SPS = 7

/** `avc1.PPCCLL` from an SPS NAL (the bytes after the 1-byte NAL header carry profile, constraints, level). */
export function codecFromSps(nal: Uint8Array): string | null {
  if (nal.length < 4 || (nal[0]! & 31) !== NAL_SPS) return null
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return `avc1.${hex(nal[1]!)}${hex(nal[2]!)}${hex(nal[3]!)}`
}

/**
 * Feed bytes as they arrive from the encoder; get whole access units back. A NAL is complete when the
 * next start code (00 00 01 or 00 00 00 01) is seen. The encoder is run with one slice per picture, so
 * a finished slice NAL (type 1 or 5) ends its access unit; SPS/PPS/SEI in front travel with it.
 */
export function createAuSplitter() {
  /** Bytes from the start of the access unit being built (always begins at a start code, once one was seen). */
  let buf = new Uint8Array(0)
  let codec: string | undefined

  /** The next start code at or after `from`: `at` is where it begins (counting a leading zero byte), `len` its length. */
  const nextStart = (from: number): { at: number; len: number } | null => {
    for (let i = from; i + 2 < buf.length; i++) {
      if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1) {
        return i > 0 && buf[i - 1] === 0 ? { at: i - 1, len: 4 } : { at: i, len: 3 }
      }
    }
    return null
  }

  return {
    push(chunk: Uint8Array): AccessUnit[] {
      if (buf.length === 0) buf = chunk.slice()
      else {
        const joined = new Uint8Array(buf.length + chunk.length)
        joined.set(buf, 0)
        joined.set(chunk, buf.length)
        buf = joined
      }
      const out: AccessUnit[] = []
      let auStart = -1
      let nal = -1 // offset of the header byte of the NAL being read
      let from = 0
      for (;;) {
        const sc = nextStart(from)
        if (!sc) break
        if (nal >= 0) {
          const type = buf[nal]! & 31
          if (type === NAL_SPS) codec = codecFromSps(buf.subarray(nal, sc.at)) ?? codec
          if (type === NAL_SLICE || type === NAL_IDR) {
            out.push({ key: type === NAL_IDR, data: buf.slice(auStart, sc.at), ...(codec ? { codec } : {}) })
            auStart = sc.at
          }
        } else {
          auStart = sc.at
        }
        nal = sc.at + sc.len
        from = nal
      }
      // Keep the unfinished access unit (or, before any start code, everything: one may straddle chunks).
      if (auStart > 0) buf = buf.slice(auStart)
      return out
    },
    /** Drop anything half-read (the encoder was restarted). */
    reset() {
      buf = new Uint8Array(0)
      codec = undefined
    },
  }
}
