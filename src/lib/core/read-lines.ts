// Reading a big file line by line, holding one line in memory.

import { open } from 'node:fs/promises'

const CHUNK = 256 * 1024
/** A longer line than this (a giant tool result) is skipped, not held: it can't be a line we want whole. */
const MAX_LINE = 8 * 1024 * 1024

/**
 * Call `onLine` for each complete line in [from, size), reading `CHUNK` bytes at a time.
 * Returns the offset after the last complete line. Holds at most one line in memory.
 */
export async function readLines(file: string, from: number, size: number, onLine: (line: Buffer) => void): Promise<number> {
  const fh = await open(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    let pos = from
    let consumed = from
    let carry: Buffer[] = []
    let carryLen = 0
    let skipping = false // inside a line longer than MAX_LINE
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos)
      if (bytesRead === 0) break
      let start = 0
      for (;;) {
        const nl = buf.indexOf(10, start)
        if (nl === -1 || nl >= bytesRead) break
        if (skipping) skipping = false
        else {
          const piece = buf.subarray(start, nl)
          onLine(carryLen ? Buffer.concat([...carry, piece]) : piece)
        }
        carry = []
        carryLen = 0
        consumed = pos + nl + 1
        start = nl + 1
      }
      if (start < bytesRead && !skipping) {
        carryLen += bytesRead - start
        if (carryLen > MAX_LINE) {
          carry = []
          carryLen = 0
          skipping = true
        } else carry.push(Buffer.from(buf.subarray(start, bytesRead)))
      }
      pos += bytesRead
    }
    return consumed
  } finally {
    await fh.close()
  }
}
