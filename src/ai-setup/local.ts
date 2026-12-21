import { mergeSignIn, readCodexAccount, readGrokAccount } from './accounts.ts'
import { createAiSetupReader } from './read.ts'
import type { AiToolId, ToolSetup, ToolSignIn } from './types.ts'
import { findHarnessBin, freshModels, modelLists, providerUrl, scrubUsageEnv } from '../harness/index.ts'
import { planLeft, type PlanLimits } from '../plan/index.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'
import { MODEL_CHOICES } from '../harness/view.ts'
import { execCapture } from '../lib/core/proc.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { ClaudeLogin } from './claude-login.ts'
import { readOllamaVersion } from './ollama-setup.ts'
import { channelsOn, unavailableText } from '../channels/index.ts'

export const AI_TOOL_BINS: Record<AiToolId, string> = {
  'claude-code': 'claude', codex: 'codex', antigravity: 'agy', ollama: 'ollama', grok: 'grok',
}

/** Model lists are listed by running the tool, so they are read again at most this often, not on every poll. */
export const AI_MODELS_EVERY_MS = 10 * 60_000

function modelReaders(env: Record<string, string | undefined>, binary: (id: AiToolId) => string | null, now: () => number, ollama: ReturnType<typeof providerUrl>) {
  const agy = freshModels.antigravity(() => freshModels.runAntigravity(20_000, { env, bin: binary('antigravity') }), now)
  const grok = freshModels.grok(() => freshModels.runGrok(20_000, { env, bin: binary('grok') }), now)
  const lastRefresh = new Map<AiToolId, number>()
  const slow = (id: AiToolId, list: (refresh: boolean) => Promise<{ models: ToolSetup['models'] }>) => async () => {
    const at = lastRefresh.get(id)
    const refresh = at === undefined || now() - at >= AI_MODELS_EVERY_MS
    if (refresh) lastRefresh.set(id, now())
    return (await list(refresh)).models
  }
  return {
    'claude-code': () => MODEL_CHOICES.map(c => ({ id: c.value, label: c.label })),
    codex: slow('codex', r => modelLists.codex.get(r)),
    antigravity: slow('antigravity', r => agy.get(r)),
    grok: slow('grok', r => grok.get(r)),
    ollama: async () => {
      if (ollama.error) return []
      const list = await modelLists.ollama(ollama.url, true).get(true)
      return list.error ? [] : list.models
    },
  }
}

const providers = { antigravity: planLeft.antigravity, codex: planLeft.codex, grok: planLeft.grok }

/** Antigravity keeps its sign-in out of reach of a plain file read, so it names no account. */
const accounts: Partial<Record<AiToolId, typeof readCodexAccount>> = { codex: readCodexAccount, grok: readGrokAccount }

function resetTimestamp(value: string | null): string | null {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

function claudeWindows(limits: PlanLimits): ProviderLimitWindow[] {
  const window = (label: string, group: string, used: { pct: number; resetsAt: string | null }) => {
    const pct = Math.max(0, Math.min(100, used.pct))
    return { group, window: label, windowLabel: label, pct, remainingPct: 100 - pct, resetsAt: resetTimestamp(used.resetsAt) }
  }
  if (limits.limits.length) return limits.limits.map(l =>
    window(l.group === 'session' ? '5-hour' : l.group === 'weekly' ? '7-day' : l.group, l.model ?? '', l))
  return [window('5-hour', '', limits.fiveHour), window('7-day', '', limits.sevenDay)]
}

interface LocalAiSetupOpts {
  home: string
  env?: Record<string, string | undefined>
  userHome?: string
  binary?: (id: AiToolId) => string | null
  now?: () => number
}

export function localAiSetupReader(o: LocalAiSetupOpts) {
  const env = o.env ?? process.env
  const sandboxed = process.env.SEEYOURAI_TEST_SANDBOX === '1'
  const binary = o.binary ?? (id => findHarnessBin(AI_TOOL_BINS[id], env.PATH, o.userHome))
  const now = o.now ?? Date.now
  const ollama = providerUrl({ BOT_PROVIDER_URL: env.BOT_PROVIDER_URL ?? '' })
  const models = modelReaders(env, binary, now, ollama)
  const auth = new ClaudeLogin({
    which: () => binary('claude-code'),
    path: async () => env.PATH ?? '',
    botsEnv: async () => scrubUsageEnv(env),
  })

  return createAiSetupReader({
    computer: sandboxed ? () => 'localhost' : shortHostName,
    now,
    async installed(id) {
      // Fixtures inject their inventory. A sandboxed daemon never probes this machine.
      if (sandboxed) return null
      const bin = binary(id)
      if (id === 'ollama' && !ollama.error) {
        const version = await readOllamaVersion({ url: ollama.url })
        if (version) return { version }
      }
      if (!bin) return null
      const result = await execCapture([bin, '--version'], { env: scrubUsageEnv(env), timeoutMs: 5_000 })
      const version = /\b\d+\.\d+\.\d+(?:[-+][\w.+-]+)?\b/.exec(id === 'ollama' ? `${result.stdout} ${result.stderr}` : result.stdout)?.[0]
      return { version: result.code === 0 ? version ?? null : null }
    },
    async details(id): Promise<Pick<ToolSetup, 'signedIn' | 'usage'>> {
      if (id === 'ollama') return { signedIn: 'unknown', usage: null }
      if (id === 'claude-code') {
        const [status, limits] = await Promise.all([
          auth.status(true).catch(() => null),
          planLeft.claude({ home: o.home, credentials: () => planLeft.credentials({ home: o.userHome, env }) }),
        ])
        const current = limits.ok && !limits.stale
        const signedIn = status?.loggedIn === false || (!limits.ok && limits.signedOut && status?.loggedIn !== true) ? null
          : status?.loggedIn === true || current ? { account: status?.account ?? null, plan: current ? limits.plan : null, org: status?.org ?? null }
          : 'unknown'
        return { signedIn, usage: current && signedIn !== null ? claudeWindows(limits) : null }
      }
      const [limits, file] = await Promise.all([
        providers[id]({ home: o.home, bin: binary(id), pathEnv: env.PATH, userHome: o.userHome, env }),
        accounts[id]?.({ env, userHome: o.userHome }).catch((): ToolSignIn => 'unknown') ?? ('unknown' as ToolSignIn),
      ])
      const current = limits.ok && !limits.stale
      return {
        signedIn: mergeSignIn(file, current),
        usage: current ? limits.limits.map(l => ({ ...l, resetsAt: resetTimestamp(l.resetsAt) })) : null,
      }
    },
    models: id => models[id](),
    problem(id, version) {
      if (id !== 'claude-code') return
      const check = channelsOn(o.home).off({ claudeVersion: version ?? undefined, now: now() })
      if (!check) return
      return check.kind === 'policy' ? "Channels are turned off by this computer's organization."
        : check.kind && check.kind !== 'other' ? unavailableText(check.kind, 'Channels are turned off.')
        : 'Channels are turned off.'
    },
  })
}
