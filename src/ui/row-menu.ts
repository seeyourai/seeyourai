// What the right-click (long-press) menu on a clone row or a job row in the sidebar offers (components/RowMenu.tsx).
// Every item is something the clone page, the job sheet or the card page already does; the end and cancel calls are the
// same ones those pages use, and only the owner is shown them (the server checks it again). Pure, so the tests compile it.

export type CloneMenuItem = 'open' | 'open-new-tab' | 'copy-id' | 'card' | 'terminal' | 'computer' | 'rename' | 'end'
export type JobMenuItem = 'open' | 'copy-id' | 'copy-logs' | 'card' | 'computer' | 'cancel'

export interface CloneMenuFacts { isOwner: boolean; hasCard: boolean }
export interface JobMenuFacts { isOwner: boolean; hasCard: boolean }

/** A clone row's items, top to bottom (a separator falls between the runs). */
export function cloneMenuItems(f: CloneMenuFacts): CloneMenuItem[][] {
  const go: CloneMenuItem[] = ['open', 'open-new-tab', 'copy-id']
  const to: CloneMenuItem[] = [...(f.hasCard ? ['card' as const] : []), ...(f.isOwner ? ['terminal' as const] : []), 'computer']
  return f.isOwner ? [go, to, ['rename'], ['end']] : [go, to]
}

/** A job row's items. A job has no page of its own (its sheet is the page), so there is no Open in new tab. */
export function jobMenuItems(f: JobMenuFacts): JobMenuItem[][] {
  const go: JobMenuItem[] = ['open', 'copy-id', 'copy-logs']
  const to: JobMenuItem[] = [...(f.hasCard ? ['card' as const] : []), 'computer']
  return f.isOwner ? [go, to, ['cancel']] : [go, to]
}

/** The command a job's log is read with at a terminal. */
export const jobLogsCommand = (id: string): string => `seeyourai job logs ${id}`

export const cancelJobQuestion = 'It stops working and what it has not saved is lost.'
