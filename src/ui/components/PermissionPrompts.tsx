// A bot's tool permission prompts in its chat, and its permission log on the bot's page.
//
// A prompt card is drawn ONLY from GET /api/bot/<bot>/permissions (commands/permission-routes.ts),
// above the composer and outside the message list, so nothing a message, a bot's reply or its
// markdown says can make one. Every field is the session's text and is shown as plain text
// (permission-card.ts displayText): the input comes first, in a monospace block that wraps; the
// description after it, labelled as the bot's own words and kept short until See more. When part of
// the input was left out, Allow is off (only the terminal can allow it; the daemon refuses it too);
// when something Allow would approve is behind See more, Allow waits until it was opened. Deny and
// Allow look the same, Deny first, and nothing has the focus.

import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type BotPermissions, type PromptView } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { allowDisabled, clock, displayText, firstLine, hasMore, inputParts, needsSeeMore, outcomeLine, shownDescription, shownMain, verdictWord } from '../permission-card.ts'
import { Button } from './ui/button.tsx'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from './ui/card.tsx'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from './ui/item.tsx'
import { Badge } from './ui/badge.tsx'
import { Section } from './Section.tsx'

/** How often the chat asks while it is open (a stat on the daemon when nothing changed). */
export const POLL_MS = 3000
/** How long an answered or closed card stays as one line. */
const OUTCOME_MS = 6000

export interface PermissionCardProps {
  bot: string
  prompt: PromptView
  /** See more is open (and so has been opened). */
  seeMore: boolean
  busy?: boolean
  error?: string | null
  onSeeMore?: () => void
  onAnswer?: (behavior: 'allow' | 'deny') => void
}

/** One waiting prompt. Controlled, so a test can draw each state. */
export function PermissionCard({ bot, prompt, seeMore, busy = false, error, onSeeMore, onAnswer }: PermissionCardProps) {
  const parts = inputParts(prompt.input_preview)
  const shown = shownMain(parts.main, seeMore)
  const more = hasMore(prompt)
  const description = shownDescription(prompt.description, seeMore).text
  return (
    <Card size="sm" data-testid="permission-card" role="group" aria-label={`${bot} asks to use ${prompt.tool}`} className="ring-warn/60">
      <CardHeader>
        <CardTitle className="wrap-anywhere">{displayText(`${bot} wants to use ${prompt.tool}`)}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-faint">{parts.label}</span>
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
        {prompt.elided ? (
          <p role="note" className="text-sm text-warn">Part of this was left out because it is long, so it cannot be allowed from here. Allow it in the terminal, or Deny.</p>
        ) : needsSeeMore(prompt) && !seeMore ? (
          <p role="note" className="text-sm text-dim">Open See more before allowing: not all of it is shown.</p>
        ) : null}
        {more && !seeMore && (
          <Button variant="outline" size="sm" className="self-start" onClick={onSeeMore}>See more</Button>
        )}
        {error && <p role="alert" className="text-sm text-err">{error}</p>}
      </CardContent>
      {/* The same plain button twice: neither answer is the one the page leans towards. */}
      <CardFooter className="gap-2">
        <Button variant="outline" className="flex-1 desk:flex-none desk:min-w-24" disabled={busy} onClick={() => onAnswer?.('deny')}>Deny</Button>
        <Button variant="outline" className="flex-1 desk:flex-none desk:min-w-24" disabled={busy || allowDisabled(prompt, seeMore)} onClick={() => onAnswer?.('allow')}>Allow</Button>
      </CardFooter>
    </Card>
  )
}

/** A card after its answer, or after it closed: one quiet line. */
export function PermissionOutcome({ text }: { text: string }) {
  return <p data-testid="permission-outcome" role="status" className="text-sm text-dim">{text}</p>
}

/** Pending prompts for a bot, above its chat's composer. Nothing at all when there are none. */
export function PermissionPrompts({ bot }: { bot: string }) {
  const state = usePoll<BotPermissions>(() => api.permissions(bot), POLL_MS, [bot])
  return <PermissionStack bot={bot} data={state.data} reload={state.reload} answer={(pid, b) => api.answerPermission(bot, pid, b)} />
}

/** The cards and their one-line outcomes, from one read of the API. Split out so the media scene and a test can feed it. */
export function PermissionStack({ bot, data, reload, answer }: {
  bot: string
  data: BotPermissions | null
  reload: () => void
  answer: (pid: string, behavior: 'allow' | 'deny') => Promise<{ answeredBy: { surface: 'chat'; label?: string; at: string } }>
}) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [outcomes, setOutcomes] = useState<{ pid: string; text: string }[]>([])
  /** What the last read showed as waiting, to notice one that left without our answer. */
  const shown = useRef<Map<string, PromptView>>(new Map())
  const mine = useRef<Set<string>>(new Set())

  const addOutcome = (pid: string, text: string) => {
    setOutcomes(o => (o.some(x => x.pid === pid) ? o : [...o, { pid, text }]))
    setTimeout(() => setOutcomes(o => o.filter(x => x.pid !== pid)), OUTCOME_MS)
  }

  useEffect(() => {
    if (!data?.available) return
    const now = new Map(data.pending.map(p => [p.pid, p]))
    for (const [pid] of shown.current) {
      if (now.has(pid) || mine.current.has(pid)) continue
      const after = data.recent.find(r => r.pid === pid)
      if (after) addOutcome(pid, outcomeLine(after, false))
    }
    shown.current = now
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (!data?.available) return null
  const waiting = data.pending.filter(p => !mine.current.has(p.pid))
  if (!waiting.length && !outcomes.length) return null

  const onAnswer = async (p: PromptView, behavior: 'allow' | 'deny') => {
    setBusy(p.pid)
    setErrors(e => ({ ...e, [p.pid]: '' }))
    try {
      const r = await answer(p.pid, behavior)
      mine.current.add(p.pid)
      addOutcome(p.pid, outcomeLine({ ...p, state: 'answered', behavior, answeredBy: r.answeredBy }, true))
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      if (status === 409 || status === 404) {
        mine.current.add(p.pid)
        addOutcome(p.pid, status === 409 && /closed/.test(String((e as Error).message)) ? 'Agent restarted' : 'Already answered')
      } else setErrors(x => ({ ...x, [p.pid]: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(null)
      reload()
    }
  }

  return (
    // The padding keeps each card's ring and corners inside this scrolling box, which clips at its edge.
    <div data-testid="permission-prompts" className="flex max-h-[56vh] flex-col gap-2 overflow-y-auto px-px pt-2 pb-1" aria-live="polite">
      {outcomes.map(o => <PermissionOutcome key={o.pid} text={o.text} />)}
      {waiting.map(p => (
        <PermissionCard
          key={p.pid}
          bot={bot}
          prompt={p}
          seeMore={opened.has(p.pid)}
          busy={busy === p.pid}
          error={errors[p.pid] || null}
          onSeeMore={() => setOpened(s => new Set(s).add(p.pid))}
          onAnswer={b => void onAnswer(p, b)}
        />
      ))}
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
                <Badge variant={r.state === 'pending' ? 'attention' : r.behavior === 'allow' && r.state !== 'closed' ? 'ok' : r.state === 'closed' ? 'dashed' : 'outline'}>{verdictWord(r)}</Badge>
              </Item>
            ))}
          </ItemGroup>
        </Card>
      )}
    </Section>
  )
}
