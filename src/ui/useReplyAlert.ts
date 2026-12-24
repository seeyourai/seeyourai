// The page side of reply-alert.ts: while the dashboard is open, the tab's title and icon say how many
// replies wait, the Badging API (an installed app, some browsers) carries the same count, and, if the
// person turned it on (More), a short quiet sound plays when a reply lands out of sight. The count is
// the per-device unread logic Home and the menu use (chat-seen.ts); this adds no second one.
//
// The sound is made with WebAudio (no file). Browsers keep audio shut until the page has been touched,
// so the audio context is opened on the first tap or key press and a sound that finds it shut is
// simply not played: never a late one when the person finally taps.

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { deviceKV, onSeen, seedSeen, totalUnread, unreadByBot } from './chat-seen.ts'
import { appBadge, baseTitle, iconText, readSoundSetting, risen, soundDue, tabTitle, writeSoundSetting } from './reply-alert.ts'
import { useBots } from './useBotList.ts'
import { useAnswerWorker, useAutoPush } from './usePush.ts'
import { useCloseRead } from './useReadReport.ts'

const SOUND_EVENT = 'sya:reply-sound-changed'

/** The sound switch on Notifications: this device's choice, live. */
export function useReplySound(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    cb => { window.addEventListener(SOUND_EVENT, cb); window.addEventListener('storage', cb); return () => { window.removeEventListener(SOUND_EVENT, cb); window.removeEventListener('storage', cb) } },
    () => readSoundSetting(deviceKV),
    () => false,
  )
  return [on, (v: boolean) => { writeSoundSetting(deviceKV, v); if (v) openAudio(); /* the tap that turns it on is the gesture */ window.dispatchEvent(new Event(SOUND_EVENT)) }]
}

// A live call speaks its own replies. The call provider keeps the alert quiet across pages.
let inCall = false
export const setInCall = (v: boolean): void => { inCall = v }
// The bot the Talk page has open (it picks one itself, so the layout cannot know): null off that page.
let talkBot: string | null = null
export const setTalkBot = (b: string | null): void => { talkBot = b }

// ---- the sound

let ctx: AudioContext | null = null
const openAudio = () => {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    ctx ??= new AC()
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  } catch { /* no audio: no sound */ }
}

/** Two soft notes, about a third of a second, at a low volume. */
function chime(): void {
  try {
    if (!ctx || ctx.state !== 'running') return
    const t0 = ctx.currentTime
    for (const [i, hz] of [660, 880].entries()) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const at = t0 + i * 0.13
      osc.type = 'sine'
      osc.frequency.value = hz
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.06, at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at)
      osc.stop(at + 0.18)
    }
  } catch { /* blocked or gone: silent */ }
}

// ---- the tab icon

let plainIcon: string | null = null
let iconImg: HTMLImageElement | null = null
const iconLink = (): HTMLLinkElement | null => document.querySelector<HTMLLinkElement>('link[rel="icon"]')

/** The icon with the count drawn on it, or the plain one at none. */
function drawIcon(count: number): void {
  const link = iconLink()
  if (!link) return
  plainIcon ??= link.getAttribute('href') ?? '/icon.svg'
  const text = iconText(count)
  if (!text) { link.type = 'image/svg+xml'; link.href = plainIcon; return }
  const paint = (img: HTMLImageElement) => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')
    if (!g) return
    g.drawImage(img, 0, 0, 64, 64)
    g.fillStyle = '#e5484d'
    g.beginPath(); g.arc(46, 18, 18, 0, Math.PI * 2); g.fill()
    g.fillStyle = '#fff'
    g.font = `bold ${text.length > 1 ? 20 : 26}px sans-serif`
    g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(text, 46, 19)
    link.type = 'image/png'
    link.href = c.toDataURL('image/png')
  }
  if (iconImg?.complete && iconImg.naturalWidth) return paint(iconImg)
  const img = new Image()
  img.onload = () => { iconImg = img; paint(img) }
  img.src = plainIcon
}

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
function setBadge(count: number): void {
  const n = navigator as BadgeNav
  const v = appBadge(count)
  try {
    if (v === null) void n.clearAppBadge?.().catch(() => {})
    else void n.setAppBadge?.(v).catch(() => {})
  } catch { /* not offered */ }
}

/**
 * Mount once, in the page layout. `viewing` is the bot whose chat is on screen (null: none).
 * Renders nothing.
 */
export function useReplyAlert(viewing: string | null): void {
  useAnswerWorker(() => inCall)
  useAutoPush()
  useCloseRead()
  const list = useBots()
  const prev = useRef<Record<string, number> | null>(null)
  const lastAt = useRef<number | null>(null)
  const viewingRef = useRef(viewing)
  viewingRef.current = viewing
  const bots = list.data?.bots ?? null

  const evaluate = () => {
    if (!bots) return
    const by = unreadByBot(bots, seedSeen(deviceKV, bots))
    const count = totalUnread(by)
    document.title = tabTitle(baseTitle(document.title), count)
    drawIcon(count)
    setBadge(count)
    const landed = risen(prev.current, by)
    prev.current = by
    const now = Date.now()
    if (soundDue({ enabled: readSoundSetting(deviceKV), landed, hidden: document.hidden, viewing: viewingRef.current ?? talkBot, inCall, lastAt: lastAt.current, now })) {
      lastAt.current = now
      chime()
    }
  }
  const evalRef = useRef(evaluate)
  evalRef.current = evaluate

  // A new read of the bots, a bot's chat marked seen here, or another tab doing so.
  useEffect(() => { evaluate() }, [bots]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const again = () => evalRef.current()
    const offSeen = onSeen(again)
    window.addEventListener('storage', again)
    document.addEventListener('visibilitychange', again)
    return () => { offSeen(); window.removeEventListener('storage', again); document.removeEventListener('visibilitychange', again) }
  }, [])

  // The first tap or key press opens audio (browsers refuse before one).
  useEffect(() => {
    const open = () => { if (readSoundSetting(deviceKV)) openAudio() }
    window.addEventListener('pointerdown', open)
    window.addEventListener('keydown', open)
    return () => { window.removeEventListener('pointerdown', open); window.removeEventListener('keydown', open) }
  }, [])
}
