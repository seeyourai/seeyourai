// FLAG: the owner takes back a line the agent learned (lib/jobs/learn-auto.ts saves lines from the owner's own words on their
// own). A rule is undone through the usual undo proposal, accepted at once. A memory note's file is moved, not deleted, to
// `memory/.flagged/<name>-<id>.md`, and only while it still holds exactly what was written. A skill's folder is moved, not deleted, to
// `.agents/skills-archived/<name>-<id>`, only while its SKILL.md is exactly what was written. The record stays accepted, with `flagged` set.
// The route checks it is the owner's signed-in session from this dashboard; nothing here does.

import { link, readFile, realpath, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { ChangeError, deleteChange, fileText, lst, readChange, realDirs, saveChange, targetOf, type ChangeRecord } from './brain-changes.ts'
import { acceptTaught, appendGrowth, proposeRule, proposeUndo, rootInstructions, sha256 } from './teach.ts'

export type FlagResult = { ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

export async function flagChange(o: { home: string; agent: string; agentDir: string; id: string; now: number; reason?: string }): Promise<FlagResult> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (prev.flagged) return { ok: false, error: `${o.id} is already flagged`, status: 409 }
  if (prev.state !== 'accepted') return { ok: false, error: `${o.id} is ${prev.state}: only an accepted line can be flagged`, status: 409 }
  if (prev.undoes) return { ok: false, error: `${o.id} is an undo: nothing to flag`, status: 409 }
  const reason = o.reason ? oneLine(o.reason).slice(0, 500) : ''
  const flagged = { at: o.now, ...(reason ? { reason } : {}) }
  try {
    if (prev.kind === 'instructions') {
      const undo = await proposeUndo({ home: o.home, agent: o.agent, agentDir: o.agentDir, now: o.now, id: o.id, source: 'owner' })
      const f = await rootInstructions(o.agentDir)
      const r = await acceptTaught(undo, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', contentHash: sha256(undo.content), fileHash: sha256(f.text) })
      if (!r.ok) return { ok: false, error: r.error, status: r.status }
    } else if (prev.kind === 'skill') {
      if (prev.op !== 'add') return { ok: false, error: `${prev.name} was a ${prev.op} of a skill: change it by hand`, status: 409 }
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      const skills = await realDirs(root, ['.agents', 'skills'], false)
      const dir = skills ? join(skills, prev.name) : null
      const st = dir ? await lst(dir) : null
      if (!dir || !st) return { ok: false, error: `the skill ${prev.name} is not there any more: nothing to take back`, status: 409 }
      if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, error: `the skill ${prev.name} is a link or not a folder: change it by hand`, status: 409 }
      if ((await readFile(join(dir, 'SKILL.md'), 'utf8').catch(() => null)) !== fileText(prev)) return { ok: false, error: `the skill ${prev.name} changed since: change it by hand`, status: 409 }
      const archived = await realDirs(root, ['.agents', 'skills-archived'], true)
      const to = join(archived!, `${prev.name}-${prev.id}`)
      if (await lst(to)) return { ok: false, error: `${prev.name} is already archived under that name`, status: 409 }
      await rename(dir, to)
    } else {
      if (prev.op !== 'add') return { ok: false, error: `${prev.name} replaced a note: edit it by hand`, status: 409 }
      const t = targetOf(prev)
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      const parent = await realDirs(root, ['memory'], false)
      const abs = parent ? join(parent, `${prev.name}.md`) : null
      const st = abs ? await lst(abs) : null
      if (!abs || !st) return { ok: false, error: `${t.rel} is not there any more: nothing to take back`, status: 409 }
      if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: `${t.rel} is a link or not a file: edit it by hand`, status: 409 }
      if ((await readFile(abs, 'utf8')) !== fileText(prev)) return { ok: false, error: `${t.rel} changed since: edit it by hand`, status: 409 }
      const dir = await realDirs(root, ['memory', '.flagged'], true)
      await rename(abs, join(dir!, `${prev.name}-${prev.id}.md`))
    }
  } catch (e) {
    if (e instanceof ChangeError) return { ok: false, error: e.message, status: e.status }
    throw e
  }
  const next: ChangeRecord = { ...(await readChange(o.home, o.agent, o.id) ?? prev), flagged }
  await saveChange(o.home, next)
  await appendGrowth(o.home, {
    t: o.now, agent: o.agent, kind: prev.kind, file: prev.kind === 'instructions' ? (prev.file ?? 'CLAUDE.md') : targetOf(prev).rel, change: prev.id, event: 'flagged',
    before: '', after: '', source: prev.source, trigger: prev.trigger ?? 'agent', decision: reason || 'flagged', by: 'owner', ...(prev.auto ? { auto: true as const } : {}),
  }).catch(() => {})
  return { ok: true, rec: next }
}

