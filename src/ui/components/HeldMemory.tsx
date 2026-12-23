// "Held for you": memory an agent's job proposed after working on outside input. It is kept apart from the brain and
// never loaded; only the owner, signed in, can read and Keep it (the daemon refuses anyone else). Shown only when
// something is held. The poll carries facts only; a text is fetched when the owner opens that item.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import type { HeldList } from '../held-memory.ts'
import { ErrorBox } from './basics.tsx'
import { HeldMemoryItem } from './HeldMemoryItem.tsx'
import { Section } from './Section.tsx'
import { Badge } from './ui/badge.tsx'

/** What is held for this agent. Poll once per page and share it. */
export const useHeldMemory = (bot: string, enabled = true) => usePoll(() => api.heldMemory(bot), 30_000, [bot], enabled)
/** The list when this session may see it; a 403 (this session cannot review here) is "nothing to show", every other failure is `error`. */
export const heldOf = (held: { data: Awaited<ReturnType<typeof api.heldMemory>> | null }): HeldList | null =>
  held.data && !('denied' in held.data) ? held.data : null
/** Held for the owner: not the notes the agent sorts, nor those that go by themselves. */
export const heldCount = (held: { data: Awaited<ReturnType<typeof api.heldMemory>> | null }): number =>
  heldOf(held)?.held.filter(h => !h.sorts && !h.lapses).length ?? 0

export function HeldMemory({ bot, held }: { bot: string; held: ReturnType<typeof useHeldMemory> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const list = heldOf(held)
  // A failed read is an error, never an empty list: only a 403 means this session cannot review here.
  if (held.error && !list) return <Section title="Held for you" testid="held-memory"><ErrorBox error={`Could not check for held memory: ${held.error}`} /></Section>
  if (!list || list.held.length === 0) return null
  const items = list.held
  const act = async (id: string, run: () => Promise<unknown>) => {
    setBusy(id); setError(null)
    try { await run(); held.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }
  return (
    <Section title="Held for you" note={<Badge variant="outline" data-testid="held-count">{items.length}</Badge>} testid="held-memory">
      <div className="text-xs text-muted-foreground" data-testid="held-note">
        {list.canRead
          ? 'Proposed after working on outside input, so kept apart from the brain and not loaded. Read it, then keep or drop it.'
          : `${items.length} held for you: turn on Require sign-in to read and keep them.`}
      </div>
      {held.error && <ErrorBox error={held.error} />}
      {error && <ErrorBox error={error} />}
      <div className="grid grid-cols-1 gap-3">
        {items.map(h => (
          <HeldMemoryItem key={h.id} item={h} canRead={list.canRead} text={texts[h.id] ?? null} busy={busy === h.id}
            onRead={() => void act(h.id, async () => { const r = await api.heldText(bot, h.id); setTexts(t => ({ ...t, [h.id]: r.content })) })}
            onKeep={() => void act(h.id, () => api.keepHeld(bot, h.id))}
            onDrop={() => void act(h.id, () => api.dropHeld(bot, h.id))} />
        ))}
      </div>
    </Section>
  )
}
