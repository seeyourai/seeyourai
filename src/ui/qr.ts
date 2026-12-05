// A QR code for a short text (the dashboard's address, for a phone to scan). Byte mode, error
// correction level M, versions 1-10 (up to 213 bytes), the mask with the lowest penalty: the
// method of ISO/IEC 18004, after Project Nayuki's QR Code generator (MIT). Pure, no DOM; the page
// draws the matrix as an SVG (components/QrCode.tsx).

/** The modules, row by row: true = dark. Square, 4 × version + 17 a side, without the quiet zone. */
export type QrMatrix = boolean[][]

// Level M, by version (index 0 unused): error correction codewords per block, and blocks.
const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
const MAX_VERSION = 10
/** Level M in the format information. */
const ECL_BITS = 0

/** How many modules hold data and error correction in a version (all but the patterns). */
function rawModules(ver: number): number {
  let n = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2
    n -= (25 * align - 10) * align - 55
    if (ver >= 7) n -= 36
  }
  return n
}

const dataCodewords = (ver: number): number => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver]! * BLOCKS[ver]!

// ---- Reed-Solomon over GF(2^8), polynomial 0x11D ----

function gfMul(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

function rsDivisor(degree: number): number[] {
  const out = new Array<number>(degree).fill(0)
  out[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = gfMul(out[j]!, root)
      if (j + 1 < degree) out[j]! ^= out[j + 1]!
    }
    root = gfMul(root, 0x02)
  }
  return out
}

/** The error correction codewords for `data`, `degree` of them. Exported for its test. */
export function rsRemainder(data: readonly number[], degree: number): number[] {
  const div = rsDivisor(degree)
  const out = new Array<number>(degree).fill(0)
  for (const b of data) {
    const factor = b ^ out.shift()!
    out.push(0)
    div.forEach((c, i) => { out[i]! ^= gfMul(c, factor) })
  }
  return out
}

// ---- the bits that are not data ----

