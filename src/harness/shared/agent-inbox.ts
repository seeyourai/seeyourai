// The agent inbox: a program without channel notifications gets each message as one file here, and takes them through its own hooks.

import { mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DELIVERED } from '../../../channels/agent-inbox.ts'

export const AGENT_INBOX = 'agent-inbox'

/** One waiting message, as the channel server wrote it. */
export interface Pending {
  /** Its file name in the agent inbox; sorted by name = in order of arrival. */
  name: string
  source: string
  content: string
  meta: Record<string, string>
}

const attr = (v: string): string => v.replace(/[&"<>]/g, c => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

/** One message as the model sees it: the same envelope a Claude Code bot gets from its channels. */
export function envelope(p: Pending): string {
  const attrs = Object.entries(p.meta).filter(([k]) => /^[a-z_]+$/.test(k)).map(([k, v]) => ` ${k}="${attr(String(v))}"`).join('')
  return `<channel source="${attr(p.source)}"${attrs}>\n${p.content}\n</channel>`
}

/** What waits in the agent inbox, oldest first. A file that is not a message is left alone. */
export function readPending(inbox: string): Pending[] {
  let names: string[]
  try {
    names = readdirSync(inbox).filter(n => n.endsWith('.json') && !n.startsWith('.')).sort()
  } catch {
    return []
  }
  const out: Pending[] = []
  for (const name of names) {
    try {
      const v = JSON.parse(readFileSync(join(inbox, name), 'utf8')) as { source?: unknown; content?: unknown; meta?: unknown }
      if (typeof v.content !== 'string') continue
      const meta: Record<string, string> = {}
      if (v.meta && typeof v.meta === 'object') for (const [k, x] of Object.entries(v.meta)) meta[k] = String(x)
      out.push({ name, source: typeof v.source === 'string' ? v.source : 'seeyourai', content: v.content, meta })
    } catch {
      // half-written or not ours: the next hook looks again
    }
  }
  return out
}

/** Claim by rename, so a message is handed over once even if two hooks race. */
export function archivePending(inbox: string, names: string[]): string[] {
  if (!names.length) return []
  const done = join(inbox, DELIVERED)
  mkdirSync(done, { recursive: true })
  return names.filter(name => {
    try {
      renameSync(join(inbox, name), join(done, name))
      return true
    } catch {
      return false
    }
  })
}
