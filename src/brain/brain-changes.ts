// The CHANGE QUEUE: what a job proposes to its agent's brain, as typed records the agent accepts or declines.
//
// Only the agent's primary session writes its brain. A job (an instance of the agent running here or on a
// worker) can only PROPOSE: `propose` makes a record `c-<hex>` in
//   <home>/data/<agent>/brain-changes/<id>.json      (the agent's data folder, never the brain)
// and accepting it is the one place that writes, to one path built here from the kind and the slug, never from
// a path in the content. Who proposed it comes from the job record (`job:<id>`, the worker), never from the text.
//
// The brain is a git folder the agent's autosync commits, so this code never commits.

import { lstat, mkdir, readdir, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { ignoredPaths, pathFilters } from '../lib/core/git.ts'
import { keptMorePrivate } from './git-private.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { secretKinds } from '../lib/core/mask-secrets.ts'
import { answerHoldsSecret, SECRET_NOT_SENT } from '../lib/core/secret-text.ts'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { indexLineOf, isIndexName, isOnlyEntryOf, withoutNote } from './memory-index-links.ts'
import { MARKED_PRIVATE, notePrivacy } from './note-rules.ts'
import { ownSkillsRel } from './skills-dir.ts'

export const CHANGE_ID_RE = /^c-[0-9a-f]{8}$/
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const AGENT_RE = /^[A-Za-z0-9._-]{1,64}$/

export type ChangeKind = 'note' | 'skill' | 'instructions'
export type ChangeOp = 'add' | 'replace' | 'archive'
/** `withdrawn`: taken back by whoever proposed it (or the owner) while it was still queued; kept, like a declined one. */
export type ChangeState = 'queued' | 'accepted' | 'declined' | 'stale' | 'quarantined' | 'withdrawn'

export const CHANGE_LIMITS = {
  /** Records waiting for the agent, per agent. */
  queued: 50,
  /** Records waiting from one job. */
  perJob: 10,
  /** Decided records are kept this long, then pruned when the queue is listed. */
  keepDecidedMs: 30 * 24 * 60 * 60 * 1000,
  contentBytes: 32 * 1024,
  /** Held (quarantined) changes per agent: their own cap, apart from the 50 above, so outside input cannot crowd out real proposals. */
  quarantined: 20,
  /** A held change nobody promoted or dropped is deleted this long after it was made. */
  keepQuarantinedMs: 14 * 24 * 60 * 60 * 1000,
  /** Held notes from its own jobs and its own day, in one count, that an agent may keep itself in any 24 hours (quarantine.ts keepOwnHeld), and the largest one. */
  agentKeepsPerDay: 5,
  agentKeepBytes: 2 * 1024,
} as const

/**
 * What the nightly dream may hold at once, its own share of the caps above: it never fills them, so jobs always have room.
 * `reserve` slots of each cap are kept back for jobs even when the dream is under its own number.
 * `ownDay` of the held share is the most that notes for the agent to sort take, so neither kind of held note shuts the other out.
 */
export const DREAM_LIMITS = { quarantined: 10, ownDay: 5, queued: 20, reserve: 5 } as const

/** Records made before this moment have no trust field and are trusted; from here on, no field means untrusted. */
export const TRUST_STAMPED_FROM = 1_797_040_000_000
export const trustOf = (rec: Pick<ChangeRecord, 'trust' | 'createdAt'>): 'trusted' | 'untrusted' => rec.trust ?? (rec.createdAt < TRUST_STAMPED_FROM ? 'trusted' : 'untrusted')

export interface ChangeRecord {
  id: string
  agent: string
  kind: ChangeKind
  /** The name the job gave; it becomes the slug on accept, and must already be one. */
  name: string
  op: ChangeOp
  content: string
  /** The brain's git HEAD when the job started, or 'unknown'. */
  base: string
  /** Who proposed it: `job:<id>`, from the job record. */
  source: string
  worker: string
  card?: string
  createdAt: number
  state: ChangeState
  decidedAt?: number
  /** Who dropped a held change, set by the server: the owner, or the agent itself. Absent = not recorded. */
  droppedBy?: 'owner' | 'agent'
  /** Why it was declined (or refused as stale). */
  reason?: string
  /** Who withdrew it (state `withdrawn`): `owner` or `agent:<name>`, set by the server. */
  withdrawnBy?: string
  /** What accept wrote (or, for a quarantined change, the file in the quarantine folder). */
  path?: string
  /** Decided from records when the change is made: 'untrusted' = it goes to quarantine (brain/quarantine.ts), never to the queue. Absent = a record from before this existed, treated as trusted. */
  trust?: 'trusted' | 'untrusted'
  /** Why it is untrusted: what the job's record says it worked on (a channel such as 'mail'), never read from the text. */
  outside?: string
  /** The other agent that started the job that proposed it (absent: this agent, the owner, or not known). */
  startedBy?: string
  /** Who promoted it out of quarantine (`owner`, or `agent` for a note from its own job or its own day), stamped into the file. */
  promotedBy?: string
  /** kind 'instructions' (brain/teach.ts): `content` is one rule; op add writes it as a bullet under `## Taught`, op archive removes it. */
  file?: string
  /** sha256 of the instructions file when proposed: an undo is refused as stale when the file no longer hashes to this (a new rule goes into the file as it is). */
  fileHash?: string
  why?: string
  /** What made the proposal, set by the server: `owner:/learn`, `agent`, `undo`. Never taken from a request body. */
  trigger?: string
  /** For an undo: the change it reverses. */
  undoes?: string
  /** Exact `## Taught` section before this change (`''` when there was none). Undo writes it back only when the live section still equals `taughtAfter`. */
  taughtBefore?: string
  /** Exact `## Taught` section after this change. */
  taughtAfter?: string
  /** When this change created the section: the file's old trailing whitespace, so undo can put the bytes back. Whitespace only. */
  taughtSeam?: string
  /** Accepted on its own, from the owner's own words (BOT_LEARN_AUTO), not by a tap. */
  auto?: true
  /** The owner's message a rule of the agent's stands on, found by the server in the agent's own chats, never taken from the request. `source` as a dream cites one (`web:main#a1 2026-12-01`), `rule` the text those words were for: a new version may say something else. */
  said?: { text: string; source: string; at: number; rule: string }
  /** When the model was last asked whether the rule says what those words say (brain-care/learn-owner.ts): counted per day. */
  checkedAt?: number
  /** Why it waits for the owner, in one plain line they read on the card. */
  waits?: string
  /** The owner took it back with Flag (rule undone, note file moved to the agent's data folder: brain/flag.ts). */
  flagged?: { at: number; reason?: string }
  /** The owner took a flagged rule back with Restore: the rule was added again as the change `as` (brain/flag.ts). */
  restored?: { at: number; as?: string }
  /** A rewrite of an earlier line, asked for with Rewrite (brain/generalize.ts): the line it replaces, the Steward's card, and the Steward who has it. */
  generalizes?: { of: string; card: string; by: string; rev?: number; asks?: string[]; earlier?: string[] }
  /** The owner accepted a rewrite of this line: the change that replaced it. The history lists that one instead. */
  replacedBy?: string
  /** A skill the nightly dream proposed from memory notes (brain-care/dream-skills.ts): the topic word and the notes it came from. */
  cluster?: { term: string; slugs: string[]; label?: string[] }
  /** The rule was in the file already when the owner accepted it: the line is not ours, so there is no Flag or undo that takes it out. */
  already?: true
  /** What the owner asked to have changed (brain/new-version.ts); gone once the agent sent a new version. */
  asked?: { words: string; at: number }
  /** The agent sent its text again: which version this is, the text the owner last read, and what they had asked for. */
  revised?: { n: number; at: number; before: string; asked?: string }
  /** A rule's earlier texts, oldest first: turned down, none of them comes back by itself (brain-care/learn-owner.ts). */
  texts?: string[]
  /** After accept: did the rule load at the start of a session. */
  check?: { loads: boolean; file: string; bytes: number; warn: boolean; text: string }
}


export const changesDir = (home: string, agent: string): string => join(agentDataDir(home, agent), 'brain-changes')

/** Where a held change's text lives: the agent's data folder, outside the brain (no git, no autosync, no CLAUDE.md discovery), named by change id. */
export const heldFile = (home: string, agent: string, id: string): string => join(agentDataDir(home, agent), 'quarantine', `${id}.held`)

export const newChangeId = (): string => `c-${randomBytes(4).toString('hex')}`

export const checkAgent = (agent: string): void => {
  if (!AGENT_RE.test(agent) || agent === '.' || agent === '..') throw new ChangeError('not an agent name')
}

export class ChangeError extends Error {
  constructor(msg: string, readonly status = 400) { super(msg) }
}

const file = (home: string, agent: string, id: string) => join(changesDir(home, agent), `${id}.json`)

export async function saveChange(home: string, rec: ChangeRecord): Promise<void> {
  checkAgent(rec.agent)
  if (!CHANGE_ID_RE.test(rec.id)) throw new ChangeError('not a change id')
  const dir = changesDir(home, rec.agent)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFileAtomic(file(home, rec.agent, rec.id), JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 })
}

