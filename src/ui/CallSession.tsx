// Keep the Talk SDK, thread and native call bridge mounted across dashboard routes.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { safeKV } from '../../packages/talk-sdk/src/browser/prefs.ts'
import { useMuteKey } from '../../packages/talk-sdk/src/ui.ts'
import { APP_LIVE, appBridge, createAppCall, type CallSpeaker } from './app-call.ts'
import { greetingText, greetStep } from './call-greeting.ts'
import { SpeedFigure, speedOf, useCallSpeed } from './components/call-speed.tsx'
import { useShowCallSpeed } from './components/CallSpeedRow.tsx'
import type { TalkBot } from './components/talk-header.tsx'
import { chooseTalkBot } from './talk-bot.ts'
import { autoCallFailed, CALL_MIC_KEY, holdMicStep, readCallMic, routeCallMute, type CallMic } from './talk-chat.ts'
import { useBots } from './useBotList.ts'
import { usePageSDK, type PageSdkHandle } from './usePageSDK.ts'
import { setInCall } from './useReplyAlert.ts'

const kv = safeKV(() => localStorage)
const NO_BOTS: TalkBot[] = []

interface CallSession extends PageSdkHandle<TalkBot> {
  bot: string | null
  ask: boolean
  listed: TalkBot[] | null
  listError: string | null
  callNote: string | null
  onCallFailure: (error: unknown) => void
  speaker: CallSpeaker | null
  onSpeaker: (on: boolean) => void
  callMic: CallMic
  setCallMic: (mode: CallMic) => void
  speedFor: (id: string | undefined, className?: string) => ReactNode
}

/** Exported for tests, which give a made-up session. */
export const CallContext = createContext<CallSession | null>(null)
export function useCallSession() {
  const session = useContext(CallContext)
  if (!session) throw new Error('The call session requires the dashboard provider')
  return session
}

/** The agent a call is live with, or null: for parts drawn anywhere (and in tests with no provider). */
export function useLiveCallBot(): string | null {
  const session = useContext(CallContext)
  return session?.state.live.on ? session.bot : null
}

export function CallSessionProvider({ pathname, talk, children }: { pathname: string; talk: boolean; children: ReactNode }) {
  const query = pathname.split('?')[1] ?? ''
  const queryBot = new URLSearchParams(query).get('bot')
  const list = useBots()
  const listed = list.data?.bots ?? null
  const selection = chooseTalkBot({ query: queryBot, stored: kv.get('sya:talk-bot'), bots: listed })
  const page = usePageSDK<TalkBot>({ profile: 'owner', bot: talk ? selection.bot : null, bots: listed ?? NO_BOTS })
  const { sdk, host, state } = page
  const liveOn = state.live.on
  const bot = liveOn ? state.bot : talk ? selection.bot : null
  useEffect(() => { if (talk && bot) kv.set('sya:talk-bot', bot) }, [bot, talk])
  useEffect(() => {
    if (talk || liveOn) return
    host.releaseMic()
  }, [talk, liveOn, host])

  const callMicRef = useRef<CallMic>('open')
  const [callNote, setCallNote] = useState<string | null>(null)
  useEffect(() => { if (liveOn) setCallNote(null) }, [liveOn])
  const [appCall, setAppCall] = useState<ReturnType<typeof createAppCall>>(null)
  const routeMute = useCallback((on?: boolean) => routeCallMute(sdk, callMicRef.current, on), [sdk])
  useEffect(() => {
    // Dashboard calls keep the same lifetime in a browser and in the app.
    host.setLive(APP_LIVE)
    const call = createAppCall({ bridge: appBridge(window), sdk, host, notice: setCallNote, mute: routeMute })
    setAppCall(call)
    return () => { call?.dispose() }
  }, [sdk, host, routeMute])
  useMuteKey(sdk, { mute: routeMute })

  const [speaker, setSpeaker] = useState<CallSpeaker | null>(null)
  useEffect(() => {
    if (!appCall) return
    const read = () => setSpeaker(appCall.speaker())
    read()
    return appCall.subscribe(read)
  }, [appCall])
  const onSpeaker = (on: boolean) => { appCall?.setSpeaker(on) }

  const [callMic, setCallMicState] = useState<CallMic>(() => readCallMic(kv.get(CALL_MIC_KEY)))
  callMicRef.current = callMic
  const holdArmed = useRef(false)
  const setCallMic = useCallback((mode: CallMic) => {
    setCallMicState(mode)
    kv.set(CALL_MIC_KEY, mode)
    holdArmed.current = false
    if (mode === 'open' && sdk.getState().live.on) {
      // Release a held or latched turn before unmuting so the words are sent.
      void sdk.live.release().catch(() => {}).finally(() => { void sdk.live.mute(false).catch(() => {}) })
    }
  }, [sdk])

  const { phase, startedAt, micMuted, held } = state.live
  const greetedFor = useRef<number | null>(null)
  useEffect(() => {
    const step = greetStep({ liveOn, phase, startedAt, doneFor: greetedFor.current, mode: callMic })
    if (!liveOn) greetedFor.current = null
    if (step === 'none' || step === 'wait') return
    greetedFor.current = startedAt
    if (step === 'greet' && bot) void host.greet(greetingText(bot)).catch(() => {})
  }, [host, bot, liveOn, phase, startedAt, callMic])
  useEffect(() => {
    if (!liveOn) { holdArmed.current = false; return }
    const step = holdMicStep({ mode: callMic, liveOn, micMuted, held, armed: holdArmed.current })
    if (step === 'mute') void sdk.live.mute(true).catch(() => {})
    else if (step === 'arm') holdArmed.current = true
    else if (step === 'to-open') setCallMic('open')
  }, [sdk, liveOn, callMic, micMuted, held, setCallMic])
  useEffect(() => { setInCall(liveOn); return () => setInCall(false) }, [liveOn])

  const onCallFailure = useCallback((error: unknown) => setCallNote(autoCallFailed(error)), [])
  const speedReport = useCallSpeed(sdk, bot)
  const [showSpeed] = useShowCallSpeed()
  const speedFor: CallSession['speedFor'] = (id, className) => {
    const speed = showSpeed ? speedOf(id, state, speedReport) : null
    return speed ? <SpeedFigure speed={speed} report={speedReport} className={className} /> : null
  }

  return (
    <CallContext.Provider value={{
      ...page, bot, ask: !liveOn && selection.ask, listed, listError: list.error,
      callNote, onCallFailure, speaker, onSpeaker, callMic, setCallMic, speedFor,
    }}>
      {children}
    </CallContext.Provider>
  )
}
