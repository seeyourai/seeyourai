// TEACH AN AGENT (docs/design/teach-an-agent.md, first slice): the owner's rule becomes a proposal in the change queue
// (kind 'instructions'), the owner sees a before/after and taps, and accept writes ONE bullet under `## Taught` in the
// agent's root instructions file (CLAUDE.md, else a hand-written AGENTS.md). Nothing else here writes that file.
//
//   propose  -> record c-<hex> (state queued), the file's sha256 pinned in it       growth log: proposed
//   accept   -> the owner's session only (the route checks); adds the bullet to the file as it is now, whatever else changed in it,
//               then checks the rule is in what loads at the start of a session. An undo takes text out, so it is refused as stale
//               when the file no longer hashes to what was pinned
//               Just before the write the yes is noted beside the records (Applying), and the note goes when the record is saved. After a
//               crash in between, the next look settles it by the file (settleTaught): in there = accepted, with its undo; not = still waiting
//   undo     -> a NEW proposal that does the reverse (add <-> remove), accepted the same way
//   withdraw -> a queued proposal taken back by whoever proposed it (or the owner): state withdrawn, kept, never erased
//
// The GROWTH LOG, `<home>/data/<agent>/growth/log.jsonl`, is append-only, one JSON line per proposal and per decision. It
// lives in the agent's data folder, not its brain: `seeyourai backup` carries that folder whole (brains are left to their git
// remote), and it does not depend on git, so a rewritten or lost brain history does not lose the record of how the agent changed.

import { appendFile, lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { tryWithRepoLock } from '../lib/core/repo-lock.ts'
import { sleep } from '../lib/core/proc.ts'
import { secretKinds } from '../lib/core/mask-secrets.ts'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { GENERATED_HEADER } from '../lib/core/agent-files.ts'
import { LOAD_WARN_BYTES, startLoad } from './memory-checks.ts'
import { type Applying, CHANGE_LIMITS, checkAgent, ChangeError, clearApplying, inTurn, listChanges, newChangeId, readApplying, readChange, saveApplying, saveChange, TEACH_TTL_DAYS, TEACH_TTL_MS, teachExpired, whyUnsettled, type ChangeRecord } from './brain-changes.ts'

export { TEACH_TTL_MS, teachExpired }

export const TAUGHT_HEADING = '## Taught'
export const RULE_MAX_CHARS = 500

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

// ---------------------------------------------------------------- the file

/** The agent's own root instructions file: CLAUDE.md, else a hand-written AGENTS.md. Never a generated one, never a link. `mode` is the file's own permission bits, kept on write. */
export async function rootInstructions(agentDir: string): Promise<{ rel: string; abs: string; text: string; mode: number }> {
  const root = await realpath(agentDir).catch(() => null)
  if (!root) throw new ChangeError('the agent has no folder here', 404)
  for (const rel of ['CLAUDE.md', 'AGENTS.md']) {
    const abs = join(root, rel)
    const st = await lstat(abs).catch(() => null)
    if (!st) continue
    if (st.isSymbolicLink()) throw new ChangeError(`${rel} is a link to another file, and a rule is only written to the agent's own`, 409)
    if (!st.isFile()) continue
    const bytes = await readFile(abs)
    const text = bytes.toString('utf8')
    // Read as text and written back, such a file would be damaged: bytes that are not text are lost on the way.
    if (!Buffer.from(text).equals(bytes) || text.includes('\0')) throw new ChangeError(`${rel} is not plain text (is this brain still encrypted?), so nothing can be written in it: unlock it first`, 409)
    if (rel === 'AGENTS.md' && text.startsWith(GENERATED_HEADER)) throw new ChangeError('only a generated AGENTS.md is here: it is rebuilt from CLAUDE.md at each launch; create CLAUDE.md first', 409)
    return { rel, abs, text, mode: st.mode & 0o777 }
  }
  throw new ChangeError('the agent has no CLAUDE.md or AGENTS.md to teach', 409)
}

const bulletOf = (rule: string): string => `- ${rule}`

const blank = (s: string): string => s.replace(/[^\n]/g, ' ')

/**
 * The text with code blocks and HTML comments blanked out, every other character at its own place: a heading or a rule in there is
 * an example or switched off, not one the agent reads. A block or comment that is never closed goes on to the end, as Markdown reads it.
 */
function live(text: string): string {
  let out = ''
  let fence: string | null = null
  let comment = false
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (fence !== null) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)
      if (m && m[1]!.startsWith(fence)) fence = null
      out += blank(line)
      continue
    }
    const open = comment ? null : /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line.replace(/\r?\n$/, ''))
    if (open) { fence = (open[1] ?? open[2])!; out += blank(line); continue }
    let at = 0
    while (at < line.length) {
      if (comment) {
        const end = line.indexOf('-->', at)
        const to = end < 0 ? line.length : end + 3
        out += blank(line.slice(at, to))
        comment = end < 0
        at = to
        continue
      }
      let from = line.indexOf('<!--', at)
      // `<!--` as inline code is words about a comment, and one in the middle of a line with no end anywhere is just text.
      while (from >= 0 && ((line.slice(0, from).split('`').length % 2 === 0) || (line.slice(0, from).trim() !== '' && !text.includes('-->', out.length + from - at)))) from = line.indexOf('<!--', from + 4)
      if (from < 0) { out += line.slice(at); break }
      out += line.slice(at, from)
      at = from
      comment = true
    }
  }
  return out
}