export async function readChange(home: string, agent: string, id: string): Promise<ChangeRecord | null> {
  checkAgent(agent)
  if (!CHANGE_ID_RE.test(id)) return null
  try { return JSON.parse(await readFile(file(home, agent, id), 'utf8')) as ChangeRecord } catch { return null }
}

export async function deleteChange(home: string, agent: string, id: string): Promise<void> {
  checkAgent(agent)
  if (CHANGE_ID_RE.test(id)) await unlink(file(home, agent, id)).catch(() => {})
}

/**
 * A yes to a rule, kept from just before the agent's instructions are written until its record is saved (brain/teach.ts): after a crash
 * in between, the file says whether the rule is in force. One per agent, as decisions take turns. `rec`: the record as it is then saved.
 * `had`: how often the rule was in the file before. The rest goes into the growth log.
 */
export interface Applying { rec: ChangeRecord; had: number; by: string; decision: string; before: string; after: string }

const applyingFile = (home: string, agent: string): string => join(changesDir(home, agent), 'applying.json')

export async function readApplying(home: string, agent: string): Promise<Applying | null> {
  checkAgent(agent)
  try {
    const a = JSON.parse(await readFile(applyingFile(home, agent), 'utf8')) as Applying
    return a?.rec?.agent === agent && CHANGE_ID_RE.test(a.rec.id) && typeof a.had === 'number' ? a : null
  } catch { return null }
}

