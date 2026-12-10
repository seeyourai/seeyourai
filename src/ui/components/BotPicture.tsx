// A bot, as a small picture: the ONE way a bot is drawn on every page (Home, the lists, its page, chat, mail,
// the activity feed, the board). What it shows is the bot's own choice (decidePicture in bot-picture.ts): a
// still of its avatar, an emoji on a colour, or one or two characters on a colour; until it chooses, its
// first two letters on a colour from its name. Built on shadcn's Avatar.
//
// Never a live 3D canvas: a list of bots would hold one GL context per row. The avatar is a still: of the
// bot's own model when it has one (avatar-still, made by the page from its avatar.vrm: avatar/own-still.ts),
// else a frame of assets/eyebot-stills.webp (made by tools/media/bot-stills.ts), which also shows until the
// own still loads and if it cannot. A bot on another computer carries its picture over with its listing
// (its still is read through this computer); until that is read, it wears its letters.
//
// A bot with its own model may also have an idle loop of it (lib/bot/avatar-loop.ts): it plays where a
// page asks (`animate`: the "working…" row) and while a mouse is over the picture (not a touch, which
// would leave it playing after the tap), once the strip has loaded, over the still. With reduced motion, or without a loop, the still stays.

import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from './ui/avatar.tsx'
import { avatarColors } from '../avatar/avatar-color.ts'
import { botDisplayName, botPictureOf, namesVersion, picturesVersion, qualify, subscribeNames, subscribePictures } from '../bot-identity.ts'
import { decidePicture, loopPlays, STILL_FRAMES, STILLS_URL, type PictureLook } from '../bot-picture.ts'
import { LOOP_FRAMES, LOOP_MS } from '../../lib/bot/avatar-loop.ts'
import { initialsOfName, PICTURE_INK, pictureBg, pictureColorOf } from '../../lib/bot/picture.ts'
import type { BotStatusKind } from '../bot-status.ts'
import { StarIcon } from 'lucide-react'
import { cn } from 'cn'

export type PictureSize = 'xs' | 'sm' | 'md' | 'lg'
/** The corner mark: online, working a turn now, needs you, starting, or off (stopped or its computer not answering). */
export type PictureStatus = 'online' | 'working' | 'needs' | 'starting' | 'off'

/** A bot's status word (bot-status.ts) as the corner mark. */
export const PICTURE_STATUS: Record<BotStatusKind, PictureStatus> = { online: 'online', needs: 'needs', starting: 'starting', stopped: 'off', offline: 'off', sleeping: 'off' }

const BOX: Record<PictureSize, string> = { xs: 'size-5', sm: 'size-7', md: 'size-10', lg: 'size-16' }
const TEXT: Record<PictureSize, string> = { xs: 'text-[9px]', sm: 'text-[12px]', md: 'text-[16px]', lg: 'text-[26px]' }
const EMOJI: Record<PictureSize, string> = { xs: 'text-[11px]', sm: 'text-[15px]', md: 'text-[22px]', lg: 'text-[34px]' }
/** The corner mark's size; shadcn's Avatar sizes its badge by its own three sizes, so the default one is overridden here. */
const BADGE: Record<PictureSize, string> = {
  xs: 'group-data-[size=default]/avatar:size-2',
  sm: 'group-data-[size=default]/avatar:size-2.5',
  md: 'group-data-[size=default]/avatar:size-3',
  lg: 'group-data-[size=default]/avatar:size-4',
}
/** The lead star's size: a little over a quarter of the picture. */
const STAR: Record<PictureSize, string> = { xs: 'size-2.5', sm: 'size-3', md: 'size-4', lg: 'size-5' }
const DOT: Record<PictureStatus, string> = {
  online: 'bg-ok',
  working: 'bg-ok motion-safe:animate-pulse',
  needs: 'bg-err',
  starting: 'bg-warn',
  off: 'bg-(--off)',
}

