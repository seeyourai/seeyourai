// The two small signs of the chat that say whether the bot has you, as plain functions (no DOM):
//
//   ticks      on your own messages: queued (a clock), reached the bot (one tick), picked up (two). The words
//              and the state machine are lib/channels/chat-receipts.ts; this only names where they are drawn.
//   the row    at the bottom of the thread: "<bot> is working…" while the bot is on a turn (any turn, not
//              only one about your message), "waiting for permission" while a prompt waits for you,
//              "offline" when it is not running, and nothing when it is idle.
//
// The busy word is the bot list's `working` (useBotWorking), the one detector the dashboard has.
//
// Pure and import-free, so the tests compile it.

export type WorkRowKind = 'working' | 'permission' | 'offline'

export interface WorkRow { kind: WorkRowKind; text: string }

/**
 * What the row at the bottom says, or null for nothing.
 *   up        the bot is running and answering (undefined: not known, say nothing about it)
 *   working   the bot list's busy word (undefined: not known)
 *   grace     your message was just sent, so the row shows without being told (chat-status.ts showsWorking)
 *   permission  a permission prompt of the bot's is waiting for an answer
 */
export function workRow(o: { name: string; up: boolean | undefined; working: boolean | undefined; grace: boolean; permission: boolean }): WorkRow | null {
  if (o.up === false) return { kind: 'offline', text: `${o.name} is offline` }
  if (o.working === true || o.grace) {
    return o.permission ? { kind: 'permission', text: `${o.name} is waiting for permission` } : { kind: 'working', text: `${o.name} is working…` }
  }
  // A prompt can wait with the bot idle on the list (the screen word lags); it still needs you.
  if (o.permission) return { kind: 'permission', text: `${o.name} is waiting for permission` }
  return null
}
