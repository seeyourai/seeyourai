// The QR encoder behind the "use it on your phone" card (src/ui/qr.ts). Known vectors for the
// error correction and the format/version bits, the fixed patterns, and a round trip: the
// matrix is read back the way a scanner would (format bits → mask → zigzag → blocks →
// Reed-Solomon check → byte-mode text).

import { describe, expect, test } from 'bun:test'
import { formatBits, qrMatrix, qrPath, rsRemainder, versionBits, type QrMatrix } from '../src/ui/qr.ts'

const bin = (n: number, w: number) => n.toString(2).padStart(w, '0')

describe('the parts with published values', () => {
  test('Reed-Solomon: the "HELLO WORLD" 1-M example', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
    expect(rsRemainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23])
  })
  test('format bits, level M, all eight masks', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(m => bin(formatBits(m), 15))).toEqual([
      '101010000010010', '101000100100101', '101111001111100', '101101101001011',
      '100010111111001', '100000011001110', '100111110010111', '100101010100000',
    ])
  })
  test('version bits', () => {
    expect(bin(versionBits(7), 18)).toBe('000111110010010100')
    expect(bin(versionBits(10), 18)).toBe('001010010011010011')
  })
})

// ---- a reader, written apart from the encoder ----

const ECC = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] }
const MASK = [
  (x: number, y: number) => (x + y) % 2 === 0, (_: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0, (x: number, y: number) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0, (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Which modules belong to a fixed pattern (finders + separators, timing, alignment, format, version). */
function reserved(ver: number): boolean[][] {
  const size = ver * 4 + 17
  const r = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const box = (x0: number, y0: number, w: number) => { for (let y = y0; y < y0 + w; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < size && y < size) r[y]![x] = true }
  box(0, 0, 9); box(size - 8, 0, 8); box(0, size - 8, 8)
  for (let i = 0; i < size; i++) { r[6]![i] = true; r[i]![6] = true }
  for (let i = 0; i < 8; i++) { r[8]![size - 1 - i] = true; r[size - 1 - i]![8] = true }
  const a = ALIGN[ver]!
  for (const ax of a) for (const ay of a) {
    if ((ax === 6 && ay === 6) || (ax === 6 && ay === a.at(-1)) || (ax === a.at(-1) && ay === 6)) continue
    box(ax - 2, ay - 2, 5)
  }
  if (ver >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { r[i]![size - 11 + j] = true; r[size - 11 + j]![i] = true }
  return r
}

function gfMul(a: number, b: number) { let p = 0; while (b) { if (b & 1) p ^= a; a <<= 1; if (a & 0x100) a ^= 0x11d; b >>= 1 } return p }
/** True when the codeword block has a zero syndrome at α^0..α^(ecc-1). */
function rsValid(block: number[], ecc: number): boolean {
  for (let i = 0, alpha = 1; i < ecc; i++, alpha = gfMul(alpha, 2)) {
    let s = 0
    for (const c of block) s = gfMul(s, alpha) ^ c
    if (s !== 0) return false
  }
  return true
}

function read(m: QrMatrix): string {
  const size = m.length
  const ver = (size - 17) / 4
  // Format bits from around the top-left finder, reading bit 14 first.
  const coords: [number, number][] = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]]
  let f = 0
  for (const [x, y] of coords) f = (f << 1) | (m[y]![x] ? 1 : 0)
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find(k => formatBits(k) === f)
  if (mask === undefined) throw new Error('format bits match no mask at level M')
  const fixed = reserved(ver)
  const bits: number[] = []
  let up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k
      for (const x of [col, col - 1]) if (!fixed[y]![x]) bits.push((m[y]![x] ? 1 : 0) ^ (MASK[mask]!(x, y) ? 1 : 0))
    }
    up = !up
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0))
  // De-interleave: short blocks first, each one data byte shorter.
  const nb = BLOCKS[ver]!, ecc = ECC[ver]!
  const total = bytes.length
  const shortLen = Math.floor(total / nb), longs = total % nb
  const blocks: number[][] = Array.from({ length: nb }, () => [])
  let p = 0
  for (let i = 0; i < shortLen + 1; i++) for (let b = 0; b < nb; b++) {
    const len = shortLen + (b >= nb - longs ? 1 : 0)
    const dataLen = len - ecc
    if (i < dataLen) blocks[b]!.push(bytes[p++]!)
  }
  for (let i = 0; i < ecc; i++) for (let b = 0; b < nb; b++) blocks[b]!.push(bytes[p++]!)
  const data: number[] = []
  for (const b of blocks) {
    if (!rsValid(b, ecc)) throw new Error('error correction does not check')
    data.push(...b.slice(0, b.length - ecc))
  }
  const dbits = data.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => (b >> i) & 1))
  const take = (from: number, n: number) => dbits.slice(from, from + n).reduce((a, b) => a * 2 + b, 0)
  if (take(0, 4) !== 0b0100) throw new Error('not byte mode')
  const cw = ver < 10 ? 8 : 16
  const len = take(4, cw)
  return new TextDecoder().decode(new Uint8Array(Array.from({ length: len }, (_, i) => take(4 + cw + i * 8, 8))))
}

describe('a code reads back', () => {
  const samples = [
    'http://127.0.0.1:4300/',
    'http://100.64.0.1:4300/',
    'https://demo-host.example.ts.invalid:4300/?from=phone',
    `http://demo-host.local:4300/${'x'.repeat(120)}`,
    'é ✓ 😀',
  ]
  for (const s of samples) {
    test(`${s.length} characters`, () => {
      const m = qrMatrix(s)
      expect(m.length % 4).toBe(1)
      expect(read(m)).toBe(s)
    })
  }

  test('the size grows with the text, 4 × version + 17', () => {
    expect(qrMatrix('hi').length).toBe(21)
    expect(qrMatrix('x'.repeat(30)).length).toBe(29)
    expect(qrMatrix('x'.repeat(150)).length).toBe(49) // version 8 holds 152 bytes at M
    expect(qrMatrix('x'.repeat(213)).length).toBe(57)
  })

  test('too long for version 10 is an error, not a broken code', () => {
    expect(() => qrMatrix('x'.repeat(214))).toThrow('too long')
  })

  test('the fixed patterns: finders, timing, the dark module', () => {
    const m = qrMatrix('http://127.0.0.1:4300/')
    const size = m.length
    const finder = (x0: number, y0: number) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const d = Math.max(Math.abs(x - 3), Math.abs(y - 3))
        expect(m[y0 + y]![x0 + x]).toBe(d !== 2)
      }
    }
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7)
    for (let i = 8; i < size - 8; i++) { expect(m[6]![i]).toBe(i % 2 === 0); expect(m[i]![6]).toBe(i % 2 === 0) }
    expect(m[size - 8]![8]).toBe(true)
  })

  test('the SVG path has one square per dark module, inside the quiet zone', () => {
    const m = qrMatrix('hi')
    const dark = m.flat().filter(Boolean).length
    const path = qrPath(m)
    expect(path.match(/M/g)!.length).toBe(dark)
    expect(path.startsWith('M4,4')).toBe(true)
  })
})
