// A NEW VERSION of a proposal that still waits: the owner asks for changes on its card, the agent sends the text again, and the
// same record holds it (same id, kind, target and name; never a second card). Nothing is written to the brain here, and nothing
// about the record that decides who may accept it is touched: source, trust and state stay as they were.
//
//   proposalVersion(rec, text)  names what a card shows: a yes, or an ask, sends it back, and is refused when it is another by then
//   whyNoNewVersion(rec, now)   why this one cannot get a new text, or null: the one rule for the button, the message and the command
//   askForChanges(...)          the owner's words, kept on the record; its text and so its version stay as they are
//   newVersion(...)             the agent's new text, by the checks a new proposal passes
//
// Run the last two inside `inTurn`. Who calls is the route's to check (brain-care/changes-routes.ts, brain-api/owner/routes.ts).

import { secretKinds } from '../lib/core/mask-secrets.ts'
import { CHANGE_LIMITS, ChangeError, headerName, headOf, saveChange, teachExpired, trustOf, whyUnsettled, type ChangeRecord } from './brain-changes.ts'
import { READ_NAME } from './memory-index-links.ts'
import { adding, appendGrowth, checkRule, commandLike, hasRule, rootInstructions, sha256, taughtOf } from './teach.ts'

/** The most the owner can say on a card at once. */
export const ASK_MAX_CHARS = 4000

/** Did this agent make it: itself, its own nightly read, or its own job or clone? A linked tool, another agent, the Steward and the owner's own `/learn` are not it. */
const itsOwn = (r: ChangeRecord): boolean =>
  (r.startedBy === undefined || r.startedBy === r.agent)
  && (r.source === `agent:${r.agent}` || /^(?:dream|job|instance):/.test(r.source) || (r.kind === 'note' && READ_NAME.test(r.name) && !/^(?:owner|link|agent)\b/.test(r.source)))

/** Why the agent cannot send a new version of it, in words after its id; null when it can. */
export function whyNoNewVersion(r: ChangeRecord, now: number): string | null {
  if (r.state === 'quarantined' || r.outside || trustOf(r) === 'untrusted') return 'came from outside input: only the owner decides it, as it is'
  if (r.state !== 'queued') return `is ${r.state}: only a proposal that still waits can get a new version`
  if (r.op === 'archive' || r.undoes) return 'takes something out or puts it back, so it has no text to change'
  if (r.generalizes) return 'is the Steward\'s rewrite: the owner asks for changes to it under Memory & learning'
  if (!itsOwn(r)) return `was proposed by ${r.source === 'owner' ? 'the owner' : 'someone else'}, not by ${r.agent}`
  if (teachExpired(r, now)) return 'is too old to accept: propose it again'
  return null
}

/** Names everything the owner is shown and a yes writes: for a rule also the instructions file it was made against, and for a new version its number. `text`: what a yes would write. */
export const proposalVersion = (r: ChangeRecord, text: string | null = r.content): string =>
  sha256(JSON.stringify([r.kind, r.op, r.name, r.source, r.worker, r.outside ?? '', r.fileHash ?? '', r.content, text, ...(r.revised ? [r.revised.n] : [])]))

async function refuse(home: string, r: ChangeRecord, now: number): Promise<void> {
  const why = whyNoNewVersion(r, now)
  if (why) throw new ChangeError(`${r.id} ${why}`, 409)
  const unsettled = await whyUnsettled(home, r)
  if (unsettled) throw new ChangeError(unsettled, 409)
}

/** A rule's record with the text it has now among its earlier ones: for whoever puts another in its place. */
export const withPast = (r: ChangeRecord): ChangeRecord => (r.kind === 'instructions' && !r.texts?.includes(r.content) ? { ...r, texts: [...(r.texts ?? []), r.content] } : r)

/** Keeps what the owner asked for on the card. */
export async function askForChanges(home: string, r: ChangeRecord, words: string, now: number): Promise<ChangeRecord> {
  await refuse(home, r, now)
  const next: ChangeRecord = { ...r, asked: { words, at: now } }
  await saveChange(home, next)
  return next
}

/** What a rule's record says of the file it was made against, for the new words. */
async function ruleFields(agentDir: string, text: string): Promise<{ rec: Partial<ChangeRecord>; before: string; after: string }> {
  const cmd = commandLike(text)
  if (cmd !== null) throw new ChangeError('that reads as a command, not a rule: say the rule as a sentence')
  const rule = checkRule(text)
  const f = await rootInstructions(agentDir)
  if (hasRule(f.text, rule)) throw new ChangeError('that rule is already under ## Taught', 409)
  const { next, ...took } = adding(f.text, rule)
  return { rec: { content: rule, file: f.rel, fileHash: sha256(f.text), taughtSeam: undefined, ...took }, before: taughtOf(f.text), after: taughtOf(next) }
}

function fileContent(r: ChangeRecord, text: string): string {
  if (!text.trim() || text.includes('\0')) throw new ChangeError('the new text is empty, or holds a character a note cannot have')
  if (Buffer.byteLength(text) > CHANGE_LIMITS.contentBytes) throw new ChangeError(`the new text is over ${CHANGE_LIMITS.contentBytes / 1024} KB: say it shorter`)
  if (secretKinds(text).length) throw new ChangeError('the new text looks like it holds a secret (a token, key or password): take it out and send it again', 422)
  // The name it is saved under is the record's. A header with another one would show the owner a name that is not true.
  const name = headerName(text)
  if (name !== undefined && name !== r.name && name !== headerName(r.content)) throw new ChangeError(`a new version keeps its name: write "name: ${r.name}" in its header, or leave that line out`)
  if (headOf(r).private && !headOf({ ...r, content: text }).private) throw new ChangeError('the waiting note is marked private, and this text would let your owner\'s other agents find it: keep "private: true" in its header')
  return text
}

/** The agent's new text in place of the waiting one. `before` stays what the owner last read: the text they asked about, else the first one. */
export async function newVersion(r: ChangeRecord, o: { home: string; agentDir: string; text: string; now: number }): Promise<ChangeRecord> {
  await refuse(o.home, r, o.now)
  const text = o.text.replace(/\r\n/g, '\n')
  const rule = r.kind === 'instructions' ? await ruleFields(o.agentDir, text) : null
  const put: Partial<ChangeRecord> = rule?.rec ?? { content: fileContent(r, text) }
  if (put.content!.trim() === r.content.trim()) throw new ChangeError('that is the text that waits already: nothing was changed', 409)
  // Why the old text waited says nothing of the new one. `said` stays: turned down, the same message must not bring it back by itself.
  const { asked, waits: _, ...kept } = withPast(r)
  const answers = asked?.words ?? r.revised?.asked
  const next: ChangeRecord = {
    ...kept, ...put,
    revised: { n: (r.revised?.n ?? 1) + 1, at: o.now, before: asked || !r.revised ? r.content : r.revised.before, ...(answers ? { asked: answers } : {}) },
  }
  await saveChange(o.home, next)
  if (rule) {
    await appendGrowth(o.home, {
      t: o.now, agent: r.agent, kind: r.kind, file: next.file ?? 'CLAUDE.md', change: r.id, event: 'new-version', before: rule.before, after: rule.after,
      source: r.source, trigger: r.trigger ?? 'agent', by: `agent:${r.agent}`,
    }).catch(() => {})
  }
  return next
}