const headings = (seen: string): RegExpMatchArray[] => [...seen.matchAll(new RegExp(`^${TAUGHT_HEADING}[ \\t]*$`, 'gm'))]

/** The `## Taught` section: its text from the heading to the next `## ` heading (or the end), or null. One in a code block or a comment is not it. */
function section(text: string): { start: number; end: number } | null {
  const seen = live(text)
  const m = headings(seen)[0]
  if (!m) return null
  const rest = seen.slice(m.index! + m[0].length)
  const next = /^#{1,2}[ \t]+\S/m.exec(rest)
  return { start: m.index!, end: next ? m.index! + m[0].length + next.index : text.length }
}

/** The `## Taught` section as it reads, trailing whitespace dropped (empty when there is none). */
export const taughtOf = (text: string): string => { const s = section(text); return s ? text.slice(s.start, s.end).replace(/\s+$/, '') : '' }

/** The exact `## Taught` section bytes, including the trailing whitespace the next heading needs (empty when there is none). */
export const sectionSlice = (text: string): string => { const s = section(text); return s ? text.slice(s.start, s.end) : '' }

/** Whitespace a created section may put back. Anything else is not a seam. */
const seamOk = (seam: string | undefined): boolean => seam === undefined || (seam.length <= 1000 && /^\s*$/.test(seam))

/**
 * Put `before` back in place of the live `## Taught` section. An empty `before` removes a section this change
 * created (the heading and the blank line added in front of it) and restores `seam`, the file's old trailing whitespace.
 */
function restoreTaught(text: string, before: string, seam?: string): string {
  const s = section(text)
  if (before === '') {
    if (!s) return text
    const prefix = text.slice(0, s.start).replace(/\s+$/, '')
    const gap = text.slice(prefix.length, s.start)
    if (gap === '\n\n' && s.end === text.length) return prefix + (seam ?? '')
    return text.slice(0, s.start) + text.slice(s.end)
  }
  if (!s) return text
  return text.slice(0, s.start) + before + text.slice(s.end)
}

/** The lines of the section that count, one for one with its text: those in a code block or a comment are blank. */
const linesOf = (text: string): string[] => { const s = section(text); return s ? live(text).slice(s.start, s.end).split('\n').map(l => l.trim()) : [] }

/** Every rule under `## Taught`, in order. */
export const rulesOf = (text: string): string[] => linesOf(text).flatMap(l => /^- (.+)$/.exec(l)?.[1] ?? [])

export const hasRule = (text: string, rule: string): boolean => linesOf(text).includes(bulletOf(rule))

/** The file with one bullet added under `## Taught` (the section is made once, at the end). */
export function withRule(text: string, rule: string): string {
  const s = section(text)
  if (!s) return `${text.replace(/\s+$/, '')}\n\n${TAUGHT_HEADING}\n\n${bulletOf(rule)}\n`
  const body = text.slice(s.start, s.end).replace(/\s+$/, '')
  return `${text.slice(0, s.start)}${body}\n${bulletOf(rule)}\n${s.end < text.length ? '\n' : ''}${text.slice(s.end)}`
}

/** Adding one rule to this text: the new text, and the section before and after it (what an undo needs). Throws ChangeError. */
export function adding(text: string, rule: string): { next: string; taughtBefore: string; taughtAfter: string; taughtSeam?: string } {
  const taughtSeam = section(text) === null ? text.slice(text.replace(/\s+$/, '').length) : undefined
  if (!seamOk(taughtSeam)) throw new ChangeError('the instructions file cannot be taught', 409)
  const next = withRule(text, rule)
  // The end of the file or section can be inside a code block or a comment: the rule would be in there too, and never read.
  if (ruleCount(next, rule) !== ruleCount(text, rule) + 1) throw new ChangeError('the instructions file has a code block or a comment that is not closed, and the rule would end up in it: close it first', 409)
  return { next, taughtBefore: sectionSlice(text), taughtAfter: sectionSlice(next), ...(taughtSeam !== undefined ? { taughtSeam } : {}) }
}

/** How many bullets in the `## Taught` section read exactly as this rule. */
const ruleCount = (text: string, rule: string): number => linesOf(text).filter(l => l === bulletOf(rule)).length

/**
 * The file with an accepted add undone. Section unchanged since: the byte-exact restore. Otherwise (a later rule was
 * added or changed the section): remove exactly that bullet, when it appears exactly once. `before` is what the section
 * must read after; null when this cannot be done safely.
 */
function undoneText(text: string, rule: string, before: string, after: string, seam: string | undefined): string | null {
  if (sectionSlice(text) !== after) return null
  const exact = restoreTaught(text, before, seam)
  if (withRule(exact, rule) === text) return exact
  if (ruleCount(text, rule) !== 1) return null
  const next = withoutRule(text, rule)
  return next !== null && sectionSlice(next) === before ? next : null
}

