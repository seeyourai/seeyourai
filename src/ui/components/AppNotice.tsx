// The quiet app notice (ui/app-notice.ts decides): one slim row on Home, one line on Notifications. No modal,
// nothing animated. Home's row is dismissed with ×, remembered in this browser for that version, so
// a newer build brings it back. In the Android app an update is installed by the app itself: with an
// app that has `app.install` (update >= 2) the row has an Update button, else it says the app will offer it.

import { SmartphoneIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { ANDROID_LATEST_URL, androidLink, type AndroidLink } from '../android-app.ts'
import { appNotice, appRow, installOutcome, installView, isAndroidUa, noticeKey, readAppFacts, readInstallEvent, readUpdateInfo, type InstallPhase, type AppFacts, type AppNotice as Notice, type AppUpdateInfo } from '../app-notice.ts'

const DISMISS_KEY = 'sya:app-notice-dismissed'
const read = (): string | null => { try { return localStorage.getItem(DISMISS_KEY) } catch { return null } }
const write = (v: string) => { try { localStorage.setItem(DISMISS_KEY, v) } catch { /* not remembered */ } }

/** The pieces of the notice: the dashboard's build, and the app's own word on an update. */
export function useAppNotice() {
  const [latest, setLatest] = useState<AndroidLink | null>(null)
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(read)
  const [app] = useState<AppFacts>(() => readAppFacts(typeof window === 'undefined' ? {} : window))
  const [phase, setPhase] = useState<InstallPhase>('idle')
  const [installMessage, setInstallMessage] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    fetch(ANDROID_LATEST_URL, { credentials: 'same-origin', cache: 'no-store' })
      .then(r => (r.ok ? r.json() : r.text().then(() => null)))
      .then(j => { if (live) setLatest(androidLink(j)) }, () => {})
    const b = (window as unknown as { seeyourai?: { call(n: string, a?: unknown): Promise<unknown>; on(e: string, h: (d: unknown) => void): () => void } }).seeyourai
    let off = () => {}
    let offInstall = () => {}
    if (app.canCheck && b) {
      off = b.on('app.update', d => { const u = readUpdateInfo(d); if (live && u) setUpdate(u) })
      offInstall = b.on('app.install', d => {
        const ev = readInstallEvent(d)
        if (live && ev) { setPhase(ev.phase); setInstallMessage(ev.message) }
      })
      b.call('app.checkUpdate', {}).then(d => { const u = readUpdateInfo(d); if (live && u) setUpdate(u) }, () => {})
    }
    return () => { live = false; off(); offInstall() }
  }, [app.canCheck])
  const install = () => {
    const b = (window as unknown as { seeyourai?: { call(n: string, a?: unknown): Promise<unknown> } }).seeyourai
    if (!b) return
    setPhase('starting')
    setInstallMessage(null)
    const done = (reply: unknown, error?: unknown) => {
      const o = installOutcome(reply, error)
      setPhase(prev => (o.phase === 'started' && prev !== 'starting' ? prev : o.phase))
      if (o.hide) {
        setUpdate({ available: false })
        b.call('app.checkUpdate', {}).then(d => { const u = readUpdateInfo(d); if (u) setUpdate(u) }, () => {})
      }
    }
    b.call('app.install', {}).then(r => done(r), e => done(undefined, e ?? {}))
  }
  const n = appNotice({ app, update, latest, androidUa: isAndroidUa(typeof navigator === 'undefined' ? '' : navigator.userAgent), dismissed })
  return { ...n, app, update, latest, canInstall: app.canInstall, phase, installMessage, install, dismiss: (x: Notice) => { write(noticeKey(x)); setDismissed(noticeKey(x)) } }
}

