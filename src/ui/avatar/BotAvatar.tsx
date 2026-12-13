// A bot's 3D avatar (packages/buddy-sdk): its own `avatar.vrm` when it has one, else Eye-bot
// in the bot's colour (avatar-color.ts) with the bot's name on its shirt. Until it is drawn,
// and for good if it cannot be (no WebGL, a model that fails), `fallback` shows instead: the
// orb, on the talk page.
//
// The renderer, three.js and all, is a bundle of its own (/buddy.js), loaded the first time an
// avatar is shown, so the rest of the dashboard does not carry it.

import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { createBuddyState } from '../../../packages/buddy-sdk/src/state.ts'
import { brainTickPlan } from '../../../packages/buddy-sdk/src/loop.ts'
import { followTalk, type TalkEvents } from '../../../packages/buddy-sdk/src/talk.ts'
import { avatarColors } from './avatar-color.ts'
import { ensureOwnStill } from './own-still.ts'

type Renderer = typeof import('../../../packages/buddy-sdk/src/three.ts')
type VrmBuddy = Awaited<ReturnType<Renderer['createVrmBuddy']>>

/** Where the daemon serves the renderer and the default avatar (commands/static-routes.ts, avatar-routes.ts). */
const RENDERER_URL = '/buddy.js'
export const EYEBOT_URL = '/api/avatar/eyebot.vrm'
export const ownAvatarUrl = (bot: string) => `/api/bot/${encodeURIComponent(bot)}/avatar`

let renderer: Promise<Renderer> | null = null
/** The renderer bundle, imported once. Through a variable, so the page's own build leaves it alone. */
export function loadRenderer(): Promise<Renderer> {
  const url: string = RENDERER_URL
  renderer ??= (import(/* @vite-ignore */ url) as Promise<Renderer>).catch(e => { renderer = null; throw e })
  return renderer
}

/** What an avatar shows: the bot's own model, the default (Eye-bot), or neither (the fallback). */
export type AvatarShown = 'own' | 'default' | 'none'

/** Whether the bot has a model of its own that may be shown. A bot on another host always wears the default. */
export async function hasOwn(bot: string): Promise<boolean> {
  if (bot.includes('@')) return false
  try { return (await fetch(ownAvatarUrl(bot), { method: 'HEAD', cache: 'no-cache' })).status === 200 } catch { return false }
}

/** The bot's colours on an element, for whatever around the avatar should match it (the card, the hold bar). */
export function avatarStyle(bot: string): CSSProperties {
  const c = avatarColors(bot)
  return { '--psdk-from': c.from, '--psdk-to': c.to } as CSSProperties
}

/** The picture taken of each bot's model by a snapshot avatar, kept for this page's life (one render per bot, not one per view). */
const snapshots = new Map<string, string>()
const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()))