export const saveApplying = (home: string, a: Applying): Promise<void> => writeFileAtomic(applyingFile(home, a.rec.agent), JSON.stringify(a, null, 2) + '\n', { mode: 0o600 })
export const clearApplying = (home: string, agent: string): Promise<void> => rm(applyingFile(home, agent), { force: true })

/** Said when a yes to this change was cut off and the file could not be read since: nobody can tell yet if it is in force, so it is not answered. Null: go on. */
export async function whyUnsettled(home: string, rec: Pick<ChangeRecord, 'agent' | 'id'>): Promise<string | null> {
  return (await readApplying(home, rec.agent))?.rec.id === rec.id ? `a yes to ${rec.id} was cut off, and the agent's instructions cannot be read to see if it is in force: try again in a moment` : null
}

/** A rewrite (Rewrite…) was purged unanswered: remember its Steward card so the dashboard closes it (brain/generalize.ts). */
async function noteOrphanCard(home: string, agent: string, g: { card: string; by: string }): Promise<void> {
  try {
    const f = join(agentDataDir(home, agent), 'generalize', 'close-cards.json')
    let have: unknown[] = []
    try { have = JSON.parse(await readFile(f, 'utf8')) as unknown[] } catch { /* none yet */ }
    await mkdir(join(agentDataDir(home, agent), 'generalize'), { recursive: true, mode: 0o700 })
    await writeFile(f, JSON.stringify([...have, { card: g.card, by: g.by }]) + '\n', { mode: 0o600 })
  } catch { /* the card stays open: the owner can close it */ }
}

/** A held change nobody decided goes: its text and its record. */
export async function forgetHeld(home: string, r: ChangeRecord): Promise<void> {
  await unlink(heldFile(home, r.agent, r.id)).catch(() => {})
  if (r.generalizes) await noteOrphanCard(home, r.agent, r.generalizes)
  await deleteChange(home, r.agent, r.id)
}

/** Since when a decided record is only history. A rule that took effect by itself and is still in force is not history yet: its Undo needs the record. */
const decidedSince = (r: ChangeRecord): number | undefined => (r.auto && r.kind === 'instructions' ? r.flagged?.at : r.decidedAt)

