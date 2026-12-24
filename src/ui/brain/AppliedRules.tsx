// Under what waits: the rules agents took from the owner's own words, in force without a yes. Each says the words it stands on and
// has its Undo. The newest few, and the rest behind a press.

import { useState } from 'react'
import { showHidden } from '../../brain/held-text.ts'
import type { Applied } from '../../brain-api/owner/types.ts'
import { heldAge } from '../held-memory.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { Button } from '@/components/ui/button'
import { useAgentName } from './parts.tsx'

const FIRST = 3

export function AppliedRules({ rules, busy, now, onUndo }: { rules: readonly Applied[]; busy?: boolean; now?: number; onUndo: (r: Applied) => void }) {
  const [all, setAll] = useState(false)
  const nameOf = useAgentName()
  if (!rules.length) return null
  return (
    <section className="mt-3 flex min-w-0 flex-col gap-2" aria-label="In force already" data-testid="applied-rules">
      <h2 className="m-0 text-sm font-semibold">In force already, because you said so</h2>
      <ul className="m-0 flex list-none flex-col divide-y divide-line-soft rounded-lg border border-border bg-card p-0">
        {(all ? rules : rules.slice(0, FIRST)).map(r => (
          <li key={`${r.agent}/${r.id}`} className="flex min-w-0 items-start gap-2.5 px-3 py-2.5" data-testid="applied-rule">
            <BotPicture bot={r.agent} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm wrap-anywhere">{showHidden(r.text)}</span>
              <span className="text-xs text-dim wrap-anywhere">You said: “{showHidden(r.said)}”</span>
              <span className="text-xs text-dim">{[nameOf(r.agent), r.chat, heldAge(Date.parse(r.at), now)].filter(Boolean).join(' · ')}</span>
            </div>
            <Button variant="outline" size="sm" className="shrink-0" disabled={busy} aria-label={`Undo: ${r.text}`} onClick={() => onUndo(r)}>Undo</Button>
          </li>
        ))}
      </ul>
      {!all && rules.length > FIRST && <Button variant="ghost" size="sm" className="self-center text-dim" onClick={() => setAll(true)}>Show all {rules.length}</Button>}
    </section>
  )
}