/** The file with that one bullet taken out; null when it is not there. */
export function withoutRule(text: string, rule: string): string | null {
  const s = section(text)
  if (!s) return null
  const lines = text.slice(s.start, s.end).split('\n')
  const i = linesOf(text).indexOf(bulletOf(rule))
  if (i < 0) return null
  lines.splice(i, 1)
  return text.slice(0, s.start) + lines.join('\n') + text.slice(s.end)
}

// ---------------------------------------------------------------- the growth log

export interface GrowthEntry {
  t: number
  agent: string
  /** Change kind (`instructions`) and the file it targets. */
  kind: string
  file: string
  change: string
  event: 'proposed' | 'accepted' | 'declined' | 'refused' | 'stale' | 'flagged' | 'restored' | 'generalized' | 'generalize-declined' | 'withdrawn' | 'new-version'
  /** The `## Taught` section before and after (what the card showed). */
  before: string
  after: string
  trigger: string
  /** The decision, for a decided event. */
  decision?: string
  /** Who decided: `owner`, or `agent` for a tap that was refused. */
  by?: string
  /** Who proposed it, set by the server (`owner` or `agent:<name>`), never from the request. */
  source: string
  why?: string
  undoes?: string
  /** Accepted on its own (BOT_LEARN_AUTO). */
  auto?: true
  /** The owner's message it stood on (ChangeRecord.said.source). */
  said?: string
  /** What the load-at-start check found. */
  check?: ChangeRecord['check']
}

export const growthFile = (home: string, agent: string): string => join(agentDataDir(home, agent), 'growth', 'log.jsonl')

export async function appendGrowth(home: string, entry: GrowthEntry): Promise<void> {
  checkAgent(entry.agent)
  await mkdir(join(agentDataDir(home, entry.agent), 'growth'), { recursive: true, mode: 0o700 })
  await appendFile(growthFile(home, entry.agent), JSON.stringify(entry) + '\n', { mode: 0o600 })
}

export async function readGrowth(home: string, agent: string, o: { since?: number } = {}): Promise<GrowthEntry[]> {
  checkAgent(agent)
  const text = await readFile(growthFile(home, agent), 'utf8').catch(() => '')
  const out: GrowthEntry[] = []
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    try { const e = JSON.parse(l) as GrowthEntry; if (o.since === undefined || e.t >= o.since) out.push(e) } catch { /* a torn line is skipped, never fatal */ }
  }
  return out
}

/** Drop bytes that would move the cursor or start a new line when `learn history` prints a record. */
export const visible = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, '')

/** One line per entry, oldest first. Control characters in any field are stripped. */
export const growthLine = (e: GrowthEntry): string => visible(
  `${new Date(e.t).toISOString().replace('T', ' ').slice(0, 16)}  ${e.change}  ${e.event.padEnd(8)} ${e.kind} ${e.file}  trigger ${e.trigger}${e.source ? `  source ${e.source}` : ''}${e.by ? `  by ${e.by}` : ''}${e.check ? `  loads at start: ${e.check.loads ? 'yes' : 'NO'}` : ''}${e.undoes ? `  undoes ${e.undoes}` : ''}`,
)

// ---------------------------------------------------------------- the list

export interface LearnedList {
  /** Written by an accepted learn change and still under `## Taught`. */
  rules: { id: string; rule: string }[]
  /** Proposals that wait for the owner. */
  waiting: { id: string; op: ChangeRecord['op']; rule: string }[]
}

/** What `learn list` prints. The ids of the rules in force come from the growth log: decided records are pruned after a while. */
export async function learnedList(home: string, agent: string, agentDir: string, now: number): Promise<LearnedList> {
  const from = new Map<string, string>()
  for (const e of await readGrowth(home, agent)) {
    if (e.event !== 'accepted') continue
    const before = rulesOf(e.before)
    const after = rulesOf(e.after)
    for (const r of before) if (!after.includes(r)) from.delete(r)
    for (const r of after) if (!before.includes(r)) from.set(r, e.change)
  }
  const file = await rootInstructions(agentDir).then(f => f.text, (e: unknown) => { if (e instanceof ChangeError) return ''; throw e })
  return {
    rules: [...new Set(rulesOf(file))].flatMap(rule => { const id = from.get(rule); return id ? [{ id, rule }] : [] }),
    waiting: (await listChanges(home, agent, now)).filter(r => r.kind === 'instructions' && r.state === 'queued' && !teachExpired(r, now)).map(r => ({ id: r.id, op: r.op, rule: r.content })),
  }
}

// ---------------------------------------------------------------- propose

export interface ProposeOpts { home: string; agent: string; agentDir: string; now: number; why?: string; trigger?: string; source?: string; /** Why it waits, as the owner reads it. */ waits?: string }

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** `@` then a path character: an import (`@memory/...`, `@./file`, `@~/file`, `@/abs`), not an email-shaped word with a space after the `@`. */
const AT_PATH = /@[~./\w]/

