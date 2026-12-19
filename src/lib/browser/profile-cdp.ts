// What the daemon itself asks an agent's browser over CDP, on the browser's own socket (never the agent's gate):
// read and put back cookies, open the sign-in page, and sign a site out. Uses the injectable CdpConnector, so the
// tests drive it with a fake browser. Nothing here logs an address, a cookie, or a page's contents.

import { defaultCdpConnector, type CdpConnector, type CdpTransport, type TargetInfo } from './cdp-screencast.ts'
import { cookieOnSite, cookieParam, originsForSite, type BrowserCookie } from './signed-in.ts'

export const PROFILE_CALL_TIMEOUT_MS = 10_000

export type CdpCall = (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<Record<string, unknown>>

/** One request/answer channel over a transport. An error answer rejects with the browser's message. */
export function cdpCaller(t: CdpTransport, timeoutMs = PROFILE_CALL_TIMEOUT_MS): CdpCall {
  let next = 1
  const waiting = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  t.onMessage(raw => {
    let msg: { id?: unknown; result?: unknown; error?: { message?: unknown } }
    try { msg = JSON.parse(raw) } catch { return }
    if (typeof msg.id !== 'number') return
    const w = waiting.get(msg.id)
    if (!w) return
    waiting.delete(msg.id)
    clearTimeout(w.timer)
    if (msg.error) w.reject(new Error(typeof msg.error.message === 'string' ? msg.error.message : 'the browser refused'))
    else w.resolve((msg.result ?? {}) as Record<string, unknown>)
  })
  t.onClose(() => {
    for (const [id, w] of waiting) { clearTimeout(w.timer); w.reject(new Error('the browser closed')); waiting.delete(id) }
  })
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = next++
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`the browser did not answer ${method}`)) }, timeoutMs)
    ;(timer as { unref?: () => void }).unref?.()
    waiting.set(id, { resolve, reject, timer })
    try { t.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) } catch (err) {
      waiting.delete(id)
      clearTimeout(timer)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

export async function withCdp<T>(connect: CdpConnector, wsEndpoint: string, fn: (call: CdpCall) => Promise<T>, timeoutMs?: number): Promise<T> {
  const t = await connect(wsEndpoint)
  try { return await fn(cdpCaller(t, timeoutMs)) } finally { t.close() }
}

export async function readCookies(call: CdpCall): Promise<BrowserCookie[]> {
  const r = await call('Storage.getCookies')
  return Array.isArray(r.cookies) ? (r.cookies as BrowserCookie[]) : []
}

/** A page session to run page-level commands on (Network.deleteCookies has no browser-level form). */
async function pageSession(call: CdpCall): Promise<{ sessionId: string; targetId: string; made: boolean }> {
  const { targetInfos } = await call('Target.getTargets') as { targetInfos?: TargetInfo[] }
  const page = targetInfos?.find(t => t.type === 'page')
  let targetId = page?.targetId
  let made = false
  if (!targetId) {
    targetId = String((await call('Target.createTarget', { url: 'about:blank' })).targetId ?? '')
    made = true
  }
  const sessionId = String((await call('Target.attachToTarget', { targetId, flatten: true })).sessionId ?? '')
  if (!sessionId) throw new Error('could not reach a page in the browser')
  return { sessionId, targetId, made }
}

/** Open `url` in the browser's page (made if there is none). Used once, in a browser only the owner is on. */
export async function openPage(call: CdpCall, url: string): Promise<void> {
  const { sessionId } = await pageSession(call)
  await call('Page.navigate', { url }, sessionId)
}

/**
 * Sign a site out: delete every cookie on it, clear site storage for the addresses it is known by, then read the
 * cookies again. `left` is what is still there after (0 when it worked); the caller says so to the owner.
 */
export async function signOutSite(call: CdpCall, site: string, opened: readonly string[] = []): Promise<{ removed: number; left: number; origins: number }> {
  const before = await readCookies(call)
  const mine = before.filter(c => cookieOnSite(c.domain, site))
  const { sessionId } = await pageSession(call)
  for (const c of mine) {
    await call('Network.deleteCookies', {
      name: c.name, domain: c.domain, path: c.path,
      ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}),
    }, sessionId)
  }
  const origins = originsForSite(site, before.map(c => c.domain), opened)
  let refused = 0
  for (const origin of origins) {
    // On the page's session: the browser's own session refuses this with "Internal error".
    await call('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }, sessionId).catch(() => { refused++ })
  }
  if (refused) throw new Error(`The cookies of ${site} are removed, but its page data could not be cleared. Try again, or use Forget everything.`)
  const after = await readCookies(call)
  return { removed: mine.length, left: after.filter(c => cookieOnSite(c.domain, site)).length, origins: origins.length }
}

/** Every address the open pages and their frames are at or came through. Used at Done, for the origins only. */
export async function openedUrls(call: CdpCall): Promise<string[]> {
  const { targetInfos } = await call('Target.getTargets') as { targetInfos?: TargetInfo[] }
  const urls: string[] = []
  for (const t of targetInfos ?? []) {
    if (t.type !== 'page') continue
    urls.push(t.url)
    try {
      const sessionId = String((await call('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId ?? '')
      const h = await call('Page.getNavigationHistory', {}, sessionId) as { entries?: { url?: unknown }[] }
      for (const e of h.entries ?? []) if (typeof e.url === 'string') urls.push(e.url)
      const walk = (n: { frame?: { url?: unknown }; childFrames?: unknown[] } | undefined) => {
        if (typeof n?.frame?.url === 'string') urls.push(n.frame.url)
        for (const c of n?.childFrames ?? []) walk(c as typeof n)
      }
      walk((await call('Page.getFrameTree', {}, sessionId) as { frameTree?: Parameters<typeof walk>[0] }).frameTree)
    } catch { /* a page that closed meanwhile */ }
  }
  return urls
}

/** What the manager needs from a running browser. Each opens its own connection and closes it. */
export interface ProfileOps {
  readCookies(wsEndpoint: string): Promise<BrowserCookie[]>
  putCookies(wsEndpoint: string, cookies: readonly BrowserCookie[]): Promise<void>
  openPage(wsEndpoint: string, url: string): Promise<void>
  /** Addresses opened so far (their origins are kept, nothing else). */
  openedUrls(wsEndpoint: string): Promise<string[]>
  signOut(wsEndpoint: string, site: string, opened?: readonly string[]): Promise<{ removed: number; left: number; origins: number }>
}

export function cdpProfileOps(connect: CdpConnector = defaultCdpConnector): ProfileOps {
  return {
    readCookies: ws => withCdp(connect, ws, readCookies),
    putCookies: (ws, cookies) => withCdp(connect, ws, async call => {
      if (cookies.length) await call('Storage.setCookies', { cookies: cookies.map(cookieParam) })
    }),
    openPage: (ws, url) => withCdp(connect, ws, call => openPage(call, url)),
    openedUrls: ws => withCdp(connect, ws, openedUrls),
    signOut: (ws, site, opened) => withCdp(connect, ws, call => signOutSite(call, site, opened)),
  }
}