/** Whether the person asked for less motion (their system setting); false where it cannot be read. */
const REDUCE = '(prefers-reduced-motion: reduce)'
const subscribeMotion = (fn: () => void) => {
  const m = typeof matchMedia === 'function' ? matchMedia(REDUCE) : null
  m?.addEventListener('change', fn)
  return () => m?.removeEventListener('change', fn)
}
const reducedNow = () => typeof matchMedia === 'function' && matchMedia(REDUCE).matches
export const useReducedMotion = (): boolean => useSyncExternalStore(subscribeMotion, reducedNow, () => false)

/** `src` once the browser has it, so a loop takes over from the still only when it can draw; null until then, and if it cannot load. */
function useLoaded(src: string | null): string | null {
  const [ready, setReady] = useState<string | null>(null)
  useEffect(() => {
    if (!src) return
    let live = true
    const img = new Image()
    img.onload = () => { if (live) setReady(src) }
    img.src = src
    return () => { live = false }
  }, [src])
  return src && ready === src ? src : null
}

/** The idle loop over the still: its strip stepped through (styles.css .avatar-loop), on the same backdrop, hidden with reduced motion. */
function LoopFace({ src, back }: { src: string; back: CSSProperties }) {
  const strip = { '--loop': `url(${src})`, '--frames': LOOP_FRAMES, '--loop-ms': `${LOOP_MS}ms` } as CSSProperties
  return (
    <span aria-hidden className="avatar-backdrop absolute inset-0 rounded-full overflow-hidden motion-reduce:hidden" style={back} data-loop="">
      <span className="avatar-loop block size-full" style={strip} />
    </span>
  )
}

/** What the picture is made of, without the chrome: the face of the avatar. `loop`: its idle loop's address, to play it over the still. */
export function PictureFace({ look, size, bot, imageSrc, loop }: { look: PictureLook; size: PictureSize; bot: string; imageSrc?: string; loop?: string | null }) {
  if (look.kind === 'avatar') {
    const style: CSSProperties = {
      backgroundImage: `url(${STILLS_URL})`,
      backgroundSize: `${STILL_FRAMES * 100}% 100%`,
      backgroundPosition: `${(look.frame / (STILL_FRAMES - 1)) * 100}% 0`,
    }
    // The same soft circle of the bot's colour as Talk's big avatar (.avatar-backdrop).
    const c = avatarColors(bot)
    const back = { '--psdk-from': c.from, '--psdk-to': c.to } as CSSProperties
    const eyebot = <AvatarFallback className="avatar-backdrop" style={back}><span className="size-full rounded-full bg-no-repeat" style={style} data-still={look.frame} /></AvatarFallback>
    if (!look.own) return eyebot
    // Its own model's still; Eye-bot shows until it loads, and stays if it cannot.
    return <><AvatarImage src={look.own} alt="" className="avatar-backdrop" style={back} data-own-still="" />{eyebot}{loop && <LoopFace src={loop} back={back} />}</>
  }
  if (look.kind === 'image') {
    const color = pictureColorOf(bot)
    const letters = <AvatarFallback className={cn('bg-(--pic-bg) font-bold leading-none tracking-tight text-[#111111]', TEXT[size])} style={{ '--pic-bg': pictureBg(color) } as CSSProperties}>{initialsOfName(bot)}</AvatarFallback>
    const src = imageSrc || look.src
    if (!src) return letters
    return <><AvatarImage src={src} alt="" data-picture-image="" />{letters}</>
  }
  const style = { background: look.bg, color: PICTURE_INK } as CSSProperties
  return look.kind === 'emoji'
    ? <AvatarFallback className={cn('leading-none', EMOJI[size])} style={style}>{look.emoji}</AvatarFallback>
    : <AvatarFallback className={cn('font-bold leading-none tracking-tight', TEXT[size])} style={style}>{look.text}</AvatarFallback>
}

/**
 * `bot`: the name the page knows it by (`name@host` for a bot on another computer), or `bot` + `host`.
 * `picture` / `emoji` override what the fleet reported (the picker's preview). `status`: the corner mark.
 */
