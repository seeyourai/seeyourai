// What the person can do to a schedule from its page: Edit, Run now, a Pause/Resume switch, and Delete in
// the ⋯ menu (behind a confirm). Each goes through POST /api/schedules/change, which mails the bot a
// line about it; the answer says in words what happened and whether the bot was told. Built from components/ui.

import { useState } from 'react'
import { api, type ScheduleDetail } from '../api.ts'
import { blankForm, formFromSource } from '../schedule-form.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ErrorBox } from './basics.tsx'
import { ScheduleFormModal, type FormTarget } from './ScheduleForm.tsx'

/** "Paused. helperbot was told." / "... but helperbot could not be told." */
const toldWords = (bot: string, mailed: boolean) => (mailed ? `${bot} was told.` : `${bot} could not be told (the change is made).`)

export function ScheduleActions({ d, onChanged, onRemoved }: { d: ScheduleDetail; onChanged: () => void; onRemoved: (kept: string) => void }) {
  const [form, setForm] = useState<FormTarget | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const paused = !!d.paused

  const send = async (action: 'pause' | 'resume' | 'run' | 'delete') => {
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      const r = await api.scheduleChange({ bot: d.bot, action, name: d.name })
      if (action === 'delete') { setConfirm(false); onRemoved(r.kept ?? 'schedules/.trash'); return }
      setNote(`${{ pause: 'Paused', resume: 'Resumed', run: 'Sent to the agent now' }[action]}. ${toldWords(d.bot, r.mailed)}`)
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const edit = async () => {
    setError(null)
    try {
      const src = await api.scheduleSource(d.bot, d.name)
      setForm({
        mode: 'edit',
        bots: [d.bot],
        name: d.name,
        initialCron: src.cron ?? '',
        initialAt: src.at ?? '',
        initialRepeat: src.repeat ?? '',
        initialUntil: src.until ?? null,
        initialStarts: src.starts ?? null,
        initialEnds: src.ends ?? null,
        initialCount: src.count ?? null,
        initial: formFromSource({ ...blankForm(d.bot), title: d.name, prompt: src.prompt }, src),
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-3" data-testid="schedule-actions">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={edit} disabled={busy} data-testid="edit-schedule">Edit</Button>
        <Button variant="outline" size="sm" onClick={() => send('run')} disabled={busy || !d.running} title={d.running ? undefined : `${d.bot} is not running`} data-testid="run-now">Run now</Button>
        <div className="flex min-h-11 items-center gap-2 px-1">
          <Switch id="sa-on" checked={!paused} disabled={busy} onCheckedChange={on => send(on ? 'resume' : 'pause')} data-testid="pause-switch" />
          <Label htmlFor="sa-on">{paused ? 'Paused' : 'Runs by itself'}</Label>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-lg" className="ml-auto rounded-full text-[20px] leading-none text-foreground" aria-label="More actions" data-testid="schedule-menu">⋯</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuItem className="min-h-11 px-3 text-base text-destructive" data-testid="delete-schedule" onSelect={() => setConfirm(true)}>Delete…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!d.running && <div className="text-xs text-muted-foreground">{d.bot} is not running, so it cannot be sent this now.</div>}
      {note && <div className="text-sm text-ok" data-testid="schedule-note">{note}</div>}
      {error && <ErrorBox error={error} />}

      <ScheduleFormModal target={form} onClose={() => setForm(null)} onSaved={(r) => { setForm(null); setNote(`Saved. ${toldWords(r.bot, r.mailed)}`); onChanged() }} />
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {d.name}?</DialogTitle>
            <DialogDescription>It stops running. The file is moved to schedules/.trash in {d.bot}'s folder, not erased, so it can be put back.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>Keep it</Button>
            <Button variant="destructive" onClick={() => send('delete')} disabled={busy} data-testid="confirm-delete">Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
