// Codex app-server can read the signed-in account's quota without starting a model turn.
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { formatProviderLimits, readProviderLimits, type ProviderLimitsOpts, type ProviderLimitWindow } from './provider-limits.ts'
import { DEFAULT_LIMITS_TIMEOUT_MS, scrubUsageEnv } from '../harness/index.ts'

interface CodexWindow {
  usedPercent?: number
  windowDurationMins?: number | null
  resetsAt?: number | null
}

interface RateLimits {
  primary?: CodexWindow | null
  secondary?: CodexWindow | null
}

type UsageReply = {
  rateLimits?: RateLimits
  rateLimitsByLimitId?: { codex?: RateLimits } | null
}

function limitWindow(window: CodexWindow | null | undefined): ProviderLimitWindow | null {
  if (typeof window?.usedPercent !== 'number' || !Number.isFinite(window.usedPercent)) return null
  const mins = window.windowDurationMins
  // Some accounts return one window. Use its duration, since the primary can be weekly.
  const windowLabel = mins === 300 ? '5-hour' : mins === 10080 ? '7-day'
    : mins && mins > 0 ? `${mins}-minute` : 'Usage'
  const pct = Math.max(0, Math.min(100, window.usedPercent))
  const reset = new Date((window.resetsAt ?? NaN) * 1000)
  return { group: 'Codex', window: windowLabel, windowLabel, pct, remainingPct: 100 - pct,
    resetsAt: Number.isFinite(reset.getTime()) ? reset.toISOString() : null }
}

export function parseCodexLimits(stdout: string) {
  const result = JSON.parse(stdout) as UsageReply | null
  const rates = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits
  const limits = [limitWindow(rates?.primary), limitWindow(rates?.secondary)].filter(l => l !== null)
  return limits.length ? { ok: true as const, limits }
    : { ok: false as const, error: 'Codex returned no plan windows', unavailable: true }
}

const SIGN_IN = 'Sign in to Codex with ChatGPT to read plan usage'

async function runCodexLimits(bin: string, { timeoutMs = DEFAULT_LIMITS_TIMEOUT_MS, env }: {
  timeoutMs?: number; env: Record<string, string>
}): Promise<string> {
  const child = Bun.spawn([bin, 'app-server'], { env, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  const lines = createInterface({ input: Readable.fromWeb(child.stdout) })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill('SIGKILL')
  }, timeoutMs)
  const send = (msg: object) => {
    child.stdin.write(`${JSON.stringify(msg)}\n`)
    child.stdin.flush()
  }
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'seeyourai', version: '1' } } })
    for await (const line of lines) {
      const reply = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } }
      if (reply.id === 1 && 'result' in reply) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'account/rateLimits/read' })
      } else if (reply.id === 2 && 'result' in reply) {
        return JSON.stringify(reply.result)
      } else if ((reply.id === 1 || reply.id === 2) && reply.error) {
        const message = reply.error.message ?? ''
        if (/chatgpt authentication|chatgpt auth required|not logged in|not signed in|requires.*chatgpt/i.test(message)) throw new Error(SIGN_IN)
        throw new Error('Codex app-server refused the usage read')
      }
    }
    throw new Error('Codex app-server closed before returning plan usage')
  } catch (err) {
    if (timedOut) throw new Error(`Codex usage read timed out after ${timeoutMs}ms`)
    if (err instanceof SyntaxError) throw new Error('Codex app-server returned invalid JSON')
    throw err
  } finally {
    clearTimeout(timer)
    lines.close()
    child.kill('SIGKILL')
    await child.exited
  }
}

export const codexLimits = (opts: ProviderLimitsOpts = {}) => readProviderLimits({
  binName: 'codex',
  cacheFile: 'codex-limits.json',
  env: scrubUsageEnv,
  run: runCodexLimits,
  parse: parseCodexLimits,
  isUnavailable: err => err instanceof Error && err.message === SIGN_IN ? SIGN_IN : null,
}, opts)

export const formatCodexLimits = (result: Awaited<ReturnType<typeof codexLimits>>, now?: number) =>
  formatProviderLimits('Codex plan usage', result, now)
