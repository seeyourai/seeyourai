// A side message in a clone's thread: the clone and its original talking to each other, not to the owner. A compact, muted row (never a
// bubble): "Asked helperbot ↗" or "helperbot answered ↘", a one-line preview, and the whole text on tap. See lib/jobs/clone-chat.ts.

import { useState } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { sideLabel, sidePreview, type CloneSide } from '../../lib/jobs/clone-chat.ts'
import { BotPicture } from './BotPicture.tsx'

export function CloneSideRow({ original, side, ask, text, time, clone }: { original: string; side: CloneSide; ask?: boolean; text: string; time?: string; /** The clone's own name, shown on its notes. */ clone?: string }) {
  // A clone's own note is its status update to the owner (its instructions tell it to post them): shown whole, quieter than a bubble.
  const [open, setOpen] = useState(side === 'note')
  const from = side === 'from-original'
  const voice = from ? 'original' : 'clone' // the same two tints as the clone's bubble and the original's picture
  const long = sidePreview(text) !== text.replace(/\s+/g, ' ').trim() || text.includes('\n')
  return (
    <div className={`flex w-full ${from ? 'justify-start' : 'justify-end'}`} role="note" data-testid="clone-side-row" data-side={side} data-voice={voice}>
      <div className={`clone-side min-w-0 max-w-[92%] rounded-md border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground clone-voice-${voice}`}>
        <button type="button" className="flex w-full min-h-8 appearance-none items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-xs text-muted-foreground" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="clone-side-toggle">
          {from && <BotPicture bot={original} size="sm" className="size-4 shrink-0" />}
          <span className="shrink-0 font-medium text-foreground/80">{side === 'note' && clone ? `${clone} · update` : sideLabel(side, original, ask)}</span>
          {!open && <span className="min-w-0 flex-1 truncate">{sidePreview(text)}</span>}
          {open && <span className="min-w-0 flex-1" />}
          {time && <span className="shrink-0 tabular-nums">{time}</span>}
          {(long || open) && <ChevronDownIcon aria-hidden className={`size-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />}
        </button>
        {open && <p className="m-0 mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="clone-side-text">{text}</p>}
      </div>
    </div>
  )
}

/** The quiet line under the last message while the clone waits on its original. */
export function WaitingOnOriginal({ text }: { text: string }) {
  return <p className="m-0 px-1 text-xs text-muted-foreground" role="status" data-testid="clone-waiting">{text}</p>
}
