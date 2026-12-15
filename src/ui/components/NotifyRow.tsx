// The app's message notifications on Home and More (ui/notify-row.ts decides what shows). The same
// quiet look as the app notice beside it (AppNotice.tsx): one slim row on Home, dismissed with ×
// (remembered in this browser), one line on Notifications that always says where things stand.

import { BatteryMediumIcon, BellIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { useEffect, useState } from 'react'
import { canNotify, enableOutcome, notifyRow, readNotifyStatus, type NotifyPhase, type NotifyStatus, type NotifyView } from '../notify-row.ts'

type Bridge = { call(n: string, a?: unknown): Promise<unknown>; on(e: string, h: (d: unknown) => void): () => void }
const bridge = (): Bridge | undefined => (window as unknown as { seeyourai?: Bridge }).seeyourai

const DISMISS_KEY = 'sya:notify-offer-dismissed'
const readDismissed = (): boolean => { try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false } }

export function useNotifyRow() {
  const [can] = useState(() => (typeof window === 'undefined' ? false : canNotify(window)))
  const [status, setStatus] = useState<NotifyStatus | null>(null)
  const [phase, setPhase] = useState<NotifyPhase>('idle')
  const [dismissed, setDismissed] = useState(readDismissed)
  useEffect(() => {
    const b = bridge()
    if (!can || !b) return
    let live = true
    const take = (d: unknown) => { const s = readNotifyStatus(d); if (live && s) setStatus(s) }
    const off = b.on('notify.status', take)
    b.call('notify.status', {}).then(take, () => {})
    return () => { live = false; off() }
  }, [can])
  const act = (action: 'enable' | 'disable') => {
    const b = bridge()
    if (!b) return
    setPhase('working')
    b.call(action === 'enable' ? 'notify.enable' : 'notify.disable', {}).then(
      d => { setPhase('idle'); const s = readNotifyStatus(d); if (s) setStatus(s) },
      e => setPhase(action === 'enable' ? enableOutcome(e) : 'failed'),
    )
  }
  const battery = () => { bridge()?.call('notify.battery', {}).catch(() => {}) }
  const dismiss = () => { try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* not remembered */ } setDismissed(true) }
  return { ...notifyRow({ can, status, phase, dismissed }), act, battery, dismiss }
}

function ActionButton({ v, act }: { v: NotifyView; act: (a: 'enable' | 'disable') => void }) {
  if (!v.button) return null
  const b = v.button
  return <Button type="button" variant="quiet" className="flex-none" disabled={b.disabled} onClick={() => act(b.action)} data-testid="notify-action">{b.label}</Button>
}

/** Home: the offer (or a pause that needs the person), one slim row. */
export function HomeNotifyRow() {
  const { home, act, dismiss } = useNotifyRow()
  if (!home) return null
  return (
    <Card size="sm" className="mt-3 min-h-11 flex-row items-center gap-2 py-1.5 pr-0.5 pl-3 text-sm" data-testid="notify-row" data-kind={home.kind}>
      <BellIcon aria-hidden className="size-4 flex-none text-dim" />
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">
        <b className="font-semibold text-fg">{home.title}</b>
        <span className="block text-xs text-faint" role="status">{home.line}</span>
      </span>
      <ActionButton v={home} act={act} />
      {home.kind !== 'paused'
        ? <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this" onClick={dismiss}>×</Button>
        : <span className="w-2.5 flex-none" />}
    </Card>
  )
}

/** More: always says where notifications stand (in the app). */
export function MoreNotifyRow() {
  const { more, act, battery } = useNotifyRow()
  if (!more) return null
  return (
    <Card className="gap-0 py-0" data-testid="notify-row" data-kind={more.kind}>
      <Item className="rounded-none px-4 py-2.5">
        <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><BellIcon className="size-4" /></ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="text-sm font-normal">{more.title}</ItemTitle>
          <ItemDescription className="line-clamp-none text-sm" role="status">{more.line}</ItemDescription>
        </ItemContent>
        <ActionButton v={more} act={act} />
      </Item>
      {more.battery && (
        <>
          <ItemSeparator className="my-0" />
          <Item className="rounded-none px-4 py-2.5" data-testid="notify-battery">
            <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><BatteryMediumIcon className="size-4" /></ItemMedia>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="text-sm font-normal">Deliver them right away</ItemTitle>
              <ItemDescription className="line-clamp-none text-sm">{more.battery} Let the app run unrestricted to stop that.</ItemDescription>
            </ItemContent>
            <Button type="button" variant="quiet" className="flex-none" onClick={battery}>Allow</Button>
          </Item>
        </>
      )}
    </Card>
  )
}
