// The owner's reads: overview, map, search, one note with its links, and its history. Every answer is built from the notes
// notes.ts holds and from what already counts and ranks them elsewhere (note-rank, brain-check, the change queue).

import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { hiddenCount } from '../../brain/held-text.ts'
import { memoryChecks } from '../../brain/memory-checks.ts'
import { noteBody, outdatedMark, rankNotes, searchWords } from '../../brain/note-rank.ts'
import { brainSkills } from '../../brain/skills-dir.ts'
import { tokens } from '../../brain/bm25.ts'
import { frontmatter } from '../../lib/core/frontmatter.ts'
import { ageOf } from '../../link/brain-link.ts'
import { parseWhen, taughtRules } from '../functions.ts'
import { agentsFor, bad, day, noNote, type ReadCtx, sourceWords, whole } from './common.ts'
import { Fail } from '../types.ts'
import { changesOf, firstSaved, inGit, sinceThen, unsavedLines } from './git.ts'
import { fileOfId, memoryDir, type AgentNotes, type HeldNote, oneLine, readRaw, topicOf, type RawNote, type ViewAgent, VIEW_LIMITS } from './notes.ts'
import { waitingFor } from './proposals.ts'
import type { AgentOverview, BrainCounts, BrainMap, HealthHint, HistoryChange, LinkedLine, NoteHistory, NoteLine, NoteView, Overview, SearchPage, SearchResult, WhyMatched } from './types.ts'

const DAY = 86_400_000
const WEEK = 7 * DAY

const lineOf = (a: AgentNotes, n: HeldNote, now: number): NoteLine => ({
  agent: a.agent.name, id: n.name, title: n.title, line: n.line, type: n.type, topic: topicOf(a, n), changed: day(n.changed), age: ageOf(n.changed, now),
  private: n.private, outdated: n.outdated, replaced_by: n.replacedBy,
})

// ---------------------------------------------------------------- overview

/** File names without the folders before them, so no answer holds a path. */
const noPaths = (s: string): string => s.replace(/(?:~|\.{1,2})?(?:\/?[\w.@-]+)*\/(?=[\w.-]+\.md\b)/g, '')

/** What brain-check says about an agent's memory, the same words once with what they are about. */
async function healthOf(c: ReadCtx, a: ViewAgent): Promise<HealthHint[]> {
  // The commands a note names are the agent's own business, and need the whole command table: not asked here.
  const found = await memoryChecks({ home: c.home, botDir: a.dir, agent: a.name, builtIn: [], knows: () => true, now: c.now }).catch(() => [])
  const hints = new Map<string, HealthHint>()
  for (const f of found) {
    if (f.note || !['load', 'index', 'fact'].includes(f.check)) continue
    const text = noPaths(f.text)
    const about = f.where.split('/').pop()!.replace(/\.md$/, '')
    const had = hints.get(text)
    if (!had) hints.set(text, { text, fix: noPaths(f.fix), about: [about], count: 1 })
    else { had.count++; if (had.about.length < 5) had.about.push(about) }
  }
  return [...hints.values()].sort((x, y) => y.count - x.count)
}

/** Health, rules and skills: read again only when the notes, the instructions or the skills folders changed. */
async function slowParts(c: ReadCtx, n: AgentNotes): Promise<{ hints: HealthHint[]; rules: number; skills: number }> {
  const dir = n.agent.dir
  const stamps = await Promise.all(['CLAUDE.md', 'AGENTS.md', 'SOUL.md', '.agents/skills', '.claude/skills'].map(f => lstat(join(dir, f)).then(s => `${s.mtimeMs}:${s.size}`, () => '-')))
  const of = `${n.signature} ${stamps.join(' ')}`
  const had = c.cache.health.get(dir)
  if (had?.of === of) return had
  const [hints, rules, skills] = await Promise.all([healthOf(c, n.agent), taughtRules(dir).catch(() => []), brainSkills(dir, c.home).catch(() => [])])
  const made = { of, hints, rules: rules.length, skills: skills.filter(s => !s.managed).length }
  c.cache.health.set(dir, made)
  return made
}

