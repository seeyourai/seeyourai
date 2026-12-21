// The tar.gz of an agent package (agent-package.ts): a writer and a STRICT reader, both in
// plain TypeScript, so the unpacking never hands a file name or a link to a program that would
// obey it. The reader takes regular files only. A link, a device, an extended header, an absolute
// path, a `..`, a backslash or an odd name is refused, and sizes are checked from the headers
// before a byte of data is taken, with the compressed stream's own output capped.

import { gunzipSync, gzipSync } from 'node:zlib'

export class TarError extends Error {}

export interface TarFile { path: string; data: Buffer }

const BLOCK = 512
const MAX_PATH = 255

/** A package path: relative, plain segments, forward slashes. Null when fine, else why not. */
export function badPackagePath(p: string): string | null {
  if (!p || p.length > MAX_PATH) return 'empty or too long'
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'absolute'
  if (p.includes('\\') || p.includes('\0') || /[\x00-\x1f\x7f]/.test(p)) return 'odd characters'
  for (const seg of p.split('/')) {
    if (!seg || seg === '.' || seg === '..') return seg === '..' ? 'goes up a folder' : 'empty or dot segment'
    if (Buffer.byteLength(seg) > 100) return 'a name is too long'
  }
  return null
}

const octal = (n: number, width: number): string => n.toString(8).padStart(width - 1, '0') + '\0'

function header(path: string, size: number): Buffer {
  const h = Buffer.alloc(BLOCK)
  let name = path
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', 156)
    prefix = name.slice(0, cut)
    name = name.slice(cut + 1)
    if (cut <= 0 || Buffer.byteLength(prefix) > 155 || Buffer.byteLength(name) > 100) throw new TarError(`path too long for the package: ${path}`)
  }
  h.write(name, 0, 100, 'utf8')
  h.write(octal(0o600, 8), 100)
  h.write(octal(0, 8), 108)
  h.write(octal(0, 8), 116)
  h.write(octal(size, 12), 124)
  h.write(octal(0, 12), 136) // mtime 0: the same files make the same bytes (and the same hash)
  h.fill(0x20, 148, 156)
  h.write('0', 156)
  h.write('ustar\0', 257)
  h.write('00', 263)
  h.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const b of h) sum += b
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
  return h
}

/** The files as one .tar.gz, in the order given. */
export function writeTarGz(files: readonly TarFile[]): Buffer {
  const parts: Buffer[] = []
  for (const f of files) {
    const bad = badPackagePath(f.path)
    if (bad) throw new TarError(`bad path ${JSON.stringify(f.path.slice(0, 80))}: ${bad}`)
    parts.push(header(f.path, f.data.length), f.data, Buffer.alloc((BLOCK - (f.data.length % BLOCK)) % BLOCK))
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  return gzipSync(Buffer.concat(parts), { level: 9 })
}

const field = (h: Buffer, from: number, len: number): string => {
  const raw = h.subarray(from, from + len)
  const end = raw.indexOf(0)
  return raw.subarray(0, end < 0 ? len : end).toString('utf8')
}

export interface TarLimits {
  /** Compressed bytes taken at most. */
  maxCompressed: number
  /** All files' bytes at most. */
  maxBytes: number
  maxFiles: number
}

/** Every file in the archive, or a TarError saying why it was refused. Nothing is written anywhere. */
export function readTarGz(gz: Buffer, lim: TarLimits): TarFile[] {
  if (gz.length > lim.maxCompressed) throw new TarError(`the package is ${gz.length} bytes compressed, over the ${lim.maxCompressed} allowed`)
  let tar: Buffer
  try {
    // Headers and padding on top of the data: bounded, and the stream is cut off at it.
    tar = gunzipSync(gz, { maxOutputLength: lim.maxBytes + (lim.maxFiles + 2) * BLOCK * 3 })
  } catch (e) {
    throw new TarError(`the package is not a valid or is a too large .tar.gz (${e instanceof Error ? e.message.slice(0, 80) : 'unreadable'})`)
  }
  const out: TarFile[] = []
  const seen = new Set<string>()
  let total = 0
  let at = 0
  for (;;) {
    if (at + BLOCK > tar.length) throw new TarError('the package ends without its end marker')
    const h = tar.subarray(at, at + BLOCK)
    if (h.every(b => b === 0)) break
    // The checksum, with its own field read as spaces.
    let sum = 0
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]!
    if (sum !== parseInt(field(h, 148, 8).trim() || 'x', 8)) throw new TarError('a header in the package is damaged')
    const type = String.fromCharCode(h[156] || 0x30)
    if (type !== '0') throw new TarError(`the package has an entry that is not a plain file (type '${type === '\0' ? '?' : type}'): links and special entries are refused`)
    const prefix = field(h, 345, 155)
    const path = prefix ? `${prefix}/${field(h, 0, 100)}` : field(h, 0, 100)
    const bad = badPackagePath(path)
    if (bad) throw new TarError(`the package has a path that is refused (${bad}): ${JSON.stringify(path.slice(0, 80))}`)
    if (seen.has(path)) throw new TarError(`the package names ${path} twice`)
    seen.add(path)
    const size = parseInt(field(h, 124, 12).trim() || 'x', 8)
    if (!Number.isInteger(size) || size < 0) throw new TarError(`a size in the package is damaged (${path})`)
    total += size
    if (total > lim.maxBytes) throw new TarError(`the package holds more than ${lim.maxBytes} bytes of files`)
    if (out.length + 1 > lim.maxFiles) throw new TarError(`the package holds more than ${lim.maxFiles} files`)
    const start = at + BLOCK
    if (start + size > tar.length) throw new TarError(`the package is cut short in ${path}`)
    out.push({ path, data: Buffer.from(tar.subarray(start, start + size)) })
    at = start + Math.ceil(size / BLOCK) * BLOCK
  }
  return out
}
