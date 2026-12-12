// One held memory change as a card: what it is, where it came from, how old and how big, and (for the signed-in owner)
// its whole text, with Keep / Drop that each ask first. The text is UNTRUSTED (it came from outside input): it is drawn as a
// React text node inside a <pre>, so it is escaped and never read as markdown or HTML, and any character that cannot be seen
// is spelled out (⟨U+202E⟩) with a warning. Keep this file free of api imports so a test can render it.

import { useState } from 'react'
import { hiddenCount, showHidden } from '../../lib/jobs/held-text.ts'
import { heldAge, partLabel, sizeLabel, sourceLabel, type HeldItem } from '../held-memory.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

const CONFIRM = {
  keep: { ask: 'This becomes part of the agent\'s memory and loads next session. Keep it?', yes: 'Yes, keep it' },
  drop: { ask: 'This is deleted for good. Drop it?', yes: 'Yes, delete it' },
} as const

export function HeldMemoryItem({ item, now, text, canRead, busy, onRead, onKeep, onDrop }: {
  item: HeldItem
  now?: number
  /** The text once fetched; null until the owner opens it. */
  text?: string | null
  /** Sign-in is on and this is the signed-in owner: false shows the facts only. */
  canRead: boolean
  busy?: boolean
  onRead?: () => void
  onKeep?: () => void
  onDrop?: () => void
}) {
  const [confirm, setConfirm] = useState<'keep' | 'drop' | null>(null)
  const hidden = text != null ? hiddenCount(text) : item.hidden
  return (
    <Card size="sm" className="min-w-0 gap-2 px-3.5" data-testid="held-item">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant="outline">{partLabel(item)}</Badge>
        <b className="min-w-0 break-all font-mono text-sm">{item.name}</b>
      </div>
      <div className="text-xs text-muted-foreground" data-testid="held-source">{sourceLabel(item)} · {heldAge(item.createdAt, now)} · {sizeLabel(item)}</div>
      {hidden > 0 && (
        <div role="alert" className="rounded-md border border-warn/50 bg-warn/10 p-2 text-xs text-warn" data-testid="held-hidden">
          Warning: this text holds {hidden} hidden character{hidden === 1 ? '' : 's'} (zero-width, direction or control). They can make text read differently from what it does. {text != null ? 'They are shown as ⟨U+XXXX⟩ below.' : canRead ? 'Open it to see them spelled out.' : ''}
        </div>
      )}
      {canRead && text == null && <Button variant="outline" className="min-h-11" disabled={busy} onClick={onRead} data-testid="held-read">Read the text</Button>}
      {canRead && text != null && (
        <pre className="max-h-72 min-w-0 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs break-words whitespace-pre-wrap" data-testid="held-text" tabIndex={0} aria-label={`Held text of ${item.name}`}>{showHidden(text)}</pre>
      )}
      {canRead && confirm === null && (
        <div className="flex gap-2">
          <Button className="min-h-11 flex-1" disabled={busy || text == null} onClick={() => setConfirm('keep')}>Keep</Button>
          <Button variant="destructive" className="min-h-11 flex-1" disabled={busy} onClick={() => setConfirm('drop')}>Drop</Button>
        </div>
      )}
      {canRead && confirm !== null && (
        <div className="flex flex-col gap-2" data-testid="held-confirm">
          <div className="text-sm">{CONFIRM[confirm].ask}</div>
          <div className="flex gap-2">
            <Button variant={confirm === 'drop' ? 'destructive' : 'default'} className="min-h-11 flex-1" disabled={busy} onClick={() => { setConfirm(null); (confirm === 'keep' ? onKeep : onDrop)?.() }}>{CONFIRM[confirm].yes}</Button>
            <Button variant="outline" className="min-h-11 flex-1" onClick={() => setConfirm(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  )
}
