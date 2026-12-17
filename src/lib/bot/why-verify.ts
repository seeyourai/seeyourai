// Checks the sources an agent named in a /why answer against its own folder, so a made-up file name shows as such.
// Read-only: it opens the named note, skill and instructions file and nothing else.

import { readFile, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { CheckedSource, WhySource } from './why-parse.ts'

export const INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md'] as const

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** The text of `rel` inside `dir`, or null when it is missing, a directory, or resolves outside `dir`. */
async function readInside(dir: string, rel: string): Promise<string | null> {
  if (!rel || rel.startsWith('/') || rel.split(/[\\/]/).includes('..')) return null
  try {
    const root = await realpath(dir)
    const real = await realpath(join(dir, rel))
    if (real !== root && !real.startsWith(root + sep)) return null
    return await readFile(real, 'utf8')
  } catch { return null }
}

/** `dir` is the agent's folder; `skills` the names of the skills it loads. */
export async function verifyWhySources(sources: readonly WhySource[], o: { dir: string; skills: ReadonlySet<string> }): Promise<CheckedSource[]> {
  const out: CheckedSource[] = []
  for (const s of sources) {
    if (s.kind === 'memory') {
      const ok = /^memory\/[^\0]+\.md$/.test(s.path) && (await readInside(o.dir, s.path)) !== null
      out.push({ ...s, verified: ok })
    } else if (s.kind === 'skill') {
      out.push({ ...s, verified: o.skills.has(s.name) })
    } else if (s.kind === 'instruction') {
      const text = (INSTRUCTION_FILES as readonly string[]).includes(s.file) ? await readInside(o.dir, s.file) : null
      out.push({ ...s, verified: text !== null && (!s.quote || norm(text).includes(norm(s.quote))) })
    } else {
      out.push({ ...s, verified: null })
    }
  }
  return out
}