/** Every record of an agent, oldest first. With `now`, records decided over 30 days ago are deleted first. */
export async function listChanges(home: string, agent: string, now?: number): Promise<ChangeRecord[]> {
  checkAgent(agent)
  let names: string[] = []
  try { names = await readdir(changesDir(home, agent)) } catch { return [] }
  const out: ChangeRecord[] = []
  for (const n of names) {
    const id = n.replace(/\.json$/, '')
    if (!n.endsWith('.json') || !CHANGE_ID_RE.test(id)) continue
    const r = await readChange(home, agent, id)
    if (!r) continue
    if (now !== undefined && r.state === 'quarantined' && now - r.createdAt > CHANGE_LIMITS.keepQuarantinedMs) { await forgetHeld(home, r); continue }
    const since = decidedSince(r)
    if (now !== undefined && (r.state === 'accepted' || r.state === 'declined' || r.state === 'withdrawn') && since !== undefined && now - since > CHANGE_LIMITS.keepDecidedMs) { await deleteChange(home, agent, id); continue }
    out.push(r)
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

/** A new record from a job's proposal. The source and worker come from the job record the caller passes. */
export function makeChange(o: {
  id: string; agent: string; kind: ChangeKind; name: string; op: ChangeOp; content: string
  job: { id: string; worker: string; brainBase?: string; card?: { id: string }; outside?: string; instance?: string; startedBy?: string }
  now: number
}): ChangeRecord {
  const untrusted = !!o.job.outside
  return {
    id: o.id, agent: o.agent, kind: o.kind, name: o.name, op: o.op, content: o.content,
    base: o.job.brainBase ?? 'unknown', source: o.job.instance ? `instance:${o.job.instance}` : `job:${o.job.id}`, worker: o.job.worker,
    ...(o.job.card ? { card: o.job.card.id } : {}),
    createdAt: o.now, state: untrusted ? 'quarantined' : 'queued',
    trust: untrusted ? 'untrusted' : 'trusted',
    ...(untrusted ? { outside: o.job.outside! } : {}),
    ...(o.job.startedBy !== undefined && o.job.startedBy !== o.agent ? { startedBy: o.job.startedBy } : {}),
  }
}

/** For any other proposer (an instance): the record, marked as outside input, so it is held in quarantine and never queued. */
export const markOutside = (rec: ChangeRecord, label: string): ChangeRecord => ({ ...rec, state: 'quarantined', trust: 'untrusted', outside: label })

// ---------------------------------------------------------------- git

export type Git = (cwd: string, args: string[]) => Promise<{ ok: boolean; out: string }>

/** Plain `git -C`, with a small environment: no hooks of ours, no pager. */
export const realGit: Git = async (cwd, args) => {
  try {
    const p = Bun.spawn(['git', '-C', cwd, ...args], {
      stdout: 'pipe', stderr: 'pipe', stdin: 'ignore',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    })
    const out = await new Response(p.stdout).text()
    return { ok: (await p.exited) === 0, out: out.trim() }
  } catch { return { ok: false, out: '' } }
}

/** The brain's git HEAD, or undefined when the folder is not in a git repo. */
export async function brainHead(dir: string, git: Git = realGit): Promise<string | undefined> {
  const r = await git(dir, ['rev-parse', '--verify', 'HEAD'])
  return r.ok && /^[0-9a-f]{7,64}$/.test(r.out) ? r.out : undefined
}

// ---------------------------------------------------------------- where it goes

/**
 * A teach proposal left unanswered this long is expired: it does not count toward a proposal cap (brain/teach.ts). It outlasts an
 * owner's two-week trip. Age is no guard here: what is accepted is the text the card shows, checked again at that moment.
 */
export const TEACH_TTL_DAYS = 30
export const TEACH_TTL_MS = TEACH_TTL_DAYS * 24 * 60 * 60 * 1000

/** True when an instructions change waits for nobody any more: queued past {@link TEACH_TTL_MS}, or stale (it can never be accepted). Other kinds are never expired this way. */
export function teachExpired(rec: Pick<ChangeRecord, 'kind' | 'state' | 'createdAt'>, now: number): boolean {
  return rec.kind === 'instructions' && (rec.state === 'stale' || (rec.state === 'queued' && now - rec.createdAt > TEACH_TTL_MS))
}

/**
 * Decisions about one agent's brain changes take turns: two accepts at once would each write the file they read and lose a line.
 * A lock of its own, never the job service's chain: that one waits for boards, git and GitHub, and the owner's tap with it.
 * What runs in the chain may take a turn inside it; nothing in a turn may wait for the chain, or both would stand still.
 * Not to be taken inside itself.
 */
export const inTurn = <T>(home: string, agent: string, fn: () => Promise<T>): Promise<T> => {
  checkAgent(agent)
  return withMachineLock(join(home, 'locks', `brain-changes-${agent}.lock`), fn, 30_000)
}

/** The one path (relative to the agent's folder) a change touches: built from kind and slug only. A skill's is the usual one; acceptChange asks where this agent keeps them. */
export function targetOf(rec: Pick<ChangeRecord, 'kind' | 'name' | 'op'> & { file?: string }): { parts: string[]; rel: string } {
  if (rec.kind === 'instructions') {
    const rel = rec.file ?? 'CLAUDE.md'
    if (rel !== 'CLAUDE.md' && rel !== 'AGENTS.md') throw new ChangeError('an instructions change can only target CLAUDE.md or AGENTS.md')
    return { parts: [rel], rel }
  }
  if (!SLUG_RE.test(rec.name)) throw new ChangeError(`'${rec.name.slice(0, 80)}' is not a slug (lowercase letters, digits and dashes, at most 64): decline it and ask for a name like that`)
  if (rec.kind === 'note') {
    if (rec.op === 'archive') throw new ChangeError('only skills are archived')
    return { parts: ['memory', `${rec.name}.md`], rel: `memory/${rec.name}.md` }
  }
  if (rec.op === 'archive') return { parts: ['.agents', 'skills', rec.name], rel: `.agents/skills/${rec.name}` }
  return { parts: ['.agents', 'skills', rec.name, 'SKILL.md'], rel: `.agents/skills/${rec.name}/SKILL.md` }
}

export const lst = async (p: string) => { try { return await lstat(p) } catch { return null } }

/** Each folder on the way exists as a real folder (no link); made when missing. Returns the last. */
export async function realDirs(root: string, parts: string[], make: boolean): Promise<string | null> {
  let cur = root
  for (const p of parts) {
    cur = join(cur, p)
    const st = await lst(cur)
    if (!st) {
      if (!make) return null
      await mkdir(cur, { mode: 0o755 })
    } else if (st.isSymbolicLink() || !st.isDirectory()) throw new ChangeError(`${p} is a link or not a folder: refused`, 409)
  }
  return cur
}

// ---------------------------------------------------------------- the file's words

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const q = (s: string) => JSON.stringify(oneLine(s))

/** The job's own name, description and (notes) type; everything else in its front matter is dropped. */
function readFront(content: string): { name?: string; description?: string; type?: string; body: string } {
  const text = content.replace(/^\s+/, '')
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { body: text }
  const get = (key: string, top: boolean) => {
    const r = new RegExp(`^${top ? '' : '[ \\t]*'}${key}:[ \\t]*(.*)$`, 'm').exec(m[1]!)
    return r ? r[1]!.trim().replace(/^(["'])(.*)\1$/, '$2') : undefined
  }
  const type = get('type', false)
  const name = get('name', true)
  const description = get('description', true)
  // Any further front-matter block left at the start of the body is dropped too, so the job cannot add keys after ours.
  let body = text.slice(m[0].length)
  for (let i = 0; i < 5; i++) { const n = /^\s*---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body); if (!n) break; body = body.slice(n[0].length) }
  return { ...(name ? { name } : {}), ...(description ? { description } : {}), ...(type ? { type } : {}), body }
}

/** The name a text gives itself in its header, or undefined. */
export const headerName = (content: string): string | undefined => readFront(content).name

/** What an accepted note or skill takes from its own header, as it is written: shown to the owner before a yes, too. */
export function headOf(rec: Pick<ChangeRecord, 'kind' | 'name' | 'content' | 'outside'>): { description: string; type: string; topic: string | null; private: boolean } {
  const f = readFront(rec.content)
  return {
    description: oneLine(f.description ?? f.body.split(/\r?\n/).find(l => l.trim()) ?? rec.name).slice(0, 200),
    type: ['user', 'feedback', 'project', 'reference'].includes(f.type ?? '') ? f.type! : 'project',
    topic: topicOf(rec.content) ?? null,
    // A mark that keeps a note from the owner's other agents is never dropped. Outside text cannot set it: it could hide itself.
    private: rec.kind === 'note' && !rec.outside && notePrivacy(rec.content).why === MARKED_PRIVATE,
  }
}

/** The file text for an accepted add/replace: fresh front matter stamped from the record, then the job's body. */
export function fileText(rec: ChangeRecord): string {
  const body = readFront(rec.content).body.replace(/^\s*\n/, '')
  const { description, type, private: marked } = headOf(rec)
  const head = rec.kind === 'note'
    ? ['---', `name: ${q(rec.name)}`, `description: ${q(description)}`, ...(marked ? ['private: true'] : []), 'metadata:',
      `  type: ${type}`,
      `  source: ${q(rec.source)}`, `  computer: ${q(rec.worker)}`,
      ...(rec.outside ? [`  outside_input: ${q(rec.outside)}`] : []), ...(rec.promotedBy ? [`  promoted_by: ${q(rec.promotedBy)}`] : []), '---']
    : ['---', `name: ${q(rec.name)}`, `description: ${q(description)}`, 'origin: instance', `from: ${q(rec.source)}`,
      ...(rec.outside ? [`outside_input: ${q(rec.outside)}`] : []), ...(rec.promotedBy ? [`promoted_by: ${q(rec.promotedBy)}`] : []), '---']
  return `${head.join('\n')}\n\n${body.replace(/\s+$/, '')}\n`
}

/** The topic a note asks to be listed under: a top-level `index: <topic>` front-matter key (a slug), or undefined. */
function topicOf(content: string): string | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content.replace(/^\s+/, ''))
  const r = m ? /^index:[ \t]*(.*)$/m.exec(m[1]!) : null
  const t = r ? r[1]!.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/^index-/, '').replace(/\.md$/, '') : ''
  return SLUG_RE.test(t) ? t : undefined
}

/** Held by whoever writes an agent's memory indexes, the owner's own changes included (brain-api/owner/changes.ts): two writers at once would lose a line. */
export const indexLock = (home: string, agent: string): string => join(home, 'locks', `brain-view-${agent}.lock`)

/** Said with a yes when the note's index line has no description. */
export const INDEX_SAYS_NOTHING = 'The memory index shows no description for it, because git keeps this note private.'

/** Do the brain's git rules keep the note more private than the index that lists it (git-private.ts)? Then the index must not repeat what it says. */
async function morePrivate(root: string, note: string, index: string): Promise<boolean> {
  return keptMorePrivate(await ignoredPaths(root, [note, index]), await pathFilters(root, [note, index]), note, index)
}

/** Where a note with no topic is listed when the agent keeps topic indexes: MEMORY.md loads at every turn and holds what always counts. */
export const LEARNED_TOPIC = 'learned'
const LEARNED_FILE = `index-${LEARNED_TOPIC}.md`
const LEARNED_FIRST_LINE = '# Learned along the way: notes that fit no other topic'
const LEARNED_POINTER = `- [Learned along the way](${LEARNED_FILE}): notes that fit no other topic`

/** An index file's text, '' when there is none yet. A link, or bytes that are not plain text (still encrypted), is refused: a line written into those would break them. */
async function indexText(memDir: string, name: string): Promise<string> {
  const st = await lst(join(memDir, name))
  if (!st) return ''
  if (!st.isFile()) throw new ChangeError(`memory/${name} is a link or not a regular file: refused`, 409)
  const bytes = await readFile(join(memDir, name))
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes)) throw new ChangeError(`memory/${name} is not plain text: refused`, 409)
  return text
}

