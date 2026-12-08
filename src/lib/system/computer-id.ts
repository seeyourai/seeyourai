// A computer's permanent ID: made once, the first time anything asks, and kept in the install's home
// (`<home>/computer-id`). It is random, so it says nothing about the machine, and it is never derived from
// the hostname, so a rename of the computer, a new network name or a new address never changes it. Peers
// read it from /api/identity (and so /api/peers) to tell one computer from another whatever it is called.
// Copying a home to another computer copies the ID too: give the copy its own by deleting the file.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const COMPUTER_ID_FILE = 'computer-id'
/** `host_` and 32 hex digits: 128 random bits, as a bot ID has (lib/bot/bot-id.ts). */
export const COMPUTER_ID_RE = /^host_[0-9a-f]{32}$/

const fileOf = (home: string): string => join(home, COMPUTER_ID_FILE)

function readId(file: string): string | null {
  try {
    const text = readFileSync(file, 'utf8').trim()
    return COMPUTER_ID_RE.test(text) ? text : null
  } catch {
    return null
  }
}

/** This install's computer ID. Made on first use; the same on every later call. */
export function computerIdOf(home: string): string {
  const file = fileOf(home)
  const have = readId(file)
  if (have) return have
  mkdirSync(home, { recursive: true })
  const made = `host_${randomUUID().replaceAll('-', '')}`
  try {
    writeFileSync(file, `${made}\n`, { flag: 'wx', mode: 0o600 }) // never over another process's
    return made
  } catch (e) {
    // Someone made it between the read and the write: theirs stands. A file that is there but not an ID
    // is left alone (not ours to overwrite); then this run's ID is the one made.
    void e
    return readId(file) ?? made
  }
}
