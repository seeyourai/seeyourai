// Which of Activity's two views an address names (the bare `/activity` is the work timeline;
// `/activity?view=messages` is the messages and system events), and the address of each. An old
// `?view=work` link names the same page as the bare one. Pure and import-free, so the tests compile it.

export type ActivityViewId = 'messages' | 'work'

/** The view an address names. Anything but `messages` is the work timeline. */
export function activityViewOf(address: string): ActivityViewId {
  const q = address.split('?')[1] ?? ''
  return new URLSearchParams(q.split('#')[0]).get('view') === 'messages' ? 'messages' : 'work'
}

/** The address of a view; the work timeline is the bare page. */
export const activityHref = (view: ActivityViewId): string => (view === 'messages' ? '/activity?view=messages' : '/activity')
