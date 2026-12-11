// The avatar everywhere outside a live call: a still picture, never a canvas. The 3D renderer
// (three.js, /buddy.js) draws every animation frame and kept a phone's CPU busy for the whole time
// a chat was open, so it now runs only while a live call is on (`ChatAvatar` below). The still is
// the bot's own model as drawn once by own-still.ts (kept by the daemon, listed with the bot), else
// a frame of Eye-bot's sheet in the bot's colour; a plain circle of the bot's colour until it loads.

import { useSyncExternalStore, type ReactNode } from 'react'
import { avatarColors } from './avatar-color.ts'
import { BotAvatar, type AvatarShown } from './BotAvatar.tsx'
import { botPictureOf, picturesVersion, subscribePictures } from '../bot-identity.ts'
import { ownStillUrl, STILL_FRAMES, STILLS_URL, stillFor } from '../bot-picture.ts'
import type { TalkEvents } from '../../../packages/buddy-sdk/src/talk.ts'

/** Which kind of avatar a page draws: the 3D one only while a live call is on. */
export const avatarMode = (live: boolean): 'live' | 'still' => (live ? 'live' : 'still')

/** The still picture of `bot`: an `<img>` of its own model's still when it has one, else Eye-bot's frame. */
export function StillAvatar({ bot, className = '' }: { bot: string; className?: string }) {
  useSyncExternalStore(subscribePictures, picturesVersion, picturesVersion)
  const known = botPictureOf(bot)
  const c = avatarColors(bot)
  const own = known?.still ? ownStillUrl(bot, known.still) : null
  return (
    <div className={`bot-avatar ${className}`} data-avatar="still" data-own-still={own ? '' : undefined}>
      <div className="bot-avatar-fallback"><span className="size-3/4 rounded-full" style={{ background: c.from }} aria-hidden /></div>
      {own
        ? <img src={own} alt="" loading="lazy" decoding="async" />
        : <div className="absolute inset-0 bg-no-repeat" data-still={stillFor(bot)} style={{
          backgroundImage: `url(${STILLS_URL})`,
          backgroundSize: `${STILL_FRAMES * 100}% 100%`,
          backgroundPosition: `${(stillFor(bot) / (STILL_FRAMES - 1)) * 100}% 0`,
        }} />}
    </div>
  )
}

/** The bot's avatar: the live 3D one while `live` (a call), a still otherwise. Props are BotAvatar's. */
export function ChatAvatar({ live, snapshot = false, bot, fallback, talk, touch, onShown, className }: {
  live: boolean
  /** Not in a call: draw the model once into a picture (the big card) instead of the small still. */
  snapshot?: boolean
  bot: string
  fallback: ReactNode
  talk?: TalkEvents
  touch?: boolean
  onShown?: (shown: AvatarShown) => void
  className?: string
}) {
  if (avatarMode(live) === 'still' && !snapshot) return <StillAvatar bot={bot} className={className} />
  return <BotAvatar key={live ? 'live' : 'snapshot'} snapshot={!live} bot={bot} fallback={fallback} talk={talk} touch={touch} onShown={onShown} className={className} />
}
