// Experience becomes skills: find a craft topic (how to do one kind of work) that three or more of an agent's
// memory notes keep coming back to, so the nightly dream can propose a skill made from them
// (brain-care/dream-skills.ts). Cheap on purpose: no model here, only words and links.
//
// How a cluster is found:
//   1. Each note's words come from its slug, its title (`name:`) and its `description:`; the body is not read.
//      Small and general words ("always", "agent", "feedback", "the") are dropped, and plurals and "-ing" are cut
//      ("logos" and "logo" are one word). A word in more than 10% of the notes (once there are 30) is too general a topic.
//   2. Every word that 3 or more notes share is a candidate topic. Two of those notes are TIED when they also share
//      a second word, one links the other (`[[slug]]`), they sit in the same `index-<topic>.md`, or both keep being
//      named in the agent's job briefs. Notes tied to fewer than two others in the topic are dropped, loosest first.
//   3. A topic with 3 or more tied notes is a cluster (2 is enough when every one of them keeps being pasted into
//      briefs). Clusters are scored by size, how tied they are, their other shared words and brief mentions; a cluster
//      that mostly repeats a better one is dropped.
//   The model makes the last call: it answers NOT_A_SKILL when the notes are facts about a subject, not a way of working.
//   4. A cluster already covered by one of the agent's skills (its word is in the skill's name, or in its description
//      with one more of the cluster's words), or one proposed before (accepted, waiting or declined), is skipped.
// Notes that state what is rather than how to work (type `user` or `project`, or a slug that starts with decision-,
// direction-, vision-, plan-, project-, research-, idea-) are left out; a restart handoff or a note marked private is never read.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { frontmatter } from '../lib/core/frontmatter.ts'
import { isNotePrivate } from './note-rules.ts'

export interface MemNote {
  slug: string
  title: string
  description: string
  /** `metadata.type`: user | feedback | project | reference (empty when not set). */
  type: string
  /** The topic index (`index-<topic>.md`) that lists it, or null (only MEMORY.md, or none). */
  topic: string | null
  /** The notes it links with `[[slug]]`. */
  links: string[]
  /** The whole file, for the model that writes the skill. */
  text: string
}

export interface OwnSkill { name: string; description: string }

export interface SkillCluster {
  /** The shared word that names the topic (stemmed). */
  term: string
  /** The topic's words: the term first, then other words most of the notes share (at most 4). */
  label: string[]
  /** The notes in it, most tied first, at most CLUSTER_MAX. */
  slugs: string[]
  /** Pairs of notes in it that are tied. */
  ties: number
  /** How many job briefs named its notes, all together. */
  briefs: number
  score: number
}

/** A cluster the dream proposed before (or looked at and let go): never proposed again. */
export interface PastCluster { term: string; slugs: string[]; label?: string[] }

export const CLUSTER_MIN = 3
export const CLUSTER_MAX = 8
/** A note named in this many job briefs counts as "keeps getting pasted into briefs". */
export const BRIEF_REPEATS = 2
/** A word in more than this share of the notes is too general to be a topic (only once there are 30 notes or more): the project's own name, "run", "test". */
const MAX_SHARE = 0.1

// General words: English glue, and the words every memory note uses whatever it is about.
const STOP = new Set(`
am an as at be by do go he if in is it me my no of oh ok on or so to up us we vs eg ie
a about above after again against all also always am an and any are as at be because been before being below between both but by can
could did do does doing done don dont down during each else even ever every few for from further get gets got had has have having he her here
him his how i if in into is it its just let like make makes made many may me might more most much must my need needs never new no nor not now
of off on once one only or other our out over own per same she should so some still such than that the their them then there these they
this those through to too two under until up upon us use used uses using very via was way we were what when where which while who whom why
will with within without would yes yet you your
agent agents bot bots owner owners user users person people someone thing things stuff note notes memory fact facts rule rules
feedback project reference lesson lessons decision decisions direction directions research plan plans idea ideas design vision
standing always never every each first last next today day days week time times
good bad better best right wrong real really just keep kept want wants told says said ask asked asks
work works worked working job jobs task tasks card cards doc docs thing whole part
see seen look looks live lives start started correct corrected mean means know think feel try put take give find found call called come goes going
`.split(/\s+/).filter(Boolean))

/** One word's plain form: lower case, "-ies" to "y", "-ing" and a plural "s" cut. */
export function stem(w: string): string {
  let s = w.toLowerCase()
  if (s.length > 5 && s.endsWith('ies')) return `${s.slice(0, -3)}y`
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3)
  else if (s.length > 2 && s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is')) s = s.slice(0, -1)
  return s
}

/** The topic words of a piece of text: stemmed, at least 2 letters ("pr", "ui"), no number, no general word. */
export function termsOf(text: string): Set<string> {
  const out = new Set<string>()
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || /^\d+$/.test(raw) || STOP.has(raw)) continue
    const s = stem(raw)
    if (s.length < 2 || STOP.has(s)) continue
    out.add(s)
  }
  return out
}

