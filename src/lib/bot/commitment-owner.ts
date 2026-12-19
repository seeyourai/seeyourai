// Who may make a commitment card (docs/design/commitments-and-goals.md, "Who can make one: the owner only").
// The check is done here, by code, never by the prompt. The harness has no record of which message started a turn,
// so the agent names the message (`board commit --from <id>`) and this looks it up in THIS agent's saved web chat
// and accepts it only when the server recorded it as the owner's own. A card aimed at the owner can then only come
// from the owner's words: never from mail, another agent, a member, a job report, a schedule, or an outside app.
//
// What counts as the owner's message (every field below is set by the dashboard's server from the request's
// session, lib/channels/sender-request.ts, and never from the message text or the page):
//   - an inbound chat line (`direction: in`, a message, not a reaction, edit, delete or notice);
//   - written through this computer's own dashboard (`via` this computer, no `from_host`, not a relayed call);
//   - not posted by an outside app (no `source`, which an app only claims), not a clone's side message, and with no
//     `auto` mark: its words were typed or spoken by the person, not made by a program (a canvas tap, a page note, a
//     /learn, a button's fixed message, an attachment's file list; lib/channels/auto-text.ts);
//   - written by a session at the Owner level when it was written (`level: owner`; the gate may lower a session, and a
//     line from before this field existed has none, so it is refused);
//   - and EITHER the server named the owner's person record on it (`role: owner` with a person id), OR, on a computer
//     with no owner person record and no member people, the session signed in with one of the owner's own secrets
//     (passkey, password, PIN, recovery code) with no person and no approved device on the line. Once this computer has
//     an owner person record (`seeyourai people me NAME`), only a line that names it counts.
// The quote is the owner's latest edit of it, and every edit must pass the same check. A message sent from a card's
// page ("message about this card") quotes only what the owner typed: the card's marker is cut first. A tap on a
// decision card (`choice`) counts, because the owner saw that label and chose it; the card says "chose".
// A message older than COMMIT_MAX_AGE_DAYS is refused, and so is one that was deleted, or whose id is on a line that
// fails any of the above. Telegram is refused for now: no Telegram message of a Claude Code agent is saved with a
// sender the harness itself recorded (the agent's own transcript is written by the agent's process).
//
// Pure apart from reading the thread files: the threads folder, the clock and who has a record here are passed in.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listSegmentsSync } from '../core/segments.ts'
import { PERSON_ID_SHAPE, RELAYED_UNLISTED, THIS_COMPUTER } from '../channels/sender.ts'
import { parseAbout } from '../channels/task-about.ts'

/** How old a message may be and still make a commitment. */
export const COMMIT_MAX_AGE_DAYS = 7
/** A message's time may run this far ahead of the clock (two computers' clocks), no more. */
const CLOCK_SLACK_MS = 5 * 60_000

/** The owner's own sign-in secrets. An approved device, the trusted network and this computer are not: anyone may hold them. */
const OWNER_SECRETS = new Set(['passkey', 'password', 'PIN', 'recovery code'])
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** What the owner can do when their own phone (an approved device with no person on it) is refused. */
export const OWNER_DEVICE_HELP = 'an approved device with no person on it cannot vouch for the owner. On that device, sign in with your passkey; or run `seeyourai people me NAME` and choose Make Owner for that device under Sign-in & devices (on the https address; it lasts 30 days)'

export interface OwnerMessage {
  thread: string
  id: string
  ts: Date
  /** What the owner said: their latest edit, with a card's marker cut off. */
  text: string
  /** A tap on a decision card: the owner chose this label rather than saying it. */
  chose?: boolean
}
export type OwnerCheck = { ok: true; msg: OwnerMessage } | { ok: false; why: string }

/** Who has a record on this computer (lib/access/people): read by the caller from the sign-in file. */
export interface PeopleHere {
  /** No member people: only the owner can sign in to its dashboard. */
  soloOwner: boolean
  /** The owner has a person record (`seeyourai people me NAME`): from then on only a line that names it counts. */
  ownerRecord: boolean
  /**
   * When the owner's record was made (ms), when known: a message is judged by the people here WHEN IT WAS WRITTEN, so a
   * record made after it does not silence it. -Infinity: no readable time, so it counts as always there.
   */
  ownerSince?: number
  /** When each member was made (ms; -Infinity for no readable time), when known. */
  membersSince?: readonly number[]
}

/**
 * The people on this computer at time `t` (ms): an owner record or a member counts only if it was made at or before
 * `t`. Without the times (an unreadable sign-in file, or a caller that has none) it is the people as they are now,
 * the stricter answer.
 */