async function weekOf(c: ReadCtx, n: AgentNotes): Promise<{ fresh: number; changed: number }> {
  const dir = n.agent.dir
  const of = `${n.signature} ${day(c.now)}`
  let kept = c.cache.week.get(dir)
  if (kept?.of !== of) { kept = { of, since: await sinceThen(dir, c.now - WEEK) }; c.cache.week.set(dir, kept) }
  const { since } = kept
  let fresh = 0
  let changed = 0
  if (since) for (const x of n.notes.values()) { if (!since.had.has(x.file)) fresh++; else if (since.differs.has(x.file)) changed++ }
  else {
    // Git cannot say: the files' own times.
    const memory = await memoryDir(dir)
    for (const x of n.notes.values()) {
      if (c.now - x.changed > WEEK) continue
      const st = memory ? await lstat(join(memory, x.file)).catch(() => null) : null
      if (st && st.birthtimeMs > 0 && c.now - st.birthtimeMs > WEEK) changed++
      else fresh++
    }
  }
  return { fresh, changed }
}

const typesOf = (counts: Map<string, number>): { type: string; count: number }[] =>
  [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))

export async function overview(c: ReadCtx): Promise<Overview> {
  const allTypes = new Map<string, number>()
  const agents = await Promise.all(c.agents.map(async (a): Promise<AgentOverview> => {
    const n = await c.cache.notes.read(a)
    const [slow, week, waiting] = await Promise.all([slowParts(c, n), weekOf(c, n), waitingFor(c, a)])
    const types = new Map<string, number>()
    const notes = [...n.notes.values()]
    for (const x of notes) { types.set(x.type, (types.get(x.type) ?? 0) + 1); allTypes.set(x.type, (allTypes.get(x.type) ?? 0) + 1) }
    return {
      agent: a.name, label: a.label, has_memory: n.hasMemory, notes: notes.length, by_type: typesOf(types), rules: slow.rules, skills: slow.skills,
      new_this_week: week.fresh, changed_this_week: week.changed, waiting: waiting.length,
      private: notes.filter(x => x.private).length, outdated: notes.filter(x => x.outdated).length, left_out: n.leftOut, health: slow.hints,
    }
  }))
  const sum = (k: { [K in keyof BrainCounts]: BrainCounts[K] extends number ? K : never }[keyof BrainCounts]): number => agents.reduce((t, a) => t + a[k], 0)
  return {
    all: {
      agents: agents.length, notes: sum('notes'), by_type: typesOf(allTypes), rules: sum('rules'), skills: sum('skills'), new_this_week: sum('new_this_week'),
      changed_this_week: sum('changed_this_week'), waiting: sum('waiting'), private: sum('private'), outdated: sum('outdated'), left_out: sum('left_out'),
    },
    agents,
  }
}

// ---------------------------------------------------------------- map

export const MAP_DEFAULT = 1500
export const MAP_MAX = 6000

export async function map(c: ReadCtx, q: { agent?: string; limit?: number }): Promise<BrainMap> {
  const limit = whole('limit', q.limit, MAP_DEFAULT, MAP_MAX)
  const read = await Promise.all(agentsFor(c, q.agent).map(a => c.cache.notes.read(a)))
  // The newest are kept when there are too many.
  const all = read.flatMap(a => [...a.notes.values()].map(n => ({ a, n }))).sort((x, y) => y.n.changed - x.n.changed || x.n.name.localeCompare(y.n.name))
  const shown = all.slice(0, limit)
  const on = new Set(shown.map(x => x.n))
  const links: BrainMap['links'] = []
  let linksLeftOut = 0
  for (const { a, n } of all) {
    for (const to of n.links) {
      const other = a.notes.get(to)
      if (!other) continue
      if (on.has(n) && on.has(other)) links.push({ agent: a.agent.name, from: n.name, to })
      else linksLeftOut++
    }
  }
  return { nodes: shown.map(x => lineOf(x.a, x.n, c.now)), links, left_out: all.length - shown.length + read.reduce((t, a) => t + a.leftOut, 0), links_left_out: linksLeftOut }
}

// ---------------------------------------------------------------- search

export const SEARCH_DEFAULT = 20
export const SEARCH_MAX = 50

