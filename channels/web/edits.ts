// Edits and deletes, as the web channel sees them (the bot's side of the chat).
//
// Self-contained (no import from ../../src) like the rest of this channel. The
// line shapes mirror src/lib/channels/chat-edits.ts.

import { fromHost, isMessageId } from './reactions.ts'

export const EDIT_KIND = 'edit'
export const DELETE_KIND = 'delete'

export interface EditRecord {
  kind: typeof EDIT_KIND
  target: string
  text: string
  ts: string
  from_host?: unknown
}

export interface DeleteRecord {
  kind: typeof DELETE_KIND
  target: string
  ts: string
  from_host?: unknown
}

export function isEdit(rec: unknown): rec is EditRecord {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === EDIT_KIND && isMessageId(r.target) && typeof r.text === 'string'
}

export function isDelete(rec: unknown): rec is DeleteRecord {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === DELETE_KIND && isMessageId(r.target)
}

/** The note the bot gets when the person edits one of their earlier messages. */
export function editNote(target: string, text: string): string {
  const body = String(text ?? '').replace(/\s+/g, ' ').replace(/"/g, "'").trim()
  return `[edited their earlier message ${target}: "${body}"]`
}

/** The note the bot gets when the person deletes one of their earlier messages. */
export function deleteNote(target: string): string {
  return `[deleted their earlier message ${target}]`
}

/** Apply edits to parsed records so reply quotes reflect the latest edited text. */
export function applyEditsToRecords(records: readonly unknown[]): unknown[] {
  const edits = new Map<string, string>()
  for (const r of records) if (isEdit(r)) edits.set(r.target, r.text)
  if (!edits.size) return [...records]
  return records.map(r => {
    if (!r || typeof r !== 'object') return r
    const m = r as Record<string, unknown>
    if (m.direction !== 'in' || typeof m.id !== 'string' || !edits.has(m.id)) return r
    return { ...m, text: edits.get(m.id)! }
  })
}

export { fromHost }
