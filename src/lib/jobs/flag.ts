// FLAG: the owner takes back a line the agent learned (lib/jobs/learn-auto.ts saves lines from the owner's own words on their
// own). A rule is undone through the usual undo proposal, accepted at once. A memory note's file is moved, not deleted, to
// `memory/.flagged/<name>-<id>.md`, and only while it still holds exactly what was written. The record stays accepted, with `flagged` set.
// The route checks it is the owner's signed-in session from this dashboard; nothing here does.

import { readFile, realpath, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { ChangeError, fileText, lst, readChange, realDirs, saveChange, targetOf, type ChangeRecord } from './brain-changes.ts'
import { acceptTaught, appendGrowth, proposeUndo, rootInstructions, sha256 } from './teach.ts'

export type FlagResult = { ok: true; rec: ChangeRecord } | { ok: false; error: string; status: number }

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

export async function flagChange(o: { home: string; agent: string; agentDir: string; id: string; now: number; reason?: string }): Promise<FlagResult> {
  const prev = await readChange(o.home, o.agent, o.id)
  if (!prev) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (prev.flagged) return { ok: false, error: `${o.id} is already flagged`, status: 409 }
  if (prev.state !== 'accepted') return { ok: false, error: `${o.id} is ${prev.state}: only an accepted line can be flagged`, status: 409 }
  if (prev.undoes) return { ok: false, error: `${o.id} is an undo: nothing to flag`, status: 409 }
  if (prev.kind === 'skill') return { ok: false, error: 'only rules and memory notes can be flagged', status: 409 }
  const reason = o.reason ? oneLine(o.reason).slice(0, 500) : ''
  const flagged = { at: o.now, ...(reason ? { reason } : {}) }
  try {
    if (prev.kind === 'instructions') {
      const undo = await proposeUndo({ home: o.home, agent: o.agent, agentDir: o.agentDir, now: o.now, id: o.id, source: 'owner' })
      const f = await rootInstructions(o.agentDir)
      const r = await acceptTaught(undo, { home: o.home, agentDir: o.agentDir, now: o.now, by: 'owner', contentHash: sha256(undo.content), fileHash: sha256(f.text) })
      if (!r.ok) return { ok: false, error: r.error, status: r.status }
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
