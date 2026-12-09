// Talk: the owner's page for talking with any bot, by typing or by voice: one view. It is the
// conversation (the thread and its composer, with a push-to-talk mic and Live), the bot's buddy
// small in its header. Tapping the buddy, or starting Live, EXPANDS it: the buddy big, the
// conversation folded to its last lines as captions; ending Live, or making the buddy small,
// folds it back. Audio is transcribed on this host, the text goes to the bot over the web chat
// channel (thread "voice"), and when expanded the answer is read aloud.
//
// While Live is on the page is a CALL SCREEN instead (components/call-screen.tsx), as a phone's: the
// page under it stays as it was (inert), its Chat button shows the conversation without ending the
// call (a "Return to call" bar on top leads back), and when Live ends the page is what it was.
//
// The engine is the talk SDK (packages/talk-sdk), profile 'owner'; this file is the owner's LAYOUT.
//
// PRIVACY: the browser only records. The Web Speech RECOGNITION API is not used on this page,
// because it uploads audio. (speechSynthesis OUTPUT is local.)

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { ChatComposer, ChatThread, type ChatSender } from '../components/ChatThread.tsx'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { setInCall, setTalkBot } from '../useReplyAlert.ts'
import { ErrorBox } from '../components/basics.tsx'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import { detailsHref, wantsCall, withoutCall } from '../links.ts'
import { autoCallFailed, autoCallStep, CALL_MIC_KEY, callCaption, holdMicStep, readCallMic, routeCallMute, talkScreen, type CallMic } from '../talk-chat.ts'
import {
  CallTimer, HoldButton, LiveNews, LiveSign, LockHint, MicIcon, MINI_ICON, MuteButton, Orb, RECORDING_WORDS, RecordingBar, SpeakerButton,
  useHoldGesture, useHoldToTalk, useMuteKey, useWaitClock,
} from '../../../packages/talk-sdk/src/ui.ts'
import {
  canUseTalkHotkey, createTalkHotkey, HOTKEY_HINTS, isCancelKey, isHotkeyRelease, isSendKey, isTalkHotkey, type TalkHotkey,
} from '../talk-hotkey.ts'
import { usePageSDK } from '../usePageSDK.ts'
import { greetingText, greetStep } from '../call-greeting.ts'
import { appBridge, createAppCall, type AppCall, type CallSpeaker } from '../app-call.ts'
import { chooseTalkBot } from '../talk-bot.ts'
import { SpeechSetup } from '../components/SpeechSetup.tsx'
import { CanvasSplit, useCallCanvas } from '../canvas/CanvasPane.tsx'
import { Captions, micBlocked, micOffWords, MicNote, OwnerStage, PrivacyNote, StopSpeaking, VoicePanel } from '../components/talk-parts.tsx'
import { TalkHeader, useModelSub, type TalkBot } from '../components/talk-header.tsx'
import { CallScreen } from '../components/call-screen.tsx'
import { useShowCallSpeed } from '../components/CallSpeedRow.tsx'
import { SpeedFigure, speedOf, useCallSpeed } from '../components/call-speed.tsx'
import { avatarStyle, BotAvatar } from '../avatar/BotAvatar.tsx'
import { BotName } from '../components/bot-badges.tsx'
import { stripMarkers } from '../../lib/channels/chat-markers.ts'

/** Page-level prefs (the voice prefs live in the SDK — the SDK's prefs.ts has every key). */
const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))
/** history.state marker of the full-screen entry (see TalkView). */
const FULL_KEY = 'syaTalkFull'
/** The call screen's own history entry (see BACK on the call screen below). */
const CALL_KEY = 'syaTalkCall'

const NO_BOTS: TalkBot[] = []
/** The composer's mic keeps one picture through a spoken reply: holding it interrupts, so it is still a mic. */
const MIC_ICONS = { ...MINI_ICON, speaking: <MicIcon /> }

// ---------------------------------------------------------------- the view

