// Talk: the owner's push-to-talk and chat page, with any bot. The audio is transcribed on
// this host, the text goes to the bot over the web chat channel (thread "voice"), and the
// answer appears here and is read aloud.
//
// The engine is the talk SDK (packages/talk-sdk), profile 'owner'; this file is the owner's LAYOUT.
//
// PRIVACY: the browser only records. The Web Speech RECOGNITION API is not used on this page,
// because it uploads audio. (speechSynthesis OUTPUT is local.)

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type BotBrief } from '../api.ts'
import { ChatComposer, ChatThread, ImageViewer, type ChatSender } from '../components/ChatThread.tsx'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { ErrorBox } from '../components/basics.tsx'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import { talkModeOf } from '../links.ts'
import { micOffWords } from '../components/talk-parts.tsx'
import {
  FACE, HOLD_LEVEL_WORDS, HoldButton, LiveButton, LiveNews, LiveSign, MicIcon, MicLevel, OrbWord, Ring, useHoldToTalk, useWaitClock,
} from '../../../packages/talk-sdk/src/ui.ts'
import { usePageSDK } from '../usePageSDK.ts'
import { chooseTalkBot } from '../talk-bot.ts'
import { SpeechSetup } from '../components/SpeechSetup.tsx'
import { ChatAvatarBar, HistoryPanel, micBlocked, MicNote, OwnerStage, PrivacyNote, RepliesPanel, VoicePanel } from '../components/talk-parts.tsx'
import { micSupported } from '../../../packages/talk-sdk/src/browser/dom-mic.ts'
import { initialTalkMode, type TalkMode } from '../talk-mode.ts'

/** Page-level prefs (the voice prefs live in the SDK — the SDK's prefs.ts has every key). */
const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))
/** history.state marker of the full-screen entry (see TalkView). */
const FULL_KEY = 'syaTalkFull'

/** What the page needs to know about a bot: the quick list (GET /api/bots), never the fleet. */
type TalkBot = BotBrief
const NO_BOTS: TalkBot[] = []

// ---------------------------------------------------------------- bot picker

/** A bot's name in the picker. The host part of `bot@host` is lighter, and a long one
 *  ellipsizes. */
function PickerName({ name }: { name: string }) {
  const at = name.indexOf('@')
  if (at <= 0) return <>{name}</>
  return <>{name.slice(0, at)}<span className="botname-host">{name.slice(at)}</span></>
}

/** `bots` null = the list is still coming (the page is already talking to `bot`). `ask` opens the
 *  list by itself, once: there is no bot yet and one has to be chosen. */
