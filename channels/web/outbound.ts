// Bot → human files for the web channel's `reply` tool: each file is COPIED into the bot's web
// attachments dir (the only place the dashboard serves from, and a bot's working files move)
// and the text gains `[attached image: <abs path in that dir>]`, see src/lib/channels/chat-markers.ts.
//
// Self-contained: this runs as its own process. Keep it in sync with chat.ts attachmentsDir(),
// attachmentExt() and attachmentMessage().

import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { basename, isAbsolute, join } from 'path'
import { randomBytes } from 'crypto'
import { allowsPath, describePolicy, type FilePolicy } from './file-policy.ts'

/** Same cap as the dashboard's /attach upload. */
export const MAX_OUT_BYTES = 25 * 1024 * 1024

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.avif', '.bmp', '.svg'])

/** Extension from the source name only, stripped to a safe charset (mirrors attachmentExt). */
export function outboundExt(src: string): string {
  const m = basename(String(src)).replace(/[^a-zA-Z0-9._-]/g, '').match(/\.([a-zA-Z0-9]{1,8})$/)
  return m ? `.${m[1]!.toLowerCase()}` : '.bin'
}

export interface Outbound {
  /** Absolute path of the copy inside the attachments dir. */
  path: string
  kind: 'image' | 'file'
}

/**
 * Open one source and read it from the same handle, so what was checked is what gets copied.
 *
 * Under a restricting policy the RESOLVED path is judged and opened with O_NOFOLLOW; with the
 * handle open it must still resolve to itself and to the handle's inode, which catches a folder
 * swapped for a symlink. Every refusal reads the same: it must not reveal whether a file
 * outside the folder exists.
 */
function readSource(s: string, policy: FilePolicy, budget: number): { data: Buffer; mode: number } {
  const refused = () => new Error(`files: '${s}' can't be sent. ${describePolicy(policy)}`)
  const limited = policy.kind !== 'any'
  let fd: number
  let path = s
  if (limited) {
    try {
      path = realpathSync(s)
    } catch {
      throw refused()
    }
    if (!allowsPath(policy, path)) throw refused()
  }
  try {
    // Non-blocking: a FIFO must fail the regular-file check, not hang the channel.
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (limited ? constants.O_NOFOLLOW : 0))
  } catch (e) {
    if (limited) throw refused()
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`files: '${s}' does not exist`)
    throw new Error(`files: '${s}' can't be read (${(e as NodeJS.ErrnoException).code ?? e})`)
  }
  try {
    const st = fstatSync(fd)
    if (limited) {
      try {
        const now = statSync(path)
        // nlink: a hard link inside the folder to a file outside it has no other tell.
        if (now.ino !== st.ino || now.dev !== st.dev || st.nlink > 1 || realpathSync(path) !== path) throw refused()
      } catch {
        throw refused()
      }
    }
    if (!st.isFile()) throw limited ? refused() : new Error(`files: '${s}' is not a regular file`)
    const tooBig = (n: number) => new Error(`files: ${Math.round(n / 1e6)}MB in total; the limit is ${MAX_OUT_BYTES / 1e6}MB`)
    if (st.size > budget) throw tooBig(MAX_OUT_BYTES - budget + st.size)
    // Never more than the size just checked, even if the file is growing.
    const data = Buffer.alloc(st.size)
    let n = 0
    while (n < data.length) {
      const got = readSync(fd, data, n, data.length - n, n)
      if (got === 0) break
      n += got
    }
    return { data: data.subarray(0, n), mode: st.mode & 0o777 }
  } finally {
    closeSync(fd)
  }
}

/** Copy each file into `attachmentsDir`. Throws, naming the path, if any one is unusable,
 *  BEFORE writing anything, so a reply is never half-sent. */
export function copyOutboundFiles(attachmentsDir: string, thread: string, files: unknown[], policy: FilePolicy): Outbound[] {
  const tid = String(thread).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'main'
  let budget = MAX_OUT_BYTES
  const read = files.map(f => {
    const s = String(f ?? '')
    if (!s || !isAbsolute(s)) throw new Error(`files: '${s}' is not an absolute path`)
    const r = readSource(s, policy, budget)
    budget -= r.data.length
    return { ...r, ext: outboundExt(s) }
  })
  mkdirSync(attachmentsDir, { recursive: true })
  const written: string[] = []
  try {
    return read.map(({ data, mode, ext }) => {
      // "-out-" says on disk that the bot sent it; the random tail avoids collisions.
      const dest = join(attachmentsDir, `${tid}-out-${randomBytes(4).toString('hex')}${ext}`)
      writeFileSync(dest, data, { flag: 'wx', mode })
      written.push(dest)
      return { path: dest, kind: IMAGE_EXT.has(ext) ? 'image' : 'file' }
    })
  } catch (e) {
    for (const w of written) try { unlinkSync(w) } catch { /* best effort */ }
    throw e
  }
}

/** The reply text with one marker line per file appended (mirrors attachmentMessage). */
export function withMarkers(text: string, out: Outbound[]): string {
  const lines = out.map(o => `[attached ${o.kind}: ${o.path}]`)
  return [text.trim(), ...lines].filter(Boolean).join('\n')
}
