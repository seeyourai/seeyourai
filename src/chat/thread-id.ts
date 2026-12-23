// The two clean-ups a chat id goes through before it is used as a file name. Kept here, away from
// chat/store.ts, so the member policy (access/member-policy) can ask the same question the
// routes ask without loading the chat store.

/** Thread ids are used as path segments: restrict to a safe charset, at most 64, never empty (empty = 'main'). */
export function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'main'
}

/**
 * An attachment id reduced to a plain file name: keeps the dot for the extension, drops everything else
 * path-ish. null when nothing usable is left, or the name would start with a dot.
 */
export function cleanAttachmentId(id: string): string | null {
  const clean = id.replace(/[^a-zA-Z0-9._-]/g, '').replace(/\.\.+/g, '.')
  return !clean || clean.startsWith('.') ? null : clean
}

/** Is this the thread of a person the owner let in (named by the person's id: access/member-policy.ts threadOk)? Any `per_` name counts, so a doubtful one is held as a person's; `PER_` too, because a Mac's disk opens the same file for it. */
export const isPersonThread = (id: string): boolean => sanitizeId(id).toLowerCase().startsWith('per_')