export function peopleAt(p: PeopleHere, t: number): PeopleHere {
  if (!Number.isFinite(t)) return { soloOwner: p.soloOwner, ownerRecord: p.ownerRecord }
  return {
    soloOwner: p.membersSince ? !p.membersSince.some(s => s <= t) : p.soloOwner,
    ownerRecord: p.ownerRecord && (p.ownerSince === undefined || p.ownerSince <= t),
  }
}

export interface OwnerCheckOpts extends PeopleHere {
  /** This agent's web chat threads folder (commands/chat.ts threadsDir). */
  threadsDir: string
  /** What the agent passed to --from. */
  from: string | undefined
  /** What the agent passed to --thread, when it did. */
  thread?: string
  now: Date
  /**
   * How old the message may be, in days: COMMIT_MAX_AGE_DAYS when absent. The due check (lib/bot/commitment-due.ts) checks
   * a card again before it asks about it, often weeks after it was made, and passes null: no limit on age, every other rule the same.
   */
  maxAgeDays?: number | null
}

type Rec = Record<string, unknown>

/** Why this line (a message, or with `edit` an edit of one) is not the owner's own, or null when it is. Exported for the tests. */
export function notOwnerLine(r: Rec, people: PeopleHere, o: { edit?: boolean } = {}): string | null {
  if (o.edit) {
    if (r.kind !== 'edit') return 'it is not an edit'
  } else {
    if (r.kind !== undefined && r.kind !== 'message') return 'it is not a chat message'
    if (r.undelivered !== undefined) return 'it is a notice from the harness, not a message'
    if (r.direction !== 'in') return 'it is the agent\'s own message, not the owner\'s'
  }
  if (r.source !== undefined) return 'an outside app posted it, and an app only claims who wrote it'
  if (r.side !== undefined) return 'it is a side message of a clone\'s thread'
  if (r.auto !== undefined) return `a program wrote its words (${typeof r.auto === 'string' ? r.auto.slice(0, 40) : 'marked'}), not the owner`
  if (r.from_host !== undefined || (r.via !== undefined && r.via !== THIS_COMPUTER) || r.device === RELAYED_UNLISTED) return 'it came through another computer, which cannot vouch for the owner'
  if (r.role === 'member') return 'a member wrote it, not the owner'
  if (r.role === 'owner') {
    if (typeof r.person_id !== 'string' || !PERSON_ID_SHAPE.test(r.person_id)) return 'its owner mark has no person record behind it'
    if (r.auth === 'this computer' || r.auth === 'trusted network') return 'it was not written in a signed-in session'
  } else {
    if (r.role !== undefined) return 'who wrote it is not known'
    // No person on the line: the owner only when nobody else can sign in here, no owner record names the owner, and the session used the owner's own secret.
    const device = r.auth === 'approved device' || r.device_id !== undefined
    if (people.ownerRecord) return `this computer has an owner record and the line names no person: ${device ? OWNER_DEVICE_HELP : 'sign in again at the Owner level, then say it again'}`
    if (!people.soloOwner) return 'who wrote it is not recorded (this computer has members, and the line names no person)'
    if (device) return OWNER_DEVICE_HELP
    if (r.person_id !== undefined) return 'who wrote it is not known'
    if (typeof r.auth !== 'string' || !OWNER_SECRETS.has(r.auth)) return 'it was not written in a session signed in with the owner\'s own secret'
  }
  if (r.level !== 'owner') return 'it was not written in a session at the Owner level (a lowered sign-in, or a line saved before the level was recorded)'
  return null
}

const readLines = (path: string): string[] => { try { return readFileSync(path, 'utf8').split('\n') } catch { return [] } }

/** Every line of one thread (its archives, then the live file) that names `id`: as a message, or as the target of an edit or delete. */
function linesFor(threadsDir: string, thread: string, id: string): Rec[] {
  const out: Rec[] = []
  for (const path of listSegmentsSync(join(threadsDir, `${thread}.jsonl`))) {
    for (const line of readLines(path)) {
      if (!line || !line.includes(id)) continue
      let r: unknown
      try { r = JSON.parse(line) } catch { continue }
      if (r && typeof r === 'object' && !Array.isArray(r) && ((r as Rec).id === id || (r as Rec).target === id)) out.push(r as Rec)
    }
  }
  return out
}

function threadNames(threadsDir: string): string[] {
  try { return [...new Set(readdirSync(threadsDir).filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => f.replace(/\.(jsonl|archive)$/, '')))].filter(t => ID_RE.test(t)).sort() } catch { return [] }
}

