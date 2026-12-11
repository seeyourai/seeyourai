// `seeyourai memory-inbox`: review the notes Claude Code saved for an agent (lib/bot/memory-inbox-review.ts).
//
//   list [--bot NAME]                          the notes waiting, and any set aside for the owner
//   done <file> --as fold|drop|ask [--bot NAME]  settle one: fold/drop remove it, ask moves it to pending/
//
// Never starts a daemon. The agent is --bot, else the one whose session this is, else the folder you are in.

import { boardBot } from './board-cli.ts'
import { doneNote, listNotes, listPending, VERDICTS } from '../lib/bot/memory-inbox-review.ts'

export interface MemoryInboxCliDeps {
  home: string
  env: Record<string, string | undefined>
  cwd: string
  write: (s: string) => void
}

function flags(args: string[]): { positional: string[]; bot?: string; as?: string; error?: string } {
  const out: { positional: string[]; bot?: string; as?: string; error?: string } = { positional: [] }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '--bot' || a === '--as') {
      const v = args[++i]
      if (v === undefined) return { ...out, error: `${a} needs a value` }
      if (a === '--bot') out.bot = v; else out.as = v
    } else if (a.startsWith('--')) return { ...out, error: `unknown option '${a}'` }
    else out.positional.push(a)
  }
  return out
}

export async function runMemoryInboxCli(args: string[], d: MemoryInboxCliDeps): Promise<number> {
  const [verb, ...rest] = args
  const f = flags(rest)
  const fail = (m: string) => { d.write(`seeyourai memory-inbox: ${m}\n`); return 1 }
  if (verb !== 'list' && verb !== 'done') return fail('usage: memory-inbox list | memory-inbox done <file> --as fold|drop|ask')
  if (f.error) return fail(f.error)
  let bot: string
  try { bot = (await boardBot(f.bot, d)).name } catch (e) { return fail(e instanceof Error ? e.message : String(e)) }
  if (verb === 'list') {
    const notes = listNotes(d.home, bot)
    const pending = listPending(d.home, bot)
    if (!notes.length && !pending.length) { d.write(`No Claude Code notes waiting for ${bot}.\n`); return 0 }
    for (const n of notes) d.write(`${n.file}  ${n.title}${n.big ? '  [over 4 KB]' : ''}${n.secret ? `  [looks like a secret (${n.secret}): do not fold]` : ''}\n  ${n.path}\n`)
    if (pending.length) d.write(`Waiting for your owner (pending/): ${pending.join(', ')}\n`)
    return 0
  }
  if (f.positional.length !== 1) return fail('done takes one note file')
  if (!f.as || !(VERDICTS as readonly string[]).includes(f.as)) return fail(`done needs --as ${VERDICTS.join('|')}`)
  const r = await doneNote(d.home, bot, f.positional[0]!, f.as)
  if (!r.ok) return fail(r.error)
  d.write(r.verdict === 'ask' ? `${r.file}: moved to pending/ until your owner answers.\n` : `${r.file}: removed (${r.verdict}).\n`)
  return 0
}
