// A commitment card's own pieces (docs/design/commitments-and-goals.md): its due date in plain words ("due Friday",
// "3 days overdue") as a badge, and on its page the owner's three answers: Done, Later (pick a date) and Drop.
// The daemon lets only the owner's signed-in session use them (commands/board-routes.ts); here they are drawn.
// Badges and Buttons from components/ui in the dashboard's tones: nothing new to style.

import { useState } from 'react'
import { isDone, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { dueWords, isCommitment, isDropped, isQuiet, laterRange } from '../../lib/bot/commitment-model.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/** "due Friday" or "3 days overdue" (in the warning tone); nothing for a card with no due date or a finished one. */
export function DueChip({ task, statuses = [], now }: { task: BoardTask; statuses?: string[]; now: number }) {
  if (!task.due || isDone(task.status, statuses)) return null
  const w = dueWords(task.due, new Date(now))
  if (!w) return null
  return <Badge variant={w.overdue ? 'warn' : 'outline'} data-testid="due-chip" data-overdue={w.overdue ? 'yes' : undefined} title={`Due ${task.due}`}>{w.text}</Badge>
}

/**
 * Done, Later and Drop on an open commitment's page. Later opens a date field (a week on, to start); Drop closes it as
 * dropped, with a note. `leave` is a change after which the page goes back to the board; `act` saves in place.
 */
export function CommitmentActions({ task, statuses, now, act, leave }: {
  task: BoardTask
  statuses: string[]
  now: number
  act: (a: BoardAction) => Promise<boolean>
  leave: (a: BoardAction) => Promise<void>
}) {
  const [later, setLater] = useState(false)
  const range = laterRange(task, now)
  const [date, setDate] = useState(() => range.start)
  if (!isCommitment(task)) return null
  if (isDone(task.status, statuses)) return isDropped(task) ? <p className="m-0 text-sm text-muted-foreground" data-testid="commitment-dropped">Dropped: not done, and not asked about again.</p> : null
  return (
    <div className="flex flex-col gap-2" data-testid="commitment-actions">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void leave({ action: 'done', id: task.id })}>Done</Button>
        <Button size="sm" variant="outline" aria-expanded={later} onClick={() => setLater(!later)}>Later</Button>
        <Button size="sm" variant="outline" onClick={() => void leave({ action: 'drop', id: task.id })}>Drop</Button>
        {isQuiet(task) && <span className="text-xs text-muted-foreground">No reminders</span>}
      </div>
      {later && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); setLater(false); void act({ action: 'snooze', id: task.id, until: date }) }}>
          <Input type="date" className="w-auto" aria-label="New due date" value={date} min={range.min} onChange={e => setDate(e.target.value)} />
          <Button size="sm" type="submit" disabled={!date}>Move it</Button>
        </form>
      )}
    </div>
  )
}
