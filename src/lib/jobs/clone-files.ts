// Files a clone sends to its owner with the `note` tool (`files`: absolute paths). The copy, the size cap, the type and the
// "[attached image: …]" lines are the web channel's own (channels/web/outbound.ts, the code behind the web `reply` tool's
// `files`); only the allowed folders are the clone's: exactly what its original's web reply tool accepts (`policy`, from
// the original's own launch: anywhere for an unrestricted agent, inside its folder for a restricted one), plus the clone's own
// outbox, which any clone may use. Nothing under a dot-name (inside a folder), and never through a link that leads out.
// Anything else refuses the whole note.

import { realpathSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { copyOutboundFiles, withMarkers, type Outbound } from '../../../channels/web/outbound.ts'
import { isInside, type FilePolicy } from '../../../channels/web/file-policy.ts'

/** The most files one note carries. */
export const CLONE_NOTE_MAX_FILES = 10

/**
 * Copy `files` into `attachmentsDir` (the agent's web attachments) and return `text` with one marker line per file.
 * Throws an Error (what to fix) before anything is written when one file is not allowed, missing, or too big.
 */
export function cloneNoteWithFiles(o: { attachmentsDir: string; thread: string; text: string; files: readonly string[]; roots: readonly string[]; /** What the original's web reply tool accepts (channels/web/file-policy.ts resolveFilePolicy); without it only `roots` (the outbox) count. */ policy?: FilePolicy; /** The clone's outbox folder, named in the refusal. */ outbox?: string }): { text: string; copies: Outbound[] } {
  const rootsReal = o.roots.flatMap(r => { try { return [realpathSync(r)] } catch { return [] } })
  const policyFor = (file: string): FilePolicy => {
    let real = file
    try { real = realpathSync(file) } catch { /* the copy reports a missing file */ }
    const root = rootsReal.find(r => isInside(r, real))
    if (root) return { kind: 'inside', root }
    if (o.policy && o.policy.kind !== 'none') return o.policy
    return { kind: 'none', why: o.policy?.kind === 'none' ? `${o.policy.why}; a clone may also send files from its outbox folder ${o.outbox ?? 'only'}` : o.outbox ? `a clone may send files only from its outbox folder ${o.outbox}, and nothing whose name or folder starts with a dot. Save the file there and send again.` : `a clone may send files only from inside ${rootsReal.length ? rootsReal.join(' or ') : 'its working folder'}, and nothing whose name or folder starts with a dot` }
  }
  const copies: Outbound[] = []
  try {
    for (const f of o.files) copies.push(...copyOutboundFiles(o.attachmentsDir, o.thread, [f], policyFor(f)))
  } catch (e) {
    for (const c of copies) void unlink(c.path).catch(() => {})
    throw e
  }
  return { text: withMarkers(o.text, copies), copies }
}
