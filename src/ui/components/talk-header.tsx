// The Talk page's header: one row for the bot. Its small avatar (tap: the buddy big or small), its
// name (tap: the bot picker) with one quiet line under it, and a vertical ⋮ menu at the end with
// the way out to the bot's own pages and the page's switches (talk-chat.ts talkMenu). The chat view
// and the avatar stage share it.

import { BotPicture, PictureImageFrame, usePictureLook } from './BotPicture.tsx'
import { botLabel } from '../bot-identity.ts'
import { nameSaysMaintainer } from '../../lib/bot/maintainer-name.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api, type BotBrief } from '../api.ts'
import { friendlyModel, modelEffortLine } from '../../lib/claude/model-name.ts'
import { usePoll, useDismiss } from '../hooks.ts'
import { callButton, headerStatus, talkMenu, type TalkMenuEntry } from '../talk-chat.ts'
import { Link } from './bot-parts.tsx'
import { avatarStyle } from '../avatar/BotAvatar.tsx'
import { ChatAvatar } from '../avatar/StillAvatar.tsx'
import { CallTimer, MuteButton, Orb } from '../../../packages/talk-sdk/src/ui.ts'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { Button } from './ui/button.tsx'

/** What the page needs to know about a bot: the quick list (GET /api/bots), never the fleet. */
export type TalkBot = BotBrief

// ---------------------------------------------------------------- bot picker

/** A bot's name in the picker. The host part of `bot@host` is lighter, and a long one
 *  ellipsizes. */
function PickerName({ name }: { name: string }) {
  const at = name.indexOf('@')
  const id = at > 0 ? name.slice(0, at) : name
  // Its display name (BOT_DISPLAY_NAME) in place of the ID, when it has one.
  const label = useBotLabel(name, id)
  // A Maintainer's label already ends in its computer (`maintainer@demo-host`): not said twice.
  if (at <= 0 || label.includes('@')) return <>{label}</>
  return <>{label}<span className="botname-host">{name.slice(at)}</span></>
}

/** `bots` null = the list is still coming (the page is already talking to `bot`). `ask` opens the
 *  list by itself, once: there is no bot yet and one has to be chosen. */
