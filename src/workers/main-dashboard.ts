// Where a worker's owner manages it: its page on the main computer's dashboard. For this computer's own sign-in page, which
// anyone who can reach it may see, and for `seeyourai worker status`.
//
// The address is made from the stored one only (worker/primary.json, written at the join), never from a request. The stored
// one is the main computer's worker port, which serves no pages, so the dashboard's own port takes its place. Its name is
// used instead of the IP when Tailscale here says which name that very address has, and that it is still the machine this
// worker joined: a sign-in and a passkey belong to a name.

import { isIP } from 'node:net'
import { peerDashboardUrl, tailnetNameAt } from '../access/index.ts'
import { loadPrimary } from './worker-primary.ts'
import { WORKER_NAME_RE } from './worker-tokens.ts'

/** The one switch for telling the main computer's address to someone who has not signed in. False: the words stay, without the link. */
export const TELL_MAIN_ADDRESS = true

export const WORKER_WORDS = 'This computer is a worker. Everything is managed on your main dashboard.'

const NAMED_MS = 10 * 60_000
const UNNAMED_MS = 60_000
const PROBE_MS = 1500
/** The page is not held for a slow Tailscale: it gets the IP, and the name the next time. */
const PAGE_WAIT_MS = 2000

export interface MainDashboardDeps {
  home: string
  /** The port the main computer's dashboard answers on over http, and over https. */
  port: number
  tlsPort: number
  /** Which machine holds an address, and its full name, as Tailscale here says. */
  nameAt?: (ip: string) => Promise<{ nodeId: string; dns: string } | null>
  /** Does a dashboard answer at this https address, with a certificate a browser takes? */
  answers?: (origin: string) => Promise<boolean>
  now?: () => number
  waitMs?: number
}

/** The main dashboard's address at the stored host, over plain http (it sends a browser on to https where it asks for that). Null for an address that is not one. */
export function mainDashboardAt(stored: string, port: number): string | null {
  const u = URL.parse(stored)
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null
  if (!isIP(u.hostname.replace(/^\[|\]$/g, ''))) return null
  return `http://${u.hostname}:${port}`
}

/** The page of this worker there; the start page when its name is not known. */
const pageOf = (base: string, name: string): string => (WORKER_NAME_RE.test(name) ? `${base}/machines/${encodeURIComponent(name)}` : `${base}/`)

async function answersThere(origin: string): Promise<boolean> {
  try {
    const r = await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(PROBE_MS), redirect: 'error' })
    return r.ok && ((await r.json()) as { service?: unknown } | null)?.service === 'seeyourai'
  } catch { return false }
}

/**
 * `at()`: this worker's page on its main dashboard, or null when this computer is not a worker. One per server: the name is
 * asked for once in a while, however often the page is opened.
 */
export function createMainDashboard(d: MainDashboardDeps): { at(): Promise<string | null> } {
  const now = d.now ?? Date.now
  let named: { for: string; until: number; base: Promise<string | null> } | null = null

  const byName = async (ip: string, nodeId: string): Promise<string | null> => {
    const who = await (d.nameAt ?? tailnetNameAt)(ip).catch(() => null)
    if (!who || who.nodeId !== nodeId || !peerDashboardUrl(`https://${who.dns}`)) return null
    const https = `https://${who.dns}:${d.tlsPort}`
    return await (d.answers ?? answersThere)(https).catch(() => false) ? https : `http://${who.dns}:${d.port}`
  }

  return {
    async at() {
      const p = await loadPrimary(d.home)
      const base = p && mainDashboardAt(p.url, d.port)
      if (!p || !base) return null
      const key = `${p.url} ${p.primaryNodeId}`
      if (!named || named.for !== key || now() >= named.until) {
        const mine = { for: key, until: now() + UNNAMED_MS, base: byName(new URL(base).hostname.replace(/^\[|\]$/g, ''), p.primaryNodeId) }
        named = mine
        void mine.base.then(b => { if (b) mine.until = now() + NAMED_MS })
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const slow = new Promise<null>(r => { timer = setTimeout(() => r(null), d.waitMs ?? PAGE_WAIT_MS) })
      const name = await Promise.race([named.base, slow]).finally(() => clearTimeout(timer))
      return pageOf(name ?? base, p.name)
    },
  }
}
