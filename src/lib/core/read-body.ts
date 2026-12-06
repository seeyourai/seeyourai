// A request body read into memory, refusing one over a cap WITHOUT buffering it first: by its
// Content-Length, and a chunked body at the cap. Each caller says what the refusal is, with its
// own error type and words. A peer's Response is read the same way (remote-chat-proxy.ts).

/** `declared` is the Content-Length when that alone was over the cap; null when the body was. */
export type TooBig = (declared: number | null) => Error

export async function readBodyUpTo(req: Pick<Request, 'headers' | 'body'>, max: number, tooBig: TooBig): Promise<Uint8Array> {
  const declared = Number(req.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) throw tooBig(declared)
  if (!req.body) return new Uint8Array(0)
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > max) {
      await reader.cancel().catch(() => {})
      throw tooBig(null)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(n)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.byteLength
  }
  return out
}
