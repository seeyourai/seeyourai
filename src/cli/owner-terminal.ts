// The terminal the owner checks get, for the CLI: hidden input, and Touch ID or the Mac login
// password where this Mac has it and nothing above this process is an agent.

import type { OwnerTerminal } from '../commands/auth.ts'
import { touchIdApprove, touchIdAvailable } from '../lib/system/touch-id.ts'
import { askEndedWithReturn, askHidden } from './prompt.ts'

export function cliOwnerTerminal(): OwnerTerminal {
  const isTTY = process.stdin.isTTY === true && process.stdout.isTTY === true
  return {
    isTTY,
    ask: askHidden,
    ...(isTTY && touchIdAvailable() ? { touchId: touchIdApprove, returned: askEndedWithReturn } : {}),
  }
}
