// The page side of Web Push (push-setting.ts has the rules): this browser's subscription, offered on
// Home, subscribed by itself once the browser allows it, and turned on and off from Notifications. The
// subscription itself is the per-device setting: it lives in this browser's push manager, so the
// switch reads it, never a copy; only "the person turned it off here" is kept beside it. The page
// also answers the service worker's "is a call running?" question (sw.js), so no notification
// comes during one.

import { useCallback, useEffect, useState } from 'react'
import { withWindowKey } from './window-key-store.ts'
import { autoSubscribeDue, INSTALLED_DISPLAY_MODES, isInstalled, keyBytes, PUSH_OFF_KEY, PUSH_OFFER_DISMISSED_KEY, pushOffer, pushSupport, type PushFacts, type PushSupport } from './push-setting.ts'

const env = () => ({
  isSecureContext: window.isSecureContext,
  hasServiceWorker: 'serviceWorker' in navigator,
  hasPushManager: 'PushManager' in window,
  hasNotification: 'Notification' in window,
  permission: ('Notification' in window ? Notification.permission : 'default') as 'default' | 'granted' | 'denied',
})

const flag = {
  get: (k: string): boolean => { try { return localStorage.getItem(k) === '1' } catch { return false } },
  set: (k: string, on: boolean) => { try { if (on) localStorage.setItem(k, '1'); else localStorage.removeItem(k) } catch { /* not remembered */ } },
}
const inApp = () => !!(window as unknown as { seeyourai?: unknown }).seeyourai
const installed = () => isInstalled(q => !!window.matchMedia?.(q).matches, (navigator as unknown as { standalone?: unknown }).standalone)
/** Every switch and offer on the page hears when this device's push changes. */
const CHANGED = 'sya:push-changed'

const postJson = (path: string, body: unknown) =>
  fetch(path, withWindowKey({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.ready)
}
async function current(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** Subscribe this browser and tell the dashboard (permission must already be granted). */
async function subscribeHere(): Promise<void> {
  const reg = await registration()
  const k = (await (await fetch('/api/push/key')).json()) as { publicKey?: string }
  if (!k.publicKey) throw new Error('no key')
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.publicKey) as BufferSource }))
  const r = await postJson('/api/push/subscribe', { subscription: sub.toJSON() })
  if (!r.ok) { await sub.unsubscribe().catch(() => {}); throw new Error(`the dashboard said ${r.status}`) }
}

async function unsubscribeHere(): Promise<void> {
  const sub = await (await registration()).pushManager.getSubscription()
  if (!sub) return
  await postJson('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe().catch(() => {})
}

async function facts(): Promise<PushFacts> {
  const e = env()
  const support = pushSupport(e)
  const subscribed = support.ok || support.why === 'blocked' ? !!(await current().catch(() => null)) : false
  return { support, permission: e.permission, subscribed, optedOut: flag.get(PUSH_OFF_KEY), inApp: inApp(), installed: installed() }
}

export interface PushSwitch {
  support: PushSupport
  on: boolean
  busy: boolean
  /** Set when turning on or off did not work: one plain line. */
  error: string | null
  /** Home's offer is due (push-setting.ts pushOffer). */
  offer: boolean
  /** The page is inside the Android app: web push is not its way (it has its own). */
  inApp: boolean
  set(on: boolean): void
  dismissOffer(): void
}

export function usePushSwitch(): PushSwitch {
  const [support, setSupport] = useState<PushSupport>(() => (typeof window === 'undefined' ? { ok: true } : pushSupport(env())))
  const [on, setOn] = useState(false)
  const [offer, setOffer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const f = await facts()
    setSupport(f.support)
    setOn(f.subscribed && f.permission === 'granted')
    setOffer(pushOffer({ ...f, dismissed: flag.get(PUSH_OFFER_DISMISSED_KEY) }))
  }, [])

  useEffect(() => {
    let live = true
    const run = () => { if (live) void refresh().catch(() => {}) }
    run()
    window.addEventListener(CHANGED, run)
    // Installed or opened in a tab while the page is open: the offer follows.
    const modes = INSTALLED_DISPLAY_MODES.map(m => window.matchMedia?.(`(display-mode: ${m})`)).filter((m): m is MediaQueryList => !!m)
    for (const m of modes) m.addEventListener?.('change', run)
    return () => { live = false; window.removeEventListener(CHANGED, run); for (const m of modes) m.removeEventListener?.('change', run) }
  }, [refresh])

  const set = useCallback((want: boolean) => {
    setBusy(true)
    setError(null)
    void (async () => {
      try {
        if (want) {
          // The browser's question comes only from here: the person's tap (the Home offer, or the switch on Notifications).
          if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
            setError('Notifications were not allowed, so none will come.')
            return
          }
          flag.set(PUSH_OFF_KEY, false)
          await subscribeHere()
        } else {
          flag.set(PUSH_OFF_KEY, true)
          await unsubscribeHere()
        }
      } catch (e) {
        setError(`Could not ${want ? 'turn this on' : 'turn this off'}: ${e instanceof Error ? e.message : 'something went wrong'}.`)
      } finally {
        setBusy(false)
        window.dispatchEvent(new Event(CHANGED))
      }
    })()
  }, [])

  const dismissOffer = useCallback(() => {
    flag.set(PUSH_OFFER_DISMISSED_KEY, true)
    setOffer(false)
    setError(null)
  }, [])

  return { support, on, busy, error, offer, inApp: typeof window !== 'undefined' && inApp(), set, dismissOffer }
}

/** Mount once: subscribes this device by itself when the browser already allows notifications and
 *  nobody turned them off here (push-setting.ts autoSubscribeDue). Never asks for permission. */
export function useAutoPush(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return
    let live = true
    void (async () => {
      const f = await facts()
      if (!live || !autoSubscribeDue(f)) return
      await subscribeHere()
      window.dispatchEvent(new Event(CHANGED))
    })().catch(() => { /* tried again on the next page load */ })
    return () => { live = false }
  }, [])
}

/** Mount once: answers the worker's question about this page. Renders nothing. */
export function useAnswerWorker(inCall: () => boolean): void {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: unknown } | null)?.type === 'sya-state?') e.ports[0]?.postMessage({ inCall: inCall() })
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])
}
