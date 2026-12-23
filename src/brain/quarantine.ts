// QUARANTINE: memory proposed from outside input is kept, never loaded.
//
// A change whose source is untrusted (the job worked on outside input: mail from a peer, a chat app, Slack, a web chat
// that is not the owner, or any job not started by the owner) is not queued for accept. Its text is written to
//   <seeyourai home>/data/<agent>/quarantine/<change-id>.held
// which is outside the brain: not in git or autosync, not under any folder Claude Code or another tool reads
// CLAUDE.md or AGENTS.md from, and named by the change id so no slug can collide or become a special file name.
// The signed-in owner promotes one into the brain (a stamped file in the usual place); the agent may drop one, and may keep
// only a short new note its own job wrote, or the nightly read took from its own day (keepOwnHeld).
//
// Whether a change is untrusted is decided from records when it is made (brain-changes.ts makeChange), never from
// the text. A promoted file's front matter is rebuilt from the record, so a forged one in the text is ignored.

import { createHash } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { secretKinds } from '../lib/core/mask-secrets.ts'
import { acceptChange, CHANGE_LIMITS, ChangeError, fileText, heldFile, listChanges, lst, saveChange, targetOf, type AcceptOpts, type ChangeRecord } from './brain-changes.ts'
import { onlyOwnerKeeps } from './own-held.ts'

/** Keep an untrusted change in quarantine. Never overwrites; never touches the brain. Returns the record with its path. */
export async function quarantineChange(rec: ChangeRecord, o: { home: string }): Promise<{ ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }> {
  try {
    if (rec.op === 'archive') return { ok: false, error: 'a job working on outside input cannot archive a skill: ask the agent', status: 409 }
    targetOf(rec) // a name that is not a slug is refused now, not at promote
    const file = heldFile(o.home, rec.agent, rec.id)
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, fileText({ ...rec, trust: 'untrusted' }), { flag: 'wx', mode: 0o600 })
    const next: ChangeRecord = { ...rec, state: 'quarantined', trust: 'untrusted', path: file }
    await saveChange(o.home, next)
    return { ok: true, rec: next }
  } catch (e) {
    if (e instanceof ChangeError) return { ok: false, error: e.message, status: e.status }
    throw e
  }
}

type Result = { ok: true; rec: ChangeRecord; path?: string; say?: string } | { ok: false; error: string; status: number }

async function readHeld(rec: ChangeRecord, home: string): Promise<{ file: string; text: string } | { error: string; status: number }> {
  const file = heldFile(home, rec.agent, rec.id)
  const st = await lst(file)
  if (!st) return { error: `the held text of ${rec.id} is not there (deleted by hand?): drop it`, status: 404 }
  if (!st.isFile()) return { error: `the held text of ${rec.id} is a link or not a regular file: refused`, status: 409 }
  return { file, text: await readFile(file, 'utf8') }
}

/**
 * Move a held change into the brain with a stamped file: source from the record, `promoted_by`, `outside_input`.
 * The caller must have checked the OWNER's signed-in session: the agent may have read the text and cannot promote it.
 * A refusal (stale, already there) leaves the record quarantined, exactly as it was.
 * `shownHash`: the sha256 of the held text the owner was shown; any other text by now is refused.
 */
