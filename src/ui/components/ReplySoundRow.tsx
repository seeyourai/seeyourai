// More: one switch for this device, "Play a sound when a bot replies". Off until turned on; the rules
// are reply-alert.ts, the playing is useReplyAlert.ts. The whole row is the tap target (44px or more).

import { Volume2Icon } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { useReplySound } from '../useReplyAlert.ts'

export function ReplySoundRow() {
  const [on, setOn] = useReplySound()
  return (
    <Card className="gap-0 py-0" data-testid="reply-sound" data-on={on}>
      <Item asChild className="min-h-11 cursor-pointer rounded-none px-4 py-2.5">
        <label htmlFor="reply-sound-switch">
          <ItemMedia className="w-6 translate-y-0! self-center! text-dim" aria-hidden><Volume2Icon className="size-4" /></ItemMedia>
          <ItemContent className="min-w-0 gap-0.5">
            <ItemTitle className="text-sm font-normal">Play a sound when an agent replies</ItemTitle>
            <ItemDescription className="line-clamp-none text-sm">
              A short, quiet sound when a reply arrives while this page is in the background or on another chat. Only on this device. Never during a call.
            </ItemDescription>
          </ItemContent>
          <Switch id="reply-sound-switch" checked={on} onCheckedChange={setOn} aria-label="Play a sound when an agent replies" />
        </label>
      </Item>
    </Card>
  )
}
