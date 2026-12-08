// The browser half of the talk SDK that any page can use: the real microphone, the two
// voices and localStorage. The host's voice and the HTTP calls are the page's (`render`,
// `transport`): src/ui/talk-dom.ts wires the dashboard's, an app wires its own server (docs/talk-sdk.md).

import { chunkForSpeech } from '../../../../src/lib/voice/speech-text.ts'
import { domAwake } from './dom-awake.ts'
import { domRecorder, micSupported } from './dom-mic.ts'
import { safeKV } from './prefs.ts'
import type { SpeechOutputs } from './speaker.ts'
import type { PageSdkOptions, Transport } from './sdk.ts'

/** 30 ms of 8 kHz 8-bit silence as a WAV — plays during the press to unlock <audio>. */
function silentWavUrl(): string {
  const n = 240
  const buf = new ArrayBuffer(44 + n)
  const v = new DataView(buf)
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true)
  w(36, 'data'); v.setUint32(40, n, true)
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}

/**
 * The page's voice outputs. ONE shared <audio> element, unlocked during a press
 * and then reused — a fresh Audio() per answer would be unprimed and silent on
 * Android — plus speechSynthesis. `render` asks the host for one piece in its voice
 * (the dashboard's is in src/ui/talk-dom.ts; an app's goes through its own server).
 */
export function createDomSpeech(render: SpeechOutputs['render']): SpeechOutputs {
  let el: HTMLAudioElement | null = null
  let silent: string | null = null
  /** Ends the clip that is playing: pausing an <audio> never fires `ended`. */
  let endClip: (() => void) | null = null
  /** The clip the element holds now (for clockFor). */
  let current: Blob | null = null
  const audio = () => {
    if (!el) { el = new Audio(); el.preload = 'auto' }
    return el
  }
  return {
    prime() {
      try {
        if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(' ')
          u.volume = 0
          speechSynthesis.speak(u)
        }
      } catch { /* speech is a bonus */ }
      try {
        silent ??= silentWavUrl()
        const a = audio()
        a.src = silent
        void a.play().catch(() => { /* stays unprimed; browser TTS covers us */ })
      } catch { /* */ }
    },
    stop() {
      try { if (el && !el.paused) el.pause() } catch { /* */ }
      endClip?.()
      try { if ('speechSynthesis' in window) speechSynthesis.cancel() } catch { /* */ }
    },
    render,
    play(clip, onPlaying) {
      const a = audio()
      const url = URL.createObjectURL(clip)
      return new Promise<void>((resolve, reject) => {
        endClip = resolve
        a.onended = () => resolve()
        a.onerror = () => reject(new Error('audio error'))
        current = clip
        a.src = url
        // (play() resolves once it is actually playing: the moment call-speed.ts counts to.)
        a.play().then(() => { try { onPlaying?.() } catch { /* */ } }, reject)
      }).finally(() => { URL.revokeObjectURL(url); if (current === clip) current = null })
    },
    clockFor(clip) {
      return () => (el && current === clip && !el.paused ? el.currentTime : -1)
    },
    durationFor(clip) {
      return () => (el && current === clip && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : -1)
    },
    hasBrowser: () => 'speechSynthesis' in window,
    browser(text, pitch, rate, live) {
      return new Promise<void>(resolve => {
        if (!('speechSynthesis' in window)) return resolve()
        const pieces = chunkForSpeech(text)
        let i = 0
        const next = () => {
          if (!live() || i >= pieces.length) return resolve()
          const u = new SpeechSynthesisUtterance(pieces[i++]!)
          u.lang = navigator.language || 'en-US'
          u.pitch = Math.min(2, Math.max(0, pitch)) // the Web Speech range is 0–2
          u.rate = Math.min(2, Math.max(0.5, rate)) // spec allows 0.1–10; keep it followable
          // Chrome sometimes never fires onend; never let one piece wedge the queue.
          const guard = setTimeout(next, 4000 + (u.text.length * 90) / Math.min(1, u.rate))
          u.onend = u.onerror = () => { clearTimeout(guard); next() }
          speechSynthesis.speak(u)
        }
        next()
      })
    },
  }
}

/** Everything createPageSDK needs from a real browser, but the page's own HTTP. */
export function browserDeps(o: { transport: Transport; render: SpeechOutputs['render'] }): Omit<PageSdkOptions, 'profile' | 'bot' | 'callbacks'> {
  return {
    kv: safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage)),
    transport: o.transport,
    recorder: domRecorder(),
    speech: createDomSpeech(o.render),
    stayAwake: domAwake,
    mic: micSupported(),
    secure: typeof window !== 'undefined' && window.isSecureContext,
  }
}