/**
 * RESTORE: the owner takes back a Flag. A note's file moves from `memory/.flagged/` back to `memory/<name>.md`, only when
 * nothing is there under that name now. A rule is added again through the usual teach path (a new proposal from the owner,
 * accepted at once, by the owner). The flag is cleared and the growth log says `restored`.
 */
export async function restoreChange(o: { home: string; agent: string; agentDir: string; id: string; now: number }): Promise<FlagResult> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (!prev.flagged) return { ok: false, error: `${o.id} is not flagged: nothing to restore`, status: 409 }
  let as: string | undefined
  try {
    if (prev.kind === 'instructions') {
      const added = await proposeRule({ home: o.home, agent: o.agent, agentDir: o.agentDir, now: o.now, rule: prev.content.trim(), why: 'You restored it', trigger: 'owner:/learn', source: 'owner' })
      const f = await rootInstructions(o.agentDir)
      const r = await acceptTaught(added, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', contentHash: sha256(added.content), fileHash: sha256(f.text) }).catch(async (e: unknown) => {
        await deleteChange(o.home, o.agent, added.id).catch(() => {})
        throw e
      })
      if (!r.ok) {
        // The proposal was saved queued before the accept: a refused restore must not leave it showing as waiting for the owner.
        await deleteChange(o.home, o.agent, added.id).catch(() => {})
        return { ok: false, error: r.error, status: r.status }
      }
      as = r.rec.id
    } else if (prev.kind === 'note') {
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      const from = await realDirs(root, ['memory', '.flagged'], false)
      const src = from ? join(from, `${prev.name}-${prev.id}.md`) : null
      const st = src ? await lst(src) : null
      if (!src || !st) return { ok: false, error: 'the flagged note is not in memory/.flagged any more: nothing to put back', status: 409 }
      if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: 'the flagged note is a link or not a file: edit it by hand', status: 409 }
      const parent = await realDirs(root, ['memory'], true)
      const dest = join(parent!, `${prev.name}.md`)
      // An exclusive move: link fails with EEXIST when a note took the name since, so nothing is overwritten.
      try { await link(src, dest) } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, error: 'a note with that name is there now', status: 409 }
        throw e
      }
      await unlink(src)
    } else if (prev.kind === 'skill') {
      const root = await realpath(o.agentDir).catch(() => null)
      if (!root) return { ok: false, error: 'the agent has no folder here', status: 404 }
      const archived = await realDirs(root, ['.agents', 'skills-archived'], false)
      const src = archived ? join(archived, `${prev.name}-${prev.id}`) : null
      const st = src ? await lst(src) : null
      if (!src || !st || st.isSymbolicLink() || !st.isDirectory()) return { ok: false, error: 'the archived skill is not in .agents/skills-archived any more: nothing to put back', status: 409 }
      const skills = await realDirs(root, ['.agents', 'skills'], true)
      const dest = join(skills!, prev.name)
      if (await lst(dest)) return { ok: false, error: 'a skill with that name is there now', status: 409 }
      await rename(src, dest)
    } else return { ok: false, error: 'only rules, memory notes and skills can be restored', status: 409 }
  } catch (e) {
    if (e instanceof ChangeError) return { ok: false, error: e.message, status: e.status }
    throw e
  }
  const { flagged: _gone, ...rest } = await readChange(o.home, o.agent, o.id) ?? prev
  const next: ChangeRecord = { ...rest, ...(as ? { restored: { at: o.now, as } } : {}) }
  await saveChange(o.home, next)
  await appendGrowth(o.home, {
    t: o.now, agent: o.agent, kind: prev.kind, file: prev.kind === 'instructions' ? (prev.file ?? 'CLAUDE.md') : targetOf(prev).rel, change: prev.id, event: 'restored',
    before: '', after: '', source: prev.source, trigger: prev.trigger ?? 'agent', decision: 'restored', by: 'owner', ...(prev.auto ? { auto: true as const } : {}),
  }).catch(() => {})
  return { ok: true, rec: next }
}
