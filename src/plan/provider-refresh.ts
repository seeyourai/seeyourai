// The other providers' plan numbers (Codex, Antigravity, Grok) as a dashboard page asks for them: answered from the cache
// at once, and read again in the background when they are old. Nothing here runs unless somebody asks.
//
//   const plans = await providerPlans.cached({ home }, mayRead)    what is known now; starts a read when it is old
//   await providerPlans.fresh({ home })                             read all now (the Refresh button)
//
// One read of a provider at a time, whoever asks; after a failed one, none is started by itself for 15 minutes.

import { findHarnessBin } from '../harness/index.ts'
import { agyLimits } from './agy-limits.ts'
import { codexLimits } from './codex-limits.ts'
import { grokLimits } from './grok-limits.ts'
import type { ProviderLimitsOpts, ProviderPlanLimitsResult } from './provider-limits.ts'

export const PROVIDER_OLD_MS = 5 * 60_000
export const PROVIDER_RETRY_MS = 15 * 60_000

export type ProviderId = 'codex' | 'antigravity' | 'grok'

export interface ProviderSource {
  id: ProviderId
  name: string
  bin: string
  read: (opts: ProviderLimitsOpts) => Promise<ProviderPlanLimitsResult>
}

export interface ProviderPlan {
  id: ProviderId
  name: string
  meter: ProviderPlanLimitsResult
  /** Installed, signed in as far as is known, and with numbers: worth a card of its own. */
  shown: boolean
}

// In the order the page lists them.
const SOURCES: readonly ProviderSource[] = [
  { id: 'codex', name: 'Codex', bin: 'codex', read: codexLimits },
  { id: 'antigravity', name: 'Antigravity', bin: 'agy', read: agyLimits },
  { id: 'grok', name: 'Grok', bin: 'grok', read: grokLimits },
]

const SIGNED_OUT = /sign[ -]?(ed )?in|logged in|authenticat/i

export function providerPlansWith({ now = Date.now, sources = SOURCES }: { now?: () => number; sources?: readonly ProviderSource[] } = {}) {
  const running = new Map<string, Promise<ProviderPlanLimitsResult>>()
  const failed = new Map<string, { at: number; error: string }>()
  const keyOf = (source: ProviderSource, opts: ProviderLimitsOpts) => `${opts.home ?? ''}\0${source.id}`

  /** A live read, or the one already under way. */
  const readNow = (source: ProviderSource, opts: ProviderLimitsOpts): Promise<ProviderPlanLimitsResult> => {
    const key = keyOf(source, opts)
    const under = running.get(key)
    if (under) return under
    const read = source.read({ ...opts, cacheOnly: false, fresh: true })
      .catch((err): ProviderPlanLimitsResult => ({ ok: false, installed: true, error: err instanceof Error ? err.message : String(err) }))
      .then(r => {
        // A failed read with older numbers answers ok and stale.
        if (r.ok && !r.stale) failed.delete(key)
        else failed.set(key, { at: now(), error: r.error ?? '' })
        return r
      })
      .finally(() => running.delete(key))
    running.set(key, read)
    return read
  }

  return {
    async cached(opts: ProviderLimitsOpts, mayRead: boolean): Promise<ProviderPlan[]> {
      return Promise.all(sources.map(async source => {
        const meter = await source.read({ ...opts, fresh: false, cacheOnly: true, ttlMs: Number.POSITIVE_INFINITY })
        const installed = Boolean(findHarnessBin(source.bin, opts.pathEnv, opts.userHome))
        const last = failed.get(keyOf(source, opts))
        const age = meter.ok ? now() - Date.parse(meter.fetchedAt) : Number.POSITIVE_INFINITY
        if (mayRead && installed && age >= PROVIDER_OLD_MS && !(last && now() - last.at < PROVIDER_RETRY_MS)) void readNow(source, opts)
        return { id: source.id, name: source.name, meter, shown: installed && meter.ok && !SIGNED_OUT.test(last?.error ?? '') }
      }))
    },
    async fresh(opts: ProviderLimitsOpts): Promise<Record<ProviderId, ProviderPlanLimitsResult>> {
      const read = await Promise.all(sources.map(async s => [s.id, await readNow(s, opts)] as const))
      return Object.fromEntries(read) as Record<ProviderId, ProviderPlanLimitsResult>
    },
  }
}

/** The one the dashboard uses: its memory of what is being read is the daemon's. */
export const providerPlans = providerPlansWith()
