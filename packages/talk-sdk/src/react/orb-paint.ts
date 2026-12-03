// The moving part of the orb: one canvas behind the disc, and the disc's own pulse.
// Nothing here is React. It draws only while there is something to move, and never on
// a hidden page. With reduced motion it draws one still frame per look.

import type { Level } from '../browser/level.ts'
import type { SpeechEnvelope } from '../browser/speaker.ts'
import type { OrbLook } from './orb-look.ts'

/** Follows a value: quickly up, slowly down (milliseconds). */
export function follower(up: number, down: number) {
  let v = 0
  return {
    get value() { return v },
    to(target: number, dt: number): number {
      v += (target - v) * (1 - Math.exp(-dt / (target > v ? up : down)))
      return v
    },
    set(x: number) { v = x },
  }
}

/** The last second or so of a level, evenly spaced; 0 is now. It moves smoothly whatever the frame rate. */
export function createTrace(length = 64, stepMs = 1000 / 60) {
  const a = new Float32Array(length + 2)
  let rest = 0
  return {
    length,
    push(v: number, dt: number) {
      rest += dt
      const n = Math.min(a.length, Math.floor(rest / stepMs))
      rest %= stepMs
      if (n) { a.copyWithin(n, 0, a.length - n); a.fill(v, 0, n) }
    },
    at(i: number): number {
      const x = Math.max(0, Math.min(a.length - 1.001, i + 1 - rest / stepMs))
      const k = Math.floor(x)
      return a[k]! + (a[k + 1]! - a[k]!) * (x - k)
    },
    fill(v: number) { a.fill(v) },
  }
}

/** How loud an answer is `ms` into what was announced; null = not known (any more). */
export function envelopeAt(e: SpeechEnvelope | null, ms: number): number | null {
  if (!e || ms < 0) return null
  const x = ms / e.windowMs
  const k = Math.floor(x)
  if (k >= e.envelope.length) return null
  const a = e.envelope[k]!
  return a + ((e.envelope[k + 1] ?? a) - a) * (x - k)
}
/** Speaking, and nobody knows how loud: a calm movement. */
export const gentle = (ms: number): number => 0.34 + 0.16 * Math.sin(ms / 310) + 0.1 * Math.sin(ms / 173)

/** The loudest moment lately loses this much a second. */
const PEAK_FALL_DB = 5
/** The line's range below that. */
const RELIEF_DB = 22

/**
 * A level for the line: from the raw readings, as far below the loudest moment lately. (`level` is
 * made for bars: it fills up with a voice that is close, and closes the gaps between syllables.)
 */
export function createRelief() {
  let peak = -Infinity
  let last = 0
  return (l: Level | null, now: number): number => {
    if (!l) { peak = -Infinity; return 0 }
    peak = Math.max(l.db, peak - (PEAK_FALL_DB * Math.max(0, now - last)) / 1000, l.floorDb + 14)
    last = now
    if (!l.heard && l.db < l.floorDb + 4) return 0
    const strength = Math.min(1, 0.45 + (peak - l.floorDb) / 60)
    return strength * Math.max(0, Math.min(1, 1 - (peak - l.db) / RELIEF_DB)) ** 1.3
  }
}

/** What each look is made of; the change from one to the next is eased. */
interface Mix {
  /** The line around the disc: how visible it is, and how far it follows the voice. */
  line: number
  follow: number
  /** The rings of an answer. */
  rings: number
  /** It breathes while it waits. */
  breath: number
  halo: number
}
const MIX: Record<OrbLook, Mix> = {
  idle: { line: 0, follow: 0, rings: 0, breath: 0, halo: 0.3 },
  opening: { line: 0.3, follow: 0, rings: 0, breath: 0, halo: 0.3 },
  listening: { line: 1, follow: 0.12, rings: 0, breath: 1, halo: 0.4 },
  hearing: { line: 1, follow: 1, rings: 0, breath: 0, halo: 0.6 },
  understanding: { line: 0, follow: 0, rings: 0, breath: 0, halo: 0.42 },
  thinking: { line: 0, follow: 0, rings: 0, breath: 0, halo: 0.42 },
  speaking: { line: 0, follow: 0, rings: 1, breath: 0, halo: 0.5 },
  error: { line: 0, follow: 0, rings: 0, breath: 0, halo: 0.15 },
}
const KEYS = Object.keys(MIX.idle) as (keyof Mix)[]
const MOVES: ReadonlySet<OrbLook> = new Set(['listening', 'hearing', 'speaking'])
/** Eased over about 250 ms. */
const EASE_MS = 85
/** The disc's radius, of the orb's size. */
export const DISC = 0.36

