// "Sign in first" on the Full terminal: where its button goes, and how the page comes back to the same view.
// The sign-in itself is the dashboard's own /login page (it takes ?next=); nothing new is added there.

/** The query key that keeps the Full terminal tab open across a sign-in. */
export const TERMINAL_VIEW_KEY = 'term'

/** The tab to open first: Full terminal when the address says so (we came back from signing in), else the line view. */
export function initialTerminalMode(search: string): 'lines' | 'full' {
  return new URLSearchParams(search).get(TERMINAL_VIEW_KEY) === 'full' ? 'full' : 'lines'
}

/** This same page (route and query kept) with the Full terminal tab asked for: where sign-in sends the browser back to. */
export function terminalReturnPath(pathname: string, search: string): string {
  const q = new URLSearchParams(search)
  q.set(TERMINAL_VIEW_KEY, 'full')
  return `${pathname}?${q.toString()}`
}

/** What the refusal's main button does: not signed in (or signed in too long ago) goes to sign in again and back; signed in but not allowed goes to Sign-in & devices. Null for anything else. */
export function refusalButton(reason: string | undefined, pathname: string, search: string): { label: string; href: string } | null {
  // confirm=1: /login otherwise sends a browser that already holds a session (too old, or too low) straight back, unsigned.
  if (reason === 'no-session') return { label: 'Sign in', href: `/login?confirm=1&next=${encodeURIComponent(terminalReturnPath(pathname, search))}` }
  if (reason === 'device-off') return { label: 'Open Sign-in & devices', href: '/access' }
  return null
}
