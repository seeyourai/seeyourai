// The words of a terminal on a worker (docs/WORKERS.md#a-terminal-on-a-worker): what is said before the first one is opened,
// and what each refusal means and leads to. Pure, for the tests.

import { computerHref } from './computer-page.ts'
import { refusalButton } from './terminal-signin.ts'
import type { TerminalKind } from '../workers/view.ts'

/** "14:05" */
export const sinceWords = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The one line before it is opened: which computer, which user, and what that means. */
export const beforeOpening = (worker: string, user: string | undefined): string =>
  `This opens a shell on ${worker} as ${user ? `the user ${user}` : 'the user its worker runs as'}: it can do anything that user can do there. Closing or reloading this page ends it, and the next one needs a fresh sign-in.`

/** Why it cannot be opened, before asking: from the state the computers list gives. Null = ask. */
export function stateRefusal(worker: string, state: string | undefined, kind: TerminalKind = 'shell'): { reason: string; text: string } | null {
  if (kind === 'steward') switch (state) {
    case 'away': return { reason: 'terminal-away', text: `${worker} is offline. Its Steward's terminal opens when it is back.` }
    case 'old': return { reason: 'terminal-old', text: `Update this worker to open its Steward's terminal: ${worker} is on an older release.` }
    case 'untrusted': return { reason: 'terminal-untrusted', text: `${worker} is not marked trusted on this computer, so its Steward's terminal cannot be opened from here.` }
  }
  switch (state) {
    case 'away': return { reason: 'terminal-away', text: `${worker} is not connected now.` }
    case 'old': return { reason: 'terminal-old', text: `${worker} is on an older release that has no terminal. Update this computer first.` }
    case 'off': return { reason: 'terminal-off', text: `The terminal is turned off on ${worker}. Turn it on there, at that computer: seeyourai worker terminal on` }
    case 'untrusted': return { reason: 'terminal-untrusted', text: `${worker} opens a terminal only while this computer marks it trusted. Mark it trusted, or allow it there: seeyourai worker terminal on` }
  }
  return null
}

/** What the refusal's button does: go somewhere, end the one that is open, or ask again. */
export type RefusalAction = { label: string; href: string } | { label: string; act: 'end' | 'again' }
export function refusalAction(worker: string, reason: string | undefined, pathname: string, search = ''): RefusalAction {
  const signIn = refusalButton(reason, pathname, search)
  if (signIn) return signIn
  if (reason === 'terminal-old') return { label: `Update ${worker}`, href: computerHref(worker) }
  if (reason === 'terminal-untrusted' || reason === 'steward-untrusted' || reason === 'steward-stopped') return { label: 'Open its page', href: computerHref(worker) }
  if (reason === 'terminal-busy') return { label: 'End that one', act: 'end' }
  return { label: 'Try again', act: 'again' }
}
