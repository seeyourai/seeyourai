// The terminal the owner checks get, for the CLI: hidden input, and Touch ID or the Mac login
// password where this Mac has it and nothing above this process is an agent.

import { ownerAtTerminal, type OwnerTerminal, touchIdApprove, touchIdAvailable } from '../access/app.ts'
import { askEndedWithReturn, askHidden } from './prompt.ts'

export function cliOwnerTerminal(): OwnerTerminal {
  const isTTY = process.stdin.isTTY === true && process.stdout.isTTY === true
  return {
    isTTY,
    ask: askHidden,
    ...(isTTY && touchIdAvailable() ? { touchId: touchIdApprove, returned: askEndedWithReturn } : {}),
  }
}

/**
 * An owner check for a command that must not take a terminal as proof (`brain link`, `brain unlink --all`): the one
 * other owner-only commands at a terminal use (the PIN, password or recovery code, or Touch ID). With none of those
 * set up, a terminal alone is not enough: it asks for Touch ID, and without it refuses. null = the owner.
 */
export const ownerCheckAt = (home: string, t: OwnerTerminal) => (action: string): Promise<string | null> =>
  ownerAtTerminal({ seeyouraiHome: home }, t, action, { sheetAlways: true })
