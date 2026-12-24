// FLAG: the owner takes back a line the agent learned (brain-care/learn-auto.ts saves lines from the owner's own words on their
// own). A rule is undone through the usual undo proposal, accepted at once. A memory note's file is moved, not deleted, to
// `<seeyourai home>/data/<agent>/flagged-notes/<name>-<id>.md`, and only while it still holds exactly what was written. That is outside the
// brain on purpose: whether git leaves a note out, or encrypts it, can go by its exact path, and under another name in the brain it would be
// synced as plain text. Its line goes from the memory indexes too, and Restore lists it again. The record stays accepted, with `flagged` set.
// The route checks it is the owner's signed-in session from this dashboard; nothing here does.

import { constants } from 'node:fs'
import { chmod, link, open, readFile, realpath, rename, rm, unlink } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { agentDataDir, ensureAgentDataDir } from '../lib/core/data-dir.ts'
import { execCapture } from '../lib/core/proc.ts'
import { ChangeError, deleteChange, fileText, indexNote, listChanges, lst, readChange, realDirs, saveChange, targetOf, unindexNote, type ChangeRecord } from './brain-changes.ts'
import { acceptTaught, ALREADY_THERE, appendGrowth, proposeRule, proposeUndo, rootInstructions, sha256, withdrawTaught } from './teach.ts'

export type FlagResult = { ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }

type Move = (from: string, to: string) => Promise<void>

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** The folder of an agent's flagged notes, links resolved (the owner may keep the data folder on another disk); null when there is none and `make` is off. */
async function flaggedDir(home: string, agent: string, make: boolean): Promise<string | null> {
  const data = await realpath(make ? ensureAgentDataDir(home, agent) : agentDataDir(home, agent)).catch(() => null)
  if (!data) {
    if (make) throw new ChangeError('the agent\'s data folder cannot be made: the note stays where it is', 409)
    return null
  }
  const dir = await realDirs(data, ['flagged-notes'], make)
  if (dir && make) await chmod(dir, 0o700)
  return dir
}

/** Would the brain's own sync commit `file`? Only when the data folder was put inside the brain's repository. When git cannot say, yes. */
async function syncedWithBrain(root: string, file: string): Promise<boolean> {
  let top = root
  while (!(await lst(join(top, '.git')))) {
    if (dirname(top) === top) return false
    top = dirname(top)
  }
  if (!file.startsWith(top + sep)) return false
  return (await execCapture(['git', '-C', top, 'check-ignore', '-q', file])).code !== 0
}

/** A plain file's bytes, null when nothing is there; a link or anything else is refused. */
async function plainBytes(path: string, what: string): Promise<Buffer | null> {
  const st = await lst(path)
  if (!st) return null
  if (st.isSymbolicLink() || !st.isFile()) throw new ChangeError(`${what} is a link or not a file: edit it by hand`, 409)
  return readFile(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW })
}

/** An exclusive move: link fails with EEXIST when the name is taken, so nothing is overwritten. */
const linkMove: Move = async (from, to) => {
  await link(from, to)
  await unlink(from).catch(async (e: unknown) => { await unlink(to).catch(() => {}); throw e })
}

/** Moves a note whose bytes are known. On another disk: a new file, on the disk and read back, before the old one goes. A failure leaves the old one. */
async function moveNote(from: string, to: string, bytes: Buffer, mode: number, move: Move): Promise<void> {
  try {
    await move(from, to)
    await chmod(to, mode).catch(() => {})
    return
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
  }
  const fh = await open(to, 'wx', mode)
  try {
    try {
      await fh.writeFile(bytes)
      await fh.sync()
    } finally { await fh.close() }
    const folder = await open(dirname(to), 'r')
    try { await folder.sync() } finally { await folder.close() }
    if (!(await readFile(to)).equals(bytes)) throw new Error(`copying ${from} to ${to} went wrong: the note stays where it was`)
    if (!(await plainBytes(from, 'the note'))?.equals(bytes)) throw new ChangeError('the note changed while it was moved: try again', 409)
    await unlink(from)
  } catch (e) { await rm(to, { force: true }); throw e }
}

