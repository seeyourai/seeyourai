// Which of Activity's two views an address names (`/activity?view=work` is the work timeline; the
// bare address is the messages and system events), and the address of each. Pure and import-free,
// so the tests compile it.

export type ActivityViewId = 'messages' | 'work'

/** The view an address names. Anything but `work` is the messages. */
export function activityViewOf(address: string): ActivityViewId {
  const q = address.split('?')[1] ?? ''
  return new URLSearchParams(q.split('#')[0]).get('view') === 'work' ? 'work' : 'messages'
}

/** The address of a view; the messages are the bare page. */
export const activityHref = (view: ActivityViewId): string => (view === 'work' ? '/activity?view=work' : '/activity')