/** Home: one slim row, with a × that hides it until a newer version. */
export function HomeAppNotice() {
  const { home, dismiss, canInstall, phase, installMessage, install } = useAppNotice()
  if (!home) return null
  const get = home.kind === 'get'
  const v = installView(canInstall, phase, home.kind === 'get' ? '' : home.versionName, installMessage)
  return (
    <div className="flex items-center gap-2 min-h-11 mt-3 py-1.5 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-sm" data-testid="app-notice" data-kind={home.kind}>
      <SmartphoneIcon aria-hidden className="size-4 flex-none text-dim" />
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">
        {get
          ? (<><a className="text-fg" href={home.link.href} download={home.link.download}>Get the Android app</a><span> · {home.link.versionName}</span></>)
          : (<><b className="font-semibold text-fg">App update available</b><span className="block text-xs text-faint" role="status">{v.line}</span></>)}
      </span>
      {!get && v.button && <Button type="button" variant="quiet" className="flex-none" disabled={v.disabled} onClick={install} data-testid="app-install">{v.button}</Button>}
      <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this" onClick={() => dismiss(home)}>×</Button>
    </div>
  )
}

/** More: the link (a browser), the update (the app), or a quiet "up to date". Always there when it has something to say. */
export function MoreAppNotice() {
  const { more, canInstall, phase, installMessage, install } = useAppNotice()
  if (!more) return null
  const v = installView(canInstall, phase, more.kind === 'update' ? more.versionName : '', installMessage)
  if (more.kind === 'uptodate') return <p className="px-0.5 text-xs text-faint" data-testid="app-notice" data-kind="uptodate">Android app {more.versionName} · up to date</p>
  return (
    <Card className="gap-0 py-0" data-testid="app-notice" data-kind={more.kind}>
      {more.kind === 'get'
        ? (
          <Item asChild className="rounded-none px-4 py-2.5">
            <a href={more.link.href} download={more.link.download} data-testid="android-app">
              <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><SmartphoneIcon className="size-4" /></ItemMedia>
              <ItemContent className="min-w-0 gap-0.5">
                <ItemTitle className="text-sm font-normal">{more.link.label}</ItemTitle>
                <ItemDescription className="line-clamp-none text-sm">Version {more.link.versionName}: install it once, then it updates itself from here</ItemDescription>
              </ItemContent>
              <span className="text-lg text-faint" aria-hidden>↓</span>
            </a>
          </Item>
        )
        : (
          <Item className="rounded-none px-4 py-2.5" data-testid="android-app">
            <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><SmartphoneIcon className="size-4" /></ItemMedia>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="text-sm font-normal">App update available</ItemTitle>
              <ItemDescription className="line-clamp-none text-sm" role="status">{v.line.replace(/\.$/, '')}</ItemDescription>
            </ItemContent>
            {v.button && <Button variant="quiet" size="sm" disabled={v.disabled} onClick={install} data-testid="app-install">{v.button}</Button>}
          </Item>
        )}
    </Card>
  )
}

/** Beside the release info (Machines, "This harness"): a lasting Android app row with installed vs latest and the one action. */
export function AndroidAppRow() {
  const { app, update, latest, canInstall, phase, installMessage, install } = useAppNotice()
  const row = appRow({ app, update, latest })
  if (!row) return null
  const v = installView(canInstall, phase, row.latest ?? '', installMessage)
  const installing = row.action === 'install' && phase !== 'idle' && phase !== 'failed'
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 small" data-testid="android-app-row" data-action={row.action}>
      <SmartphoneIcon aria-hidden className="size-4 flex-none text-dim" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        Android app{row.installed ? `: installed ${row.installed}` : ''}{row.latest ? `${row.installed ? ', ' : ': '}latest ${row.latest}` : ''}
        {row.action === 'none' && <span className="muted"> · Up to date</span>}
        {row.action === 'offered' && <span className="muted"> · the app will offer to install it</span>}
        {row.action === 'install' && (phase !== 'idle') && <span className="muted block text-xs" role="status">{v.line}</span>}
      </span>
      {row.action === 'link' && latest && <Button asChild variant="outline" size="sm"><a href={latest.href} download={latest.download} data-testid="android-app-get">{row.label}</a></Button>}
      {row.action === 'install' && <Button variant="outline" size="sm" disabled={installing} onClick={install} data-testid="app-install">{installing ? v.line : row.label}</Button>}
    </div>
  )
}
