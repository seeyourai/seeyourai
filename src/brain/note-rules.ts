// Which memory notes never leave the agent's folder in a package and are never offered by the note picker.

import { whyHeldByName } from './brain-guard.ts'

/** Whether a note may never go in a package or be offered, whatever asked for it. */
export function noteBarred(slug: string, fm: Record<string, string>): string | null {
  if (/^restart-handoff/i.test(slug)) return 'a restart handoff is never sent'
  if (/^(true|yes|1)$/i.test((fm.private ?? '').trim())) return 'it is marked private: true'
  return null
}

/** Why a note is never offered, or null. `fm` is its frontmatter. */
export function whyLeftOut(file: string, fm: Record<string, string>): string | null {
  if (!file.endsWith('.md')) return 'not a note'
  const slug = file.slice(0, -3)
  if (file === 'MEMORY.md' || /^index-/i.test(file) || file === 'history-index.md') return 'an index'
  if (/handoff/i.test(slug)) return 'a handoff note'
  if (noteBarred(slug, fm)) return 'private'
  if (whyHeldByName(`memory/${file}`)) return 'held back from sync'
  if ((fm.superseded_by ?? '').trim()) return 'replaced by another note'
  return null
}
