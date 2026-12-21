// Device sign-in requests as a card in the approver agent's chat (SEEYOURAI_APPROVER=bot:<name>).
//
// The card is drawn only from GET /api/devices (never from a message), above the composer next
// to a permission prompt's card, in the same shape: facts first, Deny then Allow, nothing focused.
// Allow and Deny are plain taps that call the approve/deny routes under THIS browser's own session
// (the person's, not the agent's); the daemon asks for Owner, and when this sign-in is not fresh
// enough the sign-in sheet opens (api.ts → ui/owner-signin.ts). Nothing here can be answered by
// voice: on the call page a line says so. Once answered, here or on the Sign-in & devices page, the
// card becomes one line in the chat thread (permission-outcomes.ts).

import { useEffect, useRef, useState } from 'react'
import { api, type DevicesState, type DeviceRequestInfo } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { allowLabel, createDecider, DEVICE_POLL_MS, deviceCardRows, deviceOutcomeLine, endedElsewhere, shouldPollDevices, waitingFor } from '../device-approval-card.ts'
import { displayText } from '../../lib/core/permission-text.ts'
import { outcomeStore } from '../permission-outcomes.ts'
import { Button } from './ui/button.tsx'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from './ui/card.tsx'
import { Input } from './ui/input.tsx'
import { Link } from './bot-parts.tsx'
import { heldPersonNote, heldPersonOf } from '../people-ui.ts'

export interface DeviceApprovalCardProps {
  bot: string
  request: DeviceRequestInfo
  reason: string
  busy?: boolean
  error?: string | null
  onReason?: (v: string) => void
  onAnswer?: (verdict: 'allow' | 'deny') => void
  /** On the call page: larger buttons and a line saying a spoken word answers nothing. */
  big?: boolean
}

/** One waiting request. Controlled, so a test and the media scene can draw each state. */
export function DeviceApprovalCard({ bot, request, reason, busy = false, error, onReason, onAnswer, big = false }: DeviceApprovalCardProps) {
  return (
    <Card size="sm" data-testid="device-approval-card" role="group" aria-label={`A device asks ${bot} to sign in`} className={`ring-warn/60${big ? ' text-base' : ''}`}>
      <CardHeader>
        <CardTitle className="wrap-anywhere">A device is asking to sign in</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {deviceCardRows(request).map(r => (
            <div key={r.label} className="contents">
              <dt className="text-faint">{r.label}</dt>
              <dd className="m-0 wrap-anywhere">{r.value}</dd>
            </div>
          ))}
          <dt className="text-faint">Code</dt>
          <dd className="m-0 font-mono tracking-[.14em]">{displayText(request.code)}</dd>
        </dl>
        <p className="text-sm text-dim">Check the code matches the screen that is asking. The name was typed by that device.</p>
        {heldPersonOf(request) && <p role="note" data-testid="held-person-note" className="text-sm text-err">{heldPersonNote(heldPersonOf(request)!.name)}</p>}
        <p className="text-sm text-dim"><Link to={`/approve?id=${encodeURIComponent(request.id)}`} data-testid="device-for-person">For a person…</Link> lets it in for one person's agents only.</p>
        <Input
          aria-label="Reason (optional)"
          placeholder="Reason (optional)"
          maxLength={120}
          value={reason}
          disabled={busy}
          onChange={e => onReason?.(e.target.value)}
        />
        {error && <p role="alert" className="text-sm text-err">{error}</p>}
      </CardContent>
      <CardFooter className={big ? 'flex-col items-stretch gap-2' : 'gap-2'}>
        {big && <p role="note" data-testid="device-no-voice" className="text-sm text-dim">Tap to answer. Saying yes out loud does not allow it.</p>}
        <div className="flex w-full gap-2">
          <Button variant="outline" className={`flex-1 desk:flex-none desk:min-w-24${big ? ' h-14 text-lg' : ''}`} disabled={busy} onClick={() => onAnswer?.('deny')}>Deny</Button>
          <Button variant="outline" className={`flex-1 desk:flex-none desk:min-w-24${big ? ' h-14 text-lg' : ''}`} disabled={busy} onClick={() => onAnswer?.('allow')}>{allowLabel()}</Button>
        </div>
      </CardFooter>
    </Card>
  )
}

