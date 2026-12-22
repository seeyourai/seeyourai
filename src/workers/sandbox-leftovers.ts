// What a Linux sandbox can leave in a job's checkout: where it blocks a name that is not there, an empty file or folder stays at that
// name. One list for the worker's own git: such a thing is no work of the job's, and an empty one points git nowhere.

import { readdir } from 'node:fs/promises'
import { basename } from 'node:path'

/** Names inside a `.git` that make git read another place. */
export const GIT_REDIRECTS: ReadonlySet<string> = new Set(['commondir', 'gitdir', 'alternates', 'http-alternates'])
/** Names Claude Code's sandbox closes to writing wherever its commands stand. */
const ANYWHERE: ReadonlySet<string> = new Set(['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json', '.claude', '.vscode', '.idea'])
const IN_CLAUDE = /(^|\/)\.claude\/(settings\.json|settings\.local\.json|commands|agents|skills)$/
/** What would make the checkout's top folder look like a bare repository. */
const AT_TOP: ReadonlySet<string> = new Set(['HEAD', 'objects', 'refs', 'hooks', 'config'])

/** Is this path in a checkout one a sandbox can leave something at? Only an EMPTY thing there is a leftover (isEmpty). */
export const sandboxName = (rel: string): boolean => ANYWHERE.has(basename(rel)) || IN_CLAUDE.test(rel) || AT_TOP.has(rel)

/** A file with no bytes (and no second name), or a folder with no entries. */
export async function isEmpty(path: string, st: { isFile(): boolean; isDirectory(): boolean; nlink: number; size: number }): Promise<boolean> {
  if (st.isDirectory()) return (await readdir(path).catch(() => ['unreadable'])).length === 0
  return st.isFile() && st.nlink === 1 && st.size === 0
}
