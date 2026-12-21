// A bot's tool permission prompts in its chat, and its permission log on the bot's page.
//
// A prompt card is drawn ONLY from GET /api/bot/<bot>/permissions (permissions/routes.ts),
// above the composer and outside the message list, so nothing a message, a bot's reply or its
// markdown says can make one. Every field is the session's text and is shown as plain text
// (permission-card.ts displayText): the input comes first, in a monospace block that wraps, its first
// lines only until Show all; the description after it, labelled as the bot's own words and kept
// short until Show all. When part of the input was left out, Allow is off (only the terminal can
// allow it; the daemon refuses it too); when something Allow would approve is behind Show all, Allow
// waits until it was opened. Deny and Allow look the same, Deny first, nothing has the focus, and
// they stay in view below the card's scrolling body. One prompt shows at a time ("1 of 2"); the
// next one comes up when it is answered.

import { ChevronLeftIcon, ChevronRightIcon, LockKeyholeIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type BotPermissions, type PromptView } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { allowDisabled, clock, collapsedMain, firstLine, hasMore, needsSeeMore, outcomeLine, shownDescription, shownMain, verdictWord } from '../permission-card.ts'
import { displayText, inputParts } from '../../lib/core/permission-text.ts'
import { Button } from './ui/button.tsx'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from './ui/card.tsx'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from './ui/item.tsx'
import { Badge } from './ui/badge.tsx'
import { Link } from './bot-parts.tsx'
import { Section } from './Section.tsx'
import { outcomeStore } from '../permission-outcomes.ts'
import { permissionNow, type PermissionModeName } from '../../agent-settings/view.ts'
import { useBots } from '../useBotList.ts'

/** How often the chat asks while it is open and visible (a stat on the daemon when nothing changed). startPolling
 *  stops it in a hidden tab, asks at once when the page is shown again, and backs off after a failed read. A
 *  3 s poll kept a phone awake; a prompt now waits at most this long, and answering one reads again at once. */
export const POLL_MS = 15_000
/** During a live call (the big card) a prompt must show quickly: the voice is waiting on it. */
export const CALL_POLL_MS = 3000
export const permissionPollMs = (big: boolean, waiting = false): number => (big ? CALL_POLL_MS : waiting ? WAITING_POLL_MS : POLL_MS)
/** The prompts' box, for a link that jumps to it (the needs-you banner). */
export const PROMPTS_ID = 'permission-prompts'
/** How often the chat asks while a prompt is on show: answered in the terminal, it goes within seconds. */
export const WAITING_POLL_MS = 4000
/** How many one-line outcomes the first read seeds. */
const KEEP_OUTCOMES = 3
/** A prompt that ended this recently is shown as a line when the page opens. */
const SEED_WITHIN_MS = 15 * 60_000

/** Said on a Bash prompt of an agent that skips nearly all checks: Claude Code does not send a reason, so none is claimed. */
export const BYPASS_ASKS_NOTE = "Claude Code can still ask here, mostly when it can't rule out a dangerous removal. It doesn't say why."
/** Whether the note shows: only a Bash prompt, and only when the agent's running mode is bypass. */
export const showBypassNote = (mode: PermissionModeName | null | undefined, tool: string): boolean => mode === 'bypass' && tool === 'Bash'

export interface PermissionCardProps {
  bot: string
  /** What the agent's running session does about permissions (permissionNow); absent = unknown. */
  mode?: PermissionModeName | null
  prompt: PromptView
  /** Show all is open now. */
  seeMore: boolean
  /** Show all was opened at least once (Allow may wait for it). Default: `seeMore`. */
  seen?: boolean
  busy?: boolean
  error?: string | null
  /** Open or close Show all. */
  onSeeMore?: () => void
  onAnswer?: (behavior: 'allow' | 'deny') => void
  /** On the call page: larger buttons and text, and a line saying a spoken word answers nothing. */
  big?: boolean
  /** Which of how many waiting prompts this is ("1 of 2"), and the way to the others; absent when it is the only one. */
  position?: { index: number; count: number; onPrev?: () => void; onNext?: () => void }
}

/**
 * One waiting prompt. Controlled, so a test can draw each state. The card never grows past the
 * screen: its body scrolls inside it and Deny / Allow sit below the body, always in view. The input
 * shows its first lines (a heredoc can run to a hundred) until Show all.
 */
