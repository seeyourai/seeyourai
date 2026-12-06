// The quiet app notice (ui/app-notice.ts decides): one slim row on Home, one line on More. No modal,
// nothing animated. Home's row is dismissed with ×, remembered in this browser for that version, so
// a newer build brings it back. In the Android app an update is installed by the app itself (its own
// "Update available" prompt); the row says so and has no button.

import { useEffect, useState } from 'react'
import { ANDROID_LATEST_URL, androidLink, type AndroidLink } from '../android-app.ts'
import { appNotice, isAndroidUa, noticeKey, readAppFacts, readUpdateInfo, type AppFacts, type AppNotice as Notice, type AppUpdateInfo } from '../app-notice.ts'

const DISMISS_KEY = 'sya:app-notice-dismissed'
const read = (): string | null => { try { return localStorage.getItem(DISMISS_KEY) } catch { return null } }
const write = (v: string) => { try { localStorage.setItem(DISMISS_KEY, v) } catch { /* not remembered */ } }

/** The pieces of the notice: the dashboard's build, and the app's own word on an update. */
export function useAppNotice() {
  const [latest, setLatest] = useState<AndroidLink | null>(null)
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(read)
  const [app] = useState<AppFacts>(() => readAppFacts(typeof window === 'undefined' ? {} : window))
  useEffect(() => {
    let live = true
    fetch(ANDROID_LATEST_URL, { credentials: 'same-origin', cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (live) setLatest(androidLink(j)) }, () => {})
    const b = (window as unknown as { seeyourai?: { call(n: string, a?: unknown): Promise<unknown>; on(e: string, h: (d: unknown) => void): () => void } }).seeyourai
    let off = () => {}
    if (app.canCheck && b) {
      off = b.on('app.update', d => { const u = readUpdateInfo(d); if (live && u) setUpdate(u) })
      b.call('app.checkUpdate', {}).then(d => { const u = readUpdateInfo(d); if (live && u) setUpdate(u) }, () => {})
    }
    return () => { live = false; off() }
  }, [app.canCheck])
  const n = appNotice({ app, update, latest, androidUa: isAndroidUa(typeof navigator === 'undefined' ? '' : navigator.userAgent), dismissed })
  return { ...n, dismiss: (x: Notice) => { write(noticeKey(x)); setDismissed(noticeKey(x)) } }
}

/** Home: one slim row, with a × that hides it until a newer version. */
export function HomeAppNotice() {
  const { home, dismiss } = useAppNotice()
  if (!home) return null
  const get = home.kind === 'get'
  return (
    <div className="flex items-center gap-2 min-h-11 mt-3 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-[13px]" data-testid="app-notice" data-kind={home.kind}>
      <span aria-hidden>📱</span>
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">
        {get
          ? <a className="text-fg" href={home.link.href} download={home.link.download}>Get the Android app</a>
          : <b className="font-semibold text-fg">App update available</b>}
        <span> · {home.kind === 'get' ? home.link.versionName : home.versionName}</span>
        {!get && <span className="block text-[11.5px] text-faint">The app will offer to install it.</span>}
      </span>
      <button type="button" className="flex-none w-11 min-h-11 border-0 bg-[transparent] cursor-pointer text-dim text-[16px]" aria-label="Hide this" title="Hide this" onClick={() => dismiss(home)}>×</button>
    </div>
  )
}

/** More: the link (a browser), the update (the app), or a quiet "up to date". Always there when it has something to say. */
export function MoreAppNotice() {
  const { more } = useAppNotice()
  if (!more) return null
  if (more.kind === 'uptodate') return <p className="mt-3 px-0.5 text-[12px] text-faint" data-testid="app-notice" data-kind="uptodate">Android app {more.versionName} · up to date</p>
  return (
    <div className="card more-list mt-3" data-testid="app-notice" data-kind={more.kind}>
      {more.kind === 'get'
        ? (
          <a className="more-row" href={more.link.href} download={more.link.download} data-testid="android-app">
            <span className="more-ic" aria-hidden>📱</span>
            <span className="t">
              <span className="n">{more.link.label}</span>
              <span className="s">Version {more.link.versionName}: install it once, then it updates itself from here</span>
            </span>
            <span className="more-go" aria-hidden>↓</span>
          </a>
        )
        : (
          <div className="more-row" data-testid="android-app">
            <span className="more-ic" aria-hidden>📱</span>
            <span className="t">
              <span className="n">App update available · {more.versionName}</span>
              <span className="s">The app will offer to install it</span>
            </span>
          </div>
        )}
    </div>
  )
}