/** `move` is for tests: how a file is moved on one disk. */
export async function flagChange(o: { home: string; agent: string; agentDir: string; id: string; now: number; reason?: string; move?: Move }): Promise<FlagResult> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (prev.flagged) return { ok: false, error: `${o.id} is already flagged`, status: 409 }
  if (prev.state !== 'accepted') return { ok: false, error: `${o.id} is ${prev.state}: only an accepted line can be flagged`, status: 409 }
  if (prev.undoes) return { ok: false, error: `${o.id} is an undo: nothing to flag`, status: 409 }
  if (prev.already) return { ok: false, error: ALREADY_THERE, status: 409 }
  if (prev.kind === 'skill') return { ok: false, error: 'only rules and memory notes can be flagged', status: 409 }
  const reason = o.reason ? oneLine(o.reason).slice(0, 500) : ''
  const flagged = { at: o.now, ...(reason ? { reason } : {}) }
  // An undo the agent asked for earlier and that still waits must not stand in the way of the owner's own.
  const asked = prev.kind === 'instructions' ? (await listChanges(o.home, o.agent)).filter(r => r.undoes === prev.id && r.state === 'queued') : []
  try {
    for (const r of asked) await withdrawTaught(o.home, r, 'owner', o.now)
    if (prev.kind === 'instructions') {
      const undo = await proposeUndo({ home: o.home, agent: o.agent, agentDir: o.agentDir, now: o.now, id: o.id, source: 'owner' })
      const f = await rootInstructions(o.agentDir)
      const r = await acceptTaught(undo, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', contentHash: sha256(undo.content), fileHash: sha256(f.text) })
      if (!r.ok) {
        // The undo must not stay behind as waiting: the next Flag would be refused because of it.
        await deleteChange(o.home, o.agent, undo.id).catch(() => {})
        for (const w of asked) await saveChange(o.home, w)
        return { ok: false, error: r.error, status: r.status }
      }
    } else {
      if (prev.op !== 'add') return { ok: false, error: `${prev.name} replaced a note: edit it by hand`, status: 409 }
      const t = targetOf(prev)
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      const parent = await realDirs(root, ['memory'], false)
      const abs = parent ? join(parent, `${prev.name}.md`) : null
      const text = Buffer.from(fileText(prev))
      const note = abs ? await plainBytes(abs, t.rel) : null
      if (note && !note.equals(text)) return { ok: false, error: `${t.rel} changed since: edit it by hand`, status: 409 }
      const dir = await flaggedDir(o.home, o.agent, note !== null)
      const dest = dir ? join(dir, `${prev.name}-${prev.id}.md`) : null
      const kept = dest ? await plainBytes(dest, 'the flagged copy') : null
      if (abs && note && dir && dest) {
        if (await syncedWithBrain(root, dest)) return { ok: false, error: 'the agent\'s data folder is inside its brain\'s git repository, so a flagged note would be synced: edit it by hand', status: 409 }
        // A copy, whole or cut short, that a crash left behind: the note itself is still in place.
        if (kept) {
          if (!text.subarray(0, kept.length).equals(kept)) return { ok: false, error: `another file is at ${dest}: move it away first`, status: 409 }
          await unlink(dest)
        }
        await moveNote(abs, dest, text, 0o600, o.move ?? rename)
      } else if (!kept?.equals(text)) return { ok: false, error: `${t.rel} is not there any more: nothing to take back`, status: 409 }
      // Else a crash came after the move and before the record was saved: only the index and the record are left to do.
      await unindexNote(o.home, root, prev)
    }
  } catch (e) {
    for (const w of asked) await saveChange(o.home, w)
    if (e instanceof ChangeError) return { ok: false, error: e.message, status: e.status }
    throw e
  }
  const next: ChangeRecord = { ...(await readChange(o.home, o.agent, o.id) ?? prev), flagged }
  await saveChange(o.home, next)
  await appendGrowth(o.home, {
    t: o.now, agent: o.agent, kind: prev.kind, file: prev.kind === 'instructions' ? (prev.file ?? 'CLAUDE.md') : targetOf(prev).rel, change: prev.id, event: 'flagged',
    before: '', after: '', source: prev.source, trigger: prev.trigger ?? 'agent', decision: reason || 'flagged', by: 'owner', ...(prev.auto ? { auto: true as const } : {}),
  }).catch(() => {})
  return { ok: true, rec: next }
}

