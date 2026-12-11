// The live browser view's video player: WebCodecs H.264 with the rules the socket needs.
// Deltas are dropped until a key arrives, a decode error resets the decoder and asks for a key,
// and every decoded picture goes to `onPicture`, which draws it and closes it. The decoder is
// injected so tests can run it without a browser.

/** The codec checked before the viewer tells the server it can play video (High profile, level 5.1). */
export const PROBE_CODEC = 'avc1.640033'

export interface DecoderLike {
  state?: string
  configure: (cfg: { codec: string; optimizeForLatency: boolean }) => void
  decode: (chunk: unknown) => void
  close: () => void
}

export interface PlayerEnv {
  makeDecoder: (init: { output: (frame: PictureLike) => void; error: (e: unknown) => void }) => DecoderLike
  makeChunk: (init: { type: 'key' | 'delta'; timestamp: number; data: Uint8Array }) => unknown
}

export interface PictureLike {
  displayWidth: number
  displayHeight: number
  close: () => void
}

/** The browser's own WebCodecs, or null where there is none. */
export function browserPlayerEnv(): PlayerEnv | null {
  const g = globalThis as unknown as {
    VideoDecoder?: new (init: { output: (f: PictureLike) => void; error: (e: unknown) => void }) => DecoderLike
    EncodedVideoChunk?: new (init: { type: 'key' | 'delta'; timestamp: number; data: Uint8Array }) => unknown
  }
  const D = g.VideoDecoder
  const C = g.EncodedVideoChunk
  if (!D || !C) return null
  return { makeDecoder: init => new D(init), makeChunk: init => new C(init) }
}

/** Can this browser decode the stream the server makes? Asked once, on connect. */
export async function videoSupported(): Promise<boolean> {
  const D = (globalThis as unknown as { VideoDecoder?: { isConfigSupported?: (c: { codec: string; optimizeForLatency: boolean }) => Promise<{ supported?: boolean }> } }).VideoDecoder
  if (!D?.isConfigSupported || !browserPlayerEnv()) return false
  try {
    const r = await D.isConfigSupported({ codec: PROBE_CODEC, optimizeForLatency: true })
    return r.supported === true
  } catch {
    return false
  }
}

export interface VideoPlayerOpts {
  env: PlayerEnv
  /** A decoded picture. The player closes it after this returns. */
  onPicture: (picture: PictureLike) => void
  /** Decoding broke and was reset: ask the server for a key picture. */
  onNeedKey: () => void
}

/** Microseconds between pictures in the chunk timestamps. Only the order matters. */
const TICK_US = 33_333

export function createVideoPlayer(opts: VideoPlayerOpts) {
  let decoder: DecoderLike | null = null
  let codec: string | null = null
  let gotKey = false
  let ts = 0

  const drop = () => {
    const d = decoder
    decoder = null
    gotKey = false
    try { d?.close() } catch { /* already closed */ }
  }

  const open = (c: string) => {
    drop()
    codec = c
    const d = opts.env.makeDecoder({
      output: picture => {
        try { opts.onPicture(picture) } finally { picture.close() }
      },
      error: () => {
        // A broken decoder is discarded; the next key (asked for now) starts a fresh one.
        if (decoder === d) { drop(); opts.onNeedKey() }
      },
    })
    decoder = d
    d.configure({ codec: c, optimizeForLatency: true })
  }

  return {
    /** The stream's codec (from its SPS). A change starts a new decoder. */
    configure(c: string) {
      if (c === codec && decoder) return
      open(c)
    },
    /** One H.264 picture. Deltas before the first key are dropped. */
    decode(key: boolean, data: Uint8Array) {
      if (!decoder) {
        // No config message yet, or the decoder was reset: a key can start one with the last known codec.
        if (!key || !codec) return
        open(codec)
      }
      if (!gotKey) {
        if (!key) return
        gotKey = true
      }
      try {
        decoder!.decode(opts.env.makeChunk({ type: key ? 'key' : 'delta', timestamp: (ts += TICK_US), data }))
      } catch {
        drop()
        opts.onNeedKey()
      }
    },
    /** Back to nothing, e.g. when the socket drops. */
    reset() {
      drop()
      codec = null
    },
    get ready(): boolean { return decoder !== null && gotKey },
  }
}
