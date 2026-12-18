// APPLY, THEN REVIEW: with LEARN_OWN_WORK_AUTO on (lib/jobs/learn-auto.ts; unset = on only for an agent only its owner reaches; never for a locked-down agent)
// what an agent learns from its own trusted work is saved when it is proposed: a rule it proposes from its own session, a
// note or skill from one of its own jobs or copies on this computer or one the owner trusts, a skill its nightly dream made
// from its own notes or trusted jobs, and the Host's rewrite of a line the agent learned. The owner reads it afterwards in
// the feed (what changed, why, where it came from) and answers with Request changes, which revises or takes it back
// (Restore puts it back) and tells the agent.
//
// Never on its own (it waits for a tap):
//   - anything held because it came from outside input (state 'quarantined', trust 'untrusted', `outside`);
//   - a rule past its 24 hours;
//   - an undo by the agent of any rule it did not itself save on its own (the owner's, or one the owner tapped);
//   - a replace or archive of a note or skill (it overwrites, with no one-tap take-back);
//   - anything made on a computer the owner does not trust;
//   - the Host's rewrite of a line the OWNER gave;
//   - more than the day's share: DAILY_CAP per kind, SOURCE_CAP per source; the change then says why it waits (`waits`).
// The upgrade step (migrations/007) is narrower still: see `upgrade` below.

import { join } from 'node:path'
import { withMachineLock } from '../system/machine-lock.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { computerTrustedFor, jobReadsOutside } from './trusted-computers.ts'
import { readFile } from 'node:fs/promises'
import { JOB_ID_RE } from './job-store.ts'
import { acceptChange, changesDir, listChanges, readChange, saveChange, targetOf, teachExpired, trustOf, type ChangeRecord, type Git } from './brain-changes.ts'
import { partOf, queueNotice, whoOf } from './brain-notice.ts'
import { acceptGeneralized } from './generalize.ts'
import { localDay } from './learning-review.ts'
import { ownWorkAutoFor } from './learn-auto.ts'
import { acceptTaught, rootInstructions, sha256 } from './teach.ts'

/** At most this many of each kind are saved on their own per agent per local day; past it they wait for the owner. */
export const DAILY_CAP: Readonly<Record<string, number>> = { note: 20, instructions: 5, skill: 3 }
/** At most this many from one source (one job, one copy, the dream, the agent) per agent per local day. */
export const SOURCE_CAP = 10

const KIND_WORDS: Record<string, string> = { note: 'notes', instructions: 'rules', skill: 'skills' }

/** Is this waiting change the agent's own trusted work, so it may be saved without a tap (caps aside)? */
export async function appliesOnItsOwn(rec: ChangeRecord, home: string, now: number, o: { upgrade?: boolean } = {}): Promise<boolean> {
  if (rec.state !== 'queued' || rec.outside || trustOf(rec) === 'untrusted') return false
  if (teachExpired(rec, now)) return false
  // The upgrade saves only what is plainly a job's note or skill: stamped trusted, not a rewrite, not from a copy or the
  // dream, and no rule from the agent (whose caller cannot be traced after the fact).
  if (o.upgrade && (!rec.trust || rec.generalizes || rec.source.startsWith('instance:') || rec.source.startsWith('dream:') || (rec.kind === 'instructions' && rec.source !== 'owner'))) return false
  // Made on another computer: only one the owner trusts.
  if (rec.worker && rec.worker !== LOCAL_WORKER && rec.worker !== 'local' && !await computerTrustedFor(home, rec.worker)) return false
  // An undo by anyone but the owner: only of a rule the agent itself saved on its own. A rule the owner gave or tapped waits.
  if (rec.undoes && rec.source !== 'owner') {
    const orig = await readChange(home, rec.agent, rec.undoes)
    if (!orig || !orig.auto || orig.source === 'owner') return false
  }
  if (rec.generalizes) {
    const orig = await readChange(home, rec.agent, rec.generalizes.of)
    if (!orig || orig.source === 'owner') return false
  }
  // Notes and skills: only an add. A replace or archive overwrites what is there, with no one-tap take-back: it waits.
  if (rec.kind !== 'instructions' && rec.op !== 'add') return false
  return true
}

/**
 * May a sweep save this record? Only a note or skill add from one of the agent's jobs, checked against the job's own record
 * (lib/jobs/job-files.ts, written by the daemon): the same agent, the same computer, this one, and a job that could not
 * have read outside text. Never anything in the owner's name, an undo, a rule, a rewrite, or something already decided.
 */
export async function sweepMaySave(rec: ChangeRecord, home: string): Promise<boolean> {
  if (rec.kind === 'instructions' || rec.op !== 'add' || rec.undoes || rec.generalizes || rec.promotedBy || rec.auto) return false
  if (rec.source === 'owner' || rec.source.startsWith('owner') || (rec.trigger ?? '').startsWith('owner')) return false
  const id = rec.source.startsWith('job:') ? rec.source.slice(4) : ''
  if (!JOB_ID_RE.test(id)) return false
  let job: { agent?: unknown; outside?: unknown; worker?: unknown; web?: unknown; allowHosts?: unknown; repo?: unknown; needs?: unknown }
  try { job = JSON.parse(await readFile(join(home, 'jobs', `${id}.json`), 'utf8')) } catch { return false }
  if (job.agent !== rec.agent || typeof job.worker !== 'string' || job.worker !== rec.worker) return false
  // On this computer, and unable to have read outside text (lib/jobs/trusted-computers.ts jobReadsOutside).
  return job.worker === LOCAL_WORKER && !await jobReadsOutside(home, job)
}

