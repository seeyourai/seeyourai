// A small floating bubble on every dashboard page but Talk while a call is live: the agent's picture, how
// long the call has gone, tap to go back to it, and a hang-up button. It reads the one call
// (CallSession.tsx); it starts and ends nothing of its own. It sits under the phone's header, at the right,
// clear of the bottom bar and the chat composer; on a desktop, bottom right above the composer.

import { PhoneOffIcon } from 'lucide-react'
import { callClockWords } from '../../../packages/talk-sdk/src/browser/call-clock.ts'
import { useCallElapsed } from '../../../packages/talk-sdk/src/react/hooks.ts'
import { useOptionalCallSession } from '../CallSession.tsx'
import { bubbleHref, bubbleTime, bubbleVisible } from '../call-bubble.ts'
import { navigate } from '../hooks.ts'
import { BotPicture } from './BotPicture.tsx'
import { Button } from './ui/button.tsx'

/** What is drawn: given its numbers, no call state of its own. */
export function CallBubbleView({ bot, ms, onOpen, onHangUp }: { bot: string; ms: number | null; onOpen: () => void; onHangUp: () => void }) {
  return (
    <div
      role="group" aria-label={`Call with ${bot}`} data-call-bubble
      className="fixed right-3 top-[calc(var(--safe-top)+56px)] desk:top-auto desk:bottom-24 desk:right-4 z-40 flex items-center gap-1 rounded-full border border-line bg-raised p-1 pr-1 shadow-lg"
    >
      <Button
        variant="ghost" className="h-9 gap-2 rounded-full px-1.5 pr-2.5"
        aria-label={`Back to the call with ${bot}, ${callClockWords(ms ?? 0)} so far`} onClick={onOpen}
      >
        <BotPicture bot={bot} size="sm" status="online" />
        <span className="font-mono text-sm tabular-nums">{bubbleTime(ms)}</span>
      </Button>
      <Button variant="destructive" size="icon" className="size-9 rounded-full" aria-label="Hang up" title="Hang up" onClick={onHangUp}>
        <PhoneOffIcon className="size-4" />
      </Button>
    </div>
  )
}

/** In the layout: nothing unless a call is live somewhere other than the Talk page. */
export function CallBubble({ talkPage, embed }: { talkPage: boolean; embed: boolean }) {
  const session = useOptionalCallSession()
  const live = session?.state.live
  const ms = useCallElapsed(live?.on ? live.startedAt : null)
  if (!session || !live) return null
  const { sdk, bot } = session
  if (!bubbleVisible({ liveOn: live.on, talkPage, embed, bot }) || !bot) return null
  const hangUp = () => { void sdk.live.stop().catch(() => { /* already ending */ }) }
  return <CallBubbleView bot={bot} ms={ms} onOpen={() => navigate(bubbleHref(bot))} onHangUp={hangUp} />
}