/**
 * RESTORE: the owner takes back a Flag. A note's file moves from the agent's data folder back to `memory/<name>.md`, only when
 * nothing is there under that name now. Notes flagged by older versions are still in `memory/.flagged/`, and come back from there.
 * A rule is added again through the usual teach path (a new proposal from the owner, accepted at once, by the owner). The flag is cleared and the growth log says `restored`.
 */
export async function restoreChange(o: { home: string; agent: string; agentDir: string; id: string; now: number; move?: Move }): Promise<FlagResult> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (!prev.flagged) return { ok: false, error: `${o.id} is not flagged: nothing to restore`, status: 409 }
  let as: string | undefined
  try {
    if (prev.kind === 'instructions') {
      const added = await proposeRule({ home: o.home, agent: o.agent, agentDir: o.agentDir, now: o.now, rule: prev.content.trim(), why: 'You restored it', trigger: 'owner:/learn', source: 'owner' })
      const f = await rootInstructions(o.agentDir)
      const r = await acceptTaught(added, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', contentHash: sha256(added.content), fileHash: sha256(f.text) }).catch(async (e: unknown) => {
        await deleteChange(o.home, o.agent, added.id).catch(() => {})
        throw e
      })
      if (!r.ok) {
        // The proposal was saved queued before the accept: a refused restore must not leave it showing as waiting for the owner.
        await deleteChange(o.home, o.agent, added.id).catch(() => {})
        return { ok: false, error: r.error, status: r.status }
      }
      as = r.rec.id
    } else if (prev.kind === 'note') {
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      let src: string | null = null
      let bytes: Buffer | null = null
      for (const find of [() => flaggedDir(o.home, o.agent, false), () => realDirs(root, ['memory', '.flagged'], false)]) {
        const from = await find()
        src = from ? join(from, `${prev.name}-${prev.id}.md`) : null
        bytes = src ? await plainBytes(src, 'the flagged note') : null
        if (bytes) break
      }
      const parent = await realDirs(root, ['memory'], true)
      const dest = join(parent!, `${prev.name}.md`)
      const there = await lst(dest)
      const same = there?.isFile() ? (await readFile(dest)).equals(bytes ?? Buffer.from(fileText(prev))) : false
      if (same) {
        // The very same note is back already (a crash came before the record was saved): only the kept copy, the index and the record are left to do.
        if (src && bytes) await unlink(src)
      } else if (!src || !bytes) return { ok: false, error: 'the flagged note is not in the agent\'s data folder any more: nothing to put back', status: 409 }
      else if (there) return { ok: false, error: 'a note with that name is there now', status: 409 }
      else {
        try { await moveNote(src, dest, bytes, 0o644, o.move ?? linkMove) } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, error: 'a note with that name is there now', status: 409 }
          throw e
        }
      }
      await indexNote(o.home, root, prev)
    } else return { ok: false, error: 'only rules and memory notes can be restored', status: 409 }
  } catch (e) {
    if (e instanceof ChangeError) return { ok: false, error: e.message, status: e.status }
    throw e
  }
  const { flagged: _gone, ...rest } = await readChange(o.home, o.agent, o.id) ?? prev
  const next: ChangeRecord = { ...rest, ...(as ? { restored: { at: o.now, as } } : {}) }
  await saveChange(o.home, next)
  await appendGrowth(o.home, {
    t: o.now, agent: o.agent, kind: prev.kind, file: prev.kind === 'instructions' ? (prev.file ?? 'CLAUDE.md') : targetOf(prev).rel, change: prev.id, event: 'restored',
    before: '', after: '', source: prev.source, trigger: prev.trigger ?? 'agent', decision: 'restored', by: 'owner', ...(prev.auto ? { auto: true as const } : {}),
  }).catch(() => {})
  return { ok: true, rec: next }
}
