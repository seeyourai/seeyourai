// Talk: the owner's page for talking with any bot, by typing or by voice: one view. It is the
// conversation (the thread and its composer, with a push-to-talk mic and Live), the bot's buddy
// small in its header. Tapping the buddy, or starting Live, EXPANDS it: the buddy big, the
// conversation folded to its last lines as captions; ending Live, or making the buddy small,
// folds it back. Audio is transcribed on this computer, the text goes to the bot over the web chat
// channel (thread "voice"), and when expanded the answer is read aloud.
//
// While Live is on, the page IS the chat (components/call-in-chat.tsx): the bubbles keep filling in,
// the composer still sends, the avatar sits in a band at the top, and a small pill in that band
// hangs up, mutes and expands. On the go is the one full-screen page left (components/call-screen.tsx):
// one very large mic for when you are not reading the thread. Its Chat button shows this chat without
// ending the call (a "Return to call" bar leads back to the big mic), and when Live ends the page is
// what it was.
//
// The engine is the talk SDK (packages/talk-sdk), profile 'owner'; this file is the owner's LAYOUT.
//
// PRIVACY: the browser only records. The Web Speech RECOGNITION API is not used on this page,
// because it uploads audio. (speechSynthesis OUTPUT is local.)

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChatComposer, ChatThread, type ChatSender } from '../components/ChatThread.tsx'
import { useChatVoice } from '../components/ChatVoice.tsx'
import { PermissionPrompts } from '../components/PermissionPrompts.tsx'
import { DeviceApprovals } from '../components/DeviceApprovals.tsx'
import { Button } from '../components/ui/button.tsx'
import { navigate, usePathname } from '../hooks.ts'
import { setTalkBot } from '../useReplyAlert.ts'
import { ErrorBox } from '../components/basics.tsx'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { detailsHref, wantsCall, withoutCall } from '../../lib/core/links.ts'
import { autoCallStep, CALL_LAYOUT_KEY, callCaption, callPlace, readCallLayout, type CallLayout, type CallMic } from '../talk-chat.ts'
import { useCallSession } from '../CallSession.tsx'
import {
  CallTimer, LiveNews, LiveSign, MuteButton, Orb, SpeakerButton, useWaitClock,
} from '../../../packages/talk-sdk/src/ui.ts'
import {
  canUseTalkHotkey, createTalkHotkey, HOTKEY_HINTS, isCancelKey, isHotkeyRelease, isSendKey, isTalkHotkey, type TalkHotkey,
} from '../talk-hotkey.ts'
import { SpeechSetup } from '../components/SpeechSetup.tsx'
import { CanvasSplit, useCallCanvas } from '../canvas/CanvasPane.tsx'
import { useCanvasNavigation } from '../canvas/navigation.ts'
import { Captions, micBlocked, MicNote, OwnerStage, PrivacyNote, VoicePanel } from '../components/talk-parts.tsx'
import { TalkHeader, useModelSub } from '../components/talk-header.tsx'
import { CallScreen } from '../components/call-screen.tsx'
import { CallBar, CallInChat, HearingRow, useHearingShown } from '../components/call-in-chat.tsx'
import { avatarStyle } from '../avatar/BotAvatar.tsx'
import { ChatAvatar } from '../avatar/StillAvatar.tsx'
import { BotName } from '../components/bot-badges.tsx'
import { stripMarkers } from '../../chat/view.ts'

/** Page-level prefs (the voice prefs live in the SDK — the SDK's prefs.ts has every key). */
const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))
/** history.state marker of the full-screen entry (see TalkView). */
const FULL_KEY = 'syaTalkFull'
/** The call's own history entry (see BACK below). */
const CALL_KEY = 'syaTalkCall'


// ---------------------------------------------------------------- the view