/** The 15 format bits for level M and a mask (BCH(15,5), masked with 0x5412). Exported for its test. */
export function formatBits(mask: number): number {
  const data = (ECL_BITS << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

/** The 18 version bits (BCH(18,6)), for version 7 and up. Exported for its test. */
export function versionBits(ver: number): number {
  let rem = ver
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (ver << 12) | rem
}

function alignmentPositions(ver: number): number[] {
  if (ver === 1) return []
  const n = Math.floor(ver / 7) + 2
  const step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2
  const out = [6]
  for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos)
  return out
}

const bit = (x: number, i: number): boolean => ((x >>> i) & 1) !== 0

// ---- the code ----

/** The QR code for `text` (UTF-8). Throws when it is longer than version 10 holds. */
export function qrMatrix(text: string): QrMatrix {
  const bytes = [...new TextEncoder().encode(text)]
  let ver = 1
  // Mode (4 bits) + count (8 bits to version 9, 16 from 10) + the bytes.
  const need = (v: number) => 4 + (v < 10 ? 8 : 16) + bytes.length * 8
  while (ver <= MAX_VERSION && need(ver) > dataCodewords(ver) * 8) ver++
  if (ver > MAX_VERSION) throw new Error(`too long for a QR code here (${bytes.length} bytes)`)

  // The data bits, then the terminator, padding to a byte and the pad bytes.
  const bits: number[] = []
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1) }
  put(0b0100, 4)
  put(bytes.length, ver < 10 ? 8 : 16)
  for (const b of bytes) put(b, 8)
  const capacity = dataCodewords(ver) * 8
  put(0, Math.min(4, capacity - bits.length))
  put(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))

  // Split into blocks, add each one's error correction, and interleave.
  const blocks = BLOCKS[ver]!
  const ecc = ECC_PER_BLOCK[ver]!
  const raw = Math.floor(rawModules(ver) / 8)
  const short = blocks - (raw % blocks)
  const shortLen = Math.floor(raw / blocks)
  const all: number[][] = []
  for (let i = 0, k = 0; i < blocks; i++) {
    const dat = data.slice(k, k + shortLen - ecc + (i < short ? 0 : 1))
    k += dat.length
    const rs = rsRemainder(dat, ecc)
    if (i < short) dat.push(0)
    all.push([...dat, ...rs])
  }
  const codewords: number[] = []
  for (let i = 0; i < all[0]!.length; i++) {
    all.forEach((b, j) => { if (i !== shortLen - ecc || j >= short) codewords.push(b[i]!) })
  }

  // The function patterns.
  const size = ver * 4 + 17
  const modules: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const set = (x: number, y: number, dark: boolean) => { modules[y]![x] = dark; fixed[y]![x] = true }
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy
      const d = Math.max(Math.abs(dx), Math.abs(dy))
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4)
    }
  }
  const align = alignmentPositions(ver)
  const last = align.length - 1
  align.forEach((ax, i) => align.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }))
  const drawFormat = (mask: number) => {
    const f = formatBits(mask)
    for (let i = 0; i <= 5; i++) set(8, i, bit(f, i))
    set(8, 7, bit(f, 6)); set(8, 8, bit(f, 7)); set(7, 8, bit(f, 8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(f, i))
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(f, i))
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(f, i))
    set(8, size - 8, true)
  }
  drawFormat(0) // reserves the area; drawn again with the chosen mask
  if (ver >= 7) {
    const v = versionBits(ver)
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3), b = Math.floor(i / 3)
      set(a, b, bit(v, i)); set(b, a, bit(v, i))
    }
  }

  // The codewords, in the zigzag, two columns at a time, skipping the timing column.
  let i = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert
        if (!fixed[y]![x] && i < codewords.length * 8) {
          modules[y]![x] = bit(codewords[i >>> 3]!, 7 - (i & 7))
          i++
        }
      }
    }
  }

  // Each mask, scored; the lowest penalty wins.
  const flip = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (!fixed[y]![x] && MASKS[mask]!(x, y)) modules[y]![x] = !modules[y]![x]
    }
  }
  let best = 0
  let bestScore = Infinity
  for (let m = 0; m < 8; m++) {
    flip(m); drawFormat(m)
    const s = penalty(modules)
    if (s < bestScore) { best = m; bestScore = s }
    flip(m)
  }
  flip(best); drawFormat(best)
  return modules
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** The standard penalty: runs of one colour, 2×2 blocks, finder-like runs, and dark/light balance. */
function penalty(m: QrMatrix): number {
  const size = m.length
  let score = 0
  const finder = [true, false, true, true, true, false, true]
  const lines = (get: (a: number, b: number) => boolean) => {
    for (let a = 0; a < size; a++) {
      let run = 1
      for (let b = 1; b <= size; b++) {
        if (b < size && get(a, b) === get(a, b - 1)) { run++; continue }
        if (run >= 5) score += run - 2
        run = 1
      }
      // 1:1:3:1:1 with four light modules on one side (the quiet zone counts as light).
      for (let b = -4; b < size; b++) {
        const at = (k: number) => k >= 0 && k < size && get(a, k)
        if (!finder.every((d, k) => at(b + k) === d)) continue
        const before = [1, 2, 3, 4].every(k => !at(b - k))
        const after = [7, 8, 9, 10].every(k => !at(b + k))
        if (before || after) score += 40
      }
    }
  }
  lines((y, x) => m[y]![x]!)
  lines((x, y) => m[y]![x]!)
  let dark = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y]![x]) dark++
    if (x < size - 1 && y < size - 1 && m[y]![x] === m[y]![x + 1] && m[y]![x] === m[y + 1]![x] && m[y]![x] === m[y + 1]![x + 1]) score += 3
  }
  const total = size * size
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10
  return score
}

/** The dark modules as one SVG path, in module units, offset by the quiet zone `margin`. */
export function qrPath(m: QrMatrix, margin = 4): string {
  const parts: string[] = []
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) parts.push(`M${x + margin},${y + margin}h1v1h-1z`) }))
  return parts.join('')
}