const noteTerms = (n: MemNote): Set<string> => termsOf(`${n.slug.replace(/-/g, ' ')} ${n.title} ${n.description}`)

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const sa = new Set(a)
  const inter = b.filter(x => sa.has(x)).length
  const union = new Set([...a, ...b]).size
  return union === 0 ? 0 : inter / union
}

/** Notes that say what is (who the owner is, a project's state, a decision, a plan, a vision) are not how to do work. */
const NOT_CRAFT_TYPES = new Set(['user', 'project'])
const NOT_CRAFT_SLUG = /^(decision|direction|vision|plan|project|research|idea|history|resume|status)-/
export const isCraftNote = (n: Pick<MemNote, 'type' | 'slug'>): boolean => !NOT_CRAFT_TYPES.has(n.type) && !NOT_CRAFT_SLUG.test(n.slug)

/** Shared notes over the smaller set's size. */
const overlap = (a: readonly string[], b: readonly string[]): number => {
  const sa = new Set(a)
  return Math.min(a.length, b.length) === 0 ? 0 : b.filter(x => sa.has(x)).length / Math.min(a.length, b.length)
}

/** Every cluster in the notes, best first. `briefs` = how many job briefs named each note (by slug). */
export function findClusters(notes: readonly MemNote[], briefs: Readonly<Record<string, number>> = {}): SkillCluster[] {
  const pool = notes.filter(isCraftNote)
  const terms = new Map(pool.map(n => [n.slug, noteTerms(n)]))
  const df = new Map<string, number>()
  for (const set of terms.values()) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1)
  const maxDf = pool.length >= 30 ? Math.max(CLUSTER_MIN, Math.floor(pool.length * MAX_SHARE)) : Infinity
  const pasted = (n: MemNote) => (briefs[n.slug] ?? 0) >= BRIEF_REPEATS
  const linked = (a: MemNote, b: MemNote) => a.links.includes(b.slug) || b.links.includes(a.slug)
  const tied = (a: MemNote, b: MemNote, t: string): boolean => {
    if (linked(a, b) || (a.topic !== null && a.topic === b.topic) || (pasted(a) && pasted(b))) return true
    const tb = terms.get(b.slug)!
    for (const x of terms.get(a.slug)!) if (x !== t && tb.has(x) && (df.get(x) ?? 0) <= maxDf) return true
    return false
  }

  const found: SkillCluster[] = []
  for (const [t, count] of df) {
    if (count < 2 || count > maxDf) continue
    const members = pool.filter(n => terms.get(n.slug)!.has(t))
    // Keep only notes tied to at least two others in the topic (to each other, when there are three), dropping the loosest until that holds.
    let kept = [...members]
    const tiesIn = (set: readonly MemNote[]): Map<string, number> => {
      const m = new Map<string, number>()
      for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) {
        if (!tied(set[i]!, set[j]!, t)) continue
        m.set(set[i]!.slug, (m.get(set[i]!.slug) ?? 0) + 1)
        m.set(set[j]!.slug, (m.get(set[j]!.slug) ?? 0) + 1)
      }
      return m
    }
    let tieCount = tiesIn(kept)
    const need = (set: readonly MemNote[]) => Math.min(2, set.length - 1)
    while (kept.some(n => (tieCount.get(n.slug) ?? 0) < need(kept))) {
      kept = kept.filter(n => (tieCount.get(n.slug) ?? 0) >= need(kept))
      tieCount = tiesIn(kept)
    }
    const ties = [...tieCount.values()].reduce((a, b) => a + b, 0) / 2
    const min = kept.length > 0 && kept.every(pasted) ? 2 : CLUSTER_MIN
    if (kept.length < min) continue
    kept.sort((a, b) => (tieCount.get(b.slug) ?? 0) - (tieCount.get(a.slug) ?? 0) || a.slug.localeCompare(b.slug))
    const top = kept.slice(0, CLUSTER_MAX)
    // The topic's other words: those most of its notes share, never a general one.
    const share = new Map<string, number>()
    for (const n of top) for (const x of terms.get(n.slug)!) if (x !== t && (df.get(x) ?? 0) <= maxDf) share.set(x, (share.get(x) ?? 0) + 1)
    const more = [...share].filter(([, c]) => c >= Math.max(2, Math.ceil(top.length / 2))).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([x]) => x)
    const briefSum = top.reduce((s, n) => s + (briefs[n.slug] ?? 0), 0)
    found.push({ term: t, label: [t, ...more], slugs: top.map(n => n.slug), ties, briefs: briefSum, score: top.length * 2 + (more.length) + (4 * ties) / (top.length * (top.length - 1) / 2) + Math.min(briefSum, 10) / 2 })
  }
  found.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
  // A cluster that mostly repeats a better one ("logo" and "svg" over the same notes) is the same topic.
  const out: SkillCluster[] = []
  for (const c of found) if (!out.some(o => jaccard(o.slugs, c.slugs) >= 0.6 || (o.label.includes(c.term) && overlap(o.slugs, c.slugs) >= 0.5))) out.push(c)
  return out
}

