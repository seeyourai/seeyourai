// Web Push on this device (rules: push-setting.ts; the work: usePush.ts).
//   Notifications page: one switch, "Notify me when a bot writes", always there (not in the Android app, which has
//     its own); the way to turn it off. In a plain browser tab it is the only way in: nothing there
//     asks by itself.
//   Home: the offer, "Turn on notifications" with ×, only in the installed app (desktop or phone) and
//     only until it is answered. Once the browser allows notifications this device is subscribed by
//     itself (useAutoPush), so it is on by default from then on.
// On a plain http address the switch says push needs the https one instead of failing quietly.

import { BellIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { usePushSwitch } from '../usePush.ts'

export const PUSH_TITLE = 'Notify me when an agent writes'
const PUSH_LINE = 'Every message an agent writes to you, even when this page is closed. Not schedules or mail between agents, and not while you are reading that chat or in a call. Only on this device.'

export function PushRow() {
  const { support, on, busy, error, set, inApp } = usePushSwitch()
  // The Android app has its own notifications (NotifyRow.tsx); its web view has no web push.
  if (inApp) return null
  const blocked = !support.ok && support.why !== 'blocked'
  return (
    <Card className="gap-0 py-0" data-testid="push-row" data-on={on} data-support={support.ok ? 'ok' : support.why}>
      <Item asChild className="min-h-11 cursor-pointer rounded-none px-4 py-2.5">
        <label htmlFor="push-switch">
          <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><BellIcon className="size-4" /></ItemMedia>
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle className="text-sm font-normal">{PUSH_TITLE}</ItemTitle>
            <ItemDescription className="line-clamp-none text-sm" data-testid="push-hint">
              {support.ok ? PUSH_LINE : support.hint}
            </ItemDescription>
            {error && <ItemDescription className="line-clamp-none text-sm text-err" role="alert">{error}</ItemDescription>}
          </ItemContent>
          <Switch id="push-switch" checked={on} disabled={blocked || busy} onCheckedChange={set} aria-label={PUSH_TITLE} />
        </label>
      </Item>
    </Card>
  )
}

/** Home: the offer, one slim row like the Android app's (NotifyRow.tsx). Only in the installed app. */
export function HomePushOffer() {
  const { offer, busy, error, set, dismissOffer } = usePushSwitch()
  if (!offer && !error) return null
  return (
    <Card size="sm" className="mt-3 min-h-11 flex-row items-center gap-2 py-1.5 pr-0.5 pl-3 text-sm" data-testid="push-offer">
      <BellIcon aria-hidden className="size-4 flex-none text-dim" />
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">
        <b className="font-semibold text-fg">Get notified when an agent writes to you</b>
        <span className="block text-xs text-faint" role="status">{error ?? 'Every message to you, even with this app closed. Turn it off any time in Notifications.'}</span>
      </span>
      {offer && <Button type="button" variant="quiet" className="flex-none" disabled={busy} onClick={() => set(true)} data-testid="push-offer-on">Turn on notifications</Button>}
      <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this" onClick={dismissOffer}>×</Button>
    </Card>
  )
}
