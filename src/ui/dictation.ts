// Dictation for the Mail compose box: hold the mic, talk, let go; the words are
// transcribed on THIS host (POST /api/voice/transcribe, whisper.cpp) and handed to onText,
// which puts them in the box. Nothing is ever sent from here.
//
// The recording is the talk SDK's recorder.ts, the same hold-to-talk as Talk and its chat. Unlike
// Talk, the mic is handed back the moment a take ends: no warm mic on this page.
// No DOM here (the microphone is injected), so the tests drive it with a fake one.

import { createRecorder, MIN_BLOB_BYTES, type RecorderDeps, type RecPhase } from '../../packages/talk-sdk/src/browser/recorder.ts'

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'error'
export interface DictationState { phase: DictationPhase; status: string }

/** What came back from the host (api.ts Transcript). */
export interface DictationTranscript { text: string; empty: boolean; reason?: string }

/** The draft with dictated words added at the end: never replaced, never sent. */
export function appendTranscript(draft: string, text: string): string {
  const t = text.trim()
  if (!t) return draft
  if (!draft.trim()) return t
  return /\s$/.test(draft) ? draft + t : `${draft} ${t}`
}

/**
 * The draft once `sent` has gone. Words dictated while the send was in flight were appended
 * after it: they stay. Anything else (the box was changed some other way) is left as it is.
 */
export function draftAfterSend(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current
}

/**
 * What the compose box shows for voice. `secure`: this page can record at all (dom-mic's
 * micSupported). `avail`: GET /api/voice, null until it answers.
 *   none   no button: no secure page, no bot, or the host has not answered yet
 *   setup  speech to text is not installed on this computer: the button offers to set it up
 *   mic    hold to dictate
 */
export function micChoice(o: { secure: boolean; voiceBot?: string; avail: { transcribe: { ok: boolean } } | null }): 'none' | 'setup' | 'mic' {
  if (!o.secure || !o.voiceBot || !o.avail) return 'none'
  return o.avail.transcribe.ok ? 'mic' : 'setup'
}

/** Why nothing was added, in words. */
function emptyMessage(reason: string | undefined): string {
  return reason === 'silence' ? 'That was silent — is the mic muted?'
    : reason === 'too-short' ? 'Too short — hold the mic while you talk.'
      : "I didn't hear anything."
}

export function createDictation(o: {
  recorder: RecorderDeps
  /** POST the clip to this computer. */
  transcribe(audio: Blob, signal: AbortSignal): Promise<DictationTranscript>
  /** The words to add to the box. */
  onText(text: string): void
  onState(s: DictationState): void
}) {
  let state: DictationState = { phase: 'idle', status: '' }
  let gen = 0
  let inflight: AbortController | null = null
  let disposed = false
  const set = (phase: DictationPhase, status = '') => {
    if (disposed) return
    state = { phase, status }
    o.onState(state)
  }

  const transcribe = async (blob: Blob) => {
    const my = ++gen
    if (blob.size < MIN_BLOB_BYTES) { set('idle', "I didn't catch that."); return }
    const ac = new AbortController()
    inflight = ac
    set('transcribing')
    try {
      const t = await o.transcribe(blob, ac.signal)
      if (my !== gen || disposed) return
      if (t.empty || !t.text.trim()) { set('idle', emptyMessage(t.reason)); return }
      o.onText(t.text.trim())
      set('idle')
    } catch (e) {
      if (my !== gen || disposed) return
      set('error', `Could not transcribe: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      if (inflight === ac) inflight = null
    }
  }

  const rec = createRecorder(o.recorder, {
    maxRecordMs: 5 * 60_000,
    onPhase: (p: RecPhase, status?: string) => {
      // A take that ended without audio: hand the mic back now.
      if (p === 'idle' || p === 'error') rec.releaseMic()
      set(p, status ?? '')
    },
    onAudio: blob => {
      rec.releaseMic() // the clip is complete: the mic is not needed any more
      void transcribe(blob)
    },
  })

  return {
    get state() { return state },
    /** Button down. Ignored while the last clip is still being transcribed. */
    press(): void {
      if (disposed || inflight) return
      rec.press()
    },
    /** Button up: the clip goes to the host (a tap is discarded, and says so). */
    release(): void { rec.release() },
    /** The page was hidden: a held take is dropped, the mic handed back. */
    hide(): void { rec.hide() },
    dispose(): void {
      disposed = true
      inflight?.abort()
      rec.dispose()
    },
  }
}

export type Dictation = ReturnType<typeof createDictation>

/** The keys that hold a focused mic button down. */
const HOLD_KEYS = ['Space', 'Enter']

/**
 * What a press and a let-go are, for one hold-to-talk button: one pointer (a second finger
 * cannot end the hold), or Space/Enter while it has focus (key repeat ignored). The window
 * losing focus ends a hold, because its pointerup or keyup will never arrive. The DOM events
 * are the caller's; this decides. The key methods say whether the key was the mic's.
 */
export function createHoldInput(t: { press(): void; release(): void }) {
  let pointer: number | null = null
  let key: string | null = null
  const held = () => pointer !== null || key !== null
  const end = () => { pointer = null; key = null; t.release() }
  return {
    get held() { return held() },
    pointerDown(id: number): void {
      if (held()) return
      pointer = id
      t.press()
    },
    pointerUp(id: number): void {
      if (pointer !== null && id === pointer) end()
    },
    keyDown(code: string, repeat: boolean): boolean {
      if (!HOLD_KEYS.includes(code)) return false
      if (!repeat && !held()) { key = code; t.press() }
      return true
    },
    keyUp(code: string): boolean {
      if (key === null || code !== key) return false
      end()
      return true
    },
    /** The window or the button lost focus. */
    blur(): void { if (held()) end() },
    /** Forget the hold without letting go (the take was dropped some other way). */
    reset(): void { pointer = null; key = null },
  }
}

export type HoldInput = ReturnType<typeof createHoldInput>
