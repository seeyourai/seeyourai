// Chat or Terminal: the two views of a page you talk on (an agent's Chat, a clone, a job). The choice is in the address
// (?view=terminal), so a reload and the way back from signing in keep it, and Chat is the plain address. Pure.

export type PageView = 'chat' | 'terminal'

export const viewOf = (address: string): PageView => (new URLSearchParams(address.split('?')[1] ?? '').get('view') === 'terminal' ? 'terminal' : 'chat')

/** The same address in the other view, with everything else in it kept. */
export function viewHref(address: string, view: PageView): string {
  const [path, query] = address.split('?')
  const q = new URLSearchParams(query ?? '')
  if (view === 'terminal') q.set('view', 'terminal')
  else q.delete('view')
  const s = q.toString()
  return s ? `${path}?${s}` : path!
}
