// Which task ids does one line of a lead session's transcript STOP? Claude Code reports a
// finished sub-agent (or background task) with a `<task-notification>` holding
// `<task-id>…</task-id>`, written as a `user` entry or, sometimes, only as a `queue-operation`.
//
// The tag alone proves nothing. A tool result that QUOTES a notification — a Read of an old
// transcript, a grep for the tag — is a `user` entry too and carries the same bytes, and it
// stops nothing. So an id counts only when it sits inside a `<task-notification>` in the
// notification's own text: a queue-operation's `content`, or a user message's string content
// or text blocks. Tool results are never read.

/** Cheap substring gate: a line without this can't stop anything, so skip parsing it. */
export const TASK_TAG = '<task-id>'

const TASK_ID = /<task-id>([^<]*)<\/task-id>/g
const NOTIFICATION = /<task-notification>[\s\S]*?(?:<\/task-notification>|$)/g

/** The parts of a transcript entry a notification can be in. */
export interface NotificationEntry {
  type?: string
  content?: unknown
  message?: { content?: unknown }
}

function notificationText(o: NotificationEntry): string[] {
  if (o.type === 'queue-operation') return typeof o.content === 'string' ? [o.content] : []
  if (o.type !== 'user') return []
  const c = o.message?.content
  if (typeof c === 'string') return [c]
  if (!Array.isArray(c)) return []
  return (c as Array<{ type?: string; text?: unknown }>).flatMap(b => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
}

/** The task ids this parsed transcript entry reports as stopped; [] for anything else. */
export function stoppedTaskIds(o: NotificationEntry): string[] {
  const ids: string[] = []
  for (const text of notificationText(o)) {
    for (const n of text.matchAll(NOTIFICATION)) {
      for (const m of n[0].matchAll(TASK_ID)) ids.push(m[1]!)
    }
  }
  return ids
}