export async function promoteChange(rec: ChangeRecord, o: AcceptOpts & { shownHash?: string }): Promise<Result> {
  if (rec.state !== 'quarantined') return { ok: false, error: `${rec.id} is ${rec.state}, not quarantined`, status: 409 }
  targetOf(rec)
  const q = await readHeld(rec, o.home)
  if ('error' in q) return { ok: false, error: q.error, status: q.status }
  if (o.shownHash !== undefined && createHash('sha256').update(q.text).digest('hex') !== o.shownHash) return { ok: false, error: 'this text changed since you read it', status: 409 }
  const r = await acceptChange({ ...rec, state: 'queued', trust: 'trusted', content: q.text, promotedBy: 'owner' }, { ...o, fromQuarantine: true })
  if (!r.ok) return { ok: false, error: r.error, status: r.status }
  await unlink(q.file).catch(() => {})
  const done: ChangeRecord = { ...rec, state: 'accepted', decidedAt: r.rec.decidedAt!, path: r.path, promotedBy: 'owner', content: '' }
  await saveChange(o.home, done)
  return { ok: true, rec: done, path: r.path, ...(r.say ? { say: r.say } : {}) }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The AGENT keeps a held note its own job wrote (outside label exactly `agent`), or that the nightly read took from its own day
 * (`dream-own`; own-held.ts has the rule), stamped `promoted_by: agent`. The caller
 * must have checked that this is the agent's own session, and must run this inside the agent's turn (inTurn): the daily cap
 * is counted from the stored records, so two at once must not both read it. Everything else is judged from the record; the
 * held file must still be what was written from it. `startedBy`: who started the job that proposed it, from the job's record.
 */
export async function keepOwnHeld(rec: ChangeRecord, o: AcceptOpts & { startedBy?: string | undefined }): Promise<Result> {
  const no = (error: string, status = 403): Result => ({ ok: false, error, status })
  const theOwners = 'only the owner can keep it, from the dashboard'
  if (rec.state !== 'quarantined') return no(`${rec.id} is ${rec.state}, not quarantined`, 409)
  const why = onlyOwnerKeeps({ ...rec, startedBy: o.startedBy ?? rec.startedBy })
  if (why) return no(`${rec.id} ${why}: ${theOwners}`)
  const q = await readHeld(rec, o.home)
  if ('error' in q) return no(q.error, q.status)
  if (q.text !== fileText({ ...rec, trust: 'untrusted' })) return no(`the held text of ${rec.id} is not what was written there: ${theOwners}`, 409)
  if (secretKinds(rec.content).length) return no(`${rec.id} looks like it holds a secret: drop it`, 422)
  const now = (o.now ?? Date.now)()
  const kept = (await listChanges(o.home, rec.agent)).filter(r => r.state === 'accepted' && r.promotedBy === 'agent' && now - (r.decidedAt ?? 0) < DAY_MS)
  if (kept.length >= CHANGE_LIMITS.agentKeepsPerDay) return no(`you kept ${kept.length} notes in the last 24 hours, and ${CHANGE_LIMITS.agentKeepsPerDay} is the most: leave the rest held, or drop them`, 429)
  const r = await acceptChange({ ...rec, state: 'queued', trust: 'trusted', promotedBy: 'agent' }, { ...o, force: false, fromQuarantine: true })
  if (!r.ok) return no(r.error, r.status)
  await unlink(q.file).catch(() => {})
  // The text stays on the record: the feed shows its first line, and Flag checks the file against it.
  const done: ChangeRecord = { ...rec, state: 'accepted', decidedAt: r.rec.decidedAt!, path: r.path, promotedBy: 'agent' }
  await saveChange(o.home, done)
  return { ok: true, rec: done, path: r.path, ...(r.say ? { say: r.say } : {}) }
}

const DROPPED = 'dropped from quarantine'
/** A held change somebody dropped: its text is gone, its name, source and dates are not. */
export const wasDropped = (r: Pick<ChangeRecord, 'state' | 'reason'>): boolean => r.state === 'declined' && r.reason === DROPPED

/** Delete the held text; the record stays (declined, with who dropped it) until it is pruned. The agent may do this. */
export async function dropChange(rec: ChangeRecord, o: { home: string; now: number; by?: 'owner' | 'agent' }): Promise<Result> {
  if (rec.state !== 'quarantined') return { ok: false, error: `${rec.id} is ${rec.state}, not quarantined`, status: 409 }
  await unlink(heldFile(o.home, rec.agent, rec.id)).catch(() => {})
  const done: ChangeRecord = { ...rec, state: 'declined', decidedAt: o.now, ...(o.by ? { droppedBy: o.by } : {}), reason: DROPPED, content: '' }
  await saveChange(o.home, done)
  return { ok: true, rec: done }
}
