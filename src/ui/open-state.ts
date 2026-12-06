// Which folded sections of a page are open, for this browser session only: going to a card and coming
// Back keeps a section open, a fresh visit starts closed. Storage is passed in (the page gives
// sessionStorage) and every call survives it being missing or refusing (private mode, a full quota).

export interface OpenStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

const PREFIX = 'sya:open:'

/** The page's session storage, or none where the browser will not give it. */
export function sessionStore(): OpenStore | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { return null }
}

/** Whether section `id` was left open earlier in this session. Anything unreadable is closed. */
export function readOpen(store: OpenStore | null | undefined, id: string): boolean {
  try { return store?.getItem(PREFIX + id) === '1' } catch { return false }
}

/** Remembers the choice; losing it is harmless. */
export function writeOpen(store: OpenStore | null | undefined, id: string, open: boolean): void {
  try { store?.setItem(PREFIX + id, open ? '1' : '0') } catch { /* not remembered */ }
}
