// The two looks the brain sync takes at what it is about to save.
//
// `heldOnDisk` is the early one, for untracked files: what it finds (secrets, big files, media) is never staged.
// `commitGate` is the one that decides. commitScoped shows it every change the commit would hold, and it judges the
// secrets among them by the content git would store, not by the file on disk or by how git describes the change.

import { join } from 'node:path'
import { realpath } from 'node:fs/promises'
import { blobSizes, deletedTracked, hashObjects, pathsByBlob, readBlobs, stagedRenames, untrackedFiles, type CommitGate, type GitEnv, type StagedChange } from '../lib/core/git.ts'
import { MAX_BRAIN_FILE_BYTES, findHeld, findHeldDeletions, heldAs, inHistory, isAllowed, isHeldDeletion, readAllow, readHeld, relTo, secretNameReason, type Held } from './brain-guard.ts'
import { newSecretInText, secretByName, secretInText } from './secret-files.ts'

/** An edit to a tracked file that adds a secret: committed, and warned about. */
export interface SecretEdit { path: string; kind: string }

export interface Found {
  held: Held[]
  /** Deletions let go after a day. */
  released: string[]
  edits: SecretEdit[]
  /** Was there anything left to commit? */
  toCommit: boolean
}

/** What is being saved: the agent's folder in the repo at `root` (`pre`, with a slash; '' at its root) and the pathspecs its sync covers. */
export interface Saving { botDir: string; root: string; pre: string; scope: string[]; stateDir: string }

// The same content at a path that went away is a move, not a new file: holding it would push the deletion and
// lose the file. One that takes a secret's name on the way (.env.example to .env) is new: it is about to be filled in.
const isMove = (rel: string, from: string[]): boolean => (secretByName(rel) ? from.some(p => secretByName(p)) : from.length > 0)

/** The untracked files not to stage, judged from the disk. */
export async function heldOnDisk(s: Saving): Promise<Held[]> {
  const held = await findHeld(s.botDir, s.root, s.pre, await untrackedFiles(s.botDir, s.scope))
  const gone = held.length ? await deletedTracked(s.botDir) : []
  if (!gone.length) return held
  const from = new Map<string, string[]>()
  for (const d of gone) from.set(d.blob, [...(from.get(d.blob) ?? []), d.path])
  const ids = await hashObjects(s.botDir, held.map(h => join(s.root, h.path)))
  return held.filter((h, i) => !isMove(relTo(s.pre, h.path), from.get(ids[i]!) ?? []))
}

const isFile = (mode: string) => mode.startsWith('100')
const SUBMODULE = '160000'