const withLine = (text: string, line: string): string => `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`

/**
 * List an accepted note in the agent's memory index: one line (indexLineOf, under 200 chars) in the topic index the note names,
 * when that file exists. With no topic it goes in memory/index-learned.md when the agent keeps topic indexes (made when needed,
 * with one pointer line in MEMORY.md that first time), else in the core memory/MEMORY.md. Nothing is added when any index already
 * links the note. For a note git keeps more private than that index, the line says `private note` in place of the description:
 * then the answer is true.
 */
export async function indexNote(home: string, root: string, rec: ChangeRecord): Promise<boolean> {
  return withMachineLock(indexLock(home, rec.agent), async () => {
    const memDir = join(root, 'memory')
    const names = (await readdir(memDir).catch(() => [] as string[])).filter(n => n === 'MEMORY.md' || /^index-[\w-]+\.md$/.test(n))
    const link = new RegExp(`\\]\\(\\s*(?:\\./)?${rec.name}\\.md\\s*\\)`)
    const regular: string[] = []
    for (const n of names) {
      const st = await lst(join(memDir, n))
      if (!st?.isFile()) continue
      regular.push(n)
      if ((await readFile(join(memDir, n), 'utf8').catch(() => '')).split('\n').some(l => link.test(l) || isOnlyEntryOf(l, rec.name))) return false
    }
    const topic = topicOf(rec.content)
    const indexName = topic && names.includes(`index-${topic}.md`) ? `index-${topic}.md` : regular.some(n => n !== 'MEMORY.md') ? LEARNED_FILE : 'MEMORY.md'
    const old = await indexText(memDir, indexName)
    const hide = await morePrivate(root, targetOf(rec).rel, `memory/${indexName}`)
    const f = readFront(rec.content)
    const body = f.body.replace(/^\s*\n/, '')
    const description = oneLine(f.description ?? body.split(/\r?\n/).find(l => l.trim()) ?? rec.name)
    const learned = indexName === LEARNED_FILE && !names.includes(LEARNED_FILE)
    if (learned) {
      // The pointer first: a stop in between leaves the file to be made next time, and the pointer is not written twice.
      const core = await indexText(memDir, 'MEMORY.md')
      if (!core.includes(LEARNED_FILE)) await writeFileAtomic(join(memDir, 'MEMORY.md'), withLine(core, LEARNED_POINTER), { mode: 0o644 })
    }
    await writeFileAtomic(join(memDir, indexName), withLine(learned ? `${LEARNED_FIRST_LINE}\n\n` : old, indexLineOf(rec.name, description, hide)), { mode: 0o644 })
    return hide
  }, 30_000)
}

