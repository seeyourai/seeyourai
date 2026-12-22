// What the owner does to a note: edit its text, mark it outdated, forget it, and take any of those back. Each is a small write
// to the brain's own files and, where the brain is saved in git, one commit with only those files, so git can undo it too.
// Undo here does not need git: the text before is kept in the agent's data folder (never in the brain), as own-edits does.
//
// Nothing is deleted. A forgotten note goes to that folder too, and its own line goes from the memory indexes: that line is read
// at every start, so the note would not be forgotten while it stays. It is not kept in memory/.flagged/, as Flag does: git may
// leave the note out, or encrypt it, by its path, and another path in the brain is under no such rule (files.ts).
//
// The agent can write its own data folder. So what is read back from there is checked like anything a stranger sends: an undo
// touches the note it names and that note's own lines in the indexes, all in this agent's memory/, and nothing else.

import { randomBytes } from 'node:crypto'
import { lstat, readdir, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { indexLock, listChanges } from '../../brain/brain-changes.ts'
import { markAnnounced, partOf, queueNotice } from '../../brain/brain-notice.ts'
import { isIndexName, isOnlyEntryOf } from '../../brain/memory-index-links.ts'
import { outdatedMark } from '../../brain/note-rank.ts'
import { isNotePrivate } from '../../brain/note-rules.ts'
import { frameworkWrites, scanOwnEdits } from '../../brain/own-edits.ts'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'
import { secretKinds } from '../../lib/core/mask-secrets.ts'
import { tryWithRepoLock } from '../../lib/core/repo-lock.ts'
import { Fail } from '../types.ts'
import { agentsFor, bad, day, noNote, openNote, type ReadCtx } from './common.ts'
import { changesDir, copyPlain, putText, readPlainText } from './files.ts'
import { commitFiles, inGit } from './git.ts'
import { fileOfId, memoryDir, readRaw, sha, type ViewAgent, VIEW_LIMITS } from './notes.ts'
import type { Changed } from './types.ts'

const UNDO_ID = /^o-[0-9a-f]{8}$/
/** Changes kept for undo, per agent; the forgotten notes come on top, they are never thrown away. */
const KEEP = 200
/** Index lines one forget takes out, and one undo puts back. */
const MAX_LINES = 1000
/** A record holds one text of at most noteBytes, up to six times as long in JSON, and index lines. */
const MAX_RECORD = 4 * 1024 * 1024

interface IndexLine { file: string; line: string; at: number }
type UndoRecord = { id: string; note: string; at: number; undone?: true } & (
  /** `before`: the whole text before. `left`: the version this change left; undo runs only while the note still has it. */
  | { what: 'edit' | 'outdated'; before: string; left: string }
  /** The note itself is beside the record (forgottenIn). `index`: the lines taken out. */
  | { what: 'forget'; mode: number; index: IndexLine[] })

const recordIn = (store: string, id: string): string => join(store, `${id}.json`)
const forgottenIn = (store: string, id: string): string => join(store, `${id}.note`)

async function keep(store: string, rec: UndoRecord): Promise<void> {
  await writeFileAtomic(recordIn(store, rec.id), JSON.stringify(rec), { mode: 0o600 })
  const all = new Set(await readdir(store))
  const names = [...all].filter(n => n.endsWith('.json') && UNDO_ID.test(n.slice(0, -5)) && !all.has(`${n.slice(0, -5)}.note`))
  if (names.length <= KEEP) return
  const aged = await Promise.all(names.map(async n => ({ n, t: (await lstat(join(store, n)).catch(() => null))?.mtimeMs ?? 0 })))
  for (const { n } of aged.sort((a, b) => a.t - b.t).slice(0, names.length - KEEP)) await rm(join(store, n), { force: true })
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The record as this file writes it, or null for anything else. */
function checkedRecord(v: unknown, id: string): UndoRecord | null {
  if (!isObject(v) || v.id !== id || typeof v.note !== 'string' || !fileOfId(v.note) || typeof v.at !== 'number') return null
  const note = v.note
  const head = { id, note, at: v.at, ...(v.undone ? { undone: true as const } : {}) }
  if (v.what === 'edit' || v.what === 'outdated') {
    return typeof v.before === 'string' && Buffer.byteLength(v.before) <= VIEW_LIMITS.noteBytes && typeof v.left === 'string' && /^[0-9a-f]{32}$/.test(v.left)
      ? { ...head, what: v.what, before: v.before, left: v.left } : null
  }
  if (v.what !== 'forget' || typeof v.mode !== 'number' || !Array.isArray(v.index) || v.index.length > MAX_LINES) return null
  const index = (v.index as unknown[]).flatMap((l): IndexLine[] => (isObject(l) && typeof l.file === 'string' && isIndexName(l.file) && typeof l.line === 'string' && !/[\n\0]/.test(l.line)
    && isOnlyEntryOf(l.line, note) && Number.isSafeInteger(l.at) && (l.at as number) >= 0 ? [{ file: l.file, line: l.line, at: l.at as number }] : []))
  return index.length === v.index.length ? { ...head, what: 'forget', mode: v.mode & 0o777, index } : null
}

const conflict = (message: string): Fail => new Fail('conflict', message, 'read the note again, then decide')
const refusedRecord = (): Fail => new Fail('rejected', 'what was kept of this change is not as it was written, so it is not taken back', 'the brain\'s git has the older text')

/** A note no notice may name: marked private, or encrypted. */
async function isPrivateNow(agentDir: string, note: string): Promise<boolean> {
  const dir = await memoryDir(agentDir)
  const raw = dir ? await readRaw(dir, `${note}.md`) : null
  return !!raw && (raw.state === 'locked' || isNotePrivate(raw.text))
}

/**
 * One owner's change: `write` does it and says which files of memory/ it touched. One at a time per agent, and not while a sync
 * has the repo (after 5 seconds it goes on without: the write is atomic, and the next sync saves it).
 */
async function change(c: ReadCtx, a: ViewAgent, note: string, message: string, write: () => Promise<string[]>): Promise<{ committed: boolean }> {
  return withMachineLock(indexLock(c.home, a.name), async () => {
    // What the agent itself changed until now is noted as the agent's; what the owner changes next is not.
    const scan = async (mine: string[]): Promise<void> => {
      const known = frameworkWrites(await listChanges(c.home, a.name))
      scanOwnEdits({ home: c.home, agent: a.name, agentDir: a.dir, now: c.now, framework: [...known, ...mine.map(f => ({ path: `memory/${f}`, at: c.now }))] })
    }
    const act = async (locked: boolean): Promise<boolean> => {
      await scan([])
      const git = locked && a.sync && await inGit(a.dir)
      const file = `memory/${note}.md`
      // An edit the agent has not saved yet gets a commit of its own, so the owner's holds only the owner's.
      if (git && (await lstat(join(a.dir, file)).catch(() => null))?.isFile()) await commitFiles(a.dir, [file], `Save memory note ${note} before the owner's change`)
      const files = await write()
      await scan(files)
      return git && await commitFiles(a.dir, files.map(f => `memory/${f}`), message)
    }
    const wasPrivate = await isPrivateNow(a.dir, note)
    const r = await tryWithRepoLock(a.dir, () => act(true), { waitSec: 5 })
    const committed = r.locked ? r.value : await act(false)
    const part = partOf(`memory/${note}.md`)
    // The clones are not told of a private note, and the commit just made is not to be read as news of it either.
    if (part && (wasPrivate || await isPrivateNow(a.dir, note))) await markAnnounced(c.home, a.name, part.path, c.now)
    else if (part) await queueNotice(c.home, a.name, { part: part.part, path: part.path, source: 'the owner', commit: '', at: c.now })
    return { committed }
  }, 30_000)
}

/** The note as it is now, still the one the owner read. */
async function stillThat(dir: string, file: string, version: string): Promise<string> {
  const raw = await readRaw(dir, file)
  if (!raw) throw noNote()
  if (raw.version !== version) throw conflict('this note changed since you read it')
  return raw.text
}

/** Puts `next` in place of the note's text, and keeps the text before for undo. */
async function rewrite(c: ReadCtx, q: { agent: string; id: string; version: string }, what: 'edit' | 'outdated', words: { commit: string; done: string }, nextOf: (old: string) => string): Promise<Changed> {
  const { agent, dir, file, raw } = await openNote(c, q)
  if (raw.state !== 'text') throw new Fail('rejected', raw.state === 'locked' ? 'this note is encrypted, and not unlocked on this computer' : 'this file is not plain text', 'change it by hand')
  if (raw.cut) throw new Fail('rejected', `this note is over ${VIEW_LIMITS.noteBytes / 1024} KB`, 'change it by hand, or ask the agent to split it')
  const id = `o-${randomBytes(4).toString('hex')}`
  const store = (await changesDir(c.home, agent.name, true))!
  let left = ''
  const { committed } = await change(c, agent, q.id, words.commit, async () => {
    const old = await stillThat(dir, file, q.version)
    const next = nextOf(old)
    if (next === old) throw new Fail('rejected', 'nothing would change', 'change the text first')
    left = sha(next).slice(0, 32)
    await keep(store, { id, note: q.id, what, at: c.now, before: old, left })
    await putText(store, join(dir, file), next)
    return [file]
  })
  return { agent: agent.name, id: q.id, message: words.done, undo: id, committed, version: left }
}

export async function edit(c: ReadCtx, q: { agent: string; id: string; text: string; version: string }): Promise<Changed> {
  if (!q.text.trim()) throw bad('the text is empty', 'to take a note away, use forget')
  if (q.text.includes('\0')) throw bad('the text holds a character a note cannot have', 'take it out')
  const text = q.text.endsWith('\n') ? q.text : `${q.text}\n`
  if (Buffer.byteLength(text) > VIEW_LIMITS.noteBytes) throw bad(`a note is at most ${VIEW_LIMITS.noteBytes / 1024} KB`, 'say it shorter, or make two notes')
  return rewrite(c, q, 'edit', { commit: `Owner edited memory note ${q.id}`, done: 'Saved.' }, old => {
    // A note that already holds one can still be changed (to take it out); a new one is not let in.
    const had = new Set(secretKinds(old))
    if (secretKinds(text).some(k => !had.has(k))) throw new Fail('rejected', 'the text looks like it holds a secret (a token, key or password): a brain never holds one', 'take it out and save again')
    return text
  })
}

/** The text with `outdated: <day>` in its header (null: without that line), or null when its header cannot be read. */
function withOutdated(text: string, mark: string | null): string | null {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  // Blanks and invisible characters before the header go: with them a plain reader does not see the header at all.
  const plain = text.replace(/^[\s\p{Cf}]+/u, '')
  if (!plain.startsWith('---')) return mark === null ? text : `---${eol}outdated: ${mark}${eol}---${eol}${eol}${text}`
  const m = /^(---[ \t]*(?:#[^\n]*)?\r?\n)((?:[^\n]*\n)*?)(---[ \t]*(?:\r?\n|$))/.exec(plain)
  if (!m) return null
  const rest = plain.slice(m[0].length)
  const lines = m[2]!.split('\n').slice(0, -1).filter(l => !/^\s*outdated\s*:/i.test(l)).map(l => `${l}\n`).join('')
  if (mark === null && !lines.trim()) return rest.replace(/^\s*\n/, '')
  return `${m[1]}${mark === null ? '' : `outdated: ${mark}${eol}`}${lines}${m[3]}${rest}`
}

export async function markOutdated(c: ReadCtx, q: { agent: string; id: string; outdated: boolean; version: string }): Promise<Changed> {
  const words = q.outdated
    ? { commit: `Owner marked memory note ${q.id} outdated`, done: 'Marked outdated: searches show it last.' }
    : { commit: `Owner marked memory note ${q.id} current again`, done: 'Current again.' }
  return rewrite(c, q, 'outdated', words, old => {
    if (q.outdated === (outdatedMark(old) !== null)) throw new Fail('rejected', q.outdated ? 'this note is already marked outdated' : 'this note is not marked outdated', 'read the note again')
    const next = withOutdated(old, q.outdated ? day(c.now) : null)
    // Never by accident a note without its private mark, or a mark no search can read.
    if (next === null || (isNotePrivate(old) && !isNotePrivate(next)) || (outdatedMark(next) !== null) !== q.outdated) throw new Fail('rejected', 'the lines between --- at the top of this note cannot be read', 'fix them with edit first')
    return next
  })
}

/** Takes the note's own lines out of the indexes of memory/; what was taken, so undo can put it back. */
async function takeFromIndexes(store: string, dir: string, id: string): Promise<IndexLine[]> {
  const taken: IndexLine[] = []
  for (const file of (await readdir(dir)).filter(isIndexName).sort()) {
    const raw = await readRaw(dir, file)
    if (raw?.state !== 'text' || raw.cut) continue
    const lines = raw.text.split('\n')
    const mine = lines.flatMap((line, at) => (isOnlyEntryOf(line, id) ? [{ file, line, at }] : [])).slice(0, MAX_LINES - taken.length)
    if (!mine.length) continue
    const gone = new Set(mine.map(m => m.at))
    await putText(store, join(dir, file), lines.filter((_, i) => !gone.has(i)).join('\n'))
    taken.push(...mine)
  }
  return taken
}

async function putInIndexes(store: string, dir: string, taken: readonly IndexLine[]): Promise<string[]> {
  const files: string[] = []
  for (const file of new Set(taken.map(t => t.file))) {
    const raw = await readRaw(dir, file)
    if (raw?.state !== 'text' || raw.cut) continue
    const lines = raw.text.split('\n')
    for (const t of taken) if (t.file === file && !lines.includes(t.line)) lines.splice(Math.min(t.at, lines.length), 0, t.line)
    await putText(store, join(dir, file), lines.join('\n'))
    files.push(file)
  }
  return files
}

export async function forget(c: ReadCtx, q: { agent: string; id: string; version: string }): Promise<Changed> {
  const { agent, dir, file } = await openNote(c, q)
  const id = `o-${randomBytes(4).toString('hex')}`
  const store = (await changesDir(c.home, agent.name, true))!
  const { committed } = await change(c, agent, q.id, `Owner forgot memory note ${q.id}`, async () => {
    await stillThat(dir, file, q.version)
    const at = join(dir, file)
    const rec = { id, note: q.id, what: 'forget' as const, at: c.now, mode: ((await lstat(at)).mode & 0o777) }
    // The undo is kept before each step it is for, so a stop halfway can still be taken back.
    await keep(store, { ...rec, index: [] })
    try {
      const was = await copyPlain(at, forgottenIn(store, id), 0o600)
      // What goes is what was kept, and what the owner read.
      await stillThat(dir, file, q.version)
      const now = await lstat(at)
      if (!was || now.ino !== was.ino || now.size !== was.size || now.mtimeMs !== was.mtimeMs) throw conflict('this note changed since you read it')
      await unlink(at)
    } catch (e) {
      // Still there, so nothing was forgotten.
      for (const f of [forgottenIn(store, id), recordIn(store, id)]) await rm(f, { force: true })
      throw e
    }
    const index = await takeFromIndexes(store, dir, q.id)
    await keep(store, { ...rec, index })
    return [file, ...new Set(index.map(i => i.file))]
  })
  return { agent: agent.name, id: q.id, message: `Forgotten: ${agent.name} no longer sees it. It is kept, and you can take this back.`, undo: id, committed, version: null }
}

export async function undo(c: ReadCtx, q: { agent: string; undo: string }): Promise<Changed> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the change named it')
  const agent = agentsFor(c, q.agent)[0]!
  if (!UNDO_ID.test(q.undo)) throw bad('not something this function gave', 'pass the undo of a change')
  const dir = await memoryDir(agent.dir)
  const store = await changesDir(c.home, agent.name, false)
  if (!dir || !store || !(await lstat(recordIn(store, q.undo)).catch(() => null))) throw new Fail('not_found', 'no such change (the last 200 are kept)', 'the brain\'s git has the older ones')
  const read = async (): Promise<UndoRecord> => {
    const text = await readPlainText(recordIn(store, q.undo), MAX_RECORD)
    let v: unknown = null
    try { v = JSON.parse(text ?? '') } catch { /* refused below */ }
    const rec = checkedRecord(v, q.undo)
    if (!rec) throw refusedRecord()
    return rec
  }
  const { note } = await read()
  const file = `${note}.md`
  let version: string | null = null
  let back = false
  const { committed } = await change(c, agent, note, `Owner took back a change to memory note ${note}`, async () => {
    const rec = await read()
    if (rec.note !== note) throw refusedRecord()
    if (rec.undone) throw conflict('this change is already taken back')
    const files = [file]
    if (rec.what === 'forget') {
      for (const f of new Set(rec.index.map(i => i.file))) if ((await lstat(join(dir, f)).catch(() => null))?.isSymbolicLink()) throw new Fail('rejected', `the index ${f.slice(0, -3)} is a link now, and a link is not followed`, 'put a plain file there, then take it back')
      // A name taken since fails, so nothing is written over.
      const copied = await copyPlain(forgottenIn(store, rec.id), join(dir, file), rec.mode).catch((e: NodeJS.ErrnoException) => { throw e.code === 'EEXIST' ? conflict('a note with that name is there now') : e })
      if (!copied) throw conflict('the forgotten note is not kept any more')
      back = true
      files.push(...await putInIndexes(store, dir, rec.index))
    } else {
      await stillThat(dir, file, rec.left)
      await putText(store, join(dir, file), rec.before)
    }
    version = (await readRaw(dir, file))?.version ?? null
    await keep(store, { ...rec, undone: true })
    if (rec.what === 'forget') await rm(forgottenIn(store, rec.id), { force: true })
    return files
  })
  return { agent: agent.name, id: note, message: back ? 'The note is back.' : 'Taken back.', undo: null, committed, version }
}
