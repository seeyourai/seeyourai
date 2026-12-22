// The FOLDER link: `seeyourai brain link <agent> --dir <folder>` sets up the official Claude Code, in place, so a
// plain `claude` started in that folder IS the agent (its soul and rules every turn, a brief at the start, a notice
// when mail arrives). No wrapper: the owner keeps running `claude`. `brain unlink --dir <folder>` puts it all back.
// The tool's part is an adapter (tool-adapter.ts, claude-adapter.ts); this file is what is the same for every tool:
// who may, which folders, the record (folder-records.ts, in brain-links.json beside the skill links).
//
// A session in a linked folder is an OUTSIDE caller: nothing here lets it write to the brain. What it learns goes
// to the agent's memory inbox and the change queue as proposals the owner keeps or drops.

import { lstat, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { brainRoot } from '../brain/brain-root.ts'
import { botsDirOf, declaredBotDir, readDeclared } from '../lib/core/declared.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { claudeAdapter } from './claude-adapter.ts'
import { codexAdapter } from './codex-adapter.ts'
import { callerRefusal, linkAgent, ownerRefusal, restricted, type AgentIdOf } from './brain-link.ts'
import { BrainLinkError, inside, realOr, type WhereOpts } from './link-place.ts'
import { readFolderLinks, saveFolderLinks, type Changed, type FolderLink } from './folder-records.ts'
import type { ToolAdapter } from './tool-adapter.ts'

export { folderLinkFor, readFolderLinks, type Changed, type FolderLink } from './folder-records.ts'
export type { ToolAdapter } from './tool-adapter.ts'

/** The tools a folder can be linked for, each one adapter. */
export const ADAPTERS: Readonly<Record<string, ToolAdapter>> = { claude: claudeAdapter, codex: codexAdapter }
export const DEFAULT_FOLDER_TOOL = 'claude'

/** The folder named (the current one when none), as it really is, or why not. */
async function folderOf(dir: string | undefined, o: WhereOpts): Promise<string> {
  const userHome = o.userHome ?? homedir()
  const t = (dir ?? '').trim()
  const p = t ? expandTilde(t, userHome) : o.cwd
  const abs = isAbsolute(p) ? p : resolve(o.cwd, p)
  const st = await lstat(abs).catch(() => null)
  if (!st) throw new BrainLinkError(`${abs} is not there`)
  if (!st.isDirectory() && !st.isSymbolicLink()) throw new BrainLinkError(`${abs} is not a folder`)
  const real = await realOr(abs)
  const rst = await lstat(real).catch(() => null)
  if (!rst?.isDirectory()) throw new BrainLinkError(`${abs} is not a folder`)
  return real
}

/**
 * A folder is refused when an agent seeyourai runs would load it: inside seeyourai's own folders, or above an agent's
 * folder (Claude Code reads CLAUDE.local.md and the project's settings from the folders above where it starts), or
 * the person's own home folder (every session under it would become the agent).
 */
async function fenceCheck(dir: string, o: WhereOpts): Promise<void> {
  const userHome = await realOr(o.userHome ?? homedir())
  if (dir === userHome) throw new BrainLinkError(`${dir} is your home folder: every session under it would become the agent. Link a project folder`)
  const fenced = [o.home, brainRoot(o.home, o.env)]
  const agentDirs: string[] = []
  for (const d of (await readDeclared(botsDirOf(o.home), { sort: true, unreadable: 'skip' })) ?? []) {
    const ad = declaredBotDir(o.home, d.name, d.env)
    agentDirs.push(await realOr(ad))
    fenced.push(ad)
  }
  for (const f of fenced) {
    if (inside(dir, await realOr(f))) throw new BrainLinkError(`${dir} is inside seeyourai's own folders (an agent's folder, the brain or seeyourai's home). Pick a project folder outside them`)
  }
  const above = agentDirs.find(a => inside(a, dir))
  if (above) throw new BrainLinkError(`${dir} holds an agent's folder (${above}), and an agent seeyourai runs would load this link. Pick a project folder that holds no agent`)
}

export interface FolderLinkOpts extends WhereOpts {
  agent: string
  /** The folder; the current one when absent. */
  dir?: string
  idOf: AgentIdOf
  /** The agent's memory inbox: where the tool's own memory is pointed. */
  memoryInbox: string
  tool?: string
  now?: number
}

export interface FolderLinkResult { link: FolderLink; switchedFrom?: string; undone: Changed[] }

export async function linkFolder(o: FolderLinkOpts): Promise<FolderLinkResult> {
  const own = ownerRefusal(o.env, o.atTerminal === true)
  if (own) throw new BrainLinkError(`refused: ${own}`)
  const why = await callerRefusal(o.env, o.home)
  if (why) throw new BrainLinkError(`refused: ${why}`)
  const tool = o.tool ?? DEFAULT_FOLDER_TOOL
  const adapter = ADAPTERS[tool]
  if (!adapter) throw new BrainLinkError(`no folder link for ${tool.slice(0, 40)} yet (known: ${Object.keys(ADAPTERS).join(', ')})`)
  const a = await linkAgent(o.home, o.agent)
  if (restricted(a)) throw new BrainLinkError(`refused: ${o.agent} is locked down, so its brain cannot be linked`)
  const agentId = o.idOf(a.raw)
  if (!agentId) throw new BrainLinkError(`refused: ${o.agent} has no lasting ID in its declaration (BOT_ID), so a link could not tell it from a later agent of that name. Run seeyourai update, which gives it one, then link again`)
  const dir = await folderOf(o.dir, o)
  await fenceCheck(dir, o)
  const links = await readFolderLinks(o.home)
  const there = links.find(l => l.dir === dir)
  let undone: Changed[] = []
  // Linking again, to this agent or another, takes the old link out first, so one folder is never two agents.
  if (there) {
    undone = await (ADAPTERS[there.tool] ?? adapter).unlink({ dir, changed: there.changed })
    await saveFolderLinks(o.home, links.filter(l => l !== there))
  }
  const changed = await adapter.link({ dir, agent: o.agent, agentDir: a.dir, memoryInbox: o.memoryInbox })
  const link: FolderLink = { agent: o.agent, agentId, agentDir: resolve(a.dir), tool, dir, changed, at: o.now ?? Date.now() }
  await saveFolderLinks(o.home, [...links.filter(l => l.dir !== dir), link])
  return { link, ...(there && there.agent !== o.agent ? { switchedFrom: there.agent } : {}), undone }
}

export interface FolderUnlinked { link: FolderLink; undone: Changed[]; /** The folder is not there any more (moved or deleted): only the link was turned off. */ gone?: boolean }

/** Puts one folder back and drops its record. The record goes only after the files are back: a failure leaves it, so unlink can be run again. */
async function turnOff(home: string, there: FolderLink): Promise<FolderUnlinked> {
  const gone = !(await stat(there.dir).catch(() => null))?.isDirectory()
  let undone: Changed[] = []
  if (!gone) {
    const adapter = ADAPTERS[there.tool]
    if (!adapter) throw new BrainLinkError(`no folder link for ${there.tool} on this version: update seeyourai, then unlink`)
    undone = await adapter.unlink({ dir: there.dir, changed: there.changed })
  }
  await saveFolderLinks(home, (await readFolderLinks(home)).filter(l => l.dir !== there.dir))
  return { link: there, undone, ...(gone ? { gone } : {}) }
}

/** The path as typed, when that folder is gone but its link is still on record. */
async function goneLink(o: WhereOpts & { dir?: string }, links: FolderLink[]): Promise<FolderLink | undefined> {
  const abs = resolve(o.cwd, expandTilde((o.dir ?? '').trim() || o.cwd, o.userHome ?? homedir()))
  if (await lstat(abs).catch(() => null)) return undefined
  // The record holds the real path, so the parent (which may still be there) is resolved too.
  const real = join(await realOr(dirname(abs)), basename(abs))
  return links.find(l => l.dir === abs || l.dir === real)
}

export async function unlinkFolder(o: WhereOpts & { dir?: string; agent?: string }): Promise<FolderUnlinked> {
  const own = ownerRefusal(o.env, o.atTerminal === true)
  if (own) throw new BrainLinkError(`refused: ${own}`)
  const links = await readFolderLinks(o.home)
  let there = await goneLink(o, links)
  if (!there) {
    const dir = await folderOf(o.dir, o)
    there = links.find(l => l.dir === dir)
    if (!there) throw new BrainLinkError(`${dir} is not linked to a brain (seeyourai brain links)`)
  }
  if (o.agent && o.agent !== there.agent) throw new BrainLinkError(`${there.dir} is linked to ${there.agent}, not ${o.agent}`)
  return turnOff(o.home, there)
}

/** Every folder link of one agent, or of all: turned off. One that could not be put back stays linked, and is in `failed`. */
export async function unlinkFolders(o: WhereOpts & { agent?: string }): Promise<{ off: FolderUnlinked[]; failed: { link: FolderLink; why: string }[] }> {
  const own = ownerRefusal(o.env, o.atTerminal === true)
  if (own) throw new BrainLinkError(`refused: ${own}`)
  const off: FolderUnlinked[] = []
  const failed: { link: FolderLink; why: string }[] = []
  for (const l of await readFolderLinks(o.home)) {
    if (o.agent !== undefined && l.agent !== o.agent) continue
    try { off.push(await turnOff(o.home, l)) } catch (e) { failed.push({ link: l, why: e instanceof Error ? e.message : String(e) }) }
  }
  return { off, failed }
}