/** Takes a note out of every memory index that names it (withoutNote). An index that is a link, or not plain text (still encrypted), is left alone. */
export async function unindexNote(home: string, root: string, rec: Pick<ChangeRecord, 'agent' | 'name'>): Promise<void> {
  await withMachineLock(indexLock(home, rec.agent), async () => {
    const memDir = join(root, 'memory')
    for (const n of (await readdir(memDir).catch(() => [] as string[])).filter(isIndexName)) {
      const st = await lst(join(memDir, n))
      if (!st?.isFile()) continue
      const bytes = await readFile(join(memDir, n))
      const old = bytes.toString('utf8')
      if (!Buffer.from(old).equals(bytes)) continue
      const next = old.split('\n').flatMap(l => withoutNote(l, rec.name) ?? []).join('\n')
      if (next !== old) await writeFileAtomic(join(memDir, n), next, { mode: st.mode & 0o777 })
    }
  }, 30_000)
}

// ---------------------------------------------------------------- accept

export interface AcceptOpts {
  home: string
  agentDir: string
  force?: boolean
  now?: () => number
  git?: Git
  /** Promote of a held change: write the file only. Nothing is saved here, so a refusal (stale) leaves the record quarantined. */
  fromQuarantine?: boolean
}

/** Has the target changed since the record's base? Returns the words for a refusal, or null. */
async function staleWhy(o: AcceptOpts, rec: ChangeRecord, rel: string, exists: boolean): Promise<string | null> {
  if (rec.base === 'unknown') return exists ? 'stale: changed since unknown (the job did not record the brain it started from, and the target is already there)' : null
  const git = o.git ?? realGit
  const log = await git(o.agentDir, ['log', '-1', '--format=%H', `${rec.base}..HEAD`, '--', rel])
  if (!log.ok) return `stale: changed since ${rec.base} (that commit is not in this brain)`
  if (log.out) return `stale: changed since ${rec.base}`
  const dirty = await git(o.agentDir, ['status', '--porcelain', '--', rel])
  if (!dirty.ok || dirty.out) return `stale: changed since ${rec.base} (edited, not yet committed)`
  return null
}