/** Where a page starts: a cursor is the count already given. */
export function startOf(cursor: string | undefined, max: number): number {
  if (!cursor) return 0
  if (!/^\d{1,6}$/.test(cursor) || Number(cursor) > max) throw bad('cursor is not one this function gave', 'start again without a cursor')
  return Number(cursor)
}

const AROUND = 90

/** A piece of the text around the first of the words (as a search compares them), on one line; the start of the text when none is in it. */
function excerptOf(text: string, wanted: ReadonlySet<string>): string {
  const body = noteBody(text)
  let at = -1
  for (const m of body.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) if (wanted.has(searchWords(m[0])[0] ?? '')) { at = m.index; break }
  const from = Math.max(0, at - AROUND)
  const to = Math.min(body.length, Math.max(at, 0) + AROUND * 2)
  // Whole words at both ends, unless there is no space to cut at.
  const piece = body.slice(from, to)
  const start = from > 0 ? piece.slice(0, AROUND).search(/\s/) + 1 : 0
  const end = to < body.length ? Math.max(piece.lastIndexOf(' '), AROUND + 1) : piece.length
  const shown = oneLine(piece.slice(start, end))
  return shown ? `${from > 0 ? '…' : ''}${shown}${to < body.length ? '…' : ''}` : ''
}

export async function search(c: ReadCtx, q: { words: string; agent?: string; type?: string; since?: string; until?: string; limit?: number; cursor?: string }): Promise<SearchPage> {
  // The words as they were typed, by how a search compares them.
  const typed = new Map<string, string>()
  for (const w of tokens(q.words.slice(0, 500))) { const s = searchWords(w)[0]; if (s && !typed.has(s)) typed.set(s, w) }
  if (!typed.size) throw bad('say a few words to search for', 'words of two letters or more; very common words do not count')
  const limit = whole('limit', q.limit, SEARCH_DEFAULT, SEARCH_MAX)
  const from = startOf(q.cursor, 100_000)
  const since = parseWhen('since', q.since)
  const until = parseWhen('until', q.until)
  const type = q.type?.trim().toLowerCase()
  const read = await Promise.all(agentsFor(c, q.agent).map(a => c.cache.notes.read(a)))
  const owner = new Map<HeldNote, AgentNotes>()
  for (const a of read) for (const n of a.notes.values()) owner.set(n, a)
  // Ranked before the filters: how rare a word is does not depend on what is filtered out. A replaced note goes last, like an outdated one.
  const ranked = rankNotes([...owner.keys()], [...typed.values()].join(' '), c.now)
    .filter(({ note: n }) => (!type || n.type === type) && (since === undefined || n.changed >= since) && (until === undefined || day(n.changed) <= day(until)))
  const late = (n: HeldNote): boolean => n.outdated || n.replacedBy !== null
  const hits = [...ranked.filter(h => !late(h.note)), ...ranked.filter(h => late(h.note))]
  const items = await Promise.all(hits.slice(from, from + limit).map(async ({ note, inHead, inBody }): Promise<SearchResult> => {
    const a = owner.get(note)!
    const title = new Set(searchWords(`${note.title} ${note.name.replace(/[-_.]/g, ' ')}`))
    const line = new Set(searchWords(note.line))
    const say = (ws: string[]): string[] => ws.map(w => typed.get(w) ?? w)
    const why: WhyMatched[] = [
      { where: 'title' as const, words: say(inHead.filter(w => title.has(w) || !line.has(w))) },
      { where: 'line' as const, words: say(inHead.filter(w => line.has(w))) },
      { where: 'text' as const, words: say(inBody) },
    ].filter(w => w.words.length)
    const dir = await memoryDir(a.agent.dir)
    const raw = dir ? await readRaw(dir, note.file) : null
    // The words found only in the text first: that is what the piece is there to show.
    return { ...lineOf(a, note, c.now), why, excerpt: raw ? excerptOf(raw.text, new Set(inBody.length ? inBody : inHead)) : '' }
  }))
  return { items, total: hits.length, next_cursor: from + limit < hits.length ? String(from + limit) : null, left_out: read.reduce((t, a) => t + a.leftOut, 0) }
}

