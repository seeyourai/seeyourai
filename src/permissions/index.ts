// Permission questions: Claude Code asks "may I run this?", and the owner answers on the dashboard or the phone. Everything
// about those questions is here; other code uses this file only (tests/layers.test.ts).
//
//   const asks = permissionsAt(chatDir)                 one agent's questions (chatDir: its chat folder)
//   const records = asks.settle(agentDir)               close the ones the transcript shows were answered in the terminal
//   await asks.closeIfClear(records, pane)              ... and the ones its screen shows are no longer asked
//   createPermissionWatch(deps).poll(agents)            what is new for the feed, to tell the phone
//   noticeHref(kind, agent), openedText(...)            the words and links of those notices
//
// The file the questions live in (log.ts) is a second door, for the web channel that writes it. The routes the dashboard calls
// are in app.ts, for the program that puts the pieces together. tests/permission-*.test.ts.

import { reconcilePermissions, type ReconcileOpts } from './reconcile.ts'
import { closeIfScreenClear } from './screen.ts'
import type { PermissionRecord } from './log.ts'

export type { PermissionRecord } from './log.ts'
export { PERMISSIONS_FILE } from './log.ts'
export { noticeHref, noticeTag, openedText, type PermissionEventKind, shortPreview, terminalText } from './notice.ts'
export { agentRelays, createPermissionWatch, type PermissionEvent, type PermissionWatch, type PermissionWatchDeps } from './watch.ts'

/** One agent's permission questions, kept in its chat folder. */
export interface Permissions {
  /** Closes each question still waiting that the agent's transcript shows was answered elsewhere. Returns the records as they are after. Never throws. `agentDir` is the agent's working folder. */
  settle(agentDir: string, o?: ReconcileOpts): PermissionRecord[]
  /** Closes each waiting question whose screen shows nothing is asked (two looks in a row). `pane` reads the screen, null when there is none. Never throws. */
  closeIfClear(records: PermissionRecord[], pane: () => Promise<string | null>, o?: { now?: () => number; everyMs?: number }): Promise<PermissionRecord[]>
}

export function permissionsAt(chatDir: string): Permissions {
  return {
    settle: (agentDir, o) => reconcilePermissions(chatDir, agentDir, o),
    closeIfClear: (records, pane, o) => closeIfScreenClear(chatDir, records, pane, o),
  }
}
