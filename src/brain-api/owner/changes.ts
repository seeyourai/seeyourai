// What the owner does to a note: edit its text, mark it outdated, forget it, and take any of those back. Each is a small write
// to the brain's own files and, where the brain is saved in git, one commit with only those files, so git can undo it too.
// Undo here does not need git: the text before is kept in the agent's data folder (never in the brain), as own-edits does.
//
// Nothing is deleted. A forgotten note moves to memory/.flagged/, where Flag puts a learned note (brain/flag.ts), and its own
// line goes from the memory indexes: that line is read at every start, so the note would not be forgotten while it stays.

import { randomBytes } from 'node:crypto'
import { link, lstat, mkdir, readdir, readFile, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { listChanges, realDirs } from '../../brain/brain-changes.ts'
import { partOf, queueNotice } from '../../brain/brain-notice.ts'
import { outdatedMark } from '../../brain/note-rank.ts'
import { isNotePrivate } from '../../brain/note-rules.ts'
import { frameworkWrites, scanOwnEdits } from '../../brain/own-edits.ts'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { agentDataDir } from '../../lib/core/data-dir.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'
import { secretKinds } from '../../lib/core/mask-secrets.ts'
import { tryWithRepoLock } from '../../lib/core/repo-lock.ts'
import { Fail } from '../types.ts'
import { agentsFor, bad, day, noNote, type ReadCtx } from './common.ts'
import { commitFiles, inGit } from './git.ts'
import { isOnlyEntryOf, memoryDir, readRaw, sha, type ViewAgent, VIEW_LIMITS } from './notes.ts'
import { openNote } from './read.ts'
import type { Changed } from './types.ts'

const UNDO_ID = /^o-[0-9a-f]{8}$/
/** Changes kept for undo, per agent. */
const KEEP = 200

interface IndexLine { file: string; line: string; at: number }
interface UndoRecord {
  id: string
  note: string
  what: 'edit' | 'outdated' | 'forget'
  at: number
  /** The whole text before (edit, outdated). */
  before?: string
  /** The version this change left: undo runs only while the note still has it. */
  left?: string
  /** The name it was moved to in memory/.flagged (forget), and the index lines taken out. */
  moved?: string
  index?: IndexLine[]
  undone?: true
}

const undoDir = (home: string, agent: string): string => join(agentDataDir(home, agent), 'owner-changes')

async function keep(home: string, agent: string, rec: UndoRecord): Promise<void> {
  const dir = undoDir(home, agent)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFileAtomic(join(dir, `${rec.id}.json`), JSON.stringify(rec), { mode: 0o600 })
  const names = (await readdir(dir)).filter(n => UNDO_ID.test(n.slice(0, -5)))
  if (names.length <= KEEP) return
  const aged = await Promise.all(names.map(async n => ({ n, t: (await lstat(join(dir, n)).catch(() => null))?.mtimeMs ?? 0 })))
  for (const { n } of aged.sort((a, b) => a.t - b.t).slice(0, names.length - KEEP)) await rm(join(dir, n), { force: true })
}

const conflict = (message: string): Fail => new Fail('conflict', message, 'read the note again, then decide')
const modeOf = async (file: string): Promise<number> => ((await lstat(file).catch(() => null))?.mode ?? 0o644) & 0o777

/**
 * One owner's change: `write` does it and says which files of memory/ it touched. One at a time per agent, and not while a sync
 * has the repo (after 5 seconds it goes on without: the write is atomic, and the next sync saves it).
 */
async function change(c: ReadCtx, a: ViewAgent, note: string, message: string, write: () => Promise<string[]>): Promise<{ committed: boolean }> {
  return withMachineLock(join(c.home, 'locks', `brain-view-${a.name}.lock`), async () => {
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
      if (git && (await lstat(join(a.dir, file)).catch(() => null))) await commitFiles(a.dir, [file], `Save memory note ${note} before the owner's change`)
      const files = await write()
      await scan(files)
      return git && await commitFiles(a.dir, files.map(f => `memory/${f}`), message)
    }
    const r = await tryWithRepoLock(a.dir, () => act(true), { waitSec: 5 })
    const committed = r.locked ? r.value : await act(false)
    const part = partOf(`memory/${note}.md`)
    if (part) await queueNotice(c.home, a.name, { part: part.part, path: part.path, source: 'the owner', commit: '', at: c.now })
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
  let left = ''
  const { committed } = await change(c, agent, q.id, words.commit, async () => {
    const old = await stillThat(dir, file, q.version)
    const next = nextOf(old)
    if (next === old) throw new Fail('rejected', 'nothing would change', 'change the text first')
    left = sha(next).slice(0, 32)
    await keep(c.home, agent.name, { id, note: q.id, what, at: c.now, before: old, left })
    await writeFileAtomic(join(dir, file), next, { mode: await modeOf(join(dir, file)) })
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
async function takeFromIndexes(dir: string, id: string): Promise<IndexLine[]> {
  const taken: IndexLine[] = []
  for (const file of (await readdir(dir)).filter(f => /^(?:memory|index-.*|.*-index)\.md$/i.test(f)).sort()) {
    const raw = await readRaw(dir, file)
    if (raw?.state !== 'text' || raw.cut) continue
    const lines = raw.text.split('\n')
    const mine = lines.flatMap((line, at) => (isOnlyEntryOf(line, id) ? [{ file, line, at }] : []))
    if (!mine.length) continue
    const gone = new Set(mine.map(m => m.at))
    await writeFileAtomic(join(dir, file), lines.filter((_, i) => !gone.has(i)).join('\n'), { mode: await modeOf(join(dir, file)) })
    taken.push(...mine)
  }
  return taken
}

async function putInIndexes(dir: string, taken: readonly IndexLine[]): Promise<string[]> {
  const files = [...new Set(taken.map(t => t.file))]
  for (const file of files) {
    const raw = await readRaw(dir, file)
    if (raw?.state !== 'text' || raw.cut) continue
    const lines = raw.text.split('\n')
    for (const t of taken) if (t.file === file && !lines.includes(t.line)) lines.splice(Math.min(t.at, lines.length), 0, t.line)
    await writeFileAtomic(join(dir, file), lines.join('\n'), { mode: await modeOf(join(dir, file)) })
  }
  return files
}

export async function forget(c: ReadCtx, q: { agent: string; id: string; version: string }): Promise<Changed> {
  const { agent, dir, file } = await openNote(c, q)
  const id = `o-${randomBytes(4).toString('hex')}`
  const moved = `${q.id}-${id}.md`
  const { committed } = await change(c, agent, q.id, `Owner forgot memory note ${q.id}`, async () => {
    await stillThat(dir, file, q.version)
    const flagged = (await realDirs(dir, ['.flagged'], true))!
    // The undo is kept before each step it is for, so a stop halfway can still be taken back.
    await keep(c.home, agent.name, { id, note: q.id, what: 'forget', at: c.now, moved, index: [] })
    await rename(join(dir, file), join(flagged, moved))
    const index = await takeFromIndexes(dir, q.id)
    await keep(c.home, agent.name, { id, note: q.id, what: 'forget', at: c.now, moved, index })
    return [file, `.flagged/${moved}`, ...new Set(index.map(i => i.file))]
  })
  return { agent: agent.name, id: q.id, message: `Forgotten: ${agent.name} no longer sees it. It is kept, and you can take this back.`, undo: id, committed, version: null }
}

export async function undo(c: ReadCtx, q: { agent: string; undo: string }): Promise<Changed> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the change named it')
  const agent = agentsFor(c, q.agent)[0]!
  if (!UNDO_ID.test(q.undo)) throw bad('not something this function gave', 'pass the undo of a change')
  const dir = await memoryDir(agent.dir)
  const read = async (): Promise<UndoRecord | null> => readFile(join(undoDir(c.home, agent.name), `${q.undo}.json`), 'utf8').then(t => JSON.parse(t) as UndoRecord, () => null)
  const rec = await read()
  if (!dir || !rec) throw new Fail('not_found', 'no such change (the last 200 are kept)', 'the brain\'s git has the older ones')
  const file = `${rec.note}.md`
  let version: string | null = null
  const { committed } = await change(c, agent, rec.note, `Owner took back a change to memory note ${rec.note}`, async () => {
    if ((await read())?.undone) throw conflict('this change is already taken back')
    let files = [file]
    if (rec.what === 'forget') {
      const from = join(dir, '.flagged', rec.moved!)
      if (!(await lstat(from).catch(() => null))?.isFile()) throw conflict('the forgotten note is not kept any more')
      // link fails when a note took the name since, so nothing is written over.
      try { await link(from, join(dir, file)) } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw conflict('a note with that name is there now')
        throw e
      }
      await unlink(from)
      files = [file, `.flagged/${rec.moved!}`, ...await putInIndexes(dir, rec.index ?? [])]
    } else {
      await stillThat(dir, file, rec.left!)
      await writeFileAtomic(join(dir, file), rec.before!, { mode: await modeOf(join(dir, file)) })
    }
    version = (await readRaw(dir, file))?.version ?? null
    await keep(c.home, agent.name, { ...rec, undone: true })
    return files
  })
  return { agent: agent.name, id: rec.note, message: 'Taken back.', undo: null, committed, version }
}
