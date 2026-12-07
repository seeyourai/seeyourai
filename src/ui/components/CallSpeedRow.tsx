// Appearance: one switch for this device, "Show call speed". Off until turned on (call-speed-setting.ts).
// Timings are kept either way; this only shows the figure under spoken answers.

import { useSyncExternalStore } from 'react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { deviceKV } from '../chat-seen.ts'
import { CALL_SPEED_EVENT, readCallSpeedSetting, writeCallSpeedSetting } from '../call-speed-setting.ts'

/** This device's choice, live. */
export function useShowCallSpeed(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    cb => { window.addEventListener(CALL_SPEED_EVENT, cb); window.addEventListener('storage', cb); return () => { window.removeEventListener(CALL_SPEED_EVENT, cb); window.removeEventListener('storage', cb) } },
    () => readCallSpeedSetting(deviceKV),
    () => false,
  )
  return [on, (v: boolean) => { writeCallSpeedSetting(deviceKV, v); window.dispatchEvent(new Event(CALL_SPEED_EVENT)) }]
}

export function CallSpeedRow() {
  const [on, setOn] = useShowCallSpeed()
  return (
    <Card className="gap-0 py-0" data-testid="call-speed-setting" data-on={on}>
      <Item asChild className="min-h-11 cursor-pointer rounded-none px-4 py-2.5">
        <label htmlFor="call-speed-switch">
          <ItemMedia className="w-6 translate-y-0! self-center! text-lg" aria-hidden>⏱️</ItemMedia>
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle className="text-sm font-normal">Show call speed</ItemTitle>
            <ItemDescription className="line-clamp-none text-[12.5px]">
              A small figure under each spoken answer in a Live call, with a tap for where the time went. Only on this device. The times are kept either way.
            </ItemDescription>
          </ItemContent>
          <Switch id="call-speed-switch" checked={on} onCheckedChange={setOn} aria-label="Show call speed" />
        </label>
      </Item>
    </Card>
  )
}