/** The skill that already covers the cluster, or null. */
export function coveringSkill(c: Pick<SkillCluster, 'term' | 'label'>, skills: readonly OwnSkill[]): OwnSkill | null {
  for (const s of skills) {
    const nameTerms = termsOf(s.name.replace(/[-_.]/g, ' '))
    if (nameTerms.has(c.term)) return s
    const all = new Set([...nameTerms, ...termsOf(s.description)])
    if (all.has(c.term) && (c.label.length === 1 || c.label.slice(1).some(x => all.has(x)))) return s
  }
  return null
}

/** Was this cluster proposed (or let go) before: the same word (or one of that topic's words), or half its notes the same. */
export const proposedBefore = (c: Pick<SkillCluster, 'term' | 'slugs'>, past: readonly PastCluster[]): boolean =>
  past.some(p => p.term === c.term || (p.label ?? []).includes(c.term) || jaccard(p.slugs, c.slugs) >= 0.5)

/** The best cluster that no skill covers and that was not proposed before, or null. */
export function pickCluster(notes: readonly MemNote[], skills: readonly OwnSkill[], past: readonly PastCluster[], briefs: Readonly<Record<string, number>> = {}): SkillCluster | null {
  for (const c of findClusters(notes, briefs)) if (!coveringSkill(c, skills) && !proposedBefore(c, past)) return c
  return null
}

// ---------------------------------------------------------------- reading the agent's folder

const read = (p: string): string => { try { return readFileSync(p, 'utf8') } catch { return '' } }
const isFile = (p: string): boolean => { try { return statSync(p).isFile() } catch { return false } }

/** The agent's memory notes, with the topic index that lists each. A restart handoff and a note marked private (note-rules.ts notePrivacy) are left out. */
export function readMemoryNotes(botDir: string): MemNote[] {
  const dir = join(botDir, 'memory')
  let names: string[] = []
  try { names = readdirSync(dir).sort() } catch { return [] }
  const topicOf = new Map<string, string>()
  for (const n of names) {
    const m = /^index-([\w-]+)\.md$/.exec(n)
    if (!m) continue
    for (const l of read(join(dir, n)).matchAll(/\]\(\s*(?:\.\/)?([a-z0-9][a-z0-9_-]*)\.md\s*\)/gi)) if (!topicOf.has(l[1]!)) topicOf.set(l[1]!, m[1]!)
  }
  const out: MemNote[] = []
  for (const n of names) {
    if (!n.endsWith('.md') || n === 'MEMORY.md' || /^index-/.test(n) || n === 'history-index.md') continue
    const slug = n.slice(0, -3)
    if (/^restart-handoff/i.test(slug)) continue
    const p = join(dir, n)
    if (!isFile(p)) continue
    const text = read(p)
    if (isNotePrivate(text)) continue
    const fm = frontmatter(text)
    out.push({
      slug, title: fm.name ?? slug, description: fm.description ?? '', type: (fm.type ?? '').trim(), topic: topicOf.get(slug) ?? null,
      links: [...new Set([...text.matchAll(/\[\[([a-z0-9][a-z0-9_-]*)\]\]/gi)].map(m => m[1]!))], text,
    })
  }
  return out
}

/** The agent's own skills, by name and description: `.claude/skills` and `.agents/skills` (usually one folder through a link, read once). */
export function readOwnSkills(botDir: string): OwnSkill[] {
  const out = new Map<string, OwnSkill>()
  const seen = new Set<string>()
  for (const d of [join(botDir, '.claude', 'skills'), join(botDir, '.agents', 'skills')]) {
    let real: string
    try { real = realpathSync(d) } catch { continue }
    if (seen.has(real)) continue
    seen.add(real)
    let names: string[] = []
    try { names = readdirSync(real) } catch { continue }
    for (const n of names) {
      const f = join(real, n, 'SKILL.md')
      if (!existsSync(f)) continue
      const fm = frontmatter(read(f))
      const name = fm.name || n
      if (!out.has(name)) out.set(name, { name, description: fm.description ?? '' })
    }
  }
  return [...out.values()]
}

/**
 * How many of the agent's job briefs named each note: a brief (the job's task text) counts once for a note when it
 * has `[[slug]]` or the slug itself. Only jobs the agent started or that carry its brain, and only those still in
 * the jobs folder (the last 30 days or so).
 */
export function briefCounts(jobsDir: string, agent: string, slugs: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {}
  let names: string[] = []
  try { names = readdirSync(jobsDir).filter(n => /^j-[0-9a-f]+\.json$/.test(n)) } catch { return out }
  const wanted = slugs.filter(s => s.length >= 6)
  for (const n of names) {
    let job: { agent?: unknown; startedBy?: unknown; prompt?: unknown }
    try { job = JSON.parse(read(join(jobsDir, n))) as typeof job } catch { continue }
    if (typeof job.prompt !== 'string' || (job.agent !== agent && job.startedBy !== agent)) continue
    const p = job.prompt.toLowerCase()
    for (const s of wanted) if (p.includes(s)) out[s] = (out[s] ?? 0) + 1
  }
  return out
}
