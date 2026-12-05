// PNG in, WebP out, with cwebp (libwebp's own encoder). There is no fallback on purpose: a second
// encoder would make slightly different files on different machines, and a picture that changes
// for no reason is noise in a pull request. Install it with `brew install webp` or
// `apt install webp`.

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const QUALITY = 88

export function cwebp(): string {
  const bin = Bun.which('cwebp')
  if (!bin) throw new Error('cwebp is not on PATH: install libwebp (`brew install webp`, or `apt install webp`)')
  return bin
}

let scratch: string | null = null

/** `png` as WebP bytes. */
export function encodeWebp(png: Uint8Array): Uint8Array {
  scratch ??= mkdtempSync(join(tmpdir(), 'seeyourai-media-'))
  const src = join(scratch, 'in.png')
  const out = join(scratch, 'out.webp')
  writeFileSync(src, png)
  const p = Bun.spawnSync([cwebp(), '-quiet', '-q', String(QUALITY), '-metadata', 'none', src, '-o', out], { stderr: 'pipe' })
  if (p.exitCode !== 0) throw new Error(`cwebp failed: ${p.stderr.toString().trim()}`)
  return readFileSync(out)
}
