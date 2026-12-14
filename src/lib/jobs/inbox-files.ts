// Files an owner sends to a clone that runs on a worker. Their bytes ride in the job's inbox message (InboxFile, job-files.ts); the worker
// saves them in the job's own folder and the clone is told where, with the same marker line a chat attachment gets (chat-markers.ts).

import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { markerLine } from '../channels/chat-markers.ts'
import type { InboxFile } from './job-files.ts'

/** A file name that is safe on any disk: no folders, no leading dots, no odd characters. */
export function safeInboxName(raw: string): string {
  const base = String(raw ?? '').split(/[\\/]/).pop() ?? ''
  const clean = base.replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').trim().slice(0, 100)
  return clean || 'file'
}

/** Save each file under `<jobDir>/attachments/` and return one marker line per file. A file that cannot be written is left out. */
export async function saveInboxFiles(jobDir: string, n: number, files: InboxFile[]): Promise<string[]> {
  const dir = join(jobDir, 'attachments')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // The job can write in its own folder: a link planted here would send the worker's write somewhere the job itself may not go.
  if (!(await lstat(dir)).isDirectory()) return []
  const lines: string[] = []
  for (const [i, f] of files.entries()) {
    const name = safeInboxName(f.name)
    const path = join(dir, `${n}-${i + 1}-${name}`)
    try {
      const bytes = Buffer.from(f.data, 'base64')
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx' }) // never through a file or link already there
      lines.push(markerLine(f.type.startsWith('image/') ? 'image' : 'file', path, name, bytes.length))
    } catch { /* skipped: the clone is not told of a file that is not there */ }
  }
  return lines
}