// ---------------------------------------------------------------- one note

/** The agent, its folder and the note's file as it is now; the refusal is the same for every way of not being there. */
export async function openNote(c: ReadCtx, q: { agent: string; id: string }): Promise<{ agent: ViewAgent; dir: string; file: string; raw: RawNote }> {
  if (!q.agent) throw bad('say which agent', 'pass agent, as the overview names it')
  const agent = agentsFor(c, q.agent)[0]!
  const file = fileOfId(q.id)
  const dir = file ? await memoryDir(agent.dir) : null
  // Only a name as the folder spells it: on a disk that ignores letter case another spelling would open too.
  const n = dir ? (await c.cache.notes.read(agent)).notes.get(q.id) : undefined
  const raw = n && dir ? await readRaw(dir, n.file) : null
  if (!dir || !n || !raw) throw noNote()
  return { agent, dir, file: n.file, raw }
}

/** Who the note's own header says wrote it. */
function headerSays(text: string): string | null {
  const fm = frontmatter(text.replace(/^\uFEFF/, ''))
  const s = oneLine(fm.author ?? fm.source ?? fm.from ?? '')
  return s ? sourceWords(s) : fm.origin === 'agent' ? 'the agent' : null
}

export async function note(c: ReadCtx, q: { agent: string; id: string }): Promise<NoteView> {
  const { agent, file, raw } = await openNote(c, q)
  const [read, first] = await Promise.all([c.cache.notes.read(agent), firstSaved(agent.dir, file)])
  const n = read.notes.get(q.id)
  if (!n) throw noNote()
  const link = (id: string): LinkedLine => { const o = read.notes.get(id); return { id, title: o?.title ?? id, line: o?.line ?? '', missing: !o && !read.indexes.includes(id) } }
  const says = headerSays(raw.text)
  return {
    ...lineOf(read, n, c.now), state: raw.state, text: raw.text, cut: raw.cut, hidden_characters: hiddenCount(raw.text), can_edit: raw.state === 'text' && !raw.cut,
    version: raw.version, outdated_since: outdatedMark(raw.text), written_by: { note: says, git: first ? oneLine(first.by) : null },
    made: first?.at.slice(0, 10) ?? (raw.birthtimeMs > 0 ? day(raw.birthtimeMs) : null),
    links_out: n.links.map(link), links_in: [...read.notes.values()].filter(o => o.links.includes(q.id)).map(o => link(o.name)).slice(0, VIEW_LIMITS.linksPerNote),
  }
}

// ---------------------------------------------------------------- its history

export const HISTORY_DEFAULT = 10
export const HISTORY_MAX = 30
/** How far back the pages go, in changes. */
const HISTORY_DEEPEST = 300

export async function history(c: ReadCtx, q: { agent: string; id: string; limit?: number; cursor?: string }): Promise<NoteHistory> {
  const limit = whole('limit', q.limit, HISTORY_DEFAULT, HISTORY_MAX)
  const skip = startOf(q.cursor, HISTORY_DEEPEST)
  const { agent, file, raw } = await openNote(c, q)
  const head = { agent: agent.name, id: q.id }
  if (!(await inGit(agent.dir))) return { ...head, kept: 'none', message: 'This brain is not in git, so there is no history of this note.', changes: [], next_cursor: null }
  const withLines = !raw.cut && raw.state === 'text'
  const [saved, unsaved] = await Promise.all([changesOf(agent.dir, file, { skip, limit, withLines }), skip === 0 && withLines ? unsavedLines(agent.dir, file) : null])
  if (!saved) throw new Fail('failed', 'git did not give the history in time', 'try again in a moment')
  const next = skip + limit
  const now: HistoryChange[] = unsaved ? [{ id: null, at: new Date(raw.mtimeMs).toISOString(), by: null, what: 'Not saved in git yet', ...unsaved }] : []
  return {
    ...head, kept: 'git', message: saved.changes.length || skip ? '' : 'This note is not saved in git yet.',
    changes: [...now, ...saved.changes], next_cursor: saved.more && next <= HISTORY_DEEPEST ? String(next) : null,
  }
}
