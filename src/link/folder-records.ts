// The record of folder links (link/folder-link.ts): the `folders` key of <seeyourai home>/brain-links.json, next to the
// skill links (link-records.ts, which keeps this key when it saves). One record per linked folder, with what link
// changed there and what is needed to put each change back exactly.

import { dirname, resolve } from 'node:path'
import { realOr } from './link-place.ts'
import { readLinksFile, saveLinksKey } from './link-records.ts'

const KEY = 'folders'

/** One thing link changed in a folder. `undo` is what the tool's adapter needs to put it back; only that adapter reads it. */
export interface Changed {
  file: string
  /** In words, for the owner: "added a block", "set 2 settings". */
  what: string
  undo?: Record<string, unknown>
}

export interface FolderLink {
  agent: string
  agentId: string
  agentDir: string
  /** The adapter that linked it ('claude'). */
  tool: string
  /** The folder, as it really is. */
  dir: string
  changed: Changed[]
  at: number
}

const isChanged = (c: unknown): c is Changed =>
  !!c && typeof c === 'object' && typeof (c as Changed).file === 'string' && typeof (c as Changed).what === 'string'
  && ((c as Changed).undo === undefined || (!!(c as Changed).undo && typeof (c as Changed).undo === 'object'))

/** Every folder link. Never throws: a damaged file is no links and a damaged entry is left out. */
export async function readFolderLinks(home: string): Promise<FolderLink[]> {
  const list = (await readLinksFile(home))[KEY]
  if (!Array.isArray(list)) return []
  return list.filter((l): l is FolderLink => !!l && typeof l === 'object'
    && typeof l.agent === 'string' && typeof l.agentId === 'string' && typeof l.agentDir === 'string' && typeof l.tool === 'string'
    && typeof l.dir === 'string' && typeof l.at === 'number' && Array.isArray(l.changed) && l.changed.every(isChanged))
}

export const saveFolderLinks = (home: string, links: FolderLink[]): Promise<void> => saveLinksKey(home, KEY, links)

/** The folder link that covers `cwd`: its own record, or the nearest parent folder that has one. */
export async function folderLinkFor(home: string, cwd: string): Promise<FolderLink | null> {
  const links = await readFolderLinks(home)
  if (!links.length) return null
  const byDir = new Map(links.map(l => [l.dir, l]))
  for (let at = await realOr(resolve(cwd)); ; at = dirname(at)) {
    const hit = byDir.get(at)
    if (hit) return hit
    if (dirname(at) === at) return null
  }
}

