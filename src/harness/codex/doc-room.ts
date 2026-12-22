// How much of an agent's instructions Codex reads. It reads one AGENTS.override.md or AGENTS.md per folder, from the git
// repository's top down to the agent's folder, and stops at `project_doc_max_bytes` for all of them together: the
// agent's own file is the last one, so what the folders above use is taken from it.

import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Codex's default for `project_doc_max_bytes`. */
export const CODEX_DOC_MAX_BYTES = 32 * 1024
/** Under this there is no use in a copy: the rules alone need more. */
const LEAST = 8 * 1024

/** The owner's own `project_doc_max_bytes` (in Codex's config.toml), else the default. */
async function limitOf(codexHome: string): Promise<number> {
  try {
    const n = (Bun.TOML.parse(await readFile(join(codexHome, 'config.toml'), 'utf8')) as { project_doc_max_bytes?: unknown }).project_doc_max_bytes
    return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : CODEX_DOC_MAX_BYTES
  } catch { return CODEX_DOC_MAX_BYTES }
}

/** Bytes of instructions Codex reads from the folders above `dir`, in the same git repository. */
async function usedAbove(dir: string): Promise<number> {
  const there = (p: string) => lstat(p).then(() => true, () => false)
  if (await there(join(dir, '.git'))) return 0
  let used = 0
  for (let at = dirname(dir); ; at = dirname(at)) {
    for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
      const text = await readFile(join(at, name)).catch(() => null)
      if (text) { used += text.length; break }
    }
    if (await there(join(at, '.git'))) return used
    // No repository: Codex reads the agent's folder only.
    if (dirname(at) === at) return 0
  }
}

export async function codexDocRoom(botDir: string, codexHome = join(homedir(), '.codex')): Promise<{ bytes: number; note?: string }> {
  const limit = await limitOf(codexHome)
  const used = await usedAbove(botDir)
  const bytes = limit - used
  if (bytes >= LEAST) return { bytes }
  return { bytes: LEAST, note: `Codex reads ${limit} bytes of instructions and the folders above this agent use ${used}, so it may cut this agent's: raise project_doc_max_bytes in Codex's config.toml` }
}