export function BotAvatar({ bot, fallback, talk, touch = false, snapshot = false, onShown, className = '' }: {
  bot: string
  /** Shown while the avatar loads, and in its place if it cannot be shown. */
  fallback: ReactNode
  /** A talk conversation to follow (the talk page's PageSDK): it listens, thinks and talks along. */
  talk?: TalkEvents
  /** A tap makes it hop and a sideways drag turns it. */
  touch?: boolean
  /** Draw the model once, keep that picture and stop the renderer: the big card outside a call is a picture, not a canvas drawing every frame. */
  snapshot?: boolean
  /** Told what it ends up showing. */
  onShown?: (shown: AvatarShown) => void
  className?: string
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const buddy = useRef<VrmBuddy | null>(null)
  const [shown, setShown] = useState<AvatarShown | null>(null)
  const [snap, setSnap] = useState<string | null>(() => (snapshot ? snapshots.get(bot) ?? null : null))
  const told = useRef(onShown)
  told.current = onShown

  useLayoutEffect(() => {
    const el = canvas.current
    if (!el) return
    let gone = false
    const offs: (() => void)[] = []
    const show = (s: AvatarShown) => { if (!gone) { setShown(s); told.current?.(s) } }
    setShown(null)
    const cached = snapshot ? snapshots.get(bot) : undefined
    setSnap(cached ?? null)
    if (cached) { show('default'); return }
    void (async () => {
      const three = await loadRenderer()
      const make = async (url: string, o: Parameters<Renderer['createVrmBuddy']>[2]) => {
        const b = await three.createVrmBuddy(el, url, o)
        if (gone) { b.dispose(); return null }
        return b
      }
      let b: VrmBuddy | null = null
      let s: AvatarShown = 'default'
      if (await hasOwn(bot)) {
        // Its own model, as it is: its own colours, and the name only if it has somewhere to print it.
        try { b = await make(ownAvatarUrl(bot), { name: bot }); s = 'own' } catch (e) {
          console.warn(`avatar: ${bot}'s own model did not load, showing the default —`, e instanceof Error ? e.message : e)
        }
      }
      if (!b && !gone) b = await make(EYEBOT_URL, { name: bot, hueShift: avatarColors(bot).hueShift })
      if (!b || gone) return
      buddy.current = b
      if (snapshot) {
        // A few frames so the model has settled, then one read in the frame the renderer drew (WebGL clears it after).
        b.onPose = () => true
        for (let i = 0; i < 8; i++) await nextFrame()
        await nextFrame()
        if (gone) return
        const url = el.toDataURL('image/webp', 0.9)
        if (url.startsWith('data:image')) {
          snapshots.set(bot, url)
          setSnap(url)
          b.dispose()
          buddy.current = null
          show(s)
          return
        }
      }
      // A bot whose own model has no still yet (put in its folder by hand, or before stills): make it, so the other pages draw it.
      if (s === 'own') void ensureOwnStill(bot)
      if (talk) {
        b.inCall = true // a call is on: slow when calm, never frozen (loop.ts)
        // Feelings stay off: a reply's words are not read for one (followTalk's default reads a
        // `feeling` field the talk page's replies never carry; this says so out loud).
        const brain = createBuddyState()
        offs.push(brain.subscribe(u => b.update(u)), followTalk(talk, brain, { feelingOf: () => null }))
        // Every frame while something changes; a slow poll once quiet; nothing in a hidden page (loop.ts).
        let raf = 0, timer: ReturnType<typeof setTimeout> | null = null, quietSince = performance.now()
        const stop = () => { cancelAnimationFrame(raf); raf = 0; if (timer !== null) clearTimeout(timer); timer = null }
        const tick = () => {
          raf = 0; timer = null
          if (brain.tick()) quietSince = performance.now()
          const plan = brainTickPlan({ hidden: document.hidden, quietMs: performance.now() - quietSince })
          if (plan === 'stop') return
          if (plan === 'frame') raf = requestAnimationFrame(tick)
          else timer = setTimeout(tick, plan)
        }
        const onVis = () => { stop(); if (!document.hidden) { quietSince = performance.now(); tick() } }
        document.addEventListener('visibilitychange', onVis)
        tick()
        offs.push(() => { stop(); document.removeEventListener('visibilitychange', onVis) })
      }
      show(s)
    })().catch(e => {
      console.warn('avatar: none shown —', e instanceof Error ? e.message : e)
      show('none')
    })
    return () => {
      gone = true
      for (const off of offs) off()
      buddy.current?.dispose()
      buddy.current = null
    }
  }, [bot, talk, snapshot])

  // Touch: a tap is a press that hardly moved; a sideways drag turns it, and it turns back on release.
  const drag = useRef<{ x: number; w: number; moved: boolean } | null>(null)
  const touchProps = touch ? {
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      drag.current = { x: e.clientX, w: e.currentTarget.clientWidth || 300, moved: false }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d) return
      const dx = e.clientX - d.x
      if (Math.abs(dx) > 6) d.moved = true
      if (d.moved) buddy.current?.turn((dx / d.w) * 2.4)
    },
    onPointerUp: () => {
      const d = drag.current
      drag.current = null
      if (!d) return
      if (d.moved) buddy.current?.turn(0)
      else buddy.current?.poke()
    },
    onPointerCancel: () => { drag.current = null; buddy.current?.turn(0) },
  } : {}

  const drawn = shown === 'own' || shown === 'default'
  return (
    <div className={`bot-avatar ${className}${touch ? ' touch-pan-y cursor-grab' : ''}`} data-avatar={shown ?? 'loading'} {...touchProps}>
      {!drawn && <div className="bot-avatar-fallback">{fallback}</div>}
      {snap && <img src={snap} alt="" data-avatar-snapshot="" />}
      <canvas ref={canvas} aria-hidden="true" className={drawn && !snap ? 'opacity-100' : 'opacity-0'} />
    </div>
  )
}