function BotPicker({ bots, error, bot, ask, onPick, sub, onHush }: {
  bots: TalkBot[] | null; error: string | null; bot: string | null; ask: boolean; onPick: (b: string) => void
  /** The quiet line under the name: what it is doing, or the model and effort. */
  sub?: { text: string; title: string }
  /** When the agent is speaking, tapping the indicator stops speech. */
  onHush?: () => void
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (ask) setOpen(true) }, [ask])
  const boxRef = useRef<HTMLDivElement | null>(null)
  useDismiss(open, boxRef, () => setOpen(false))
  return (
    <div className="talk-picker" ref={boxRef}>
      <div className="talk-picker-text">
        <button type="button" className="talk-picker-btn" aria-haspopup="listbox" aria-expanded={open}
          aria-label={`Talking to ${bot ? botLabel(bot) : 'no agent'} — change agent`} onClick={() => setOpen(o => !o)}>
          <span className="talk-picker-line">
            <span className="talk-picker-name">{bot ? <PickerName name={bot} /> : 'Pick an agent'}</span>
            <span aria-hidden="true" className="talk-picker-caret">▾</span>
          </span>
          {!onHush && sub?.text && <span className="talk-picker-sub" title={sub.title} aria-live="polite">{sub.text}</span>}
        </button>
        {onHush && sub?.text && (
          <button type="button" data-testid="speaking-indicator" className="talk-picker-sub border-0 bg-transparent p-0 text-left cursor-pointer hover:underline"
            title="Tap to stop speaking" aria-label="Stop speaking" aria-live="polite" onClick={onHush}>
            {sub.text}
          </button>
        )}
      </div>
      {open && (
        <ul className="talk-picker-list" role="listbox" aria-label="Agent to talk to">
          {bots === null && (
            <li className="talk-picker-note" aria-live="polite">{error ? `Couldn't list the agents: ${error}` : 'Loading agents…'}</li>
          )}
          {bots?.length === 0 && <li className="talk-picker-note">No agents on this machine yet.</li>}
          {bots?.map(b => (
            <li key={b.bot} role="option" aria-selected={b.bot === bot}>
              <button type="button" className={b.bot === bot ? 'on' : ''} title={b.running ? 'running' : 'not running'}
                onClick={() => { setOpen(false); if (b.bot !== bot) onPick(b.bot) }}>
                <BotPicture bot={b.bot} size="xs" status={b.running ? 'online' : 'off'} /><span className="talk-picker-name"><PickerName name={b.bot} /></span>
                {!b.running && <span className="tiny faint"> · not running</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- model and effort

/** "Opus 5.5 · high" under the bot's name, with the long form as its tooltip. A bot on another
 *  computer has no route of ours to ask, so it shows what that computer's list carried. */
export function useModelSub(bot: string | null, info: TalkBot | undefined): { text: string; title: string } | undefined {
  const remote = !!info?.remote
  const own = usePoll(() => (bot && !remote ? api.botModel(bot) : Promise.resolve(null)), 60_000, [bot, remote])
  const m = own.data?.bot === bot ? own.data : null
  const model = remote ? info?.observedModel : m?.observed?.model
  const effort = remote ? info?.effortSetting?.level ?? info?.effort : m?.effort.level
  const text = modelEffortLine(model, effort)
  if (!text) return undefined
  const source = remote ? info?.effortSetting?.source : m?.effort.source
  const title = `${friendlyModel(model) || 'Model not seen yet'} (what it last ran on)` +
    (effort ? ` · effort ${effort}${source ? `, ${source}` : ''}. It is the configured setting, unless changed in the session with /effort.` : '')
  return { text, title }
}

// ---------------------------------------------------------------- the ⋮ menu

const dots = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
)

/** The ⋮ button and its panel. Closes on a pick, a press outside and Escape (Escape gives focus back
 *  to the button). The rows are talk-chat.ts talkMenu: this only draws them and says what a tap does. */
function TalkMenu({ entries, onAction, onToggle }: {
  entries: TalkMenuEntry[]
  onAction: (id: 'full') => void
  onToggle: (id: 'speak') => void
}) {
  const [open, setOpen] = useState(false)
  const [details, setDetails] = useState(false)
  const panelId = useId()
  const wrap = useRef<HTMLDivElement | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  useDismiss(open, wrap, () => setOpen(false))
  // The first row has focus when it opens.
  useEffect(() => {
    if (!open) { setDetails(false); return }
    wrap.current?.querySelector<HTMLElement>('.talk-menu-list [role^="menuitem"]')?.focus()
  }, [open])
  const close = () => setOpen(false)
  let last: string | null = null
  const rows: ReactNode[] = []
  for (const e of entries) {
    if (last && e.section !== last) rows.push(<li key={`rule-${e.id}`} role="separator" className="talk-menu-rule" />)
    last = e.section
    if (e.kind === 'link') {
      rows.push(<li key={e.id} role="none"><Link className="talk-menu-item" to={e.href} role="menuitem"><span className="l">{e.label}</span></Link></li>)
    } else if (e.kind === 'group') {
      rows.push(
        <li key={e.id} role="none">
          <button type="button" className="talk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded={details} onClick={() => setDetails(d => !d)}>
            <span className="l">{e.label}</span><span className="talk-menu-caret" aria-hidden="true">{details ? '▴' : '▾'}</span>
          </button>
          {details && (
            <ul className="talk-menu-sub" role="menu" aria-label={e.label}>
              {e.items.map(i => <li key={i.label} role="none"><Link className="talk-menu-item sub" to={i.href} role="menuitem"><span className="l">{i.label}</span></Link></li>)}
            </ul>
          )}
        </li>,
      )
    } else if (e.kind === 'toggle') {
      rows.push(
        <li key={e.id} role="none">
          <button type="button" className="talk-menu-item" role="menuitemcheckbox" aria-checked={e.on} onClick={() => { onToggle(e.id); close() }}>
            <span className="l">{e.label}</span><span className={`talk-menu-state${e.on ? ' on' : ''}`}>{e.on ? 'On' : 'Off'}</span>
          </button>
        </li>,
      )
    } else {
      rows.push(
        <li key={e.id} role="none">
          <button type="button" className="talk-menu-item" role="menuitem" onClick={() => { close(); onAction(e.id) }}>
            <span className="l">{e.label}</span>
          </button>
        </li>,
      )
    }
  }
  return (
    <div className="talk-menu" ref={wrap}
      onClick={e => { if ((e.target as Element).closest('a')) close() }}
      onKeyDown={e => { if (e.key === 'Escape' && open) { close(); button.current?.focus() } }}>
      <button ref={button} type="button" className="talk-menu-btn" aria-label="Agent menu" title="Agent menu" aria-haspopup="menu" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(o => !o)}>
        {dots}
      </button>
      {open && <ul className="talk-menu-list" id={panelId} role="menu" aria-label="Agent menu">{rows}</ul>}
    </div>
  )
}

// ---------------------------------------------------------------- the header

const phone = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />
  </svg>
)

export function TalkHeader({ sdk, state, bots, error, bot, ask, onPick, model, liveBlocked, expanded, onToggleExpanded, full, onToggleFull, hideCall = false }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  bots: TalkBot[] | null
  error: string | null
  bot: string | null
  ask: boolean
  onPick: (b: string) => void
  /** The model and effort line, shown while there is nothing else to say. */
  model?: { text: string; title: string }
  /** Live cannot start now (no bot, no microphone…): its row is off. */
  liveBlocked: boolean
  expanded: boolean
  onToggleExpanded: () => void
  full: boolean
  onToggleFull: () => void
  /** Hide the header's Call/End-call button when an inline call pill already shows one. */
  hideCall?: boolean
}) {
  const look = usePictureLook(bot ?? '')
  const said = headerStatus(state)
  const isSpeaking = said === 'Speaking…'
  // The one picture carries the status mark; not known yet is neither running nor stopped.
  const cur = bots?.find(b => b.bot === bot)
  const dot = cur ? (cur.running ? 'ok' : 'off') : 'unknown'
  // The Maintainer says so first: "Maintainer · Opus 4.7, high" (docs/MAINTAINER.md).
  // When the name says it already (`maintainer@demo-host`), only the model; a renamed one keeps "Maintainer ·".
  const says = nameSaysMaintainer(bot ? botLabel(bot) : '')
  const role = cur?.maintainer && !cur.remote ? { text: says ? model?.text ?? '' : model?.text ? `Maintainer · ${model.text}` : 'Maintainer', title: `This computer's Maintainer: it looks after this computer.${model?.title ? ` ${model.title}` : ''}` } : null
  const sub = said ? { text: said, title: '' } : role?.text ? role : model
  const liveOn = state.live.on
  const missing = liveOn ? null : sdk.live.missing()
  const speakOn = state.voice.speakReplies && !state.voice.muted
  const entries = talkMenu({ bot, speakReplies: speakOn, full })
  const call = callButton({ liveOn, canLive: sdk.can('live'), liveBlocked: liveBlocked || !!missing })
  const orb = <Orb sdk={sdk} state={state} />
  const toggleCall = () => { void (liveOn ? sdk.live.stop() : sdk.live.start()).catch(() => { /* refused: a recording is on its way */ }) }
  const hush = () => { void sdk.hush().catch(() => { /* */ }) }
  const toggle = () => {
    const next = !speakOn
    void sdk.voice.set({ speakReplies: next, ...(next && state.voice.muted ? { muted: false } : {}) }).catch(() => { /* */ })
  }
  return (
    <div className="talk-head" style={bot ? avatarStyle(bot) : undefined}>
      {bot && (
        <button type="button" className="talk-head-face avatar-backdrop" onClick={onToggleExpanded}
          aria-label={expanded ? 'Make the buddy small' : 'Make the buddy big'} title={expanded ? 'Make the buddy small' : 'Make the buddy big'}>
          {look.kind === 'image' ? <PictureImageFrame src={look.src} fallback={orb} /> : <ChatAvatar key={bot} live={liveOn} bot={bot} talk={sdk} fallback={orb} />}
          {dot !== 'unknown' && <span className={`talk-head-dot ${dot}`} data-testid="talk-head-status" data-status={dot === 'ok' ? 'online' : 'off'} aria-hidden="true" />}
        </button>
      )}
      <BotPicker bots={bots} error={error} bot={bot} ask={ask} onPick={onPick} sub={sub} onHush={isSpeaking ? hush : undefined} />
      <span className="spacer" />
      {full && <button type="button" className="talk-full-exit" onClick={onToggleFull} aria-label="Exit full screen">✕</button>}
      {/* Beside the End-call button, in the header both views share: it is on screen for the whole call. */}
      {liveOn && <CallTimer state={state} className="text-sm mr-1" />}
      {liveOn && !hideCall && <MuteButton small sdk={sdk} state={state} />}
      {!hideCall && call && (
        <Button type="button" variant="ghost" size="icon" className={`talk-call-btn${call.on ? ' on' : ''}`} disabled={call.disabled} onClick={toggleCall}
          aria-label={call.label} title={call.label} aria-pressed={call.on}>
          {phone}
        </Button>
      )}
      <TalkMenu entries={entries} onAction={onToggleFull} onToggle={toggle} />
    </div>
  )
}
