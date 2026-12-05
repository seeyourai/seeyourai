// Log lines: `[YYYY-MM-DD HH:MM:SS] message`, local time, appended to a file. A Logger is what
// most I/O code takes to say what it did.

import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

export function timestamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export interface Logger {
  (msg: string): Promise<void>
}

// To the log file, and to the console too if asked.
export function makeLogger(logFile: string, alsoConsole = false): Logger {
  return async (msg: string) => {
    const line = `[${timestamp()}] ${msg}\n`
    if (alsoConsole) process.stdout.write(line)
    await mkdir(dirname(logFile), { recursive: true })
    await appendFile(logFile, line)
  }
}

/** The last `bytes` of a log file, never more; '' when it cannot be read. */
export function tailFile(file: string, bytes = 32 * 1024): string {
  try {
    const size = statSync(file).size
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, len, size - len)
    } finally {
      closeSync(fd)
    }
    return buf.toString('utf8')
  } catch {
    return ''
  }
}