/** The uploaded still in the Talk header and the big card: cropped by `.bot-avatar`, with no 3D model behind it. A div, like BotAvatar: a span is inline and ignores the size. */
export function PictureImageFrame({ src, fallback }: { src?: string; fallback: ReactNode }) {
  return (
    <div className="bot-avatar" data-picture-image={src ? '' : undefined}>
      {src ? <img src={src} alt="" /> : <div className="bot-avatar-fallback">{fallback}</div>}
    </div>
  )
}

/** The picture the fleet currently reports for `bot`. Call it on every render, even when the bot is not drawn yet. */
export function usePictureLook(bot: string): PictureLook {
  useSyncExternalStore(subscribePictures, picturesVersion, picturesVersion)
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  const known = botPictureOf(bot)
  return decidePicture({ bot, picture: known?.picture, emoji: known?.emoji, still: known?.still, displayName: botDisplayName(bot) })
}

export function BotPicture({ bot, host, size = 'md', status, picture, emoji, still, imageSrc, lead, animate, className }: {
  bot: string
  host?: string | null
  size?: PictureSize
  status?: PictureStatus
  picture?: string | null
  emoji?: string | null
  /** The version of its own avatar's still; absent = what the fleet reported, null = none (Eye-bot). */
  still?: string | null
  /** A still to draw when the look is an image, in place of the fleet's. The picker previews an upload with this. */
  imageSrc?: string
  /** The lead bot: a small star on the picture. */
  lead?: boolean
  /** Play its idle loop, when it has one (the "working…" row). Without this it plays only under a mouse. */
  animate?: boolean
  className?: string
}) {
  // A saved choice re-draws every picture of the bot at once.
  useSyncExternalStore(subscribePictures, picturesVersion, picturesVersion)
  useSyncExternalStore(subscribeNames, namesVersion, namesVersion)
  const known = botPictureOf(qualify(bot, host)) ?? botPictureOf(bot)
  const look = decidePicture({ bot: qualify(bot, host), picture: picture !== undefined ? picture : known?.picture, emoji: emoji !== undefined ? emoji : known?.emoji, still: still !== undefined ? still : known?.still, loop: still !== undefined ? null : known?.loop, displayName: botDisplayName(qualify(bot, host)) || botDisplayName(bot) })
  const shownSrc = look.kind === 'image' ? (imageSrc || look.src) : undefined
  const [pointer, setPointer] = useState(false)
  const reduced = useReducedMotion()
  const loop = useLoaded(loopPlays({ look, play: !!animate || pointer, reducedMotion: reduced }))
  const hasLoop = look.kind === 'avatar' && !!look.loop
  const avatar = (
    <Avatar className={cn(BOX[size], lead ? undefined : className)} aria-hidden data-testid="bot-picture" data-kind={look.kind} data-own={look.kind === 'avatar' && look.own ? 'yes' : undefined} data-picture-image={look.kind === 'image' ? '' : undefined} data-image-src={shownSrc} data-chosen={look.chosen ? 'yes' : 'no'} data-pic-size={size} data-has-loop={hasLoop ? 'yes' : undefined}
      onPointerEnter={hasLoop ? e => { if (e.pointerType === 'mouse') setPointer(true) } : undefined} onPointerLeave={hasLoop ? () => setPointer(false) : undefined}>
      <PictureFace look={look} size={size} bot={qualify(bot, host)} imageSrc={imageSrc} loop={loop} />
      {status && <AvatarBadge className={cn(DOT[status], BADGE[size])} data-testid="bot-picture-status" data-status={status} />}
    </Avatar>
  )
  if (!lead) return avatar
  // The star sits on the top left: the status mark has the bottom right, a count or "needs you" dot the top right.
  return (
    <span className={cn('relative inline-flex flex-none', className)} data-testid="lead-picture">
      {avatar}
      <span aria-hidden className={cn('absolute -top-1 -left-1 flex items-center justify-center rounded-full bg-warn text-(--on-brand) ring-2 ring-sidebar', STAR[size])} data-testid="lead-star">
        <StarIcon className="size-full p-[2px]" fill="currentColor" />
      </span>
    </span>
  )
}
