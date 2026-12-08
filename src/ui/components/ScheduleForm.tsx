// The schedule form: make a new schedule, or change one's time and prompt (the page's "New schedule"
// button, and Edit on a schedule's page). A Sheet from the bottom on a phone, a Dialog on a desktop;
// the fields are the same in both. The time is a few simple choices (every N minutes, hourly,
// daily, weekdays, chosen days), put in words as you pick ("Every weekday at 07:30") with the next
// three times on the computer's own clock; Advanced shows the raw cron line instead. Saves through
// POST /api/schedules/change, which mails the bot a line about it. Built from components/ui.

import { useEffect, useState, type ReactNode } from 'react'
import { api, type ScheduleChanged, type SchedulePreview } from '../api.ts'
import { DAY_SHORT } from '../../lib/bot/schedule-when.ts'
import { blankForm, formFromCron, formProblem, formTarget, KIND_LABELS, MINUTE_STEPS, promptSize, setAdvanced, type FormState, type Kind } from '../schedule-form.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ErrorBox } from './basics.tsx'

/** What the next-times block shows: the daemon's answer, or why there is none. */
export type PreviewState = { words: string; next: { label: string }[]; zone: string } | { error: string } | null

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="m-0 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** The fields, drawn from a state and told of each change; no fetching, so it renders the same on the server. */
export function ScheduleFields({ value, onChange, mode, bots, preview }: {
  value: FormState
  onChange: (next: FormState) => void
  mode: 'create' | 'edit'
  bots: string[]
  preview: PreviewState
}) {
  const set = (patch: Partial<FormState>) => onChange({ ...value, ...patch })
  const size = promptSize(value.prompt)
  const kinds = Object.keys(KIND_LABELS) as Kind[]
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="schedule-form">
      {mode === 'create' && (
        <>
          <Field label="Agent" htmlFor="sf-bot">
            <Select value={value.bot} onValueChange={bot => set({ bot })}>
              <SelectTrigger id="sf-bot" className="w-full" data-testid="sf-bot"><SelectValue placeholder="Pick an agent" /></SelectTrigger>
              <SelectContent>{bots.map(b => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Title" htmlFor="sf-title" hint="It names the file, so keep it short: “Morning brief”.">
            <Input id="sf-title" value={value.title} maxLength={80} placeholder="Morning brief" onChange={e => set({ title: e.target.value })} />
          </Field>
        </>
      )}

      <div className="flex min-w-0 flex-col gap-3" data-testid="sf-when">
        <div className="grid grid-cols-2 gap-1.5" role="tablist" aria-label="Schedule type" data-testid="sf-mode">
          <Button type="button" size="sm" role="tab" variant={value.mode === 'repeating' ? 'default' : 'outline'} aria-selected={value.mode === 'repeating'} data-testid="sf-mode-repeating" onClick={() => set({ mode: 'repeating' })}>Repeating</Button>
          <Button type="button" size="sm" role="tab" variant={value.mode === 'once' ? 'default' : 'outline'} aria-selected={value.mode === 'once'} data-testid="sf-mode-once" onClick={() => set({ mode: 'once' })}>Once</Button>
        </div>

        {value.mode === 'once' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Date" htmlFor="sf-date">
              <Input id="sf-date" type="date" value={value.date} onChange={e => set({ date: e.target.value })} />
            </Field>
            <Field label="Time" htmlFor="sf-time">
              <Input id="sf-time" type="time" value={value.time} onChange={e => set({ time: e.target.value })} />
            </Field>
          </div>
        ) : (
          <>
            <Field label="When" htmlFor="sf-kind">
              <Select value={value.kind} onValueChange={kind => set({ kind: kind as Kind })} disabled={value.advanced}>
                <SelectTrigger id="sf-kind" className="w-full" data-testid="sf-kind"><SelectValue /></SelectTrigger>
                <SelectContent>{kinds.map(k => <SelectItem key={k} value={k}>{KIND_LABELS[k]}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {!value.advanced && value.kind === 'minutes' && (
              <Field label="Every" htmlFor="sf-every">
                <Select value={String(value.every)} onValueChange={v => set({ every: Number(v) })}>
                  <SelectTrigger id="sf-every" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{MINUTE_STEPS.map(n => <SelectItem key={n} value={String(n)}>{n === 1 ? 'minute' : `${n} minutes`}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            )}
            {!value.advanced && value.kind === 'hourly' && (
              <Field label="Minutes past the hour" htmlFor="sf-minute">
                <Input id="sf-minute" type="number" inputMode="numeric" min={0} max={59} value={value.minute} onChange={e => set({ minute: Math.max(0, Math.min(59, Math.floor(Number(e.target.value)) || 0)) })} />
              </Field>
            )}
            {!value.advanced && value.kind === 'weekly' && (
              <Field label="On" hint="Tap the days it should run.">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">
                  {[1, 2, 3, 4, 5, 6, 0].map(d => {
                    const on = value.days.includes(d)
                    return (
                      <Button key={d} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} className="min-w-12"
                        onClick={() => set({ days: on ? value.days.filter(x => x !== d) : [...value.days, d].sort((a, b) => a - b) })}>{DAY_SHORT[d]}</Button>
                    )
                  })}
                </div>
              </Field>
            )}
            {!value.advanced && (value.kind === 'daily' || value.kind === 'weekdays' || value.kind === 'weekly') && (
              <Field label="At" htmlFor="sf-time">
                <Input id="sf-time" type="time" value={value.time} onChange={e => set({ time: e.target.value })} />
              </Field>
            )}

            <div className="flex items-center justify-between gap-3 min-h-11">
              <Label htmlFor="sf-advanced">Advanced: type a cron line</Label>
              <Switch id="sf-advanced" checked={value.advanced} onCheckedChange={on => onChange(setAdvanced(value, on))} data-testid="sf-advanced" />
            </div>
            {value.advanced && (
              <Field label="Cron" htmlFor="sf-cron" hint="Five parts: minute, hour, day of month, month, day of week. “*/10 9-17 * * 1-5” is every 10 minutes from 9 to 5 on weekdays.">
                <Input id="sf-cron" className="font-mono" value={value.cron} spellCheck={false} autoCapitalize="none" onChange={e => set({ cron: e.target.value })} />
              </Field>
            )}
          </>
        )}

        <div className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="sf-preview" aria-live="polite">
          {preview && 'error' in preview ? (
            <span className="text-err">{preview.error}</span>
          ) : preview ? (
            <>
              <div className="font-semibold">{preview.words}</div>
              {value.mode === 'repeating' && <div className="mt-1 text-muted-foreground">Next: {preview.next.map(n => n.label).join(' · ')}</div>}
              <div className="mt-1 text-xs text-muted-foreground">Times are on the clock of the computer this dashboard runs on ({preview.zone}).</div>
            </>
          ) : <span className="text-muted-foreground">Working out the times…</span>}
        </div>
      </div>

      <Field label="Prompt" htmlFor="sf-prompt" hint={<span className={size.tone === 'over' ? 'text-err' : size.tone === 'warn' ? 'text-warn' : undefined} data-testid="sf-size">{size.text}</span>}>
        <Textarea id="sf-prompt" rows={7} value={value.prompt} placeholder="What should the agent do when this comes due?" onChange={e => set({ prompt: e.target.value })} />
      </Field>
    </div>
  )
}

/** True on a phone-width screen (below the dashboard's 860px split). */
function useIsPhone(): boolean {
  const query = '(max-width: 859.98px)'
  const [phone, setPhone] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia(query)
    const on = () => setPhone(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

/** The daemon's reading of the line as it is typed (a short wait, so a fast typist asks once). */
function usePreview(when: { cron: string } | { at: string } | null): PreviewState {
  const [state, setState] = useState<PreviewState>(null)
  const key = when ? ('cron' in when ? `c:${when.cron}` : `a:${when.at}`) : ''
  useEffect(() => {
    if (!when) { setState(null); return }
    let live = true
    const t = setTimeout(() => {
      api.schedulePreview(when).then(
        (p: SchedulePreview) => live && setState({ words: p.human, next: p.next, zone: p.zone }),
        (e: unknown) => live && setState({ error: e instanceof Error ? e.message : String(e) }),
      )
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [key])
  return state
}

export interface FormTarget {
  mode: 'create' | 'edit'
  /** Create: the bots that can be picked. Edit: the one bot. */
  bots: string[]
  /** Edit: the schedule. */
  name?: string
  /** What the form starts with (the bot, and for an edit the file as written). */
  initial: FormState
  /** Edit: the cron line or `at` the file has, so a save sends a time only when it changed. */
  initialCron?: string
  initialAt?: string
}

/** Where the form's blank state comes from: the first bot, or the one asked for. */
export const startForm = (bots: string[], bot?: string): FormState => blankForm(bot && bots.includes(bot) ? bot : bots[0] ?? '')

/** The form in its sheet or dialog. `onSaved` runs after the daemon has answered ok. */
export function ScheduleFormModal({ target, onClose, onSaved }: { target: FormTarget | null; onClose: () => void; onSaved: (done: ScheduleChanged, target: FormTarget) => void }) {
  const phone = useIsPhone()
  const [value, setValue] = useState<FormState>(target?.initial ?? blankForm(''))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A different target (opened again, or for another schedule) starts again from its own state.
  useEffect(() => { if (target) { setValue(target.initial); setError(null); setBusy(false) } }, [target])
  const line = formTarget(value)
  const preview = usePreview(
    !target || 'problem' in line ? null : 'cron' in line ? { cron: line.cron } : { at: line.at },
  )
  const edit = target?.mode === 'edit'
  const title = edit ? `Edit ${target?.name}` : 'New schedule'
  const blurb = edit ? 'Change when it runs, or what it says. The agent is told.' : 'It runs by itself at the times you pick. The agent is told it was added.'

  const save = async () => {
    if (!target) return
    const bad = formProblem(value, target.mode)
    if (bad) { setError(bad); return }
    const c = formTarget(value)
    if ('problem' in c) return
    setBusy(true)
    setError(null)
    try {
      const timePatch = 'cron' in c
        ? (c.cron !== target.initialCron ? { cron: c.cron } : {})
        : (c.at !== target.initialAt ? { at: c.at } : {})
      const done = await api.scheduleChange(
        target.mode === 'create'
          ? { bot: value.bot, action: 'create', title: value.title.trim(), ...('cron' in c ? { cron: c.cron } : { at: c.at }), prompt: value.prompt }
          : {
              bot: value.bot, action: 'update', name: target.name!,
              ...timePatch,
              ...(value.prompt !== target.initial.prompt ? { prompt: value.prompt } : {}),
            },
      )
      onSaved(done, target)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const body = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 desk:px-0">
        {target && <ScheduleFields value={value} onChange={setValue} mode={target.mode} bots={target.bots} preview={preview} />}
        {error && <div className="mt-3" data-testid="sf-error"><ErrorBox error={error} /></div>}
      </div>
    </>
  )
  const actions = (
    <>
      <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button type="button" onClick={save} disabled={busy} data-testid="sf-save">{busy ? 'Saving…' : edit ? 'Save changes' : 'Create schedule'}</Button>
    </>
  )
  if (phone) {
    return (
      <Sheet open={!!target} onOpenChange={o => !o && onClose()}>
        <SheetContent side="bottom" className="max-h-[92dvh] rounded-t-xl">
          <SheetHeader><SheetTitle>{title}</SheetTitle><SheetDescription>{blurb}</SheetDescription></SheetHeader>
          {body}
          <SheetFooter className="flex-row justify-end">{actions}</SheetFooter>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Dialog open={!!target} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-[560px]">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{blurb}</DialogDescription></DialogHeader>
        {body}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { formFromCron }