export function PermissionCard({ bot, mode, prompt, seeMore, seen = seeMore, busy = false, error, onSeeMore, onAnswer, big = false, position }: PermissionCardProps) {
  const parts = inputParts(prompt.input_preview)
  const collapsed = collapsedMain(parts.main)
  const shown = seeMore ? shownMain(parts.main, true) : collapsed
  const more = hasMore(prompt)
  const description = shownDescription(prompt.description, seeMore).text
  const multi = position && position.count > 1
  // More of the body below the fold: its bottom edge fades, so a cut line reads as "scroll for more", not as broken.
  const body = useRef<HTMLDivElement>(null)
  const [below, setBelow] = useState(false)
  useEffect(() => {
    const el = body.current
    if (!el) return
    const look = () => setBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 2)
    look()
    el.addEventListener('scroll', look, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look)
    ro?.observe(el)
    for (const c of el.children) ro?.observe(c)
    return () => { el.removeEventListener('scroll', look); ro?.disconnect() }
  }, [seeMore, prompt.pid])
  return (
    <Card
      size="sm"
      data-testid="permission-card"
      tabIndex={-1}
      role="group"
      aria-label={`${bot} asks to use ${prompt.tool}`}
      className={`ring-warn/60 ${big ? 'max-h-[72vh] text-base' : 'max-h-[min(55dvh,26rem)] desk:max-h-[min(48dvh,24rem)]'}`}
    >
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle className="min-w-0 flex-1 wrap-anywhere">{displayText(`${bot} wants to use ${prompt.tool}`)}</CardTitle>
          {multi && (
            <div className="-my-2 flex flex-none items-center gap-0.5" data-testid="permission-position">
              <Button variant="ghost" size="icon-xs" aria-label="Previous prompt" disabled={position.index === 0} onClick={position.onPrev}><ChevronLeftIcon /></Button>
              <span className="text-xs tabular-nums text-dim">{position.index + 1} of {position.count}</span>
              <Button variant="ghost" size="icon-xs" aria-label="Next prompt" disabled={position.index >= position.count - 1} onClick={position.onNext}><ChevronRightIcon /></Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent
        ref={body}
        className={`flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain${below ? ' [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]' : ''}`}
        data-testid="permission-body"
        data-more-below={below || undefined}
      >
        <div className="flex flex-col gap-1">
          {/* Show all sits on the input's own line, so it is in view however long the card is. */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-faint">{parts.label}{!seeMore && collapsed.cut && collapsed.lines > 1 ? ` · ${collapsed.lines} lines` : ''}</span>
            {more && (
              <Button variant="outline" size={big ? 'default' : 'xs'} className={big ? 'h-11' : ''} aria-expanded={seeMore} onClick={onSeeMore}>{seeMore ? 'Show less' : 'Show all'}</Button>
            )}
          </div>
          <pre data-testid="permission-input" className="m-0 rounded-ctl bg-muted p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{displayText(shown.text)}</pre>
        </div>
        {description && (
          <p data-testid="permission-description" className="text-sm wrap-anywhere whitespace-pre-wrap">
            <span className="text-faint">Says (the agent's own words): </span>
            {displayText(description)}
          </p>
        )}
        {seeMore && parts.full !== parts.main && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-faint">Everything it sent</span>
            <pre data-testid="permission-full" className="m-0 rounded-ctl bg-muted p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{displayText(parts.full)}</pre>
          </div>
        )}
      </CardContent>
      {/* The same plain button twice: neither answer is the one the page leans towards. Outside the scrolling body, so always in view. */}
      {/* Why Allow is off, beside it. */}
      <CardFooter className="flex-none flex-col items-stretch gap-2">
        {prompt.elided ? (
          <p role="note" className="text-sm text-warn">Part of this was left out because it is long, so it cannot be allowed from here. Allow it in the terminal, or Deny.</p>
        ) : needsSeeMore(prompt) && !seen ? (
          <p role="note" className="m-0 text-xs text-dim">Open Show all before allowing: not all of it is shown.</p>
        ) : null}
        {showBypassNote(mode, prompt.tool) && <p role="note" data-testid="permission-bypass-note" className="m-0 text-xs text-dim">{BYPASS_ASKS_NOTE}</p>}
        {error && <p role="alert" className="text-sm text-err">{error}</p>}
        {big && <p role="note" data-testid="permission-no-voice" className="text-sm text-dim">Tap to answer. Saying yes out loud does not allow it.</p>}
        <div className="flex w-full gap-2">
          <Button variant="outline" className={`flex-1 desk:flex-none desk:min-w-24${big ? ' h-14 text-lg' : ''}`} disabled={busy} onClick={() => onAnswer?.('deny')}>Deny</Button>
          <Button variant="outline" className={`flex-1 desk:flex-none desk:min-w-24${big ? ' h-14 text-lg' : ''}`} disabled={busy || allowDisabled(prompt, seen)} onClick={() => onAnswer?.('allow')}>Allow</Button>
        </div>
      </CardFooter>
    </Card>
  )
}

/** A question in the agent's terminal that this page cannot carry (its harness does not relay prompts): said, with a link. Nothing here answers it. */
export function TerminalNeeds({ bot, summary, href, big = false }: { bot: string; summary: string; href: string; big?: boolean }) {
  return (
    <Card size="sm" data-testid="terminal-needs" role="group" aria-label={`${bot} needs input in the terminal`} className={`ring-warn/60${big ? ' text-base' : ''}`}>
      <CardHeader>
        <CardTitle className="wrap-anywhere">{displayText(`${bot} needs input in the terminal`)}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-dim">{displayText(summary)} This page cannot answer it: open its terminal.</p>
      </CardContent>
      <CardFooter>
        <Button asChild variant="outline" className={big ? 'h-14 w-full text-lg' : 'flex-1 desk:flex-none'}><Link to={href}>Open its terminal</Link></Button>
      </CardFooter>
    </Card>
  )
}

/** A card after its answer, or after it closed: the same card shrunk to one quiet line that stays in the chat (no buttons). */
export function PermissionOutcome({ text }: { text: string }) {
  return (
    <p data-testid="permission-outcome" role="status" className="flex items-baseline justify-center gap-1.5 self-center text-center text-sm text-dim">
      <LockKeyholeIcon aria-hidden className="size-3.5 flex-none self-center" />
      <span className="wrap-anywhere">{text}</span>
    </p>
  )
}

/** Pending prompts for a bot, above its chat's composer. Nothing at all when there are none. */
export function PermissionPrompts({ bot, big = false }: { bot: string; big?: boolean }) {
  const [waits, setWaits] = useState(false)
  const state = usePoll<BotPermissions>(() => api.permissions(bot), permissionPollMs(big, waits), [bot, big])
  // The bot list is read by the page already (one shared poll), so the mode costs no new request.
  const mode = permissionNow(useBots().data?.bots.find(b => b.bot === bot)?.permissions)
  const now = !!state.data?.available && state.data.pending.length > 0
  useEffect(() => { setWaits(now) }, [now])
  return <PermissionStack bot={bot} mode={mode} big={big} data={state.data} reload={state.reload} answer={(pid, b) => api.answerPermission(bot, pid, b)} />
}

/** The cards and their one-line outcomes, from one read of the API. Split out so the media scene and a test can feed it. */
export function PermissionStack({ bot, mode, data, reload, answer, big = false, nowMs }: {
  bot: string
  mode?: PermissionModeName | null
  big?: boolean
  /** The clock, for which finished prompts show when the page opens. Default: now. */
  nowMs?: number
  data: BotPermissions | null
  reload: () => void
  answer: (pid: string, behavior: 'allow' | 'deny') => Promise<{ answeredBy: { surface: 'chat'; label?: string; at: string } }>
}) {
  /** Prompts whose Show all was opened (Allow may wait for it), and the one open now. */
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [open, setOpen] = useState<string | null>(null)
  /** The prompt on show; the first waiting one when it is not set or no longer waits. */
  const [current, setCurrent] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const seeded = useRef(false)
  /** What the last read showed as waiting, to notice one that left without our answer. */
  const shown = useRef<Map<string, PromptView>>(new Map())
  const mine = useRef<Set<string>>(new Set())

  // An outcome goes to the chat thread (ChatThread draws it among the messages, by time), not above the composer.
  const addOutcome = (pid: string, text: string, tool: string, ts?: string) => {
    outcomeStore.add(bot, { pid, text: bot ? `${displayText(bot)} asked to use ${displayText(tool)}: ${text}` : text, tool, ts: ts ?? new Date(nowMs ?? Date.now()).toISOString() })
  }

  useEffect(() => {
    if (!data?.available) return
    if (!seeded.current) {
      // First read: what ended a moment ago is still worth a line (a card that was answered while this page was closed).
      seeded.current = true
      const at = nowMs ?? Date.now()
      const ended = data.recent.filter(r => r.state !== 'pending' && r.closed?.reason !== 'restarted' && at - Date.parse(r.closed?.at ?? r.answeredBy?.at ?? r.askedAt) <= SEED_WITHIN_MS).slice(0, KEEP_OUTCOMES).reverse()
      for (const r of ended) addOutcome(r.pid, outcomeLine(r, false), r.tool, r.closed?.at ?? r.answeredBy?.at ?? r.askedAt)
    }
    const now = new Map(data.pending.map(p => [p.pid, p]))
    for (const [pid] of shown.current) {
      if (now.has(pid) || mine.current.has(pid)) continue
      const after = data.recent.find(r => r.pid === pid)
      if (after) addOutcome(pid, outcomeLine(after, false), after.tool)
    }
    shown.current = now
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (!data?.available) return null
  const waiting = data.pending.filter(p => !mine.current.has(p.pid))
  if (!waiting.length) {
    const t = data.terminal
    // Only a link of this dashboard's own: the field comes from the daemon, but a card is not the place to trust it blindly.
    return t && t.href.startsWith('/terminal') ? (
      <div data-testid="permission-prompts" id={PROMPTS_ID} className="flex w-full flex-col gap-2 px-px pt-2 pb-1 text-left" aria-live="polite">
        <TerminalNeeds bot={bot} summary={t.summary} href={t.href} big={big} />
      </div>
    ) : null
  }

  const onAnswer = async (p: PromptView, behavior: 'allow' | 'deny') => {
    setBusy(p.pid)
    setErrors(e => ({ ...e, [p.pid]: '' }))
    try {
      const r = await answer(p.pid, behavior)
      mine.current.add(p.pid)
      addOutcome(p.pid, outcomeLine({ ...p, state: 'answered', behavior, answeredBy: r.answeredBy }, true), p.tool)
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      if (status === 409 || status === 404) {
        mine.current.add(p.pid)
        addOutcome(p.pid, status === 409 && /closed/.test(String((e as Error).message)) ? 'No longer waiting' : 'Already answered elsewhere', p.tool)
      } else setErrors(x => ({ ...x, [p.pid]: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(null)
      // Answered: the next one waiting (the first, oldest asked) is shown.
      if (mine.current.has(p.pid)) setCurrent(null)
      reload()
    }
  }

  // One card at a time: a phone has room for one, with its buttons in view. "1 of 2" says more wait.
  const at = Math.max(0, waiting.findIndex(p => p.pid === current))
  const p = waiting[at]!
  const go = (i: number) => { const next = waiting[i]; if (next) setCurrent(next.pid) }
  return (
    // The padding keeps the card's ring and corners inside this box.
    <div data-testid="permission-prompts" id={PROMPTS_ID} className="flex w-full flex-col gap-2 px-px pt-2 pb-1 text-left" aria-live="polite">
      <PermissionCard
        key={p.pid}
        bot={bot}
        mode={mode}
        prompt={p}
        seeMore={open === p.pid}
        seen={opened.has(p.pid)}
        big={big}
        busy={busy === p.pid}
        error={errors[p.pid] || null}
        onSeeMore={() => { setOpen(o => (o === p.pid ? null : p.pid)); setOpened(s => new Set(s).add(p.pid)) }}
        onAnswer={b => void onAnswer(p, b)}
        position={{ index: at, count: waiting.length, onPrev: () => go(at - 1), onNext: () => go(at + 1) }}
      />
    </div>
  )
}

/** The bot's last 20 prompts, on its page: when, which tool, the first line of the input, what happened. */
export function PermissionLog({ bot }: { bot: string }) {
  const state = usePoll<BotPermissions>(() => api.permissions(bot), 30_000, [bot])
  return <PermissionLogView data={state.data} error={state.error} />
}

export function PermissionLogView({ data, error }: { data: BotPermissions | null; error: string | null }) {
  const note = !data && error
    ? (/sign/i.test(error) ? 'Sign in to answer prompts here.' : `Could not read the prompts: ${error}`)
    : data && !data.available ? 'Turn on sign-in to answer prompts here.' : undefined
  const rows = data?.available ? data.recent : []
  return (
    <Section title="Permission log" note={rows.length ? `last ${rows.length}` : undefined} testid="permission-log">
      {note && <p className="text-sm text-dim">{note}</p>}
      {!note && !rows.length && <p className="text-sm text-dim">No permission prompts yet. When the agent asks to use a tool, you can answer here, in its chat.</p>}
      {rows.length > 0 && (
        <Card size="sm" className="py-0">
          <ItemGroup>
            {rows.map(r => (
              <Item key={r.pid} size="sm">
                <ItemContent className="min-w-0">
                  <ItemTitle className="wrap-anywhere">
                    <span className="text-faint">{clock(r.askedAt)}</span> {displayText(r.tool)}
                  </ItemTitle>
                  <ItemDescription className="font-mono text-xs wrap-anywhere">{firstLine(r.input_preview)}</ItemDescription>
                  {r.answeredBy && (
                    <ItemDescription className="text-xs">
                      by {r.answeredBy.label ? displayText(r.answeredBy.label) : 'a signed-in browser'}, {clock(r.answeredBy.at)}
                    </ItemDescription>
                  )}
                </ItemContent>
                <Badge variant={r.state === 'pending' ? 'attention' : r.behavior === 'allow' && r.state !== 'closed' ? 'ok' : 'outline'}>{verdictWord(r)}</Badge>
              </Item>
            ))}
          </ItemGroup>
        </Card>
      )}
    </Section>
  )
}