/** Waiting sign-in requests for an agent, above its chat's composer. Nothing at all unless it is the approver. */
export function DeviceApprovals({ bot, big = false }: { bot: string; big?: boolean }) {
  // Ask only while this chat could show a card: the approver agent's chat, and a session that may read devices.
  // Slow, paused by usePoll while the tab is hidden, and stopped for good after a 403.
  const [refused, setRefused] = useState(false)
  const [lastBot, setLastBot] = useState(bot)
  if (lastBot !== bot) { setLastBot(bot); setRefused(false) }
  const [known, setKnown] = useState<{ bot: string; notifierBot?: string } | null>(null)
  const seen = known && known.bot === bot
  const state = usePoll<Pick<DevicesState, 'notifier' | 'pending' | 'recent'>>(async () => {
    try {
      const d = await api.deviceRequests()
      setKnown({ bot, notifierBot: d.notifier.bot })
      return d
    } catch (e) {
      if ((e as { status?: number }).status === 403) setRefused(true)
      throw e
    }
  }, DEVICE_POLL_MS, [bot], shouldPollDevices(bot, seen ? known.notifierBot : undefined, !!seen, refused))
  return <DeviceApprovalStack bot={bot} big={big} data={state.data} reload={state.reload} send={(id, verdict, reason) => (verdict === 'allow' ? api.deviceApprove(id, undefined, reason) : api.deviceDeny(id, reason))} />
}

/** The cards and their one-line outcomes, from one read of the API. Split out so the media scene and a test can feed it. */
export function DeviceApprovalStack({ bot, data, reload, send, big = false }: {
  bot: string
  big?: boolean
  data: Pick<DevicesState, 'notifier' | 'pending' | 'recent'> | null
  reload: () => void
  send: (id: string, verdict: 'allow' | 'deny', reason: string) => Promise<unknown>
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const decider = useRef(createDecider(send))
  const shown = useRef<Map<string, DeviceRequestInfo>>(new Map())
  const mine = useRef<Set<string>>(new Set())

  const addOutcome = (id: string, text: string, ts?: string) => {
    outcomeStore.add(bot, { pid: `device-${id}`, text, tool: 'sign-in', ts: ts ?? new Date().toISOString() })
  }

  const waiting = data ? waitingFor(bot, data.notifier.bot, data.pending).filter(r => !mine.current.has(r.id)) : []

  useEffect(() => {
    if (!data) return
    const now = waitingFor(bot, data.notifier.bot, data.pending)
    for (const e of endedElsewhere(shown.current, now, data.recent, mine.current)) addOutcome(e.id, e.line)
    shown.current = new Map(now.map(r => [r.id, r]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (!waiting.length) return null

  const onAnswer = async (r: DeviceRequestInfo, verdict: 'allow' | 'deny') => {
    setBusy(r.id)
    setErrors(e => ({ ...e, [r.id]: '' }))
    try {
      const reason = reasons[r.id] ?? ''
      const out = await decider.current.decide(r.id, verdict, reason)
      if (out === 'sent') {
        mine.current.add(r.id)
        addOutcome(r.id, deviceOutcomeLine({ ...r, status: verdict === 'allow' ? 'approved' : 'denied', reason: reason.trim() || undefined }, true))
      }
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0
      if (status === 409 || status === 404 || status === 410) {
        // Answered elsewhere (or gone) while the card was open: the next read says how.
        setErrors(x => ({ ...x, [r.id]: 'This request was already answered.' }))
      } else setErrors(x => ({ ...x, [r.id]: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(null)
      reload()
    }
  }

  return (
    <div data-testid="device-approvals" className={`flex ${big ? 'max-h-[72vh]' : 'max-h-[56vh]'} w-full flex-col gap-2 overflow-y-auto px-px pt-2 pb-1 text-left`} aria-live="polite">
      {waiting.map(r => (
        <DeviceApprovalCard
          key={r.id}
          bot={bot}
          request={r}
          reason={reasons[r.id] ?? ''}
          big={big}
          busy={busy === r.id}
          error={errors[r.id] || null}
          onReason={v => setReasons(s => ({ ...s, [r.id]: v }))}
          onAnswer={v => void onAnswer(r, v)}
        />
      ))}
    </div>
  )
}
