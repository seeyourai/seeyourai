// The folder form of the brain link, as commands (brain-link-cli.ts hands these over):
//
//   seeyourai brain link <agent> [--dir <folder>] [--tool claude|codex]   a plain `claude` (or the official `codex`) started in the folder is the agent (link/folder-link.ts)
//   seeyourai brain unlink [<agent>] --dir <folder>  puts the folder back exactly
//   seeyourai brain brief [--agent X] [--soul]       what the session-start hook prints (commands/brain-brief.ts)
//   seeyourai brain mail-notice [--agent X]          what the every-turn hook prints: one line for new mail, else nothing
//
// `--agent` falls back to the agent the folder is linked to (the nearest folder up that has a link), then to BOT_NAME.

import { readDeclared, botsDirOf } from '../lib/core/declared.ts'
import { BrainLinkError, callerRefusal, cleanText, LINK_AGAIN, linkAgent, NOT_LINKED, restricted, type AgentIdOf } from '../link/brain-link.ts'
import { ADAPTERS, DEFAULT_FOLDER_TOOL, folderLinkFor, linkFolder, readFolderLinks, unlinkFolder, type FolderUnlinked } from '../link/folder-link.ts'
import { realOr } from '../link/link-place.ts'
import { memoryInboxDir } from '../brain-care/inbox.ts'
import { brainBrief, mailNotice } from './brain-brief.ts'

export const FOLDER_VERBS = ['brief', 'mail-notice'] as const

export interface FolderCliDeps {
  home: string
  env: Readonly<Record<string, string | undefined>>
  cwd: string
  write: (s: string) => void
  now?: () => number
  userHome?: string
  atTerminal: boolean
  ownerCheck: (action: string) => Promise<string | null>
  idOf: AgentIdOf
}

/** The agent a hook is for: the flag, else the folder's link, else the agent this session is. Error `which_agent` lists the agents. */
async function whichAgent(flag: string | undefined, d: FolderCliDeps): Promise<string> {
  const named = flag?.trim() || (await folderLinkFor(d.home, d.cwd))?.agent || d.env.BOT_NAME
  if (named) return named
  const names = ((await readDeclared(botsDirOf(d.home), { sort: true, unreadable: 'skip' })) ?? []).map(x => x.name)
  throw new BrainLinkError(`which_agent: say which agent: --agent <name>${names.length ? ` (agents: ${names.join(', ')})` : ''}`)
}

/** The agent, when this folder (or session) may be told about it: a folder link made for this very agent, or the agent itself. */
async function briefable(name: string, d: FolderCliDeps) {
  const why = await callerRefusal(d.env, d.home)
  if (why) throw new BrainLinkError(`refused: ${why}`)
  const a = await linkAgent(d.home, name)
  if (restricted(a)) throw new BrainLinkError(`refused: ${name} is locked down`)
  if (d.env.BOT_NAME === name) return a
  const mine = (await readFolderLinks(d.home)).filter(l => l.agent === name)
  if (!mine.length) throw new BrainLinkError(NOT_LINKED(name))
  const id = d.idOf(a.raw)
  let fits = false
  for (const l of mine) if (id && l.agentId === id && (await realOr(l.agentDir)) === (await realOr(a.dir))) fits = true
  if (!fits) throw new BrainLinkError(LINK_AGAIN(name))
  return a
}

/** What turning one folder link off says. */
export const unlinkedLines = (r: FolderUnlinked): string[] => [
  ...r.undone.map(c => `${c.what}: ${c.file}`),
  `${r.link.dir} is no longer linked to ${r.link.agent}`,
  ...(r.gone ? [`That folder is not there any more. If you moved it, take out what link wrote yourself, or a session there still loads ${r.link.agent}'s soul and rules; it is in: ${r.link.changed.filter(c => c.undo).map(c => c.file.startsWith(`${r.link.dir}/`) ? c.file.slice(r.link.dir.length + 1) : c.file).join(', ')}`] : []),
]

export async function runFolderVerb(verb: 'link' | 'unlink' | 'brief' | 'mail-notice', a: { agent?: string; dir?: string; flagAgent?: string; tool?: string; soul?: boolean }, d: FolderCliDeps): Promise<number> {
  const write = (s: string) => d.write(cleanText(s))
  const out = (s: string) => write(`${s}\n`)
  const now = d.now?.() ?? Date.now()
  const where = { home: d.home, cwd: d.cwd, env: d.env, userHome: d.userHome, atTerminal: d.atTerminal }
  try {
    if (verb === 'link') {
      if (!a.agent) throw new BrainLinkError('which agent? seeyourai brain link <agent> [--dir <folder>]')
      const why = await d.ownerCheck(`link ${a.agent}'s brain to a folder, so ${(ADAPTERS[a.tool ?? DEFAULT_FOLDER_TOOL] ?? ADAPTERS[DEFAULT_FOLDER_TOOL]!).label} started there is ${a.agent}; while it is linked, any program running as you can read ${a.agent}'s soul, rules and notes`)
      if (why) throw new BrainLinkError(why.trimEnd())
      const r = await linkFolder({ ...where, agent: a.agent, ...(a.dir !== undefined ? { dir: a.dir } : {}), idOf: d.idOf, memoryInbox: memoryInboxDir(d.home, a.agent), ...(a.tool ? { tool: a.tool } : {}), now })
      if (r.switchedFrom) out(`switched ${r.link.dir} from ${r.switchedFrom} to ${a.agent}`)
      for (const c of r.link.changed) out(`${c.what}: ${c.file}`)
      for (const line of (ADAPTERS[r.link.tool] ?? ADAPTERS[DEFAULT_FOLDER_TOOL]!).linkedLines(a.agent, r.link.dir)) out(line)
      out(`While it is linked, any program running as you, not only in this folder, can read ${a.agent}'s soul, its rules with the files they import, and its notes not marked private, and suggest new notes.`)
      return 0
    }
    if (verb === 'unlink') {
      // Like unlinking a skill: the owner at a terminal (unlinkFolder checks), no PIN, since it only takes away.
      const r = await unlinkFolder({ ...where, ...(a.dir !== undefined ? { dir: a.dir } : {}), ...(a.agent ? { agent: a.agent } : {}) })
      for (const line of unlinkedLines(r)) out(line)
      return 0
    }
    const name = await whichAgent(a.flagAgent ?? a.agent, d)
    const agent = await briefable(name, d)
    if (verb === 'brief') write(await brainBrief({ home: d.home, agent: name, agentDir: agent.dir, raw: agent.raw, now: new Date(now), ...(a.soul ? { soul: true } : {}) }))
    else write(await mailNotice({ home: d.home, agent: name }))
    return 0
  } catch (e) {
    if (e instanceof BrainLinkError) { out(e.message); return 1 }
    throw e
  }
}
