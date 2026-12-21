// The model each bot last ran on, and the effort it is configured at, remembered by the daemon so
// the Home list can show them without reading a transcript while a request waits.
//
// A request only `touch`es a bot, which at most once a minute schedules a refresh AFTER the
// response; `peek` returns what the last refresh found (nothing, the first time). A refresh stats
// the newest transcript and reads its tail only when the size or mtime changed; the effort (a few
// small settings files) is re-resolved each time, since those can change without a turn.

import type { EffortSetting } from '../../agent-settings/launch.ts'
import type { ObservedModel } from './observed-model.ts'

export interface ModelReading {
  observed: ObservedModel | null
  effort: EffortSetting | null
}

/** What a refresh needs about one bot. */
export interface ModelCtx {
  dir: string
  /** Where its transcripts live, when not the default. */
  root?: string
  botCmd: string
  env: Record<string, string>
}

export interface ModelCacheDeps {
  now: () => number
  /** The newest transcript of a bot folder, or null. */
  locate: (dir: string, root?: string) => string | null
  stat: (file: string) => { mtimeMs: number; size: number } | null
  /** The bounded tail read (observed-model.ts). */
  readModel: (file: string) => ObservedModel | null
  effort: (ctx: ModelCtx, model: string | null) => Promise<EffortSetting>
  /** Runs the refresh after the caller has returned. */
  defer: (run: () => void) => void
  ttlMs?: number
}

interface Entry extends ModelReading { stamp: string | null; checkedAt: number }

export function createModelCache(d: ModelCacheDeps) {
  const ttl = d.ttlMs ?? 60_000
  const entries = new Map<string, Entry>()

  async function refresh(key: string, ctx: ModelCtx, e: Entry): Promise<void> {
    try {
      const file = d.locate(ctx.dir, ctx.root)
      const st = file ? d.stat(file) : null
      const stamp = st ? `${st.mtimeMs}:${st.size}` : null
      if (stamp !== e.stamp) {
        e.observed = file && st ? d.readModel(file) : null
        e.stamp = stamp
      }
      e.effort = await d.effort(ctx, e.observed?.model ?? null)
    } catch {
      // keep what was known: a failed refresh must not blank the row
    }
    entries.set(key, e)
  }

  return {
    /** What the last refresh found; undefined = never asked. Never reads a file. */
    peek: (key: string): ModelReading | undefined => entries.get(key),
    /** Note that `key` is being shown: refresh it, later, if it is a minute stale. */
    touch(key: string, ctx: ModelCtx): void {
      const now = d.now()
      let e = entries.get(key)
      if (e && now - e.checkedAt < ttl) return
      if (!e) { e = { observed: null, effort: null, stamp: null, checkedAt: now }; entries.set(key, e) }
      e.checkedAt = now
      const entry = e
      d.defer(() => { void refresh(key, ctx, entry) })
    },
  }
}