/** Scripts that write a sentence with no spaces in it. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
const oneWord = (rule: string): boolean => !rule.includes(' ') && !UNSPACED.test(rule)

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\u{E0000}-\u{E007F}]/u

/** Look at a rule before it becomes a bullet: one line, a command, no secret, no import, fence, comment or heading. Throws ChangeError. */
export function checkRule(raw: string): string {
  // Zero-width, bidi, Unicode tag and control characters hide text from the owner who reads the card: refuse them all.
  if (INVISIBLE.test(raw.replace(/[\r\n\t]/g, ' '))) throw new ChangeError('a rule cannot contain invisible or control characters')
  if (/^\s*~~~/m.test(raw) || raw.includes('~~~')) throw new ChangeError('a rule cannot contain a code fence')
  if (raw.includes('```')) throw new ChangeError('a rule cannot contain a code fence')
  if (raw.includes('<!--')) throw new ChangeError('a rule cannot contain a comment')
  if (raw.split(/\r?\n/).some(line => /^\s*#/.test(line))) throw new ChangeError('a rule cannot contain a line that starts with #: it would read as a heading')
  if (AT_PATH.test(raw)) throw new ChangeError('a rule cannot contain an @ path: it would be read as an import')
  const rule = oneLine(raw).replace(/^[-*]\s+/, '')
  if (!rule) throw new ChangeError('say the rule: seeyourai learn "always ..."')
  if (rule.length > RULE_MAX_CHARS) throw new ChangeError(`the rule is ${rule.length} characters; at most ${RULE_MAX_CHARS}: say it shorter`)
  if (/^#/.test(rule) || /^\s*#/m.test(rule)) throw new ChangeError('a rule cannot contain a line that starts with #: it would read as a heading')
  if (AT_PATH.test(rule) || rule.includes('```') || rule.includes('<!--')) throw new ChangeError('a rule cannot contain an @ path, a code fence or a comment')
  if (secretKinds(rule).length) throw new ChangeError('the rule looks like it holds a secret: say it without', 422)
  // A lone word is a command typed at the wrong place (`learn list`), not a rule.
  if (oneWord(rule)) throw new ChangeError(`"${rule}" is one word, not a rule: nothing was proposed. Say the whole rule in a sentence: seeyourai learn "always ..." (to see the rules there are: seeyourai learn list)`)
  return rule
}

async function openCount(o: ProposeOpts): Promise<number> {
  return (await listChanges(o.home, o.agent)).filter(r => r.kind === 'instructions' && r.state === 'queued' && !teachExpired(r, o.now)).length
}

async function make(o: ProposeOpts, rule: string, op: 'add' | 'archive', extra: Partial<ChangeRecord>): Promise<ChangeRecord> {
  checkAgent(o.agent)
  // The owner's own undo is accepted in the same breath and never waits: a full list is no reason to refuse it.
  if (!(extra.undoes && o.source === 'owner') && await openCount(o) >= CHANGE_LIMITS.queued) throw new ChangeError('too many teach proposals are waiting: accept or decline some first', 429)
  const f = await rootInstructions(o.agentDir)
  const { taughtBefore: givenBefore, taughtAfter: givenAfter, taughtSeam: givenSeam, ...rest } = extra
  let next: string
  let taughtBefore: string
  let taughtAfter: string
  let taughtSeam: string | undefined
  if (op === 'archive') {
    // Exact undo: the stored section texts, not a search for the bullet (a repeated rule would hit the wrong line).
    if (typeof givenBefore !== 'string' || typeof givenAfter !== 'string') throw new ChangeError('this undo has no stored before/after', 409)
    if (!seamOk(givenSeam)) throw new ChangeError('the stored undo is not a Taught section', 409)
    const exact = sectionSlice(f.text) === givenAfter ? undoneText(f.text, rule, givenBefore, givenAfter, givenSeam) : null
    if (exact !== null) {
      next = exact
      taughtBefore = givenBefore
      taughtAfter = givenAfter
      taughtSeam = givenSeam
    } else {
      // Not the most recent rule: take out exactly that bullet, if it is there exactly once.
      const n = ruleCount(f.text, rule)
      if (n !== 1) throw new ChangeError(n === 0 ? 'that rule is not under ## Taught any more' : 'that rule appears more than once under ## Taught: remove it by hand', 409)
      next = withoutRule(f.text, rule)!
      taughtBefore = sectionSlice(next)
      taughtAfter = sectionSlice(f.text)
      taughtSeam = undefined
    }
  } else {
    if (hasRule(f.text, rule)) throw new ChangeError('that rule is already under ## Taught', 409)
    ;({ next, taughtBefore, taughtAfter, taughtSeam } = adding(f.text, rule))
  }
  const rec: ChangeRecord = {
    id: newChangeId(), agent: o.agent, kind: 'instructions', name: 'taught', op, content: rule,
    base: 'unknown', worker: 'local', createdAt: o.now, state: 'queued', trust: 'trusted',
    file: f.rel, fileHash: sha256(f.text), ...(o.why ? { why: oneLine(o.why).slice(0, 500) } : {}), ...(o.waits ? { waits: o.waits } : {}), ...rest,
    source: o.source ?? `agent:${o.agent}`, trigger: o.trigger ?? 'agent',
    taughtBefore, taughtAfter, ...(taughtSeam !== undefined ? { taughtSeam } : {}),
  }
  await saveChange(o.home, rec)
  await appendGrowth(o.home, {
    t: o.now, agent: o.agent, kind: 'instructions', file: f.rel, change: rec.id, event: 'proposed', before: taughtOf(f.text), after: taughtOf(next),
    source: rec.source, trigger: rec.trigger!, ...(rec.why ? { why: rec.why } : {}), ...(rec.undoes ? { undoes: rec.undoes } : {}),
  })
  return rec
}

const ID_WORD = /^c-[0-9a-f]{8}$/
/** Words a command line would start with. A rule may still start with one, as long as a change id is not the next word. */
const COMMAND_WORDS = new Set(['show', 'view', 'get', 'cat', 'info', 'status', 'describe', 'inspect', 'diff', 'list', 'ls', 'history', 'log', 'help',
  'withdraw', 'retract', 'cancel', 'revoke', 'delete', 'del', 'remove', 'rm', 'drop', 'undo', 'redo', 'accept', 'approve', 'decline', 'reject', 'edit', 'open', 'close'])

/**
 * Text that reads as a mistyped command, not a rule: a change id alone or with one word (`show c-1234abcd`), or a command-like word
 * followed by a change id (`withdraw c-1234abcd please`). Returns that command's words, or null for a real rule
 * (a rule that only mentions an id somewhere, like `never reopen c-1234abcd`, is a rule).
 */
export function commandLike(text: string): string | null {
  const words = oneLine(text).split(' ').filter(Boolean)
  if (words.length <= 2 && words.some(w => ID_WORD.test(w))) return words.join(' ')
  if (words.length >= 2 && ID_WORD.test(words[1]!) && COMMAND_WORDS.has(words[0]!.toLowerCase())) return `${words[0]} ${words[1]}`
  return null
}

/** A new rule to add. Nothing is written to the agent's files. */
export async function proposeRule(o: ProposeOpts & { rule: string }): Promise<ChangeRecord> {
  const cmd = commandLike(o.rule)
  if (cmd !== null) throw new ChangeError(`"${visible(cmd)}" reads as a command, not a rule: nothing was proposed. Say the rule as a sentence`)
  return make(o, checkRule(o.rule), 'add', {})
}

/** Why such a rule is not taken back from here. */
export const ALREADY_THERE = 'the rule was in the file before you accepted it, so it was not written from here: edit the file by hand'

/** The reverse of an accepted change, as a new proposal (undoing an undo adds the rule back). */
export async function proposeUndo(o: ProposeOpts & { id: string }): Promise<ChangeRecord> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev || prev.kind !== 'instructions') throw new ChangeError(`no taught change ${o.id} for ${o.agent}`, 404)
  if (prev.state !== 'accepted') throw new ChangeError(`${o.id} is ${prev.state}: only an accepted change can be undone`, 409)
  if (prev.already) throw new ChangeError(ALREADY_THERE, 409)
  const done = (await listChanges(o.home, o.agent)).find(r => r.undoes === o.id && r.state !== 'declined' && r.state !== 'stale' && r.state !== 'withdrawn')
  if (done) throw new ChangeError(`${o.id} already has an undo, ${done.id}`, 409)
  if (typeof prev.taughtBefore !== 'string' || typeof prev.taughtAfter !== 'string') throw new ChangeError(`${o.id} has no stored before/after to undo`, 409)
  // Undoing an add restores that add's before. Undoing an undo adds the rule again, from the file as it is.
  const back = prev.op === 'add'
  return make({ ...o, trigger: 'undo' }, prev.content, back ? 'archive' : 'add', {
    undoes: prev.id,
    ...(back ? { taughtBefore: prev.taughtBefore, taughtAfter: prev.taughtAfter, ...(prev.taughtSeam !== undefined ? { taughtSeam: prev.taughtSeam } : {}) } : {}),
  })
}

// ---------------------------------------------------------------- the card

/** What the owner sees: the section before and after, from the file as it is now. `stale`: accepting it would be refused (an undo of a file that changed). `expired`: past its time. */
export async function diffOf(rec: ChangeRecord, agentDir: string, now = Date.now()): Promise<{ file: string; before: string; after: string; stale: boolean; expired: boolean }> {
  const expired = teachExpired(rec, now)
  let f: { rel: string; text: string }
  try {
    f = await rootInstructions(agentDir)
  } catch (e) {
    if (expired) return { file: rec.file ?? 'CLAUDE.md', before: '', after: '', stale: true, expired: true }
    throw e
  }
  if (rec.op === 'archive' && typeof rec.taughtBefore === 'string' && typeof rec.taughtAfter === 'string') {
    const current = sectionSlice(f.text)
    const sectionStale = current !== rec.taughtAfter
    const restored = sectionStale ? f.text : restoreTaught(f.text, rec.taughtBefore, rec.taughtSeam)
    return {
      file: f.rel, before: taughtOf(f.text),
      after: sectionStale ? rec.taughtBefore.replace(/\s+$/, '') : taughtOf(restored),
      stale: sha256(f.text) !== rec.fileHash || sectionStale, expired,
    }
  }
  if (rec.op === 'add') return { file: f.rel, before: taughtOf(f.text), after: taughtOf(hasRule(f.text, rec.content) ? f.text : withRule(f.text, rec.content)), stale: rec.state === 'stale', expired }
  return { file: f.rel, before: taughtOf(f.text), after: taughtOf(withoutRule(f.text, rec.content) ?? f.text), stale: sha256(f.text) !== rec.fileHash, expired }
}

// ---------------------------------------------------------------- accept

/** `already`: the rule was there word for word, so nothing was written. */
export type TeachResult = { ok: true; rec: ChangeRecord; path: string; already?: true } | { ok: false; error: string; status: number; rec: ChangeRecord }

/** The file is not the one that was read: someone wrote it in between. */
class FileMoved extends Error {}
const WRITE_TRIES = 4
const WRITE_PAUSE_MS = 200

/** Is the rule in what loads at the start of a session, and how big is that? */
export async function loadCheck(home: string, agentDir: string, rule: string, expect: 'present' | 'absent'): Promise<NonNullable<ChangeRecord['check']>> {
  const load = await startLoad({ home, botDir: agentDir, builtIn: [], knows: () => false }, [])
  const bytes = load.parts.reduce((n, p) => n + p.bytes, 0)
  const warn = bytes > LOAD_WARN_BYTES
  const f = await rootInstructions(agentDir).catch(() => null)
  const inFile = !!f && hasRule(f.text, rule)
  const loaded = !!f && load.instruction === f.rel && load.parts.some(p => p.rel === f.rel)
  const loads = expect === 'present' ? inFile && loaded : !inFile
  const text = expect === 'absent'
    ? (loads ? `the rule is no longer in ${f?.rel ?? 'the instructions'}` : 'the rule is still in the file')
    : loads ? `${load.instruction} loads at the start of every session and holds the rule; ${(bytes / 1024).toFixed(1)} KB loaded at start${warn ? ` (over the ${LOAD_WARN_BYTES / 1024} KB warning)` : ''}`
      : `the rule is NOT in what loads at start (${load.instruction} ${inFile ? 'holds it but is not what loads' : 'does not hold it'})`
  return { loads, file: load.instruction, bytes, warn, text }
}

/** What is left of a yes once the file is written: its record, a line in the growth log, and the note goes. `again`: a try before this one may have done some of it. */
async function finish(home: string, agentDir: string, a: Applying, again = false): Promise<ChangeRecord> {
  const { rec } = a
  const check = await loadCheck(home, agentDir, rec.content, rec.op === 'add' ? 'present' : 'absent').catch(() => null)
  const done: ChangeRecord = check ? { ...rec, check } : rec
  const live = again ? await readChange(home, rec.agent, rec.id) : null
  if (!live || live.state === 'queued') await saveChange(home, done)
  if (!again || !(await readGrowth(home, rec.agent)).some(g => g.change === rec.id && g.event === 'accepted')) {
    await appendGrowth(home, {
      t: rec.decidedAt!, agent: rec.agent, kind: 'instructions', file: rec.file ?? 'CLAUDE.md', change: rec.id, event: 'accepted', before: a.before, after: a.after,
      source: rec.source, trigger: rec.trigger ?? 'agent', decision: a.decision, by: a.by, ...(check ? { check } : {}), ...(rec.auto ? { auto: true as const } : {}), ...(rec.said ? { said: rec.said.source } : {}), ...(rec.undoes ? { undoes: rec.undoes } : {}),
    })
  }
  await clearApplying(home, rec.agent)
  return done
}

/** Settles a yes that was cut off, by the file: the rule went in (for an undo: out), or it did not and still waits. False: it cannot be told now. Run it inside {@link inTurn}. */
async function settle(home: string, agent: string, agentDir: string): Promise<boolean> {
  const a = await readApplying(home, agent)
  if (!a) return true
  try {
    const { text } = await rootInstructions(agentDir)
    // Emptied to be written anew: it says nothing yet.
    if (!text.trim()) return false
    const n = ruleCount(text, a.rec.content)
    if (a.rec.op === 'add' ? n > a.had : n < a.had) await finish(home, agentDir, a, true)
    else await clearApplying(home, agent)
    return true
  } catch { return false }
}

/** Before anything is said or decided about an agent's rules: a yes that a crash cut off is settled first. Not inside {@link inTurn}. Never throws. */
export async function settleTaught(home: string, agent: string, agentDir: string): Promise<void> {
  if (await readApplying(home, agent)) await inTurn(home, agent, () => settle(home, agent, agentDir)).catch(() => {})
}

/** The refusal when the file is not the one {@link acceptTaught} was told to write to. */
export const FILE_MOVED_ON = 'the agent\'s instructions changed'

/** Accept one 'instructions' change. The caller (the route) has already checked it is the owner's signed-in session.
 * `contentHash` is the sha256 of the rule the card showed; `fileHash` is the file hash saved with it. Either differing from the record is a 409.
 * Run it inside {@link inTurn}: it writes the file it read. */
export async function acceptTaught(rec: ChangeRecord, o: { home: string; agentDir: string; now: number; by?: string; contentHash?: string; fileHash?: string; auto?: boolean; /** Only while the file still has this sha256. */ against?: string; /** For tests: runs when only the last look and the rename are left. */ beforeRename?: () => Promise<void> }): Promise<TeachResult> {
  const by = o.by ?? 'owner'
  if (await readApplying(o.home, rec.agent)) {
    if (!(await settle(o.home, rec.agent, o.agentDir))) return { ok: false, error: 'an earlier yes was cut off, and the agent\'s instructions cannot be read to see if it is in force: try again in a moment', status: 409, rec }
    rec = await readChange(o.home, rec.agent, rec.id) ?? rec
  }
  const refuse = async (error: string, status: number, stale = false): Promise<TeachResult> => {
    const r: ChangeRecord = stale && rec.state !== 'stale' ? { ...rec, state: 'stale', reason: error } : rec
    if (r !== rec) await saveChange(o.home, r)
    await appendGrowth(o.home, { t: o.now, agent: rec.agent, kind: rec.kind, file: rec.file ?? 'CLAUDE.md', change: rec.id, event: stale ? 'stale' : 'refused', before: '', after: '', source: rec.source, trigger: rec.trigger ?? 'agent', decision: error, by }).catch(() => {})
    return { ok: false, error, status, rec: r }
  }
  if (rec.kind !== 'instructions') return { ok: false, error: 'not a taught change', status: 400, rec }
  if (rec.state !== 'queued') return { ok: false, error: `${rec.id} is already ${rec.state}${rec.state === 'stale' ? ' and cannot be accepted: ask the agent to propose it again' : ''}`, status: 409, rec }
  if (teachExpired(rec, o.now)) return refuse(`this was proposed over ${TEACH_TTL_DAYS} days ago: ask the agent to propose it again`, 409, true)
  // The card names the bytes it showed. A record edited after that (or a body that names different bytes) is refused.
  if (o.contentHash !== sha256(rec.content) || o.fileHash !== rec.fileHash) return refuse('the saved change is not the one on the card: reload the page and read it again', 409)
  try {
    if (checkRule(rec.content) !== rec.content || /[\r\n]/.test(rec.content)) return refuse('the saved rule is not a single checked line: decline it and ask the agent to propose it again', 409)
  } catch (e) {
    if (e instanceof ChangeError) return refuse(e.message, 409)
    throw e
  }
  type Took = Pick<ChangeRecord, 'taughtBefore' | 'taughtAfter' | 'taughtSeam'>
  type Step = { mark: Applying; already: boolean }
  const markOf = (f: Awaited<ReturnType<typeof rootInstructions>>, next: string, took: Took, already = false): Applying => {
    const { reason: _r, waits: _w, ...kept } = rec
    return {
      rec: { ...kept, ...took, file: f.rel, state: 'accepted', decidedAt: o.now, path: f.abs, ...(already ? { already: true as const } : {}), ...(o.auto ? { auto: true as const } : {}) },
      had: ruleCount(f.text, rec.content), by, decision: already ? 'already there' : 'accepted', before: taughtOf(f.text), after: taughtOf(next),
    }
  }
  /** One try: read, work out the new text, write it if the file is still the one that was read. Null: it is being written by someone else right now. */
  const step = async (): Promise<Step | TeachResult | null> => {
    const f = await rootInstructions(o.agentDir)
    // Whoever writes a file in place empties it first. Taken for the file, that would leave only the rule.
    if (!f.text.trim()) return null
    if (o.against !== undefined && sha256(f.text) !== o.against) return refuse(FILE_MOVED_ON, 409)
    if (/^(?:<{7}|>{7})(?:[ \t]|\r?$)/m.test(f.text)) return refuse(`${f.rel} has merge conflict markers in it: clear up the conflict first`, 409)
    if (headings(live(f.text)).length > 1) return refuse(`${f.rel} has two ${TAUGHT_HEADING} headings: make them one first`, 409)
    let next: string
    let took: Took = {}
    if (rec.op === 'archive') {
      // An undo rewrites text that is there, so the file must be exactly the one it was made against.
      if (sha256(f.text) !== rec.fileHash) return refuse(`stale: ${f.rel} changed since this undo was proposed; ask for the undo again`, 409, true)
      if (typeof rec.taughtBefore !== 'string' || typeof rec.taughtAfter !== 'string' || !seamOk(rec.taughtSeam)) return refuse('this undo has no stored before/after: ask again', 409)
      if (sectionSlice(f.text) !== rec.taughtAfter) return refuse('the Taught section changed since this was proposed', 409, true)
      // Byte-exact restore, or (a later rule was added) that one bullet removed once. A tampered `before` cannot pass either.
      const undone = undoneText(f.text, rec.content, rec.taughtBefore, rec.taughtAfter, rec.taughtSeam)
      if (undone === null) return refuse('the stored before/after does not match the rule', 409)
      next = undone
    } else if (rec.op === 'add') {
      // One more line in the file as it is now. The before and after an undo needs are worked out here, never taken from the record.
      if (hasRule(f.text, rec.content)) {
        const there = sectionSlice(f.text)
        return { mark: markOf(f, f.text, { taughtBefore: there, taughtAfter: there, taughtSeam: undefined }, true), already: true }
      }
      ;({ next, ...took } = { taughtSeam: undefined, ...adding(f.text, rec.content) })
    } else return refuse('not a taught change', 400)
    const same = async (): Promise<void> => {
      await o.beforeRename?.()
      const st = await lstat(f.abs).catch(() => null)
      if (!st?.isFile() || !(await readFile(f.abs)).equals(Buffer.from(f.text))) throw new FileMoved()
    }
    const mark = markOf(f, next, took)
    await saveApplying(o.home, mark)
    try { await writeFileAtomic(f.abs, next, { mode: f.mode, check: same }) } catch (e) {
      if (e instanceof FileMoved) { await clearApplying(o.home, rec.agent); return null }
      await settle(o.home, rec.agent, o.agentDir)
      throw e
    }
    return { mark, already: false }
  }
  const steps = async (): Promise<Step | TeachResult> => {
    for (let i = 0; i < WRITE_TRIES; i++) {
      if (i) await sleep(WRITE_PAUSE_MS)
      const r = await step()
      if (r) return r
    }
    return refuse(`${rec.file ?? 'CLAUDE.md'} is empty or being written right now: press Accept again in a moment`, 409)
  }
  let wrote: Step | TeachResult
  try {
    // Not while a sync has the repo; after 5 seconds it goes on without (as the owner's note edits do): the file is looked at again before the write.
    const r = await tryWithRepoLock(o.agentDir, steps, { waitSec: 5 })
    wrote = r.locked ? r.value : await steps()
  } catch (e) { if (e instanceof ChangeError) return refuse(e.message, e.status); throw e }
  if ('ok' in wrote) return wrote
  const { mark, already } = wrote
  if (already) return { ok: true, rec: await finish(o.home, o.agentDir, mark), path: mark.rec.path!, already }
  // The rule is in the file now. Whatever goes wrong from here, it is in force: the note is still there, and the next look does the rest.
  const done = await finish(o.home, o.agentDir, mark).catch(() => mark.rec)
  return { ok: true, rec: done, path: mark.rec.path! }
}

/** Log a refusal to accept (an agent tapping its own change, a session that is not the owner's). */
export async function logRefused(home: string, rec: ChangeRecord, by: string, why: string, now: number): Promise<void> {
  await appendGrowth(home, { t: now, agent: rec.agent, kind: rec.kind, file: rec.file ?? 'CLAUDE.md', change: rec.id, event: 'refused', before: '', after: '', source: rec.source, trigger: rec.trigger ?? 'agent', decision: why, by }).catch(() => {})
}

/** Log a decline. */
export async function logDeclined(home: string, rec: ChangeRecord, by: string, now: number): Promise<void> {
  await appendGrowth(home, { t: now, agent: rec.agent, kind: rec.kind, file: rec.file ?? 'CLAUDE.md', change: rec.id, event: 'declined', before: '', after: '', ...(rec.said ? { said: rec.said.source } : {}), source: rec.source, trigger: rec.trigger ?? 'agent', decision: rec.reason ?? 'declined', by }).catch(() => {})
}

/**
 * Take back a queued teach proposal. `by` is who asks, as the route knows it: `owner` (the owner's session) or `agent:<name>`
 * (the agent named in the request). An agent may withdraw only what it proposed itself (`source` is `agent:<name>`), never
 * the owner's; the owner may withdraw any. Only a queued one: an accepted change is undone with a new proposal instead.
 * The record stays, as state withdrawn, and the growth log says so.
 */
export async function withdrawTaught(home: string, rec: ChangeRecord, by: string, now: number): Promise<{ ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }> {
  if (rec.kind !== 'instructions') return { ok: false, error: `${rec.id} is not a taught change: only a rule proposed with learn can be withdrawn`, status: 400 }
  if (by !== 'owner' && rec.source !== by) return { ok: false, error: `${rec.id} was proposed by ${rec.source === 'owner' ? 'the owner' : rec.source}: only whoever proposed it (or the owner) can withdraw it`, status: 403 }
  if (rec.state !== 'queued') return { ok: false, error: `${rec.id} is ${rec.state}: only a queued proposal can be withdrawn${rec.state === 'accepted' ? ' (to take back an accepted rule, propose its undo: seeyourai learn undo ' + rec.id + ')' : ''}`, status: 409 }
  const unsettled = await whyUnsettled(home, rec)
  if (unsettled) return { ok: false, error: unsettled, status: 409 }
  const done: ChangeRecord = { ...rec, state: 'withdrawn', decidedAt: now, withdrawnBy: by }
  await saveChange(home, done)
  await appendGrowth(home, { t: now, agent: rec.agent, kind: rec.kind, file: rec.file ?? 'CLAUDE.md', change: rec.id, event: 'withdrawn', before: '', after: '', source: rec.source, trigger: rec.trigger ?? 'agent', decision: 'withdrawn', by }).catch(() => {})
  return { ok: true, rec: done }
}
