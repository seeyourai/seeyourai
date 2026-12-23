// Is the pull request on a card ready for the card to be Done? Asked of the `gh` command (GitHub's own
// CLI) when it is installed and signed in. A card with no pull request link is not asked about at all.
// Never fails closed: no gh, not signed in, no answer in time = "unknown", and Done goes ahead with a note.
// An answer is kept for 60 seconds so a board with several moves does not ask GitHub every time.

export interface GhResult { ok: boolean; out: string }
/** Runs `gh <args>`; null when gh is not installed. */
export type GhRunner = (args: string[]) => Promise<GhResult | null>

export type PrVerdict =
  | { state: 'none' }
  /** Merged, or its checks are green. */
  | { state: 'ok' }
  /** Not ready: `reason` is a plain sentence, for example "PR #12 checks failing: test (ubuntu)". */
  | { state: 'refuse'; reason: string }
  /** Could not be asked: `note` says why, and is put on the card. */
  | { state: 'unknown'; note: string }

export const GH_TIMEOUT_MS = 8_000
const TIMED_OUT = { timedOut: true } as const

export interface PrCheckOpts { gh?: GhRunner; /** Resolves after `ms`; a test passes one that is already done. */ after?: (ms: number) => Promise<void>; now?: () => number; cache?: Map<string, { at: number; v: PrVerdict }>; /** Pull requests this computer itself just saw merged: not asked about. Every other one on the card still is. */ merged?: readonly string[] }

export const CHECK_CACHE_MS = 60_000
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)(?:[/?#].*)?$/i
const sharedCache = new Map<string, { at: number; v: PrVerdict }>()

/** The pull request links among a card's links. */
export const prLinks = (links: readonly { url: string }[] | undefined): string[] => (links ?? []).map(l => l.url).filter(u => PR_URL.test(u))

/** The real gh: no shell, no prompts, 8 seconds at most. */
export const realGh: GhRunner = async args => {
  // Under `bun test` gh is never run: a test that wants an answer passes its own runner.
  if (process.env.NODE_ENV === 'test') return null
  try {
    const p = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })
    const timer = setTimeout(() => p.kill(), GH_TIMEOUT_MS)
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited])
    clearTimeout(timer)
    return { ok: code === 0, out }
  } catch {
    return null
  }
}

/** What became of a pull request (`mergedAt` in ms) and the last commit it had (`head`), or null when GitHub could not be asked. */
export async function prState(url: string, gh: GhRunner = realGh): Promise<{ state: 'open' | 'closed' | 'merged'; mergedAt?: number; head?: string } | null> {
  if (!PR_URL.test(url)) return null
  const r = await gh(['pr', 'view', url, '--json', 'state,mergedAt,headRefOid']).catch(() => null)
  if (!r?.ok) return null
  let j: { state?: unknown; mergedAt?: unknown; headRefOid?: unknown } | null
  try { j = JSON.parse(r.out) } catch { return null }
  const head = typeof j?.headRefOid === 'string' && j.headRefOid ? { head: j.headRefOid } : {}
  if (j?.state === 'OPEN') return { state: 'open', ...head }
  if (j?.state === 'CLOSED') return { state: 'closed', ...head }
  const at = typeof j?.mergedAt === 'string' ? Date.parse(j.mergedAt) : NaN
  return j?.state === 'MERGED' ? { state: 'merged', ...(Number.isFinite(at) ? { mergedAt: at } : {}), ...head } : null
}

interface Rollup { name?: string; context?: string; status?: string; conclusion?: string; state?: string }
const BAD = new Set(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])
const GOOD = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

/** One pull request's verdict from the JSON of `gh pr view --json state,statusCheckRollup`. */
export function readPr(num: string, out: string): PrVerdict {
  let j: { state?: string; statusCheckRollup?: Rollup[] | null }
  try { j = JSON.parse(out) } catch { return { state: 'unknown', note: `PR #${num} checks unknown (gh gave no readable answer)` } }
  if (j.state === 'MERGED') return { state: 'ok' }
  if (j.state === 'CLOSED') return { state: 'refuse', reason: `PR #${num} is closed without being merged` }
  const checks = j.statusCheckRollup ?? []
  const nameOf = (c: Rollup) => c.name || c.context || 'a check'
  const failed = checks.filter(c => BAD.has((c.conclusion || c.state || '').toUpperCase()))
  if (failed.length) return { state: 'refuse', reason: `PR #${num} checks failing: ${failed.map(nameOf).join(', ')}` }
  const waiting = checks.filter(c => {
    const done = c.status ? c.status.toUpperCase() === 'COMPLETED' : true
    return !done || !GOOD.has((c.conclusion || c.state || '').toUpperCase())
  })
  if (waiting.length) return { state: 'refuse', reason: `PR #${num} checks still running: ${waiting.map(nameOf).join(', ')}` }
  if (!checks.length) return { state: 'unknown', note: `PR #${num} checks unknown (it reports no checks)` }
  return { state: 'ok' }
}

async function one(url: string, o: PrCheckOpts): Promise<PrVerdict> {
  const num = PR_URL.exec(url)![1]!
  const now = (o.now ?? Date.now)()
  const cache = o.cache ?? sharedCache
  const hit = cache.get(url)
  if (hit && now - hit.at < CHECK_CACHE_MS) return hit.v
  const wait = o.after ?? (ms => new Promise<void>(res => { setTimeout(res, ms).unref?.() }))
  const r = await Promise.race([(o.gh ?? realGh)(['pr', 'view', url, '--json', 'state,statusCheckRollup']).catch(() => null), wait(GH_TIMEOUT_MS).then(() => TIMED_OUT)])
  const v: PrVerdict = 'timedOut' in (r ?? {}) ? { state: 'unknown', note: `PR #${num} checks unknown (gh timed out)` }
    : !r ? { state: 'unknown', note: `PR #${num} checks unknown (gh is not installed)` }
    : !(r as GhResult).ok ? { state: 'unknown', note: `PR #${num} checks unknown (gh could not read it: not signed in, or no access)` }
    : readPr(num, (r as GhResult).out)
  cache.set(url, { at: now, v })
  return v
}

/** Every pull request link on the card must be fine: a refusal wins, then an unknown, then ok. No pull request link = none. */
export async function checkCardPrs(links: readonly { url: string }[] | undefined, o: PrCheckOpts = {}): Promise<PrVerdict> {
  const urls = prLinks(links)
  if (!urls.length) return { state: 'none' }
  const all = await Promise.all(urls.map(u => (o.merged?.includes(u) ? { state: 'ok' as const } : one(u, o))))
  const bad = all.filter((v): v is Extract<PrVerdict, { state: 'refuse' }> => v.state === 'refuse')
  if (bad.length) return { state: 'refuse', reason: bad.map(b => b.reason).join('; ') }
  const unk = all.filter((v): v is Extract<PrVerdict, { state: 'unknown' }> => v.state === 'unknown')
  if (unk.length) return { state: 'unknown', note: unk.map(u => u.note).join('; ') }
  return { state: 'ok' }
}
