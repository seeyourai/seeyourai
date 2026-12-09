import { MicIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TAP_HINT } from '../../../packages/talk-sdk/src/browser/recorder.ts'
import type { HoldGesture } from '../../../packages/talk-sdk/src/browser/hold-gesture.ts'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { LockHint, RECORDING_WORDS, RecordingBar, useHoldGesture, useHoldToTalk } from '../../../packages/talk-sdk/src/ui.ts'
import type { VoiceAvailability } from '../api.ts'
import { CHAT_BUTTON_SIZE } from './ChatThread.tsx'
import { Button } from './ui/button.tsx'

type MicPermission = PermissionState | 'unknown'

export function ChatMicButton({ onPointerDown, keys, gesture, recording = false }: {
  onPointerDown: React.PointerEventHandler<HTMLButtonElement>
  keys?: Pick<React.ComponentProps<'button'>, 'onKeyDown' | 'onKeyUp' | 'onBlur'>
  gesture?: HoldGesture
  recording?: boolean
}) {
  return (
    <span className="psdk-anchor flex-none">
      <Button type="button" size="icon-lg" className={`chat-mic ${CHAT_BUTTON_SIZE} touch-none select-none [-webkit-touch-callout:none]`}
        aria-label="Hold to record a voice message" aria-pressed={recording}
        onPointerDown={onPointerDown} onContextMenu={e => e.preventDefault()} {...keys}>
        <MicIcon aria-hidden="true" />
      </Button>
      {gesture && <LockHint gesture={gesture} />}
    </span>
  )
}

/** The dashboard's two chat surfaces share the same SDK hold and recording bar. */
export function useChatVoice(sdk: PageSDK<SdkBot>, state: SdkState, avail: VoiceAvailability | null, globalSpace = false) {
  const { onPointerDown, gesture, keys } = useHoldToTalk(sdk, { gesture: true, globalSpace })
  const held = useHoldGesture(gesture)
  const [permission, setPermission] = useState<MicPermission>('unknown')
  useEffect(() => {
    if (!state.mic) return
    const perms = navigator.permissions
    if (!perms?.query) return
    let disposed = false
    let status: PermissionStatus | undefined
    const update = () => { if (status) setPermission(status.state) }
    void perms.query({ name: 'microphone' as PermissionName }).then(result => {
      if (disposed) return
      status = result
      update()
      status.addEventListener('change', update)
    }).catch(() => { /* Some browsers only reveal permission when getUserMedia is called. */ })
    return () => {
      disposed = true
      status?.removeEventListener('change', update)
    }
  }, [state.mic])

  const tapped = state.status === TAP_HINT
  const [hint, setHint] = useState(false)
  useEffect(() => {
    setHint(tapped)
    if (!tapped) return
    const timer = setTimeout(() => setHint(false), 1800)
    return () => clearTimeout(timer)
  }, [tapped])

  // On browsers without a microphone permission query, use the recorder's denial.
  const denied = permission === 'denied' || (permission === 'unknown' && state.status.startsWith('Microphone blocked (NotAllowedError)'))
  const available = state.mic && !!state.bot && !!avail?.transcribe.ok && !sdk.refusal('talk.start') && !denied
  const mic = available ? <ChatMicButton onPointerDown={onPointerDown} keys={keys} gesture={gesture} recording={state.phase === 'recording'} /> : null
  const status = tapped ? (hint ? 'Hold to record' : '') : state.status
  const note = (escapeHint?: string | null) => held.active || held.cancelled
    ? <div className="talk-mini-bar"><RecordingBar gesture={gesture} words={escapeHint ? { ...RECORDING_WORDS, escape: escapeHint } : RECORDING_WORDS} /></div>
    : status ? <div className="psdk-mini-status" role="status">{status}</div> : null

  return { mic, note, held, gesture, onPointerDown, permission, denied }
}
