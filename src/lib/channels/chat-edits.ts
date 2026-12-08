// CHAT EDITS AND DELETES on a web-chat message. Pure: the host, the remote proxy, and the
// React app all use THIS code.
//
// Thread files are append-only JSONL, so an edit or delete is one more line:
//   { kind: "edit", target: "<message id>", text: "<new text>", previousText: "<old text>", ts }
//   { kind: "delete", target: "<message id>", ts, text: "" }
// On read each is FOLDED into the thread (chat-reactions.ts foldThread): edits update the
// target's text and set `edited` (its timestamp); deletes tombstone the target so it is omitted
// from the returned messages while its record stays on disk.
//
// Only the person's own ("in") messages can be edited or deleted.

import { isMessageId } from './chat-reactions.ts'

export const EDIT_KIND = 'edit'
export const DELETE_KIND = 'delete'

/** An edit line as stored in the thread file. */
export interface EditLine {
  kind: typeof EDIT_KIND
  target: string
  text: string
  previousText?: string
  ts: string
  from_host?: string
}

/** A delete (tombstone) line as stored in the thread file. */
export interface DeleteLine {
  kind: typeof DELETE_KIND
  target: string
  ts: string
  text: ''
  from_host?: string
}

/** Is this parsed thread line an edit (well-formed enough to fold)? */
export function isEditLine(rec: unknown): rec is EditLine {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === EDIT_KIND && isMessageId(r.target) && typeof r.text === 'string'
}

/** Is this parsed thread line a delete tombstone (well-formed enough to fold)? */
export function isDeleteLine(rec: unknown): rec is DeleteLine {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === DELETE_KIND && isMessageId(r.target)
}

/** Build the edit line to append, keeping the previous text for an honest history. */
export function editLine(target: string, text: string, previousText: string, ts = new Date().toISOString()): EditLine {
  return { kind: EDIT_KIND, target, text, previousText, ts }
}

/** Build the delete tombstone line to append. */
export function deleteLine(target: string, ts = new Date().toISOString()): DeleteLine {
  return { kind: DELETE_KIND, target, ts, text: '' }
}

/** A stable string for comparing a message's text and edit state (the live socket pushes on change). */
export function editSig(m: { text?: string; edited?: string } | undefined): string {
  return m ? `${m.edited ?? ''}\u0002${m.text ?? ''}` : ''
}

/** `prev` with the edits named in `updates` (id → { text, edited }) applied, or `prev` itself when nothing changed. */
export function withEdits<M extends { id: string; text: string; edited?: string }>(
  prev: M[],
  updates: ReadonlyMap<string, { text: string; edited?: string }>,
): M[] {
  if (!updates.size) return prev
  let changed = false
  const next = prev.map(l => {
    const u = updates.get(l.id)
    if (!u || editSig(l) === editSig(u)) return l
    changed = true
    const copy: M = { ...l, text: u.text }
    if (u.edited) copy.edited = u.edited
    else delete copy.edited
    return copy
  })
  return changed ? next : prev
}

/** `prev` with any message whose id is in `deleted` removed, or `prev` itself when nothing changed. */
export function withoutDeleted<M extends { id: string }>(
  prev: M[],
  deleted: ReadonlySet<string>,
): M[] {
  if (!deleted.size) return prev
  const next = prev.filter(l => !deleted.has(l.id))
  return next.length === prev.length ? prev : next
}
