// The schedule form: make a new schedule, or change one's time and prompt (the page's "New schedule"
// button, and Edit on a schedule's page). A Sheet from the bottom on a phone, a Dialog on a desktop;
// the fields are the same in both. Uses a Google Calendar-style Repeat select (Does not repeat,
// Daily, Every weekday, Weekly on <day>, Monthly on day <N>, Custom…), Starts date, Ends (Never /
// On date / After N times), and a plain-words preview with the next three times on the computer's
// own clock. Saves through POST /api/schedules/change, which mails the bot a line about it.

import { useEffect, useState, type ReactNode } from 'react'
import { api, type ScheduleChanged, type SchedulePreview } from '../api.ts'
import { DAY_SHORT } from '../../lib/bot/schedule-when.ts'
import {
  CUSTOM_LABELS,
  MINUTE_STEPS,
  blankForm,
  formFromCron,
  formProblem,
  formTarget,
  promptSize,
  repeatLabels,
  setCustomKind,
  setEndsMode,
  setRepeat,
  type CustomKind,
  type EndsMode,
  type FormState,
  type RepeatPreset,
} from '../schedule-form.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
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

const PRESET_ORDER: RepeatPreset[] = ['once', 'daily', 'weekdays', 'weekly', 'monthly', 'monthWeekday', 'monthLast', 'custom']
const CUSTOM_KINDS: CustomKind[] = ['weekly', 'everyWeeks', 'everyDays', 'minutes', 'hourly', 'cron']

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
  const labels = repeatLabels(value.starts)
  const presets = PRESET_ORDER.filter(p => labels[p])
  const showTime =
    value.repeat === 'once' ||
    value.repeat === 'daily' ||
    value.repeat === 'weekdays' ||
    value.repeat === 'weekly' ||
    value.repeat === 'monthly' ||
    value.repeat === 'monthWeekday' ||
    value.repeat === 'monthLast' ||
    (value.repeat === 'custom' && (value.customKind === 'weekly' || value.customKind === 'everyWeeks' || value.customKind === 'everyDays'))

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
        <div className="grid grid-cols-1 gap-3">
          <Field label={value.repeat === 'once' ? 'Date' : 'Starts'} htmlFor="sf-starts">
            <Input id="sf-starts" type="date" value={value.starts} onChange={e => set({ starts: e.target.value })} data-testid="sf-starts" />
          </Field>
          {showTime && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Time" htmlFor="sf-time">
                <Input id="sf-time" type="time" value={value.time} onChange={e => set({ time: e.target.value })} />
              </Field>
              <Field label="End time" htmlFor="sf-until" hint="Optional. 9:00 to 17:00 keeps the agent at it until 5:00 PM.">
                <Input id="sf-until" type="time" value={value.until} onChange={e => set({ until: e.target.value })} data-testid="sf-until" />
              </Field>
            </div>
          )}
        </div>

        <Field label="Repeat" htmlFor="sf-repeat">
          <Select value={value.repeat} onValueChange={r => onChange(setRepeat(value, r as RepeatPreset))}>
            <SelectTrigger id="sf-repeat" className="w-full" data-testid="sf-repeat"><SelectValue /></SelectTrigger>
            <SelectContent>{presets.map(p => <SelectItem key={p} value={p}>{labels[p]}</SelectItem>)}</SelectContent>
          </Select>
        </Field>

        {value.repeat === 'custom' && (
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" data-testid="sf-custom">
            <Field label="Schedule pattern" htmlFor="sf-custom-kind">
              <Select value={value.customKind} onValueChange={k => onChange(setCustomKind(value, k as CustomKind))}>
                <SelectTrigger id="sf-custom-kind" className="w-full" data-testid="sf-custom-kind"><SelectValue /></SelectTrigger>
                <SelectContent>{CUSTOM_KINDS.map(k => <SelectItem key={k} value={k}>{CUSTOM_LABELS[k]}</SelectItem>)}</SelectContent>
              </Select>
            </Field>

            {value.customKind === 'weekly' && (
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

            {value.customKind === 'everyWeeks' && (
              <>
                <Field label="Every" htmlFor="sf-every-weeks" hint="Counted from the start date. 2 is every other week.">
                  <div className="flex items-center gap-2">
                    <Input id="sf-every-weeks" type="number" inputMode="numeric" min={1} max={52} value={value.everyWeeks} className="w-24"
                      onChange={e => set({ everyWeeks: Math.max(1, Math.min(52, Math.floor(Number(e.target.value)) || 1)) })} />
                    <span className="text-sm text-muted-foreground">weeks</span>
                  </div>
                </Field>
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
              </>
            )}

            {value.customKind === 'everyDays' && (
              <Field label="Every" htmlFor="sf-every-days" hint="Runs on days 1, 1+N, 1+2N… of the month.">
                <div className="flex items-center gap-2">
                  <Input id="sf-every-days" type="number" inputMode="numeric" min={2} max={31} value={value.everyDays} className="w-24"
                    onChange={e => set({ everyDays: Math.max(2, Math.min(31, Math.floor(Number(e.target.value)) || 2)) })} />
                  <span className="text-sm text-muted-foreground">days</span>
                </div>
              </Field>
            )}

            {value.customKind === 'minutes' && (
              <Field label="Every" htmlFor="sf-every">
                <Select value={String(value.every)} onValueChange={v => set({ every: Number(v) })}>
                  <SelectTrigger id="sf-every" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{MINUTE_STEPS.map(n => <SelectItem key={n} value={String(n)}>{n === 1 ? 'minute' : `${n} minutes`}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            )}

            {value.customKind === 'hourly' && (
              <Field label="Minutes past the hour" htmlFor="sf-minute">
                <Input id="sf-minute" type="number" inputMode="numeric" min={0} max={59} value={value.minute}
                  onChange={e => set({ minute: Math.max(0, Math.min(59, Math.floor(Number(e.target.value)) || 0)) })} />
              </Field>
            )}

            {value.customKind === 'cron' && (
              <Field label="Cron" htmlFor="sf-cron" hint="Five parts: minute, hour, day of month, month, day of week. “*/10 9-17 * * 1-5” is every 10 minutes from 9 to 5 on weekdays.">
                <Input id="sf-cron" className="font-mono" value={value.cron} spellCheck={false} autoCapitalize="none" onChange={e => set({ cron: e.target.value })} />
              </Field>
            )}
          </div>
        )}

        {value.repeat !== 'once' && (
          <div className="flex min-w-0 flex-col gap-3">
            <Field label="Ends" htmlFor="sf-ends-mode">
              <Select value={value.endsMode} onValueChange={m => onChange(setEndsMode(value, m as EndsMode))}>
                <SelectTrigger id="sf-ends-mode" className="w-full" data-testid="sf-ends-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="never">Never</SelectItem>
                  <SelectItem value="on">On date</SelectItem>
                  <SelectItem value="after">After N times</SelectItem>
                  {value.endsMode === 'both' && <SelectItem value="both">On date or after N times</SelectItem>}
                </SelectContent>
              </Select>
            </Field>

            {(value.endsMode === 'on' || value.endsMode === 'both') && (
              <>
                <Field label="End date" htmlFor="sf-ends">
                  <Input id="sf-ends" type="date" value={value.ends} onChange={e => set({ ends: e.target.value })} data-testid="sf-ends" />
                </Field>
                <Field label="Stop at (optional)" htmlFor="sf-ends-time" hint="On that date, nothing starts at or after this time. Empty: the whole day.">
                  <Input id="sf-ends-time" type="time" value={value.endsTime} onChange={e => set({ endsTime: e.target.value })} data-testid="sf-ends-time" />
                </Field>
              </>
            )}

            {(value.endsMode === 'after' || value.endsMode === 'both') && (
              <Field label="Stop after" htmlFor="sf-count">
                <div className="flex items-center gap-2">
                  <Input id="sf-count" type="number" inputMode="numeric" min={1} value={value.count} className="w-28"
                    onChange={e => set({ count: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} data-testid="sf-count" />
                  <span className="text-sm text-muted-foreground">times</span>
                </div>
              </Field>
            )}
          </div>
        )}

        <div className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="sf-preview" aria-live="polite">
          {preview && 'error' in preview ? (
            <span className="text-err">{preview.error}</span>
          ) : preview ? (
            <>
              <div className="font-semibold">{preview.words}</div>
              {value.repeat !== 'once' && preview.next.length > 0 && (
                <div className="mt-1 text-muted-foreground">Next: {preview.next.map(n => n.label).join(' · ')}</div>
              )}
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

type PreviewWhen =
  | { cron: string; starts?: string; ends?: string; count?: number; until?: string }
  | { at: string; until?: string }
  | { repeat: string; starts?: string; ends?: string; count?: number; until?: string }

/** The daemon's reading of the line as it is typed (a short wait, so a fast typist asks once). */
function usePreview(when: PreviewWhen | null): PreviewState {
  const [state, setState] = useState<PreviewState>(null)
  const key = when
    ? `${'repeat' in when ? `r:${when.repeat}` : 'cron' in when ? `c:${when.cron}` : `a:${when.at}`}|s:${'starts' in when ? when.starts ?? '' : ''}|e:${'ends' in when ? when.ends ?? '' : ''}|n:${'count' in when ? when.count ?? '' : ''}|u:${when.until ?? ''}`
    : ''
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
  /** Edit: the cron line, `at`, repeat, window, or bounds the file has, so a save sends a field only when it changed. */
  initialCron?: string
  initialAt?: string
  initialRepeat?: string
  initialUntil?: string | null
  initialStarts?: string | null
  initialEnds?: string | null
  initialCount?: number | null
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
    !target || 'problem' in line
      ? null
      : 'repeat' in line
        ? { repeat: line.repeat, ...(line.starts ? { starts: line.starts } : {}), ...(line.ends ? { ends: line.ends } : {}), ...(line.count !== undefined ? { count: line.count } : {}), ...(line.until ? { until: line.until } : {}) }
        : 'cron' in line
          ? { cron: line.cron, ...(line.starts ? { starts: line.starts } : {}), ...(line.ends ? { ends: line.ends } : {}), ...(line.count !== undefined ? { count: line.count } : {}), ...(line.until ? { until: line.until } : {}) }
          : { at: line.at, ...(line.until ? { until: line.until } : {}) },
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
      const untilPatch = (c.until ?? null) !== (target.initialUntil ?? null) ? { until: c.until ?? null } : {}
      const boundsPatch = 'at' in c
        ? {}
        : {
            ...((c.starts ?? null) !== (target.initialStarts ?? null) ? { starts: c.starts ?? null } : {}),
            ...((c.ends ?? null) !== (target.initialEnds ?? null) ? { ends: c.ends ?? null } : {}),
            ...((c.count ?? null) !== (target.initialCount ?? null) ? { count: c.count ?? null } : {}),
          }
      const timePatch = 'repeat' in c
        ? { ...(c.repeat !== (target.initialRepeat ?? '') || !!target.initialCron || !!target.initialAt ? { repeat: c.repeat } : {}), ...boundsPatch, ...untilPatch }
        : 'cron' in c
          ? { ...(c.cron !== (target.initialCron ?? '') || !!target.initialRepeat || !!target.initialAt ? { cron: c.cron } : {}), ...boundsPatch, ...untilPatch }
          : { ...(c.at !== (target.initialAt ?? '') || !!target.initialRepeat || !!target.initialCron ? { at: c.at } : {}), ...untilPatch }
      const windowOf = (x: { until?: string }) => (x.until ? { until: x.until } : {})
      const done = await api.scheduleChange(
        target.mode === 'create'
          ? {
              bot: value.bot,
              action: 'create',
              title: value.title.trim(),
              ...('repeat' in c
                ? { repeat: c.repeat, ...(c.starts ? { starts: c.starts } : {}), ...(c.ends ? { ends: c.ends } : {}), ...(c.count !== undefined ? { count: c.count } : {}), ...windowOf(c) }
                : 'cron' in c
                  ? { cron: c.cron, ...(c.starts ? { starts: c.starts } : {}), ...(c.ends ? { ends: c.ends } : {}), ...(c.count !== undefined ? { count: c.count } : {}), ...windowOf(c) }
                  : { at: c.at, ...windowOf(c) }),
              prompt: value.prompt,
            }
          : {
              bot: value.bot,
              action: 'update',
              name: target.name!,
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
    <div className="min-h-0 flex-1 overflow-y-auto px-4 desk:px-0">
      {target && <ScheduleFields value={value} onChange={setValue} mode={target.mode} bots={target.bots} preview={preview} />}
      {error && <div className="mt-3" data-testid="sf-error"><ErrorBox error={error} /></div>}
    </div>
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
