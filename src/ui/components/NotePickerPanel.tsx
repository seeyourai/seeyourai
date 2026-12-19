// "Reminders from its notes" for one agent: NOTE_PICKER (off | log | show) in its .env, written through the config API
// like the other settings here, and what the picker did in the last 7 days (commands/note-picker-routes.ts).
// The running session keeps the old setting until it restarts: the card says so for as long as that is true, with a button.

import { useState } from 'react'
import { api, type NotePickerState } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { NOTE_PICKER_KEY } from '../../lib/bot/note-picker-rules.ts'
import { ErrorBox } from './basics.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { RadioGroup, RadioGroupItem } from './ui/radio-group.tsx'

const NOTE = 'text-xs text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'

type Mode = NotePickerState['mode']

export const NOTE_PICKER_CHOICES: { value: Mode; title: string; text: string }[] = [
  { value: 'off', title: 'Off', text: 'Nothing is looked at and nothing is sent.' },
  { value: 'show', title: 'Remind it', text: 'When you write in the web chat, up to three of its saved notes that fit go along with your message. Your message waits about 2 seconds for them, 4 at most, and always arrives.' },
  { value: 'log', title: 'Only write down', text: 'Nothing is shown to the agent and nothing waits; you can see below what it would have picked.' },
]

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} seconds`

/** The last 7 days, in plain words. */
export function WeekLines({ week, mode }: { week: NotePickerState['week']; mode: Mode }) {
  if (!week) return <div className="text-sm text-muted-foreground" data-testid="note-picker-week">Nothing in the last 7 days yet.</div>
  const rest = week.looked - week.withNotes - week.nothingFitted - week.late
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="note-picker-week">
      <div className={NOTE}>Last 7 days</div>
      <div>{week.looked} {week.looked === 1 ? 'message' : 'messages'} looked at</div>
      {(mode === 'show' || week.withNotes > 0) && <div>{week.withNotes} went with notes</div>}
      <div>{week.nothingFitted} had nothing that fitted</div>
      {(mode === 'show' || week.late > 0) && <div>{week.late} came too late</div>}
      {rest > 0 && mode === 'show' && <div>{rest} needed nothing new: reminded shortly before, or only written down</div>}
      <div>Usual time to look: {seconds(week.medianMs)}</div>
      {week.top.length > 0 && <div className="wrap">Picked most: {week.top.map(t => `${t.name} (${t.count})`).join(', ')}</div>}
    </div>
  )
}

const titleOf = (m: Mode): string => NOTE_PICKER_CHOICES.find(c => c.value === m)!.title

/** The card for a state read from the server; `busy`, `err`, `saved` and `queued` (a restart was asked for here) are the page's. */
export function NotePickerCard({ state, busy, err, saved, queued = false, onChoose, onRestart }: { state: NotePickerState | null; busy: boolean; err: string | null; saved: boolean; queued?: boolean; onChoose: (m: Mode) => void; onRestart?: () => void }) {
  const pending = !!state?.running && state.running !== state.mode
  const cannot = state?.unavailable ?? null
  return (
    <Card className="mb-3 gap-2 p-3" data-testid="note-picker">
      <div className="text-sm font-semibold">Reminders from its notes</div>
      {cannot && <div className="small text-warn wrap" data-testid="note-picker-unavailable">Not available for this agent: {cannot}</div>}
      {err && <ErrorBox error={err} />}
      {state === null ? <div className={NOTE}>Reading…</div> : (
        <>
          <RadioGroup value={state.mode} onValueChange={v => onChoose(v as Mode)} disabled={busy} aria-label="Reminders from its notes">
            {NOTE_PICKER_CHOICES.map(c => {
              // An agent that cannot use it may still be turned off.
              const off = busy || (!!cannot && c.value !== 'off')
              return (
                <RadioGroupItem key={c.value} value={c.value} disabled={off} data-testid={`note-picker-${c.value}`}
                  className={`flex w-full flex-col items-start gap-0.5 rounded-md border p-2.5 text-left disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-accent ${TOUCH}`}>
                  <span className="text-sm font-medium">{c.title}</span>
                  <span className="text-xs text-muted-foreground">{c.text}</span>
                </RadioGroupItem>
              )
            })}
          </RadioGroup>
          {state.warnings.length > 0 && <div className="small text-warn wrap">{state.warnings.join('. ')}</div>}
          {pending
            ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="note-picker-pending">
                <span className="min-w-0 flex-1 basis-52 text-sm text-warn">{queued ? 'It restarts as soon as it is not busy.' : `Saved, but the agent still runs with “${titleOf(state.running!)}” until it restarts.`}</span>
                {!queued && onRestart && <Button className={TOUCH} disabled={busy} onClick={onRestart}>Restart when idle</Button>}
              </div>
            )
            : saved && state.running == null && <div className="text-sm text-warn" data-testid="note-picker-saved">Saved. It applies the next time the agent starts.</div>}
          <WeekLines week={state.week} mode={state.mode} />
        </>
      )}
    </Card>
  )
}

export function NotePickerPanel({ bot, onSaved }: { bot: string; onSaved: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [queued, setQueued] = useState(false)
  const [rev, setRev] = useState(0)
  const state = usePoll(() => api.botNotePicker(bot), queued ? 10_000 : 60_000, [bot, rev, queued])
  const choose = async (m: Mode) => {
    if (m === state.data?.mode) return
    setBusy(true); setErr(null); setQueued(false)
    try { await api.setConfig(bot, NOTE_PICKER_KEY, m); setSaved(true); setRev(r => r + 1); onSaved() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  // The same queue as the agent's "Restart when idle": it never interrupts work.
  const restart = async () => {
    setBusy(true); setErr(null)
    try { await api.restartWhenIdle(bot); setQueued(true) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <NotePickerCard state={state.data ?? null} busy={busy} err={err ?? (state.error && !state.data ? 'Could not read the note picker' : null)} saved={saved} queued={queued} onChoose={m => void choose(m)} onRestart={() => void restart()} />
}