/** Judge the secrets among staged changes: new ones are held, those an edit adds to a tracked file are only reported. */
async function judge(s: Saving, changes: StagedChange[], base: string, env?: GitEnv): Promise<{ held: Held[]; edits: SecretEdit[] }> {
  const allow = await readAllow(s.botDir)
  const all = changes.filter(c => c.status !== 'D' && c.mode !== SUBMODULE).map(c => ({
    ...c,
    rel: relTo(s.pre, c.path),
    // A file where HEAD has a link or nothing is new. Where HEAD has a file, it is an edit.
    isNew: c.status === 'A' || (c.status === 'T' && !isFile(c.oldMode)),
  })).filter(c => !inHistory(c.rel) && !isAllowed(allow, c.rel))
  const named = (c: { isNew: boolean; rel: string }) => (c.isNew ? secretByName(c.rel) : null)

  const inside = new Map<string, string | null>() // blob -> the secret in it
  const tooBig = new Set<string>()
  const isText = (t: string) => !t.slice(0, 8000).includes('\0')
  await readBlobs(s.botDir, all.filter(c => !named(c)).map(c => c.blob), MAX_BRAIN_FILE_BYTES, (id, text) => {
    if (text === null) tooBig.add(id)
    else inside.set(id, isText(text) ? secretInText(text) : null)
  }, env)

  const held: (Held & { blob: string })[] = []
  for (const c of all) {
    if (!c.isNew) continue
    const name = named(c)
    const secret = name ?? inside.get(c.blob) ?? null
    const reason = name ? secretNameReason(name) : secret ? `holds a secret: ${secret}` : tooBig.has(c.blob) ? `over ${MAX_BRAIN_FILE_BYTES / 1024 / 1024} MB, too big to look inside` : null
    if (reason) held.push({ ...heldAs(c.path, c.rel, reason, secret), blob: c.blob })
  }

  // A text the last commit already has somewhere is not a new secret; under a secret's name only a real move is let through.
  const before = held.length && base ? await pathsByBlob(s.botDir, base) : new Map<string, string[]>()
  const isGone = async (p: string) => (await realpath(join(s.root, p)).catch(() => null)) !== join(s.root, p)
  const still: Held[] = []
  for (const { blob, ...h } of held) {
    let from = before.get(blob) ?? []
    if (secretByName(relTo(s.pre, h.path))) from = (await Promise.all(from.map(async p => ((await isGone(p)) ? [p] : [])))).flat()
    if (!isMove(relTo(s.pre, h.path), from)) still.push(h)
  }

  const suspects = all.filter(c => !c.isNew && inside.get(c.blob))
  const texts = new Map<string, string>()
  await readBlobs(s.botDir, suspects.flatMap(c => (c.oldMode === SUBMODULE ? [c.blob] : [c.blob, c.oldBlob])), MAX_BRAIN_FILE_BYTES, (id, text) => { texts.set(id, text ?? '') }, env)
  const edits = suspects.flatMap(c => {
    const kind = newSecretInText(texts.get(c.blob)!, texts.get(c.oldBlob) ?? '')
    return kind ? [{ path: c.path, kind }] : []
  })
  return { held: still, edits }
}

/**
 * The gate for one commit, and what it found (`early` = what heldOnDisk kept out already). When a held file is the
 * new copy of a deleted one, that deletion is held too, for a day at most, so the remote keeps the old copy
 * while the owner resolves it.
 */
export function commitGate(s: Saving, early: Held[], now: number, env?: GitEnv): { gate: CommitGate; found: Found } {
  const found: Found = { held: [...early], released: [], edits: [], toCommit: false }
  const add = (more: Held[]) => { for (const h of more) if (!found.held.some(x => x.path === h.path)) found.held.push(h) }
  const gate: CommitGate = async (changes, base) => {
    const { held, edits } = await judge(s, changes, base, env)
    add(held)
    found.edits.push(...edits)
    const out = new Set(held.map(h => h.path))
    const gone = changes.filter(c => c.status === 'D')
    const files = found.held.filter(h => !isHeldDeletion(h))
    if (files.length && gone.length) {
      const staying = changes.filter(c => c.status !== 'D' && !out.has(c.path))
      const blobs = new Map(changes.map(c => [c.path, c.blob]))
      const [ids, sizes, moves, allow, previous] = await Promise.all([
        hashObjects(s.botDir, files.map(h => (out.has(h.path) ? '' : join(s.root, h.path)))),
        blobSizes(s.botDir, gone.map(d => d.oldBlob)),
        stagedRenames(s.botDir, s.scope, env),
        readAllow(s.botDir),
        readHeld(s.stateDir),
      ])
      const r = findHeldDeletions(allow, s.pre, {
        gone: gone.map(d => ({ path: d.path, blob: d.oldBlob, size: sizes.get(d.oldBlob) ?? 0 })),
        moves,
        staying: staying.map(c => ({ path: c.path, blob: c.blob })),
        held: files,
        heldIds: files.map((h, i) => (out.has(h.path) ? blobs.get(h.path)! : ids[i]!)),
        previous,
      }, now)
      add(r.held)
      found.released.push(...r.released)
      for (const h of r.held) out.add(h.path)
    }
    found.toCommit ||= changes.some(c => !out.has(c.path))
    return out
  }
  return { gate, found }
}
