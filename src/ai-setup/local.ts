import { mergeSignIn, readCodexAccount, readGrokAccount } from './accounts.ts'
import { createAiSetupReader } from './read.ts'
import type { AiToolId, ToolSetup, ToolSignIn } from './types.ts'
import { findHarnessBin, freshModels, modelLists, providerUrl, scrubUsageEnv } from '../harness/index.ts'
import { planLeft } from '../plan/index.ts'
import { MODEL_CHOICES } from '../harness/view.ts'
import { execCapture } from '../lib/core/proc.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { claudeAccountNow } from './claude-account-standing.ts'
import { claudeAccountDetails, claudeAccountForWork } from './claude-account-status.ts'
import { ClaudeAccountError, claudeAccounts } from './claude-accounts.ts'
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

interface LocalAiSetupOpts {
  home: string
  env?: Record<string, string | undefined>
  userHome?: string
  binary?: (id: AiToolId) => string | null
  now?: () => number
  /** The id of the Claude account to report: 'first' is what always-on agents run on. Absent = the one new jobs and clones use now. */
  claude?: string
}

export function localAiSetupReader(o: LocalAiSetupOpts) {
  const env = o.env ?? process.env
  const sandboxed = process.env.SEEYOURAI_TEST_SANDBOX === '1'
  const binary = o.binary ?? (id => findHarnessBin(AI_TOOL_BINS[id], env.PATH, o.userHome))
  const now = o.now ?? Date.now
  const ollama = providerUrl({ BOT_PROVIDER_URL: env.BOT_PROVIDER_URL ?? '' })
  const models = modelReaders(env, binary, now, ollama)
  const named = () => {
    const account = claudeAccounts(o.home).find(a => a.id === o.claude)
    if (!account) throw new ClaudeAccountError('there is no such Claude account on this computer')
    return account
  }

  return createAiSetupReader({
    computer: sandboxed ? () => 'localhost' : shortHostName,
    now,
    // Another account used now shows at once, not after the kept answer runs out.
    about: () => { try { return o.claude === undefined ? claudeAccountNow(o.home, now()).account?.id ?? 'none' : named().id } catch { return 'unreadable' } },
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
        const of = { home: o.home, env, ...(o.userHome ? { userHome: o.userHome } : {}), claude: () => binary('claude-code'), now }
        const account = o.claude === undefined ? (await claudeAccountForWork(of)).account : named()
        // Every account is off: as a tool nobody is signed in to, which is how an older main computer reads it too.
        return account ? claudeAccountDetails(of, account) : { signedIn: null, usage: null }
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
