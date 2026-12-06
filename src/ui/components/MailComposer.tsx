// The compose box for mail to a bot (the Mail page); the chat's is ChatComposer. The draft is kept when onSend throws.
//
// Voice: hold the mic and talk, the same hold-to-talk as Talk. The audio goes to THIS host's
// /api/voice/transcribe (whisper.cpp) and nowhere else; the browser's speech recognition is
// not used, because it uploads audio. The words are added to the box and never sent.
// There is no mic without a secure page; where speech to text is not installed, the mic
// offers to set it up (SpeechSetup), as Talk does.

import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { api } from '../api.ts'
import { appendTranscript, createDictation, createHoldInput, draftAfterSend, micChoice, type Dictation, type DictationState, type HoldInput } from '../dictation.ts'
import { usePoll } from '../hooks.ts'
import { domRecorder, micSupported } from '../../../packages/talk-sdk/src/browser/dom-mic.ts'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { SpeechSetup } from './SpeechSetup.tsx'

// Hold to dictate: a press must not scroll, select or open a long-press menu; while it records, the brand gradient and a pulse.
const MIC = 'flex-none touch-none select-none [-webkit-touch-callout:none] [&>*]:pointer-events-none'
const MIC_LISTENING = 'border-transparent bg-linear-to-r from-accent-from to-accent-to text-primary-foreground animate-[mic-pulse_1.1s_ease-in-out_infinite]'

const MIC_SVG = (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
)

const STATUS: Record<DictationState['phase'], string> = {
  idle: '', starting: 'Starting the mic…', recording: 'Listening — let go to stop', transcribing: 'Transcribing…', error: '',
}

/** The mic and its status line. Hold to record (pointer, or Space/Enter); the words go to onText. */
function useDictation(bot: string, onText: (t: string) => void) {
  const [st, setSt] = useState<DictationState>({ phase: 'idle', status: '' })
  const ref = useRef<{ d: Dictation; hold: HoldInput } | null>(null)
  const call = useRef({ bot, onText })
  call.current = { bot, onText }

  useEffect(() => {
    const rec = domRecorder()
    const d = createDictation({
      recorder: rec,
      // Always this daemon: a bot on another host is passed as bot@host, which the
      // endpoint only uses as a hint for the words (lib/voice/voice), never to forward the audio.
      transcribe: (audio, signal) => api.transcribe(audio, call.current.bot, { signal }),
      onText: t => call.current.onText(t),
      onState: setSt,
    })
    const hold = createHoldInput(d)
    ref.current = { d, hold }
    // Hidden mid-hold: dropped, as on Talk (a tail already let go is still sent).
    const offHidden = rec.onHidden(() => { d.hide(); hold.reset() })
    // The finger (or the key) can come up anywhere on the page.
    const up = (e: PointerEvent) => hold.pointerUp(e.pointerId)
    const keyUp = (e: KeyboardEvent) => { if (hold.keyUp(e.code)) e.preventDefault() }
    const blur = () => hold.blur()
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
    addEventListener('keyup', keyUp)
    addEventListener('blur', blur)
    return () => {
      offHidden()
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      removeEventListener('keyup', keyUp)
      removeEventListener('blur', blur)
      d.dispose()
      ref.current = null
    }
  }, [])

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    ref.current?.hold.pointerDown(e.pointerId)
  }
  // Space/Enter would also "click" the button: the hold replaces that.
  const onKeyDown = (e: RKeyboardEvent<HTMLElement>) => { if (ref.current?.hold.keyDown(e.code, e.repeat)) e.preventDefault() }
  const onBlur = () => ref.current?.hold.blur()
  return { st, onPointerDown, onKeyDown, onBlur }
}

function MicButton({ bot, onText, disabled, onStatus }: {
  bot: string
  onText: (t: string) => void
  disabled: boolean
  onStatus: (s: string) => void
}) {
  const { st, onPointerDown, onKeyDown, onBlur } = useDictation(bot, onText)
  const status = st.status || STATUS[st.phase]
  useEffect(() => { onStatus(status) }, [status, onStatus])
  useEffect(() => () => onStatus(''), [onStatus]) // gone: no stale line under the box
  const recording = st.phase === 'starting' || st.phase === 'recording'
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(MIC, st.phase === 'recording' && MIC_LISTENING)}
      aria-label={recording ? 'Recording — let go to stop' : st.phase === 'transcribing' ? 'Transcribing' : 'Hold to dictate'}
      aria-pressed={recording}
      disabled={disabled || st.phase === 'transcribing'}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      onContextMenu={e => e.preventDefault()}
      title="Hold to dictate, or hold Space (transcribed on this host)"
    >
      {MIC_SVG}
    </Button>
  )
}

export function MailComposer({ onSend, sending, placeholder, voiceBot }: {
  onSend: (text: string) => Promise<void>
  sending: boolean
  placeholder: string
  /** The bot the message is for, as the send addresses it (bot, or bot@host): the mic's
   *  hint for names. Absent = no mic. */
  voiceBot?: string
}) {
  const [draft, setDraft] = useState('')
  const [micStatus, setMicStatus] = useState('')
  const [settingUp, setSettingUp] = useState(false)
  // No secure page = no microphone at all: no button, and no need to ask the host.
  const canRecord = useRef(micSupported()).current && !!voiceBot
  const avail = usePoll(() => (canRecord ? api.voice() : Promise.resolve(null)), 60_000, [canRecord])
  const choice = micChoice({ secure: canRecord, voiceBot, avail: avail.data })

  const submit = async () => {
    const sent = draft
    const text = sent.trim()
    if (!text || sending) return
    try {
      await onSend(text)
      // Clear only on success, and only what was sent: a transcript that landed meanwhile stays.
      setDraft(d => draftAfterSend(d, sent))
    } catch {
      /* keep the draft; the caller surfaces the error */
    }
  }

  let mic: ReactNode = null
  if (choice !== 'none') {
    mic = choice === 'mic' ? (
      <MicButton bot={voiceBot!} disabled={sending} onStatus={setMicStatus}
        onText={t => setDraft(d => appendTranscript(d, t))} />
    ) : (
      <Button type="button" variant="outline" className={MIC} aria-label="Set up speech" title="Set up speech to text"
        aria-expanded={settingUp} onClick={() => setSettingUp(o => !o)}>
        {MIC_SVG}
      </Button>
    )
  }

  return (
    <div className="mt-2.5">
      <div className="row gap-2 items-end">
        <Textarea
          className="min-h-10 resize-none"
          rows={1}
          placeholder={placeholder}
          value={draft}
          disabled={sending}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit() }
          }}
        />
        {mic}
        <Button disabled={sending || !draft.trim()} onClick={() => void submit()}>
          {sending ? 'sending…' : 'Send'}
        </Button>
      </div>
      {choice === 'mic' && micStatus && <div className="small muted mt-1" aria-live="polite">{micStatus}</div>}
      {choice === 'setup' && settingUp && (
        <div className="mt-2">
          <SpeechSetup onHold={() => setSettingUp(true)} onReady={avail.reload} onClose={() => setSettingUp(false)} />
        </div>
      )}
    </div>
  )
}