export function TalkView() {
  const pathname = usePathname()
  const queryBot = new URLSearchParams(pathname.split('?')[1] ?? '').get('bot')
  // The list loads beside the page, never in front of it: only the picker and the notes need it.
  const list = usePoll(() => api.bots(), 30_000)
  const listed: TalkBot[] | null = list.data?.bots ?? null
  const bots = listed ?? NO_BOTS
  const { bot, ask } = chooseTalkBot({ query: queryBot, stored: kv.get('sya:talk-bot'), bots: listed })
  useEffect(() => { if (bot) kv.set('sya:talk-bot', bot) }, [bot])
  const botInfo = listed?.find(b => b.bot === bot)
  const details = bot ? detailsHref(bot) : null

  // Expanded: the buddy big, the conversation folded to captions. Not remembered: Talk opens on
  // the conversation. (An old `?mode=` on the address is ignored.)
  const [expanded, setExpanded] = useState(false)
  // Full screen is a fixed overlay, never the Fullscreen API, so the phone's status bar stays.
  // Remembered per device.
  //
  // BACK: entering pushes ONE history entry (same URL, marked FULL_KEY), so Android's back
  // gesture leaves full screen and not /talk. A marked entry is never pushed twice, and the
  // ✕/Escape exit pops its own.
  const [full, setFull] = useState(() => kv.get('sya:talk-full') === '1')
  const fullRef = useRef<HTMLDivElement | null>(null)
  const fullNow = useRef(full)
  fullNow.current = full
  /** A bot picked while full: the URL to give the entry back lands on. */
  const baseUrlFix = useRef<string | null>(null)
  const enterFull = () => { setFull(true); kv.set('sya:talk-full', '1') }
  const exitFull = useCallback(() => { setFull(false); kv.set('sya:talk-full', '0') }, [])
  useEffect(() => {
    const marked = !!(history.state as Record<string, unknown> | null)?.[FULL_KEY]
    if (full && !marked) {
      history.pushState({ ...(history.state as object | null ?? {}), [FULL_KEY]: true }, '', location.href)
    } else if (!full && marked) {
      history.back() // our entry is on top: consume it (popstate below then finds full already off)
    }
  }, [full])
  useEffect(() => {
    const onPop = () => {
      const marked = !!(history.state as Record<string, unknown> | null)?.[FULL_KEY]
      if (!marked && fullNow.current) exitFull() // back gesture / button
      if (!marked && baseUrlFix.current) {
        // The bot changed while full; the entry under ours still names the old one.
        const url = baseUrlFix.current
        baseUrlFix.current = null
        history.replaceState(history.state, '', url)
        dispatchEvent(new PopStateEvent('popstate'))
      }
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [exitFull])
  const pickBot = (b: string) => {
    const url = `/talk?bot=${encodeURIComponent(b)}`
    if (fullNow.current && (history.state as Record<string, unknown> | null)?.[FULL_KEY]) {
      // Swap the bot IN our entry (a push would read as leaving full screen).
      history.replaceState(history.state, '', url)
      baseUrlFix.current = url
      dispatchEvent(new PopStateEvent('popstate'))
    } else navigate(url)
  }
  useEffect(() => {
    if (!full) return
    const root = document.documentElement
    root.classList.add('talk-full-on') // the page behind must not scroll
    // The status bar stays: colour it like the overlay.
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const prevTheme = meta?.content ?? null
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim()
    if (meta && bg) meta.content = bg
    const onKey = (e: KeyboardEvent) => {
      // Escape closes the picture viewer / bot list first.
      if (e.key === 'Escape' && !document.querySelector('.chat-viewer, .talk-picker-list, .talk-menu-list, .call-screen')) exitFull()
    }
    addEventListener('keydown', onKey)
    return () => {
      root.classList.remove('talk-full-on')
      if (meta && prevTheme !== null) meta.content = prevTheme
      removeEventListener('keydown', onKey)
    }
  }, [full, exitFull])
  // ---- the engine
  const { sdk, host, state, lines, live, chatHistory, threadError, avail, reloadAvail } = usePageSDK<TalkBot>({ profile: 'owner', bot, bots, onSelectBot: pickBot })
  // In the Android app, Live is a phone call (app-call.ts); in a browser this does nothing.
  const [callNote, setCallNote] = useState<string | null>(null)
  const [appCall, setAppCall] = useState<AppCall | null>(null)
  // A Mute or Unmute from outside the call screen's buttons (the call notification, the M key). In
  // On the go it is the big mic's tap (goMuteStep): Unmute turns the mic on (latched), Mute SENDS
  // what was said and turns it off, never drops it. In Open mic it is Live's own mute.
  const callMicRef = useRef<CallMic>('open')
  const routeMute = useCallback((on?: boolean) => routeCallMute(sdk, callMicRef.current, on), [sdk])
  useEffect(() => {
    const call = createAppCall({ bridge: appBridge(window), sdk, host, notice: setCallNote, mute: routeMute })
    setAppCall(call)
    return () => { call?.dispose(); setAppCall(null) }
  }, [sdk, host, routeMute])
  // The call's speaker, as the app reports it (null: a browser, an older app, or no call on).
  const [speaker, setSpeaker] = useState<CallSpeaker | null>(null)
  useEffect(() => {
    if (!appCall) { setSpeaker(null); return }
    const read = () => setSpeaker(appCall.speaker())
    read()
    return appCall.subscribe(read)
  }, [appCall])
  const onSpeaker = useCallback((on: boolean) => { appCall?.setSpeaker(on) }, [appCall])
  // Hold to talk with the recording bar (slide to cancel, slide up to lock), and M mutes the mic in Live.
  const { onPointerDown, gesture } = useHoldToTalk(sdk, { gesture: true })
  const held = useHoldGesture(gesture)
  useMuteKey(sdk, { mute: routeMute })
  const now = useWaitClock(state.waitStart)
  // How fast each spoken turn was answered (call-speed.tsx): under the bot's line, tap for where the time went.
  const speedReport = useCallSpeed(sdk, bot)
  const [showSpeed] = useShowCallSpeed() // hidden unless this device turned it on (Appearance); timings are kept regardless
  const speedFor = (id: string | undefined, className?: string) => {
    if (!showSpeed) return null
    const sp = speedOf(id, state, speedReport)
    return sp ? <SpeedFigure speed={sp} report={speedReport} {...(className ? { className } : {})} /> : null
  }
  // Setting up speech: asked for (chat's mic), or under way, or just over.
  const [settingUp, setSettingUp] = useState(false)
  // The conversation's composer: the person is reading there, so its sends are quiet (nothing
  // read aloud). Expanded, the one-line box under the buddy asks like a spoken question.
  const quietSender: ChatSender = useMemo(() => ({
    text: t => sdk.chat.send(t, { quiet: true }),
    files: (f, c) => sdk.chat.attach(f, c, { quiet: true }),
  }), [sdk])
  const askSender: ChatSender = useMemo(() => ({
    text: t => sdk.chat.send(t),
    files: (f, c) => sdk.chat.attach(f, c),
  }), [sdk])

  // ---- render
  const { phase } = state
  const why = micBlocked(state, avail)
  const blocked = why !== null || !avail?.transcribe.ok || !bot
  const webState = botInfo?.channelStates?.find(c => c.name === 'web')
  const liveOn = state.live.on

  // Keyboard shortcut (Ctrl+Space): hold to record & release to send, or quick tap (<300ms) to toggle.
  const micPermRef = useRef<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown')
  const [permNote, setPermNote] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let permStatus: PermissionStatus | null = null
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined
    if (!perms?.query) return
    void perms.query({ name: 'microphone' as PermissionName }).then(st => {
      if (cancelled) return
      permStatus = st
      const sync = () => {
        micPermRef.current = st.state
        if (st.state !== 'prompt') setPermNote(null)
      }
      sync()
      st.onchange = sync
    }).catch(() => { /* permissions API unavailable for microphone */ })
    return () => {
      cancelled = true
      if (permStatus) permStatus.onchange = null
    }
  }, [])
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  const gestureRef = useRef(gesture)
  gestureRef.current = gesture
  const hotkeyRef = useRef<TalkHotkey | null>(null)
  if (!hotkeyRef.current) {
    hotkeyRef.current = createTalkHotkey({ now: () => Date.now() }, action => {
      if (action === 'start') {
        gestureRef.current.down(null)
        void sdkRef.current.talk.start().catch(() => {
          gestureRef.current.reset()
          hotkeyRef.current?.ended()
        })
      } else if (action === 'stop') {
        gestureRef.current.up()
      } else {
        gestureRef.current.escape()
      }
    })
  }
  const hotkey = hotkeyRef.current
  const hotkeyHintText = useSyncExternalStore(hotkey.subscribe, hotkey.getHint, hotkey.getHint)
  useEffect(() => {
    if (!held.active && hotkey.getPhase() !== 'idle') hotkey.ended()
  }, [held.active, hotkey])
  useEffect(() => {
    if (permNote && (phase === 'error' || phase === 'recording')) setPermNote(null)
  }, [permNote, phase])
  const hotkeyBusy = phase === 'transcribing' || phase === 'sending' || phase === 'waiting'
  const hotkeyOk = canUseTalkHotkey({ bot, expanded, liveOn, blocked, busy: hotkeyBusy })
  useEffect(() => {
    if (!hotkeyOk) {
      if (hotkey.getPhase() !== 'idle') hotkey.escape()
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const p = hotkey.getPhase()
      if (isTalkHotkey(e)) {
        e.preventDefault()
        if (e.repeat) return
        if (p === 'idle') {
          if (gestureRef.current.getView().active) return
          if (micPermRef.current === 'prompt') {
            setPermNote(HOTKEY_HINTS.permission)
            void sdkRef.current.talk.start().catch(() => { setPermNote(null) })
            void sdkRef.current.talk.cancel().catch(() => { /* */ })
            return
          }
          setPermNote(null)
        }
        hotkey.down()
        return
      }
      if (isSendKey(e, p)) {
        e.preventDefault()
        e.stopPropagation()
        hotkey.enter()
        return
      }
      if (isCancelKey(e, p)) {
        e.preventDefault()
        e.stopPropagation()
        hotkey.escape()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const p = hotkey.getPhase()
      if (!isHotkeyRelease(e, p)) return
      e.preventDefault()
      if (micPermRef.current !== 'granted' && sdkRef.current.getState().phase === 'starting') {
        hotkey.escape()
        return
      }
      hotkey.up()
    }
    const onHidden = () => { if (document.hidden) hotkey.hidden() }
    const onBlur = () => hotkey.blur()
    addEventListener('keydown', onKeyDown, true)
    addEventListener('keyup', onKeyUp, true)
    addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      removeEventListener('keydown', onKeyDown, true)
      removeEventListener('keyup', onKeyUp, true)
      removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [hotkeyOk, hotkey])

  const setupEl = <SpeechSetup onHold={() => setSettingUp(true)} onReady={reloadAvail} onClose={() => setSettingUp(false)} />
  // Opened by Call on Home or a bot's page (`call=1` on the address): start Live once, as the
  // header's Call button does, then take the marker off so a reload or Back never calls again.
  const autoCalled = useRef<string | null>(null)
  const marker = wantsCall(pathname.split('?')[1] ?? '')
  useEffect(() => {
    if (!marker) return
    const mine = !!bot && bot === queryBot
    const ready = mine && avail !== null
    const step = listed !== null && !mine ? 'drop' : autoCallStep({
      marker, ready, canLive: sdk.can('live'), liveOn,
      liveBlocked: blocked || !!(liveOn ? null : sdk.live.missing()), alreadyDone: autoCalled.current === bot,
    })
    if (step === 'wait' || step === 'none') return
    if (step === 'start') {
      autoCalled.current = bot
      // Never a silent failure: what stopped it is said, and the header's Call is there to try again.
      void sdk.live.start().catch((err: unknown) => setCallNote(autoCallFailed(err)))
    }
    navigate(withoutCall(location.pathname + location.search), { replace: true, state: history.state ?? undefined })
  }, [marker, bot, queryBot, avail, listed, sdk, liveOn, blocked])
  // Live is the call screen. Under it the page shows the conversation (what the call screen's Chat
  // opens), and when Live ends it is put back as it was: the buddy big or small (an edge, so a tap
  // in between is kept).
  const [chatInCall, setChatInCall] = useState(false)
  const wasLive = useRef(liveOn)
  const expandedBefore = useRef(expanded)
  useEffect(() => {
    if (liveOn === wasLive.current) return
    wasLive.current = liveOn
    setChatInCall(false)
    if (liveOn) {
      setExpanded(e => { expandedBefore.current = e; return false })
    } else setExpanded(expandedBefore.current)
  }, [liveOn])
  const screen = talkScreen({ liveOn, chatInCall })
  // The tab's sound stays quiet during a call, and for the bot whose chat is open here.
  useEffect(() => { setInCall(liveOn); return () => setInCall(false) }, [liveOn])
  useEffect(() => { setTalkBot(bot ?? null); return () => setTalkBot(null) }, [bot])
  // The call screen's microphone: Open mic or On the go (remembered on this browser; the earlier
  // Hold to talk's stored value reads as On the go). Switching never ends the call. In On the go the
  // mic stays muted except while the big mic has it on, held or latched (holdMicStep): muted as the
  // call starts; the call notification and the M key go through routeMute above; and an unmute from
  // anywhere else with nothing held (the chat view's Mute) switches back to Open mic.
  const [callMic, setCallMicState] = useState<CallMic>(() => readCallMic(kv.get(CALL_MIC_KEY)))
  callMicRef.current = callMic
  const holdArmed = useRef(false)
  const setCallMic = useCallback((m: CallMic) => {
    setCallMicState(m)
    kv.set(CALL_MIC_KEY, m)
    holdArmed.current = false
    if (m === 'open' && sdk.getState().live.on) {
      // (A turn the big mic has on, held or latched, is let go first: it sends what was said.)
      void sdk.live.release().catch(() => {}).finally(() => { void sdk.live.mute(false).catch(() => { /* off by now */ }) })
    }
  }, [sdk])
  // The bot speaks first (call-greeting.ts): once the call listens for the first time, one short spoken
  // line says who it is and asks what's up. Decided once per call (by when
  // its Live went on), so the page rendering again never repeats it; hold-to-talk and a person who is
  // already talking are skipped. host.greet() speaks it as a bot's reply is spoken, so it is talked over
  // the same way, and drops itself if the call is no longer listening.
  const greetedFor = useRef<number | null>(null)
  const livePhase = state.live.phase
  const liveStartedAt = state.live.startedAt ?? null
  useEffect(() => {
    const step = greetStep({ liveOn, phase: livePhase, startedAt: liveStartedAt, doneFor: greetedFor.current, mode: callMic })
    if (step === 'none' || step === 'wait') return
    greetedFor.current = liveStartedAt
    if (step === 'skip' || !bot) return
    void host.greet(greetingText(bot)).catch(() => { /* a greeting is a bonus: never an error on the call */ })
  }, [sdk, host, bot, liveOn, livePhase, liveStartedAt, callMic])
  const { micMuted, held: liveHeld } = state.live
  useEffect(() => {
    if (!liveOn) { holdArmed.current = false; return }
    const step = holdMicStep({ mode: callMic, liveOn, micMuted, held: liveHeld, armed: holdArmed.current })
    if (step === 'mute') void sdk.live.mute(true).catch(() => { /* off by now */ })
    else if (step === 'arm') holdArmed.current = true
    else if (step === 'to-open') setCallMic('open')
  }, [sdk, liveOn, callMic, micMuted, liveHeld, setCallMic])
  // The page behind the call screen does not scroll.
  useEffect(() => {
    if (screen !== 'call') return
    const root = document.documentElement
    root.classList.add('overflow-hidden')
    return () => root.classList.remove('overflow-hidden')
  }, [screen])
  // BACK on the call screen (Android's gesture) never hangs up: as full screen does, the call
  // screen holds ONE history entry (marked CALL_KEY), and Back takes it and only looks away, to
  // the conversation (Chat), with Live going on. Leaving the call screen any other way pops its own.
  // (Escape does nothing there: full screen's Escape skips it, and End call is the only way out.)
  useEffect(() => {
    const marked = !!(history.state as Record<string, unknown> | null)?.[CALL_KEY]
    if (screen === 'call' && !marked) {
      history.pushState({ ...(history.state as object | null ?? {}), [CALL_KEY]: true }, '', location.href)
    } else if (screen !== 'call' && marked) {
      history.back()
    }
  }, [screen])
  const screenNow = useRef(screen)
  screenNow.current = screen
  useEffect(() => {
    const onPop = () => {
      const marked = !!(history.state as Record<string, unknown> | null)?.[CALL_KEY]
      if (!marked && screenNow.current === 'call') setChatInCall(true)
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  // Back from the call screen's Chat: the way back to the call has focus.
  const returnRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { if (liveOn && chatInCall) returnRef.current?.focus() }, [liveOn, chatInCall])
  // Whatever is being set up, that the microphone is on is to be seen.
  const micOn = liveOn || phase === 'recording'
  const stageEl = <OwnerStage sdk={sdk} state={state} avail={avail} onPointerDown={onPointerDown} gesture={gesture} now={now}
    setup={!micOn && (settingUp || why === 'no-whisper') ? setupEl : undefined} onMinimize={() => setExpanded(false)} details={details}
    speaker={speaker} onSpeaker={onSpeaker} />
  // The composer's round button while nothing is typed: the same hold-to-talk as the big button
  // (the Send arrow takes its place once there is text, ChatComposer). During Live it is the mic's mute,
  // with the call's speaker beside it when the app can switch it.
  const miniWhy = why === 'insecure' ? micOffWords() : null
  const miniMic = liveOn ? <><SpeakerButton small state={state} speaker={speaker} onToggle={onSpeaker} /><MuteButton small sdk={sdk} state={state} /></> : why === 'no-whisper' ? (
    <button type="button" className="psdk-mini idle" aria-label="Set up speech" title="Set up speech" aria-expanded={settingUp} onClick={() => setSettingUp(o => !o)}>
      <MicIcon />
    </button>
  ) : (
    // (The lock rises out of the top of the button's own box.)
    <span className="psdk-anchor"><HoldButton small sdk={sdk} state={state} icons={MIC_ICONS} onPointerDown={onPointerDown} disabled={blocked} why={miniWhy} title="Hold to talk (Ctrl+Space)" /><LockHint gesture={gesture} /></span>
  )
  // Just above the composer: the Live sign, the recording bar, or what the page has to say. (What
  // the bot is doing is in the header, and a spoken reply has its own Stop speaking.)
  const recordingWords = hotkeyHintText ? { ...RECORDING_WORDS, escape: hotkeyHintText } : RECORDING_WORDS
  const miniStatus = liveOn ? <><LiveSign sdk={sdk} state={state} /><LiveNews state={state} /></>
    : held.active || held.cancelled ? <div className="talk-mini-bar"><RecordingBar gesture={gesture} words={recordingWords} /></div>
    : permNote ? <div className="psdk-mini-status" aria-live="polite">{permNote}</div>
    : state.status ? <div className="psdk-mini-status" aria-live="polite">{state.status}</div>
    : state.live.end ? <div className="psdk-mini-status"><LiveNews state={state} /></div> : null
  // The mic-on sign stays in view over a full-screen picture.
  const viewerSign = liveOn ? <LiveSign sdk={sdk} state={state} /> : null
  const chatEl = bot ? (
    <ChatThread
      bot={bot}
      thread={THREAD}
      lines={lines}
      history={chatHistory}
      live={live ? undefined : false}
      composer={sdk.can('typing')}
      attach={sdk.can('attach')}
      sender={quietSender}
      formatText={l => stripSuffix(l.text)}
      youLabel="you"
      // 👍 and the picker — whatever the profile allows (the SDK's profiles.ts, 'react').
      reactions={sdk.can('react')}
      reactor={(id, emoji, remove) => sdk.chat.react(id, emoji, remove)}
      links={sdk.can('links')}
      composerMic={miniMic}
      composerNote={(
        <>
          <StopSpeaking sdk={sdk} state={state} />
          {settingUp && !micOn && why !== 'insecure' ? setupEl : miniStatus ?? (why === 'insecure' ? <MicNote /> : null)}
        </>
      )}
      viewerOver={viewerSign}
      // Fill the screen down to the composer (the overlay does its own sizing).
      fit={!full}
      emptyText={`Nothing in ${bot}'s voice thread yet.`}
      lineFooter={l => (l.direction === 'out' ? speedFor(l.id, 'mt-0.5') : null)}
    />
  ) : null
  const notesEl = (
    <>
      {callNote && <div className="talk-note warn">{callNote}</div>}
      {!listed && list.error && <div className="talk-note warn">Couldn't list the agents: {list.error}</div>}
      {botInfo && !botInfo.running && (
        <div className="talk-note warn">{botInfo.bot} isn't running. Your message will wait in its "voice" thread until it's back.</div>
      )}
      {botInfo?.running && webState && webState.health === 'not-connected' && (
        <div className="talk-note warn">{botInfo.bot}'s web channel isn't connected, so it may not hear this.</div>
      )}
      {/* From what is observed, never from the launch command alone: a bot whose command does not
          name the web channel can still get these messages typed in (lib/channels/delivery.ts). */}
      {botInfo?.running && botInfo.webServer === false && (
        <div className="talk-note warn">{botInfo.bot} has no web server in its .mcp.json, so it won't receive these messages.</div>
      )}
      {botInfo?.running && botInfo.webServer !== false && botInfo.delivery?.error && (
        <div className="talk-note warn">{botInfo.bot}: {botInfo.delivery.text}</div>
      )}
      {threadError && <ErrorBox error={`voice thread: ${threadError}`} />}
    </>
  )
  const onPick = (b: string) => { void sdk.bots.select(b).catch(() => { /* not in the roster any more */ }) }
  const modelSub = useModelSub(bot, botInfo)
  // One header for the chat and the stage, in the page or (full screen) in the overlay.
  const headerEl = (
    <TalkHeader sdk={sdk} state={state} bots={listed} error={list.error} bot={bot} ask={ask} onPick={onPick} model={modelSub}
      liveBlocked={blocked} expanded={expanded} onToggleExpanded={() => setExpanded(e => !e)} full={full} onToggleFull={full ? exitFull : enterFull} />
  )

  // In a call, looking at the conversation: one bar on top leads back to the call screen (a phone's "return to call").
  const returnEl = liveOn && chatInCall ? (
    <button ref={returnRef} type="button" data-testid="return-to-call" onClick={() => setChatInCall(false)}
      className="flex-none w-full min-h-11 px-4 rounded-[999px] border-0 bg-ok text-(--on-ok) text-lg font-semibold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-2">
      <span>Return to call</span><CallTimer state={state} className="text-(--on-ok)" />
    </button>
  ) : null
  const callCanvas = useCallCanvas(screen === 'call' ? bot : null, THREAD)
  const caption = callCaption(lines, t => stripMarkers(stripSuffix(t)))
  const callEl = screen === 'call' && bot ? (
    <CallScreen sdk={sdk} state={state} bot={bot} name={<BotName bot={bot} />} colors={avatarStyle(bot)}
      avatar={<BotAvatar key={bot} bot={bot} talk={sdk} fallback={<div className="talk-card-orb"><Orb sdk={sdk} state={state} /></div>} />}
      caption={caption} speed={speedFor(caption?.id, 'w-full')}
      speaker={speaker} onSpeaker={onSpeaker} onChat={() => setChatInCall(true)} notes={notesEl} mic={callMic} onMic={setCallMic} canvas={callCanvas.panel} canvasChip={callCanvas.chip} />
  ) : null

  return (
    <>
    <div className="talk" inert={screen === 'call'}>
      {!full && returnEl}
      {!full && headerEl}
      {!full && notesEl}
      {/* One wrapper either way, so the thread (a half-typed message, a staged
          picture, a recording) survives going in and out of full screen. */}
      <div ref={fullRef} className={`${full ? 'talk-full' : 'talk-body'} ${expanded ? 'is-expanded' : 'is-thread'}`} role={full ? 'dialog' : undefined}
        aria-label={full ? `Talk with ${bot ?? 'an agent'}` : undefined}>
        {full && returnEl}
        {full && headerEl}
        {full && notesEl}
        <CanvasSplit bot={bot} thread={THREAD} full={full} call={screen === 'call'}>
          <div className="talk-main">
            {!expanded ? chatEl : (
              <>
                {stageEl}
                <Captions lines={lines} bot={bot} onOpen={() => setExpanded(false)} />
                <StopSpeaking sdk={sdk} state={state} />
                {bot && (
                  <ChatComposer
                    className="talk-type"
                    bot={bot}
                    thread={THREAD}
                    composer
                    singleLine
                    placeholder={`Or type to ${bot}`}
                    sender={askSender}
                  />
                )}
                <VoicePanel sdk={sdk} state={state} live={live} />
                <PrivacyNote state={state} />
              </>
            )}
          </div>
        </CanvasSplit>
        {/* Below the part that scrolls, so it is on screen for as long as the mic is on. (The conversation has it at its composer.) */}
        {expanded && <LiveSign sdk={sdk} state={state} className="talk-sign" />}
      </div>
    </div>
    {callEl}
    </>
  )
}
