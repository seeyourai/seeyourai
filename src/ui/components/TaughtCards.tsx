// "Taught": rules an agent proposed for its own instructions (CLAUDE.md, under ## Taught), as decision cards with the
// before/after of the one section that changes. Only the owner's tap accepts (the daemon refuses anyone else); after accept
// the card shows whether the rule is in what loads at the start of a session. Accepted rules can be undone as a new card.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

export interface TaughtItem {
  change: { id: string; op: 'add' | 'archive'; content: string; state: string; why?: string; trigger?: string; fileHash?: string; undoes?: string; check?: { loads: boolean; text: string } }
  diff: { file: string; before: string; after: string; stale: boolean; expired?: boolean } | null
}

/** sha256 hex of the rule the card is showing, so accept can refuse a record that changed after the card was drawn. */
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** True when an accepted undo already reverses `id`. A queued undo does not count: the owner can still ask. */
export function acceptedUndoOf(changes: { state: string; undoes?: string }[], id: string): boolean {
  return changes.some(c => c.state === 'accepted' && c.undoes === id)
}

export function TaughtCard({ item, busy, canUndo = true, onAccept, onDecline, onUndo }: { item: TaughtItem; busy?: boolean; canUndo?: boolean; onAccept?: () => void; onDecline?: () => void; onUndo?: () => void }) {
  const c = item.change
  const queued = c.state === 'queued'
  const expired = !!item.diff?.expired
  return (
    <Card size="sm" className="min-w-0 gap-2 px-3.5" data-testid="taught-card">
      <div className="text-sm"><b>{c.op === 'add' ? 'Add this rule' : 'Remove this rule'}</b> in <span className="font-mono">{item.diff?.file ?? 'the instructions'}</span>{c.why ? <span className="text-muted-foreground"> · {c.why}</span> : null}</div>
      {queued && item.diff && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <pre className="overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap" data-testid="taught-before" aria-label="Before">{item.diff.before || '(no ## Taught section yet)'}</pre>
          <pre className="overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap" data-testid="taught-after" aria-label="After">{item.diff.after}</pre>
        </div>
      )}
      {queued && item.diff?.stale && <div role="alert" className="text-xs text-warn">The file changed since this was proposed; accepting will be refused. Ask again.</div>}
      {queued && expired && <div className="text-xs text-warn" data-testid="taught-expired">Expired. Ask again.</div>}
      {queued && (
        <div className="flex gap-2">
          {!expired && <Button className="min-h-11 flex-1" disabled={busy} onClick={onAccept} data-testid="taught-accept">Accept</Button>}
          <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={onDecline} data-testid="taught-no">No</Button>
        </div>
      )}
      {c.state === 'accepted' && (
        <>
          <div className="text-xs" data-testid="taught-check" role={c.check?.loads === false ? 'alert' : undefined}>{c.check ? `${c.check.loads ? 'Loads at start: yes. ' : 'Loads at start: NO. '}${c.check.text}` : 'Accepted.'} Applies from the next session.</div>
          {c.op === 'add' && canUndo && <Button variant="outline" className="min-h-11" disabled={busy} onClick={onUndo} data-testid="taught-undo">Undo</Button>}
        </>
      )}
    </Card>
  )
}

export function TaughtCards({ bot }: { bot: string }) {
  const list = usePoll(() => api.taughtWaiting(bot), 15_000, [bot])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const changes = list.data ?? []
  const items = changes.filter(i => i.change.state === 'queued' || (i.change.state === 'accepted' && i.change.op === 'add'))
  if (list.error && !list.data) return null
  if (items.length === 0) return null
  const act = async (id: string, run: () => Promise<unknown>) => {
    setBusy(id); setError(null)
    try { await run(); list.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }
  return (
    <Section title="Taught" testid="taught">
      {error && <ErrorBox error={error} />}
      <div className="grid grid-cols-1 gap-3">
        {items.map(i => (
          <TaughtCard key={i.change.id} item={i} busy={busy === i.change.id} canUndo={!acceptedUndoOf(changes.map(c => c.change), i.change.id)}
            onAccept={() => void act(i.change.id, async () => api.acceptTaught(bot, i.change.id, { contentHash: await sha256Hex(i.change.content), fileHash: i.change.fileHash ?? '' }))}
            onDecline={() => void act(i.change.id, () => api.declineTaught(bot, i.change.id))}
            onUndo={() => void act(i.change.id, () => api.undoTaught(bot, i.change.id))} />
        ))}
      </div>
    </Section>
  )
}