/** Is `from` the owner's own message, in this agent's saved chat, from the last COMMIT_MAX_AGE_DAYS days? */
export function checkOwnerMessage(o: OwnerCheckOpts): OwnerCheck {
  const no = (why: string): OwnerCheck => ({ ok: false, why })
  const from = (o.from ?? '').trim()
  if (!from) return no('name the owner\'s message it comes from: --from <message id> (the id="…" of the owner\'s web chat message)')
  if (/^(telegram|tg)[:/]/i.test(from)) return no('a Telegram message cannot be checked yet: Telegram messages are not saved with a sender the harness recorded. Ask the owner in the dashboard chat, or let them add it themselves')
  if (/^(mail|job|j-|schedule)[:/-]/i.test(from)) return no('only a message the owner wrote in the dashboard chat can make a commitment; mail, jobs and schedules cannot')
  // `<thread>/<id>` or `web:<thread>:<id>` name the thread too; a bare id is looked for in every thread.
  const m = /^(?:web:([^:/]+):|([^:/]+)\/)?([^:/]+)$/.exec(from)
  const id = m?.[3] ?? ''
  const thread = (m?.[1] ?? m?.[2] ?? o.thread ?? '').trim()
  if (!ID_RE.test(id) || (thread && !ID_RE.test(thread))) return no(`"${from.slice(0, 80)}" is not a message id: give the id="…" of the owner's web chat message`)
  const threads = thread ? [thread] : threadNames(o.threadsDir)
  const found = threads.map(t => ({ t, lines: linesFor(o.threadsDir, t, id) })).filter(x => x.lines.some(l => l.id === id))
  if (!found.length) return no(`no message ${id} in this agent's saved web chat${thread ? ` (thread ${thread})` : ''}. Only a message the owner wrote in the dashboard chat can make a commitment; mail, other agents, jobs, schedules and Telegram cannot`)
  if (found.length > 1) return no(`message ${id} is in more than one thread (${found.map(f => f.t).join(', ')}): give it as <thread>/${id}`)
  const { t, lines } = found[0]!
  const msgs = lines.filter(l => l.id === id)
  if (msgs.length > 1) return no(`message ${id} is written more than once in thread ${t}; it cannot be trusted`)
  if (lines.some(l => l.kind === 'delete')) return no(`message ${id} was deleted`)
  const rec = msgs[0]!
  const timeOf = (r: Rec) => new Date(typeof r.ts === 'string' || typeof r.ts === 'number' ? r.ts : NaN).getTime()
  const ts = new Date(timeOf(rec))
  if (Number.isNaN(ts.getTime())) return no(`message ${id} has no readable time`)
  // Judged by the people here when it was written: an owner record or a member made later does not silence it.
  const why = notOwnerLine(rec, peopleAt(o, ts.getTime()))
  if (why) return no(`message ${id} is not the owner's own: ${why}. Only the owner's own words can make a commitment`)
  // Every edit of it must be the owner's own too, by the people here when IT was written (now, when its time is unreadable); the quote is the latest.
  const edits = lines.filter(l => l.target === id && l.kind === 'edit')
  for (const e of edits) {
    const bad = notOwnerLine(e, peopleAt(o, timeOf(e)), { edit: true })
    if (bad) return no(`message ${id} was edited, and an edit of it is not the owner's own: ${bad}`)
  }
  if (ts.getTime() > o.now.getTime() + CLOCK_SLACK_MS) return no(`message ${id} is dated in the future`)
  const maxAge = o.maxAgeDays === undefined ? COMMIT_MAX_AGE_DAYS : o.maxAgeDays
  if (maxAge !== null && o.now.getTime() - ts.getTime() > maxAge * 86_400_000) return no(`message ${id} is more than ${maxAge} days old; ask the owner again`)
  const latest = edits.at(-1)
  const said = latest ? latest.text : rec.text
  let text = typeof said === 'string' ? said : ''
  // A message from a card's page leads with the card's marker (lib/channels/task-about.ts), whose title is not the owner's words.
  const about = parseAbout(text)
  if (about) {
    text = about.rest
    if (!text.trim()) return no(`message ${id} holds only the card's marker; nothing the owner typed is left`)
  }
  if (!text.trim()) return no(`message ${id} has no text`)
  const chose = rec.choice !== undefined
  return { ok: true, msg: { thread: t, id, ts, text, ...(chose ? { chose: true } : {}) } }
}