export function TalkView() {
  const pathname = usePathname()
  const queryBot = new URLSearchParams(pathname.split('?')[1] ?? '').get('bot')
  const {
    sdk, state, lines, live, chatHistory, loadUntil, threadError, avail, reloadAvail, bot, ask, listed, listError,
    callNote, onCallFailure, speaker, onSpeaker, callMic, setCallMic, speedFor,
  } = useCallSession()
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
  const fullNow = useRef(full)
  fullNow.current = full
  /** A bot picked while full: the URL to give the entry back lands on. */
  const baseUrlFix = useRef<string | null>(null)
  const enterFull = () => { setFull(true); kv.set('sya:talk-full', '1') }
  const exitFull = useCallback(() => { setFull(false); kv.set('sya:talk-full', '0') }, [])
  useEffect(() => {
    const marked = !!(history.state as Record<string, unknown> | null)?.[FULL_KEY]
    if (full && !marked && !history.state?.[CALL_KEY]) {
      history.pushState({ ...(history.state as object | null ?? {}), [FULL_KEY]: true }, '', location.href)
    } else if (!full && marked && !history.state?.[CALL_KEY]) {
      history.back() // our entry is on top: consume it (popstate below then finds full already off)
    }
  }, [full])
  useEffect(() => {
    const onPop = () => {
      if (!/^\/talk\/?$/.test(location.pathname)) return
      const marked = !!(history.state as Record<string, unknown> | null)?.[FULL_KEY]
      if (!marked && fullNow.current && !history.state?.[CALL_KEY]) exitFull() // back gesture / button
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
  // Hold to talk with the recording bar (slide to cancel, slide up to lock).
  const { mic, note: voiceNote, onPointerDown, gesture, held, permission, denied } = useChatVoice(sdk, state, avail, true)
  const now = useWaitClock(state.waitStart)
  // Setting up speech: asked for (chat's mic), or under way, or just over.
  const [settingUp, setSettingUp] = useState(false)
  // The conversation's composer: the person is reading there, so its sends are quiet (nothing
  // read aloud). Expanded, the one-line box under the buddy asks like a spoken question.
  const quietSender: ChatSender = useMemo(() => ({
    text: (t, replyTo) => sdk.chat.send(t, { quiet: true, replyTo }),
    files: (f, c, replyTo) => sdk.chat.attach(f, c, { quiet: true, replyTo }),
  }), [sdk])
  // A quoted reply was tapped: bring the original into view and mark it for a moment (as the Chat tab does).
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const goTo = useCallback(async (id: string): Promise<boolean> => {
    if (!(await loadUntil(id))) return false
    const n = Date.now()
    setFocus({ id, n })
    setTimeout(() => setFocus(cur => (cur && cur.id === id && cur.n === n ? null : cur)), 2500)
    return true
  }, [loadUntil])
  const askSender: ChatSender = useMemo(() => ({
    text: t => sdk.chat.send(t),
    files: (f, c) => sdk.chat.attach(f, c),
  }), [sdk])

  // ---- render
  const { phase } = state
  const why = micBlocked(state, avail)
  const blocked = why !== null || !avail?.transcribe.ok || !bot || state.bot !== bot || denied
  const webState = botInfo?.channelStates?.find(c => c.name === 'web')
  const liveOn = state.live.on

  // Keyboard shortcut (Ctrl+Space): hold to record & release to send, or quick tap (<300ms) to toggle.
  const [permNote, setPermNote] = useState<string | null>(null)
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
    if (permNote && (permission !== 'prompt' || phase === 'error' || phase === 'recording')) setPermNote(null)
  }, [permNote, permission, phase])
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
          if (permission === 'prompt') {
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
      if (permission !== 'granted' && sdkRef.current.getState().phase === 'starting') {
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
  }, [hotkeyOk, hotkey, permission])

  const setupEl = <SpeechSetup onHold={() => setSettingUp(true)} onReady={reloadAvail} onClose={() => setSettingUp(false)} />
  // Opened by Call on Home or a bot's page (`call=1` on the address): start Live once, as the
  // header's Call button does, then take the marker off so a reload or Back never calls again.
  const marker = wantsCall(pathname.split('?')[1] ?? '')
  useEffect(() => {
    if (!marker || !wantsCall(location.search)) return
    const mine = !!bot && bot === queryBot
    const ready = mine && state.bot === bot && avail !== null
    const step = listed !== null && !mine ? 'drop' : autoCallStep({
      marker, ready, canLive: sdk.can('live'), liveOn,
      liveBlocked: blocked || !!(liveOn ? null : sdk.live.missing()), alreadyDone: false,
    })
    if (step === 'wait' || step === 'none') return
    navigate(withoutCall(location.pathname + location.search), { replace: true, state: history.state ?? undefined })
    if (step === 'start') void sdk.live.start().catch(onCallFailure)
  }, [marker, bot, queryBot, state.bot, avail, listed, sdk, liveOn, blocked, onCallFailure])
  // Live on the chat folds the buddy (an edge, so a tap in between is kept) and, when it ends, puts
  // the buddy back as it was. On the go's Chat button is the only time the thread is looked away to.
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
  // Open mic is the chat. Switching to it (the pill, or an unmute that leaves On the go) drops
  // "Return to call": there is no second page to return to.
  useEffect(() => { if (callMic === 'open') setChatInCall(false) }, [callMic])
  const chooseMic = useCallback((m: CallMic) => {
    setChatInCall(false) // Open mic is the chat; On the go is its own page. Neither returns to the other.
    setCallMic(m)
  }, [setCallMic])
  // Circle or the large tile, remembered on this browser. Switching never ends the call.
  const [callLayout, setCallLayoutState] = useState<CallLayout>(() => readCallLayout(kv.get(CALL_LAYOUT_KEY)))
  const setCallLayout = useCallback((l: CallLayout) => {
    setCallLayoutState(l)
    kv.set(CALL_LAYOUT_KEY, l)
  }, [])
  // `go` is the full-screen big mic. Everything else live is the chat.
  const place = callPlace({ liveOn, mode: callMic, chatInCall })
  const inChat = place === 'chat'
  const fullScreen = place === 'go'
  // Never during a call: the agent does not move the screen from under a live conversation.
  useCanvasNavigation(!liveOn && !fullScreen && (inChat || !expanded) ? bot : null)
  // The tab's sound stays quiet during a call, and for the bot whose chat is open here.
  useEffect(() => { setTalkBot(bot ?? null); return () => setTalkBot(null) }, [bot])
  // The page behind the On the go screen does not scroll. The chat call scrolls its own thread.
  useEffect(() => {
    if (!fullScreen) return
    const root = document.documentElement
    root.classList.add('overflow-hidden')
    return () => root.classList.remove('overflow-hidden')
  }, [fullScreen])
  // BACK never hangs up. The call holds ONE history entry (marked CALL_KEY). Back from the On the go
  // page opens the chat (Live goes on). Back from the chat shrinks an expanded avatar. Once it is a
  // circle, that Back is spent and the next one can leave. Hanging up pops the entry. Expanding after
  // it was spent pushes it again, so Back shrinks instead of leaving.
  const placeNow = useRef(place)
  placeNow.current = place
  const layoutNow = useRef(callLayout)
  layoutNow.current = callLayout
  const liveNow = useRef(liveOn)
  liveNow.current = liveOn
  const markedCall = () => !!(history.state as Record<string, unknown> | null)?.[CALL_KEY]
  const pushCall = () => {
    if (markedCall()) return
    history.pushState({ ...(history.state as object | null ?? {}), [CALL_KEY]: true }, '', location.href)
  }
  useEffect(() => {
    if (liveOn) pushCall()
    else if (markedCall()) history.back()
  }, [liveOn])
  useEffect(() => {
    if (liveOn && callLayout === 'tile') pushCall()
  }, [liveOn, callLayout])
  useEffect(() => {
    const onPop = () => {
      if (markedCall() || !liveNow.current) return
      if (placeNow.current === 'go') setChatInCall(true)
      else if (layoutNow.current === 'tile') setCallLayout('circle')
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [setCallLayout])
  // Back from the call screen's Chat: the way back to the call has focus.
  const returnRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { if (liveOn && chatInCall) returnRef.current?.focus() }, [liveOn, chatInCall])
  // Whatever is being set up, that the microphone is on is to be seen.
  const micOn = liveOn || phase === 'recording'
  const stageEl = <OwnerStage sdk={sdk} state={state} avail={avail} onPointerDown={onPointerDown} gesture={gesture} now={now}
    setup={!micOn && (settingUp || why === 'no-whisper') ? setupEl : undefined} onMinimize={() => setExpanded(false)} details={details}
    speaker={speaker} onSpeaker={onSpeaker} />
  // The composer's round button while nothing is typed: the same hold-to-talk as the big button
  // (the Send arrow takes its place once there is text, ChatComposer). On the chat call, Mute and
  // Speaker are the call bar's, so the box stays a message box. On the go's chat (Return to call) the
  // Mute stays by the box: unmuting there is Open mic (holdMicStep).
  const miniMic = liveOn ? (inChat ? (callMic === 'open' ? null : <MuteButton small sdk={sdk} state={state} />) : <><SpeakerButton small state={state} speaker={speaker} onToggle={onSpeaker} /><MuteButton small sdk={sdk} state={state} /></>) : mic
  // Just above the composer: the Live sign, the recording bar, or what the page has to say. (What
  // the bot is doing is in the header, and a spoken reply has its own Stop speaking.)
  const miniStatus = liveOn ? <>{inChat && callMic === 'open' ? null : <LiveSign sdk={sdk} state={state} />}<LiveNews state={state} /></>
    : permNote ? <div className="psdk-mini-status" role="status">{permNote}</div>
    : voiceNote(hotkeyHintText) ?? (state.live.end ? <div className="psdk-mini-status"><LiveNews state={state} /></div> : null)
  // The mic-on sign stays in view over a full-screen picture.
  const viewerSign = liveOn ? <LiveSign sdk={sdk} state={state} /> : null
  // On the chat call the controls are one bar just above the composer (thumb height), and it has the
  // agent's Stop: no full-width Stop speaking bar as well.
  const hearingShown = useHearingShown(sdk, state, callMic)
  const callBar = inChat ? (
    <CallBar sdk={sdk} state={state} speaker={speaker} onSpeaker={onSpeaker} mic={callMic} onMic={chooseMic}
      layout={callLayout} onLayout={setCallLayout} />
  ) : null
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
      // Reply (a quote) in a message's menu, as on the Chat tab; the send goes through the SDK with its replyTo.
      replies
      onJumpTo={goTo}
      focus={focus}
      links={sdk.can('links')}
      composerMic={miniMic}
      tail={inChat ? <HearingRow sdk={sdk} state={state} mic={callMic} /> : undefined}
      tailShown={inChat && hearingShown}
      composerNote={(
        <>
          {callBar}
          {settingUp && !micOn && why !== 'insecure' ? setupEl
            : why === 'no-whisper' && !micOn ? <Button type="button" variant="ghost" aria-label="Set up speech" onClick={() => setSettingUp(true)}>Set up speech</Button>
            : miniStatus ?? (why === 'insecure' ? <MicNote /> : null)}
        </>
      )}
      viewerOver={viewerSign}
      // Fill the screen down to the composer (the overlay does its own sizing). During a call the
      // avatar already takes the top, so the list uses whatever height is left (no 60% floor).
      fit={!full}
      fitMinShare={inChat ? 0 : undefined}
      emptyText={`Nothing in ${bot}'s voice thread yet.`}
      lineFooter={l => (l.direction === 'out' ? speedFor(l.id, 'mt-0.5') : null)}
    />
  ) : null
  // A tool permission prompt that arrives in the middle of a call: the same card, bigger. Allow stays behind See more, and nothing said aloud answers it.
  const permEl = bot ? <><PermissionPrompts bot={bot} big={liveOn} /><DeviceApprovals bot={bot} big={liveOn} /></> : null
  const restNotes = (
    <>
      {callNote && <div className="talk-note warn">{callNote}</div>}
      {!listed && listError && <div className="talk-note warn">Couldn't list the agents: {listError}</div>}
      {botInfo && !botInfo.running && (
        <div className="talk-note warn">{botInfo.bot} isn't running. Your message will wait in its "voice" thread until it's back.</div>
      )}
      {botInfo?.running && webState && webState.health === 'not-connected' && (
        <div className="talk-note warn">{botInfo.bot}'s web channel isn't connected, so it may not hear this.</div>
      )}
      {/* From what is observed, never from the launch command alone: a bot whose command does not
          name the web channel can still get these messages typed in (channels/delivery.ts). */}
      {botInfo?.running && botInfo.webServer === false && (
        <div className="talk-note warn">{botInfo.bot} has no web server in its .mcp.json, so it won't receive these messages.</div>
      )}
      {botInfo?.running && botInfo.webServer !== false && botInfo.delivery?.error && (
        <div className="talk-note warn">{botInfo.bot}: {botInfo.delivery.text}</div>
      )}
      {threadError && <ErrorBox error={`voice thread: ${threadError}`} />}
    </>
  )
  const notesEl = <>{permEl}{restNotes}</>
  const onPick = (b: string) => {
    if (b === bot) return
    if (liveOn) navigate(botTabHref(b, 'chat'))
    else pickBot(b)
  }
  const modelSub = useModelSub(bot, botInfo)
  // One header for the chat and the stage, in the page or (full screen) in the overlay. Not during a
  // call on the chat: the call's band has the agent's one picture, its name, the time and what it is
  // doing, and its bar the one End call (a header avatar and phone button would say it all twice).
  const headerEl = inChat ? null : (
    <TalkHeader sdk={sdk} state={state} bots={listed} error={listError} bot={bot} ask={ask} onPick={onPick} model={modelSub}
      liveBlocked={blocked} expanded={expanded} onToggleExpanded={() => setExpanded(e => !e)} full={full} onToggleFull={full ? exitFull : enterFull} hideCall={inChat} />
  )

  // On the go, looking at the chat: one bar leads back to the big mic. Open mic has no second page.
  const returnEl = fullScreen || !chatInCall ? null : (
    <button ref={returnRef} type="button" data-testid="return-to-call" onClick={() => setChatInCall(false)}
      className="flex-none w-full min-h-11 px-4 rounded-[999px] border-0 bg-ok text-(--on-ok) text-lg font-semibold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-2">
      <span>Return to call</span><CallTimer state={state} className="text-(--on-ok)" />
    </button>
  )
  const callCanvas = useCallCanvas(liveOn ? bot : null, THREAD)
  // Expanded, a canvas takes the tile (a shared screen) and the split stays out of the way. Shrunk, the
  // split draws it as it does on any chat: a sheet on a phone, a card beside the thread on a wide screen.
  const canvasInStage = inChat && callLayout === 'tile' && !!(callCanvas.panel || callCanvas.chip)
  const caption = callCaption(lines, t => stripMarkers(stripSuffix(t)))
  const avatarEl = bot ? <ChatAvatar key={bot} live={liveOn} bot={bot} talk={sdk} fallback={<div className="talk-card-orb"><Orb sdk={sdk} state={state} /></div>} /> : null
  const callEl = fullScreen && bot ? (
    <CallScreen sdk={sdk} state={state} bot={bot} name={<BotName bot={bot} />} colors={avatarStyle(bot)}
      avatar={avatarEl}
      caption={caption} speed={speedFor(caption?.id, 'w-full')}
      speaker={speaker} onSpeaker={onSpeaker} onChat={() => setChatInCall(true)} notes={notesEl} mic={callMic} onMic={chooseMic} canvas={callCanvas.panel} canvasChip={callCanvas.chip} />
  ) : null
  const threadEl = inChat && bot && avatarEl ? (
    <CallInChat sdk={sdk} state={state} bot={bot} colors={avatarStyle(bot)}
      avatar={avatarEl} mic={callMic} layout={callLayout} onLayout={setCallLayout} full={full} onExitFull={exitFull}
      canvas={canvasInStage ? callCanvas.panel : undefined} canvasChip={canvasInStage ? callCanvas.chip : undefined}>
      {chatEl}
    </CallInChat>
  ) : !expanded ? chatEl : (
    <>
      {stageEl}
      <Captions lines={lines} bot={bot} onOpen={() => setExpanded(false)} />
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
  )

  return (
    <>
    <div className={`talk${inChat ? ' is-call' : ''}`} inert={fullScreen || undefined}>
      {!full && returnEl}
      {!full && headerEl}
      {!full && (fullScreen ? restNotes : notesEl)}
      {/* One wrapper either way, so the thread (a half-typed message, a staged
          picture, a recording) survives going in and out of full screen. */}
      <div className={`${full ? 'talk-full' : 'talk-body'} ${expanded ? 'is-expanded' : 'is-thread'}`} role={full ? 'dialog' : undefined}
        aria-label={full ? `Talk with ${bot ?? 'an agent'}` : undefined}>
        {full && returnEl}
        {full && headerEl}
        {full && (fullScreen ? restNotes : notesEl)}
        <CanvasSplit bot={bot} thread={THREAD} full={full} call={fullScreen || canvasInStage}>
          <div className="talk-main">
            {threadEl}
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