export interface OrbParts { root: HTMLElement; canvas: HTMLCanvasElement; disc: HTMLElement; halo: HTMLElement }

export function createOrbPainter({ root, canvas, disc, halo }: OrbParts) {
  const g = canvas.getContext('2d')
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const mix: Mix = { ...MIX.idle }
  const mic = follower(35, 85)
  const answer = follower(35, 150)
  const voice = createTrace(44)
  const said = createTrace()
  let look: OrbLook = 'idle'
  const relief = createRelief()
  let micLevel = 0
  let env: SpeechEnvelope | null = null
  let envFrom = 0
  let speakFrom = 0
  let size = 0
  let raf = 0
  let last = 0
  let colors: string[] = []

  const readColors = () => {
    const cs = getComputedStyle(root)
    colors = ['--psdk-from', '--psdk-to', '--psdk-speak-from', '--psdk-speak-to'].map(v => cs.getPropertyValue(v).trim() || '#888')
  }
  const gradient = (a: string, b: string) => {
    const l = g!.createLinearGradient(size * 0.1, size * 0.1, size * 0.9, size * 0.9)
    try { l.addColorStop(0, a); l.addColorStop(1, b) } catch { /* a colour the canvas does not know */ }
    return l
  }
  /**
   * A closed line around the disc: the newest sound left and right, running to the top
   * and the bottom. (The same four times, so it stays round about the centre.)
   */
  const around = (base: number, reach: number, behind: number) => {
    const n = voice.length
    const c = size / 2
    // (Smoothed over its neighbours, also across the four seams: no corner anywhere.)
    const v = (j: number) => voice.at(n - Math.abs(n - Math.abs(j)) + behind)
    const r: number[] = []
    for (let j = 0; j <= n; j += 2) r.push(base + reach * (1 - 0.45 * (j / n)) * (v(j - 2) + 2 * v(j) + v(j + 2)) / 4)
    const m = r.length - 1
    const pt = (i: number): [number, number] => {
      const k = i % (2 * m)
      const a = (i / (2 * m)) * Math.PI
      const d = r[k <= m ? k : 2 * m - k]!
      return [c + d * Math.cos(a), c + d * Math.sin(a)]
    }
    g!.beginPath()
    for (let i = 0; i <= 4 * m; i++) {
      const [x, y] = pt(i)
      const [x2, y2] = pt(i + 1)
      if (i === 0) g!.moveTo((x + x2) / 2, (y + y2) / 2)
      else g!.quadraticCurveTo(x, y, (x + x2) / 2, (y + y2) / 2)
    }
    g!.closePath()
  }

  const draw = (t: number) => {
    if (!g || !size) return
    g.clearRect(0, 0, size, size)
    const R = size * DISC
    if (mix.line > 0.004) {
      const breath = mix.breath * (0.5 + 0.5 * Math.sin(t / 700))
      const reach = size * 0.086 * mix.follow
      const base = R + size * (0.05 + 0.016 * breath)
      g.strokeStyle = g.fillStyle = gradient(colors[0]!, colors[1]!)
      around(base, reach, 4)
      g.globalAlpha = mix.line * (0.24 + 0.1 * breath - 0.12 * mix.follow)
      g.fill()
      around(base - size * 0.004, reach * 0.8, 0)
      g.globalAlpha = mix.line * 0.16 * mix.follow
      g.fill()
      g.lineWidth = size * 0.008
      g.globalAlpha = mix.line * mix.follow ** 2
      g.stroke()
    }
    if (mix.rings > 0.004) {
      g.strokeStyle = gradient(colors[2]!, colors[3]!)
      for (let k = 0; k < 3; k++) {
        const v = said.at(2 + k * 8)
        g.beginPath()
        g.arc(size / 2, size / 2, R + size * (0.026 + 0.036 * k + (0.012 + 0.008 * k) * v), 0, 2 * Math.PI)
        g.lineWidth = size * (0.011 - 0.002 * k)
        g.globalAlpha = mix.rings * [0.85, 0.6, 0.4][k]! * (0.18 + 0.82 * v)
        g.stroke()
      }
    }
    g.globalAlpha = 1
  }
  const dress = (m: number, a: number) => {
    const grow = 1 + 0.02 * m * mix.follow + 0.045 * a * mix.rings
    disc.style.transform = `scale(${grow.toFixed(4)})`
    halo.style.opacity = Math.min(1, mix.halo + 0.35 * m * mix.follow + 0.4 * a * mix.rings).toFixed(3)
  }

  const frame = (t: number) => {
    const dt = Math.min(100, last ? t - last : 16)
    last = t
    const to = MIX[look]
    const k = 1 - Math.exp(-dt / EASE_MS)
    let far = 0
    for (const key of KEYS) {
      mix[key] += (to[key] - mix[key]) * k
      far = Math.max(far, Math.abs(to[key] - mix[key]))
    }
    const m = mic.to(look === 'hearing' || look === 'listening' ? micLevel : 0, dt)
    const a = answer.to(look === 'speaking' ? envelopeAt(env, t - envFrom) ?? gentle(t - speakFrom) : 0, dt)
    voice.push(m, dt)
    said.push(a, dt)
    draw(t)
    dress(m, a)
    const on = MOVES.has(look) || far > 0.003 || m > 0.003 || a > 0.003
    raf = on && !document.hidden && !still.matches ? requestAnimationFrame(frame) : 0
    if (!raf) last = 0
  }
  /** One frame that says it without moving. */
  const freeze = () => {
    Object.assign(mix, MIX[look])
    voice.fill(look === 'hearing' ? 0.55 : 0)
    said.fill(look === 'speaking' ? 0.6 : 0)
    draw(0)
    dress(0, 0)
  }
  const go = () => {
    if (document.hidden) return
    if (still.matches) { if (raf) cancelAnimationFrame(raf); raf = 0; freeze(); return }
    if (!raf) raf = requestAnimationFrame(frame)
  }
  const fit = () => {
    const s = root.clientWidth
    if (!s) return
    size = s
    const dpr = Math.min(2, devicePixelRatio || 1)
    const px = Math.round(s * dpr)
    if (canvas.width !== px) { canvas.width = canvas.height = px }
    g?.setTransform(dpr, 0, 0, dpr, 0, 0)
    readColors()
    if (raf) return
    if (still.matches) freeze()
    else draw(performance.now())
  }
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
  ro?.observe(root)
  fit()
  document.addEventListener('visibilitychange', go)
  still.addEventListener?.('change', go)

  return {
    look(l: OrbLook) {
      if (l === look) return
      if (l === 'speaking') speakFrom = performance.now()
      else env = null
      look = l
      readColors()
      go()
    },
    level(l: Level | null) { micLevel = relief(l, performance.now()) },
    /** How loud the answer is from now on. */
    speak(e: SpeechEnvelope) { env = e; envFrom = performance.now() },
    dispose() {
      cancelAnimationFrame(raf)
      ro?.disconnect()
      document.removeEventListener('visibilitychange', go)
      still.removeEventListener?.('change', go)
    },
  }
}
export type OrbPainter = ReturnType<typeof createOrbPainter>
