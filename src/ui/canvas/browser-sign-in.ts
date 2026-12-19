// Words and small rules for signing an agent's browser in to sites (BrowserView, BrowserSignIns). No DOM here.

/** What the owner reads when sign-in mode ends, by how it ended. */
export function signInEndedText(site: string, how: string): string {
  if (how === 'done') return `Saved ${site}. The agent can use it now, as you left it; it was told the site's name only.`
  if (how === 'idle') return `Sign-in to ${site} ended after 5 minutes with no input. Nothing from it was kept.`
  if (how === 'stopped') return `The browser stopped, so sign-in to ${site} ended. Nothing from it was kept.`
  return `Sign-in to ${site} cancelled. Nothing from it was kept.`
}

/** The line under the sign-in banner: what is and is not protected while the owner types. */
export const SIGNING_IN_NOTE = 'The agent cannot see or use this browser until you press Done. Your password goes only to the site; seeyourai never keeps it.'

/** The line in the sign-in form, before it starts. */
export const SIGN_IN_FORM_NOTE = "The agent's browser closes and opens clean for you, with nothing of the agent's running in it."

/** An address the owner typed: a bare name gets https://. Null when there is nothing to open. */
export function signInAddress(raw: string): string | null {
  const t = raw.trim()
  if (!t) return null
  return /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`
}

/** "Added 3d ago · last opened 2h ago" from the row's times. */
export function siteTimes(row: { addedAt: string; lastUsedAt?: string }, ago: (iso: string) => string): string {
  const added = `Added ${agoText(ago(row.addedAt))}`
  return row.lastUsedAt ? `${added} · agent last opened it ${agoText(ago(row.lastUsedAt))}` : `${added} · not opened by the agent since`
}

const agoText = (a: string) => (a === 'now' ? 'just now' : `${a} ago`)

/** The other sites a sign-in touched, in one line. */
export function alsoText(also: readonly string[]): string {
  const shown = also.slice(0, 4).join(', ')
  return `Also set cookies for ${shown}${also.length > 4 ? ` and ${also.length - 4} more` : ''}: possibly signed in there too. Sign out clears them, unless another site here uses them.`
}

/** What the owner reads after Sign out, from the daemon's check. Says what was checked (cookies), and what this cannot do. */
export function signOutResultText(r: { site: string; removed: number; left: number }): string {
  const n = `${r.removed} cookie${r.removed === 1 ? '' : 's'}`
  if (r.left > 0) return `${r.site}: ${n} removed, but ${r.left} still there. Try again, or use Forget everything.`
  return `${r.site}: ${n} and the page data of its known addresses removed; no cookies left. To end it on the site's side too, sign out of other devices there.`
}