/** Write one accepted change. Returns the path written (or the archive's new place), and `say`, a line for whoever said yes. Never commits. */
export async function acceptChange(rec: ChangeRecord, o: AcceptOpts): Promise<{ ok: true; rec: ChangeRecord; path: string; say?: string } | { ok: false; error: string; status: number; rec: ChangeRecord }> {
  const now = (o.now ?? Date.now)()
  const fail = async (error: string, status: number, stale = false): Promise<{ ok: false; error: string; status: number; rec: ChangeRecord }> => {
    let r = rec
    if (stale && !o.fromQuarantine && rec.state !== 'stale') { r = { ...rec, state: 'stale', reason: error }; await saveChange(o.home, r).catch(() => {}) }
    return { ok: false, error, status, rec: r }
  }
  if (rec.state === 'accepted' || rec.state === 'declined' || rec.state === 'withdrawn') return fail(`${rec.id} is already ${rec.state}`, 409)
  if (rec.kind === 'instructions') return fail('a change to the agent\'s own instructions is accepted only by the owner, signed in, from the dashboard card', 403)
  if (!o.fromQuarantine && (rec.state === 'quarantined' || trustOf(rec) === 'untrusted')) return fail(`${rec.id} is quarantined (it came from outside input): look at it or drop it; only the owner can keep it, from the dashboard`, 409)
  try {
    const t = targetOf(rec)
    if (rec.op !== 'archive' && !rec.content.trim()) return await fail('the change has no content', 400)
    if (Buffer.byteLength(rec.content) > CHANGE_LIMITS.contentBytes) return await fail('the content is over 32 KB', 400)
    if (secretKinds(rec.content).length) return await fail('the content looks like it holds a secret: decline it', 422)
    const root = await realpath(o.agentDir).catch(() => null)
    if (!root) return await fail('the agent has no folder here', 404)
    // A skill goes to the folder this agent really keeps its skills in.
    if (rec.kind === 'skill') { const own = await ownSkillsRel(root); t.parts.splice(0, 2, ...own.split('/')); t.rel = t.parts.join('/') }
    const parentParts = t.parts.slice(0, -1)
    const leaf = t.parts[t.parts.length - 1]!
    const parent = await realDirs(root, parentParts, false)
    const abs = parent ? join(parent, leaf) : join(root, ...t.parts)
    const st = parent ? await lst(abs) : null
    if (st?.isSymbolicLink()) return await fail(`${t.rel} is a link: refused`, 409)
    if (st && (rec.op === 'archive' ? !st.isDirectory() : !st.isFile())) return await fail(`${t.rel} is not a regular ${rec.op === 'archive' ? 'folder' : 'file'}: refused`, 409)
    const exists = st !== null
    if (rec.op === 'add' && exists) return await fail(`${t.rel} already exists: ask the job to propose a replace`, 409)
    if ((rec.op === 'replace' || rec.op === 'archive') && !exists) return await fail(`${t.rel} is not there to ${rec.op}`, 409)
    if (!o.force) {
      const why = await staleWhy(o, rec, t.rel, exists)
      if (why) return await fail(why, 409, true)
    }
    let written: string
    let say: string | undefined
    if (rec.op === 'archive') {
      const dest = await realDirs(root, ['.agents', 'skills-archived'], true)
      let to = join(dest!, rec.name)
      if (await lst(to)) to = join(dest!, `${rec.name}-${rec.id}`)
      await rename(abs, to)
      written = to
    } else {
      const dir = await realDirs(root, parentParts, true)
      const target = join(dir!, leaf)
      if (!(target + sep).startsWith(root + sep)) return await fail('outside the agent folder: refused', 409)
      // An add never replaces: an exclusive create. A replace writes whole, atomically.
      if (rec.op === 'add') await writeFile(target, fileText(rec), { flag: 'wx', mode: 0o644 })
      else await writeFileAtomic(target, fileText(rec), { mode: 0o644 })
      written = target
      if (rec.kind === 'note') {
        try { if (await indexNote(o.home, root, rec)) say = INDEX_SAYS_NOTHING } catch (e) {
          if (rec.op === 'add') await unlink(target).catch(() => {})
          throw e
        }
      }
    }
    const done: ChangeRecord = { ...rec, state: 'accepted', decidedAt: now, path: written }
    delete done.reason
    if (!o.fromQuarantine) await saveChange(o.home, done)
    return { ok: true, rec: done, path: written, ...(say ? { say } : {}) }
  } catch (e) {
    if (e instanceof ChangeError) return fail(e.message, e.status)
    throw e
  }
}

export async function declineChange(home: string, rec: ChangeRecord, reason: string, now: number): Promise<{ ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }> {
  if (rec.state === 'accepted' || rec.state === 'declined' || rec.state === 'withdrawn') return { ok: false, error: `${rec.id} is already ${rec.state}`, status: 409 }
  if (rec.state === 'quarantined') return { ok: false, error: `${rec.id} is quarantined: drop it instead`, status: 409 }
  const unsettled = await whyUnsettled(home, rec)
  if (unsettled) return { ok: false, error: unsettled, status: 409 }
  const why = oneLine(reason)
  if (!why) return { ok: false, error: 'say why: --reason "..."', status: 400 }
  if (why.length > 1000) return { ok: false, error: 'the reason is over 1000 characters', status: 400 }
  if (answerHoldsSecret(why)) return { ok: false, error: SECRET_NOT_SENT, status: 422 }
  const next: ChangeRecord = { ...rec, state: 'declined', decidedAt: now, reason: why }
  await saveChange(home, next)
  return { ok: true, rec: next }
}