/** Why it waits today, or null: the kind's or the source's share of the day is used up. */
export function overDailyCap(rec: ChangeRecord, all: readonly ChangeRecord[], now: number): string | null {
  const today = localDay(now)
  // The owner's own words (their /learn, saved on its own) are not the agent's share.
  const saved = all.filter(r => r.auto && r.state === 'accepted' && r.source !== 'owner' && r.id !== rec.id && localDay(r.decidedAt ?? r.createdAt) === today)
  const cap = DAILY_CAP[rec.kind] ?? DAILY_CAP.note!
  if (saved.filter(r => r.kind === rec.kind).length >= cap) return `today's ${cap} ${KIND_WORDS[rec.kind] ?? 'changes'} saved on their own are used up: it waits for you`
  if (saved.filter(r => r.source === rec.source).length >= SOURCE_CAP) return `${SOURCE_CAP} changes from this source were saved on their own today: it waits for you`
  return null
}

export type Applied = { ok: true; rec: ChangeRecord } | { ok: false; error: string }

/** Save one waiting change now, marked `auto` (saved on its own; `upgrade` when the upgrade step did it). A refusal leaves it waiting. */
export async function applyOwn(rec: ChangeRecord, o: { home: string; agentDir: string; now: number; git?: Git; upgrade?: boolean }): Promise<Applied> {
  const mark = (r: ChangeRecord): ChangeRecord => { const { waits: _w, ...rest } = r; return { ...rest, auto: true as const, ...(o.upgrade ? { upgrade: true as const } : {}) } }
  if (rec.generalizes) {
    const r = await acceptGeneralized(rec, { home: o.home, agent: rec.agent, agentDir: o.agentDir, now: o.now, by: 'auto' })
    if (!r.ok) return { ok: false, error: r.error }
    const done = mark(r.rec)
    await saveChange(o.home, done)
    return { ok: true, rec: done }
  }
  if (rec.kind === 'instructions') {
    // The hashes are this record's and the live file's, computed here: nothing from a card or a request.
    const f = await rootInstructions(o.agentDir)
    const r = await acceptTaught(rec, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'auto', auto: true, contentHash: sha256(rec.content), fileHash: sha256(f.text) })
    if (!r.ok) return { ok: false, error: r.error }
    const done = mark(r.rec)
    await saveChange(o.home, done)
    return { ok: true, rec: done }
  }
  const r = await acceptChange(rec, { home: o.home, agentDir: o.agentDir, now: () => o.now, ...(o.git ? { git: o.git } : {}) })
  if (!r.ok) return { ok: false, error: r.error }
  const done = mark(r.rec)
  await saveChange(o.home, done)
  return { ok: true, rec: done }
}

/**
 * Save every waiting change of this agent that applies on its own, when its setting is on, within the day's caps; the running
 * agent's copies are told about changed notes and skills, as for any accepted change. Returns what was saved. `upgrade` is
 * the one-time step for what was waiting before this existed (migrations/007): narrower, and each is marked as the upgrade's.
 */
export async function applyWaiting(o: { home: string; botsDir: string; agent: string; agentDir: string; now: number; git?: Git; only?: string; upgrade?: boolean; env?: Readonly<Record<string, string | undefined>>; log?: (l: string) => void }): Promise<ChangeRecord[]> {
  if (!await ownWorkAutoFor(o.home, o.agent, o.env)) return []
  // No records: nothing to save, so leave no lock file or folder behind. Read without the clock, so nothing expires here;
  // what to save is decided again under the lock.
  if (!(await listChanges(o.home, o.agent)).length) return []
  // One at a time per agent, across processes (the daemon's jobs and routes, the agent's own dream): the caps hold.
  // A lock not had in time leaves everything waiting, which is safe.
  try {
    return await withMachineLock(join(changesDir(o.home, o.agent), '.apply.lock'), () => applyLocked(o))
  } catch (e) {
    o.log?.(`learning: ${o.agent}: nothing saved on its own this time: ${(e as Error).message}`)
    return []
  }
}

async function applyLocked(o: Parameters<typeof applyWaiting>[0]): Promise<ChangeRecord[]> {
  const out: ChangeRecord[] = []
  const all = await listChanges(o.home, o.agent, o.now)
  const todo = all.filter(r => !o.only || r.id === o.only).sort((a, b) => a.createdAt - b.createdAt)
  for (const rec of todo) {
    // A sweep (no `only`: the upgrade step) reads records it did not just make, from a folder the agent can write: it
    // trusts none of their fields, and saves only what its job's own record backs up.
    if (!o.only && !await sweepMaySave(rec, o.home)) continue
    if (!await appliesOnItsOwn(rec, o.home, o.now, { upgrade: o.upgrade })) continue
    const over = overDailyCap(rec, [...all, ...out], o.now)
    if (over) {
      if (rec.waits !== over) await saveChange(o.home, { ...rec, waits: over })
      o.log?.(`learning: ${rec.id} of ${o.agent} waits: ${over}`)
      continue
    }
    const r = await applyOwn(rec, o)
    if (!r.ok) { o.log?.(`learning: ${rec.id} of ${o.agent} left waiting: ${r.error}`); continue }
    out.push(r.rec)
    o.log?.(`learning: ${r.rec.id} of ${o.agent} saved on its own${o.upgrade ? ' by the upgrade' : ''} (${r.rec.kind} '${r.rec.name}', from ${r.rec.source})`)
    const pp = r.rec.kind === 'instructions' ? null : partOf(targetOf(r.rec).rel)
    const who = whoOf(r.rec.source)
    if (pp) await queueNotice(o.home, o.agent, { part: pp.part, path: pp.path, source: who.label, ...(who.author ? { author: who.author } : {}), commit: '', at: o.now })
  }
  return out
}