function BotPicker({ bots, error, bot, ask, onPick }: {
  bots: TalkBot[] | null; error: string | null; bot: string | null; ask: boolean; onPick: (b: string) => void
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (ask) setOpen(true) }, [ask])
  const boxRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('pointerdown', onDown)
    addEventListener('keydown', onKey)
    return () => { removeEventListener('pointerdown', onDown); removeEventListener('keydown', onKey) }
  }, [open])
  const cur = bots?.find(b => b.bot === bot)
  // Not known yet is neither running nor stopped.
  const dot = cur ? (cur.running ? 'ok' : 'off') : 'unknown'
  return (
    <div className="talk-picker" ref={boxRef}>
      <button type="button" className="talk-picker-btn" aria-haspopup="listbox" aria-expanded={open}
        aria-label={`Talking to ${bot ?? 'no bot'} — change bot`} onClick={() => setOpen(o => !o)}>
        <span className={`dot ${dot}`} />
        <span className="talk-picker-name">{bot ? <PickerName name={bot} /> : 'Pick a bot'}</span>
        <span aria-hidden="true" className="talk-picker-caret">▾</span>
      </button>
      {open && (
        <ul className="talk-picker-list" role="listbox" aria-label="Bot to talk to">
          {bots === null && (
            <li className="talk-picker-note" aria-live="polite">{error ? `Couldn't list the bots: ${error}` : 'Loading bots…'}</li>
          )}
          {bots?.length === 0 && <li className="talk-picker-note">No bots on this machine yet.</li>}
          {bots?.map(b => (
            <li key={b.bot} role="option" aria-selected={b.bot === bot}>
              <button type="button" className={b.bot === bot ? 'on' : ''} title={b.running ? 'running' : 'not running'}
                onClick={() => { setOpen(false); if (b.bot !== bot) onPick(b.bot) }}>
                <span className={`dot ${b.running ? 'ok' : 'off'}`} /><span className="talk-picker-name"><PickerName name={b.bot} /></span>
                {!b.running && <span className="tiny faint"> · not running</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- the view

export function TalkView() {
  const pathname = usePathname()
  const queryMode = talkModeOf(pathname.split('?')[1] ?? '')
  const queryBot = new URLSearchParams(pathname.split('?')[1] ?? '').get('bot')
  // The list loads beside the page, never in front of it: only the picker and the notes need it.
  const list = usePoll(() => api.bots(), 30_000)
  const listed: TalkBot[] | null = list.data?.bots ?? null
  const bots = listed ?? NO_BOTS
  const { bot, ask } = chooseTalkBot({ query: queryBot, stored: kv.get('sya:talk-bot'), bots: listed })
  useEffect(() => { if (bot) kv.set('sya:talk-bot', bot) }, [bot])
  const botInfo = listed?.find(b => b.bot === bot)

  // Talk ↔ chat. With no microphone here it opens in chat (talk-mode.ts).
  const [mode, setMode] = useState<TalkMode>(() => initialTalkMode(kv.get('sya:talk-mode'), micSupported()))
  const chooseMode = (m: TalkMode) => { setMode(m); kv.set('sya:talk-mode', m) }
  // Chat's "All channels": what the bot does on Telegram, mail and schedules, among the voice
  // thread, read-only (the composer still sends on web). Remembered per device. Not for a bot on
  // another host: its transcripts are there.
  const [allChannels, setAllChannels] = useState(() => kv.get('sya:talk-all-channels') === '1')
  const toggleAll = () => { const next = !allChannels; setAllChannels(next); kv.set('sya:talk-all-channels', next ? '1' : '0') }
  const canAll = !!bot && !bot.includes('@')
  const showAll = allChannels && canAll && mode === 'chat'
  const activity = usePoll(() => (showAll && bot ? api.botActivity(bot) : Promise.resolve(null)), showAll ? 10_000 : 0, [showAll, bot])
  const others = showAll && activity.data?.bot === bot ? activity.data.items : undefined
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
      if (e.key === 'Escape' && !document.querySelector('.chat-viewer, .talk-picker-list')) exitFull()
    }
    // Follow the visible viewport, so the composer rides above the Android
    // keyboard (which shrinks the visual viewport, not 100dvh, by default).
    const vv = window.visualViewport
    const fitVv = () => {
      const el = fullRef.current
      if (!el || !vv) return
      el.style.height = `${Math.round(vv.height)}px`
      el.style.top = `${Math.round(vv.offsetTop)}px`
    }
    fitVv()
    vv?.addEventListener('resize', fitVv)
    vv?.addEventListener('scroll', fitVv)
    addEventListener('keydown', onKey)
    return () => {
      root.classList.remove('talk-full-on')
      if (meta && prevTheme !== null) meta.content = prevTheme
      vv?.removeEventListener('resize', fitVv)
      vv?.removeEventListener('scroll', fitVv)
      removeEventListener('keydown', onKey)
    }
  }, [full, exitFull])
  // An address that names a view (a bot's chat link: `?mode=chat`) opens in it, once per address,
  // before it is drawn (set while rendering). Not remembered: the view this device chose stays.
  const [modeFor, setModeFor] = useState<string | null>(null)
  if (pathname !== modeFor) {
    setModeFor(pathname)
    if (queryMode) setMode(queryMode)
  }

  // ---- the engine
  const { sdk, state, lines, live, threadError, avail, reloadAvail } = usePageSDK<TalkBot>({ profile: 'owner', bot, bots, onSelectBot: pickBot })
  const { onPointerDown } = useHoldToTalk(sdk)
  const now = useWaitClock(state.waitStart)
  const [viewing, setViewing] = useState<string | null>(null)
  // Setting up speech: asked for (chat's mic), or under way, or just over.
  const [settingUp, setSettingUp] = useState(false)
  // The chat view's composer: the person is reading there, so its sends are quiet
  // (nothing read aloud). The talk view's one-line box asks like a spoken question.
  const quietSender: ChatSender = useMemo(() => ({
    text: t => sdk.chat.send(t, { quiet: true }),
    pictures: (f, c) => sdk.chat.attach(f, c, { quiet: true }),
  }), [sdk])
  const askSender: ChatSender = useMemo(() => ({
    text: t => sdk.chat.send(t),
    pictures: (f, c) => sdk.chat.attach(f, c),
  }), [sdk])

  // ---- render
  const { phase } = state
  const why = micBlocked(state, avail)
  const blocked = why !== null || !avail?.transcribe.ok || !bot
  const webState = botInfo?.channelStates?.find(c => c.name === 'web')

  const setupEl = <SpeechSetup onHold={() => setSettingUp(true)} onReady={reloadAvail} onClose={() => setSettingUp(false)} />
  const liveOn = state.live.on
  // Whatever is being set up, that the microphone is on is to be seen.
  const micOn = liveOn || phase === 'recording'
  const stageEl = <OwnerStage sdk={sdk} state={state} avail={avail} onPointerDown={onPointerDown} now={now}
    setup={!micOn && (settingUp || why === 'no-whisper') ? setupEl : undefined} onMinimize={() => chooseMode('chat')} />
  // The composer's mic: the same hold-to-talk as the big button.
  const miniWhy = why === 'insecure' ? micOffWords() : null
  const miniMic = (
    <>
      {why === 'no-whisper' ? (
        <button type="button" className="psdk-mini idle" aria-label="Set up speech" title="Set up speech" aria-expanded={settingUp} onClick={() => setSettingUp(o => !o)}>
          <MicIcon />
        </button>
      ) : !liveOn && <HoldButton small sdk={sdk} state={state} onPointerDown={onPointerDown} disabled={blocked} why={miniWhy} />}
      <LiveButton small sdk={sdk} state={state} disabled={blocked} />
    </>
  )
  const miniBusy = phase === 'transcribing' || phase === 'sending' || phase === 'waiting'
  const miniStatus = liveOn ? <><LiveSign sdk={sdk} state={state} stop={false} /><LiveNews state={state} /></>
    : phase !== 'idle' || state.status ? (
      <div className={`psdk-mini-status ${phase}`} aria-live="polite">
        {phase === 'recording' ? <MicLevel sdk={sdk} words={HOLD_LEVEL_WORDS} />
          : miniBusy ? <><Ring /><OrbWord sdk={sdk} state={state} now={now} /></>
            : state.status || FACE[phase].label}
      </div>
    ) : state.live.end ? <div className="psdk-mini-status"><LiveNews state={state} /></div> : null
  // The mic-on sign stays in view over a full-screen picture.
  const viewerSign = liveOn ? <LiveSign sdk={sdk} state={state} /> : null
  const chatEl = bot ? (
    <ChatThread
      bot={bot}
      thread={THREAD}
      lines={lines}
      live={live}
      composer={sdk.can('typing')}
      attach={sdk.can('attach')}
      sender={quietSender}
      formatText={l => stripSuffix(l.text)}
      youLabel="you"
      // 👍 and the picker — whatever the profile allows (the SDK's profiles.ts, 'react').
      reactions={sdk.can('react')}
      reactor={(id, emoji, remove) => sdk.chat.react(id, emoji, remove)}
      links={sdk.can('links')}
      composerExtra={miniMic}
      composerNote={settingUp && !micOn && why !== 'insecure' ? setupEl : miniStatus ?? (why === 'insecure' ? <MicNote /> : null)}
      viewerOver={viewerSign}
      // Fill the screen down to the composer (the overlay does its own sizing).
      fit={!full}
      emptyText={`Nothing in ${bot}'s voice thread yet.`}
      others={others}
    />
  ) : null
  const channelsEl = canAll ? (
    <div className="chat-channels">
      <button type="button" className={`chip ${allChannels ? 'on' : ''}`} aria-pressed={allChannels} onClick={toggleAll}
        title="Also show Telegram, mail and schedules (read-only)">{allChannels ? '✓ ' : ''}All channels</button>
      {showAll && (
        <span className="note tiny faint" aria-live="polite">
          {activity.error ? `Couldn't read them: ${activity.error}` : 'Telegram, mail and schedules · read-only'}
        </span>
      )}
    </div>
  ) : null
  const notesEl = (
    <>
      {!listed && list.error && <div className="talk-note warn">Couldn't list the bots: {list.error}</div>}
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
  const modeEl = (
    <div className="chips talk-mode" role="radiogroup" aria-label="View">
      {(['talk', 'chat'] as const).map(m => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={`chip ${mode === m ? 'on' : ''}`}
          onClick={() => chooseMode(m)}>
          {m === 'talk' ? '🎙 Talk' : '💬 Chat'}
        </button>
      ))}
    </div>
  )
  const onPick = (b: string) => { void sdk.bots.select(b).catch(() => { /* not in the roster any more */ }) }

  return (
    <div className="talk">
      {!full && (
        <div className="talk-bar">
          <BotPicker bots={listed} error={list.error} bot={bot} ask={ask} onPick={onPick} />
          <span className="spacer" />
          {modeEl}
          <button type="button" className="chip talk-full-btn" onClick={enterFull} aria-label="Full screen" title="Full screen">⛶</button>
        </div>
      )}
      {!full && notesEl}
      {/* One wrapper either way, so the thread (a half-typed message, a staged
          picture, a recording) survives going in and out of full screen. */}
      <div ref={fullRef} className={full ? `talk-full mode-${mode}` : 'talk-body'} role={full ? 'dialog' : undefined}
        aria-label={full ? `${mode === 'chat' ? 'Chat' : 'Talk'} with ${bot ?? 'a bot'}` : undefined}>
        {full && (
          <div className="talk-full-bar">
            <BotPicker bots={listed} error={list.error} bot={bot} ask={ask} onPick={onPick} />
            <span className="spacer" />
            {modeEl}
            <button type="button" className="talk-full-exit" onClick={exitFull} aria-label="Exit full screen">✕ Exit</button>
          </div>
        )}
        {full && notesEl}
        <div className="talk-main">
          {mode === 'chat' ? <><ChatAvatarBar sdk={sdk} state={state} now={now} onExpand={() => chooseMode('talk')} />{channelsEl}{chatEl}</> : (
            <>
              {stageEl}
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
              <RepliesPanel sdk={sdk} state={state} onImage={setViewing} />
              <VoicePanel sdk={sdk} state={state} live={live} />
              <HistoryPanel lines={lines} bot={bot} />
              <PrivacyNote state={state} />
            </>
          )}
        </div>
        {/* Below the part that scrolls, so it is on screen for as long as the mic is on. (Chat has it at its composer.) */}
        {mode === 'talk' && <LiveSign sdk={sdk} state={state} className="talk-sign" />}
      </div>
      <ImageViewer url={viewing} onClose={() => setViewing(null)} over={viewerSign} />
    </div>
  )
}
