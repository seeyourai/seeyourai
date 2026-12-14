// `seeyourai index rebuild|check`: the history index (<home>/index/history.db), a rebuildable
// copy of where chat messages lie in the thread files. The files are the truth.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { threadsDir } from '../commands/chat.ts'
import { HistoryIndex, indexPathOf } from '../lib/channels/history-index.ts'
import { archiveFilesSync } from '../lib/core/segments.ts'
import { die, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const USAGE = 'usage: seeyourai index rebuild | check'

const index: Command = {
  name: 'index',
  startsDaemon: false,
  help: [
    '  seeyourai index rebuild                [whole computer] delete the history index and read every chat thread again to make it new (archives first); the thread files are not touched',
    '  seeyourai index check                  compare the index with the thread files (counts and a sample of message places); exits 1 on a difference',
  ],
  run: cmdIndex,
}

/** Every chat thread file of this computer: each live file and the archives of it. */
export function threadSources(home: string): string[] {
  const out: string[] = []
  let bots: string[] = []
  try { bots = readdirSync(join(home, 'channels')) } catch { return out }
  for (const bot of bots.sort()) {
    let dir: string
    try { dir = threadsDir(home, bot) } catch { continue }
    let names: string[] = []
    try { names = readdirSync(dir) } catch { continue }
    const ids = new Set(names.filter(n => n.endsWith('.jsonl') || n.endsWith('.archive')).map(n => n.replace(/\.(jsonl|archive)$/, '')))
    for (const id of [...ids].sort()) {
      const live = join(dir, `${id}.jsonl`)
      out.push(...archiveFilesSync(live))
      if (existsSync(live) && statSync(live).isFile()) out.push(live)
    }
  }
  return out
}

async function cmdIndex(args: string[]): Promise<void> {
  const verb = args[0]
  const out = (s: string) => process.stdout.write(s + '\n')
  const ix = new HistoryIndex(SEEYOURAI_HOME, { throttleMs: 0, busyMs: 3000 })
  try {
    if (verb === 'rebuild') {
      const files = threadSources(SEEYOURAI_HOME)
      const r = await ix.rebuild(files)
      if (!r.failed.length) {
        out(`Rebuilt ${indexPathOf(SEEYOURAI_HOME)}: ${r.indexed} thread files, ${r.messages} messages.`)
        return
      }
      out(`Rebuilt ${indexPathOf(SEEYOURAI_HOME)} only in part: ${r.indexed} of ${r.sources} thread files indexed, ${r.failed.length} failed, ${r.messages} messages.`)
      for (const f of r.failed) out(`FAILED: ${f}`)
      process.exitCode = 1
      return
    }
    if (verb === 'check') {
      if (!existsSync(indexPathOf(SEEYOURAI_HOME))) { out('There is no history index yet (it is made as chats are read). `seeyourai index rebuild` makes it now. Nothing to compare.'); return }
      const files = threadSources(SEEYOURAI_HOME)
      const r = await ix.check(files)
      out(`Checked ${r.sources} indexed files against the thread files.`)
      for (const p of r.problems) out(`DIFFERENT: ${p}`)
      for (const s of r.stale) out(`stale (indexed again on its next read): ${s}`)
      if (r.behind.length) out(`${r.behind.length} files have grown since they were indexed (fine: the index catches up).`)
      if (r.notIndexed.length) out(`${r.notIndexed.length} thread files are not indexed yet (fine: they are indexed when read, or by \`seeyourai index rebuild\`).`)
      if (r.problems.length) { process.exitCode = 1; return }
      out('OK: no difference.')
      return
    }
    die(USAGE)
  } finally { ix.close() }
}

export const indexCommands: Command[] = [index]
