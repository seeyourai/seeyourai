import { mergeSignIn, readCodexAccount, readGrokAccount } from '../lib/ai-setup/accounts.ts'
import { createAiSetupReader } from '../lib/ai-setup/read.ts'
import type { AiToolId, ToolSetup, ToolSignIn } from '../lib/ai-setup/types.ts'
import { providerUrl } from '../lib/bot/provider.ts'
import { checkStands } from '../lib/channels/channels-check.ts'
import { unavailableText } from '../lib/channels/delivery.ts'
import { planLimits, readCredentials, type PlanLimits } from '../lib/claude/plan-limits.ts'
import { agyLimits } from '../lib/harness/agy-limits.ts'
import { createAgyModelCache, runAgyModels } from '../lib/harness/agy-models.ts'
import { codexLimits } from '../lib/harness/codex-limits.ts'
import { codexModels } from '../lib/harness/codex-models.ts'
import { grokLimits } from '../lib/harness/grok-limits.ts'
import { createGrokModelCache, runGrokModels } from '../lib/harness/grok-models.ts'
import { ollamaModels } from '../lib/harness/ollama-models.ts'
import { scrubUsageEnv, type ProviderLimitWindow } from '../lib/harness/provider-limits.ts'
import { findHarnessBin } from '../lib/jobs/job-command.ts'
import { execCapture } from '../lib/system/proc.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { MODEL_CHOICES } from '../ui/botcmd.ts'
import { readChannelsCheck } from './channels-check.ts'
import { ClaudeLogin } from './claude-login.ts'
import { readOllamaVersion } from './ollama-setup.ts'

export const AI_TOOL_BINS: Record<AiToolId, string> = {
  'claude-code': 'claude', codex: 'codex', antigravity: 'agy', ollama: 'ollama', grok: 'grok',
}

/** Model lists are listed by running the tool, so they are read again at most this often, not on every poll. */
export const AI_MODELS_EVERY_MS = 10 * 60_000

function modelReaders(env: Record<string, string | undefined>, binary: (id: AiToolId) => string | null, now: () => number, ollama: ReturnType<typeof providerUrl>) {
  const agy = createAgyModelCache(() => runAgyModels(20_000, { env, bin: binary('antigravity') }), now)
  const grok = createGrokModelCache(() => runGrokModels(20_000, { env, bin: binary('grok') }), now)
  const lastRefresh = new Map<AiToolId, number>()
  const slow = (id: AiToolId, list: (refresh: boolean) => Promise<{ models: ToolSetup['models'] }>) => async () => {
    const at = lastRefresh.get(id)
    const refresh = at === undefined || now() - at >= AI_MODELS_EVERY_MS
    if (refresh) lastRefresh.set(id, now())
    return (await list(refresh)).models
  }
  return {
    'claude-code': () => MODEL_CHOICES.map(c => ({ id: c.value, label: c.label })),
    codex: slow('codex', r => codexModels.get(r)),
    antigravity: slow('antigravity', r => agy.get(r)),
    grok: slow('grok', r => grok.get(r)),
    ollama: async () => {
      if (ollama.error) return []
      const list = await ollamaModels(ollama.url, true).get(true)
      return list.error ? [] : list.models
    },
  }
}

const providers = { antigravity: agyLimits, codex: codexLimits, grok: grokLimits }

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
          planLimits({ home: o.home, credentials: () => readCredentials({ home: o.userHome, env }) }),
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
      const check = readChannelsCheck(o.home)
      if (check?.state !== 'off' || !checkStands(check, { claudeVersion: version ?? undefined, now: now() })) return
      return check.kind === 'policy' ? "Channels are turned off by this computer's organization."
        : check.kind && check.kind !== 'other' ? unavailableText(check.kind, 'Channels are turned off.')
        : 'Channels are turned off.'
    },
  })
}
