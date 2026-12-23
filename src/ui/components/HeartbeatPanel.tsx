// "Heartbeat" for one agent: HEARTBEAT in its .env, written through the config API. A heartbeat is a schedule
// (schedules/heartbeat.md) that has the agent look around and pick its own next work.

import { useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { HEARTBEAT_LABELS, HEARTBEAT_SETTINGS, parseHeartbeat } from '../../schedules/names.ts'
import { ErrorBox } from './basics.tsx'
import { Card } from './ui/card.tsx'
import { Label } from './ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'

const NOTE = 'text-xs text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'
const TRIGGER = 'w-full max-w-full min-w-0 sm:w-auto sm:min-w-44 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11'

export function HeartbeatPanel({ bot, value, onSaved }: {
  bot: string
  /** HEARTBEAT as it is now ('' = not set = Auto). */
  value: string
  onSaved: () => void
}) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [rev, setRev] = useState(0)
  const state = usePoll(() => api.botHeartbeat(bot), 60_000, [bot, rev, value])
  const cur = parseHeartbeat(value) ?? 'auto'
  const set = async (v: string) => {
    setBusy(true); setErr(null)
    try { await api.setConfig(bot, 'HEARTBEAT', v); setRev(r => r + 1); onSaved() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const d = state.data
  return (
    <Card className="mb-3 gap-2 p-3" data-testid="heartbeat">
      <div className="text-sm font-semibold">Heartbeat</div>
      <div className="text-sm" data-testid="heartbeat-summary">{d?.why ?? ' '}</div>
      {d?.ownFile && <div className="small text-warn wrap">schedules/heartbeat.md is the agent's own, so this setting does not change it.</div>}
      {err && <ErrorBox error={err} />}
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label>How often</Label>
        <Select value={cur} onValueChange={v => void set(v)} disabled={busy}>
          <SelectTrigger aria-label="Heartbeat" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            {HEARTBEAT_SETTINGS.map(s => <SelectItem key={s} value={s} className={TOUCH}>{HEARTBEAT_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1" data-testid="heartbeat-agenda">
        <Label>Agenda</Label>
        {d?.agenda?.length
          ? <ul className="m-0 list-none p-0 text-sm">{d.agenda.map((a, i) => <li key={i} className="wrap">{a}</li>)}</ul>
          : <div className={NOTE}>Empty. The agent keeps its own calendar here (schedules/heartbeat-agenda.md) and beats at the times on it.</div>}
        {d?.next?.length ? <div className={NOTE} data-testid="heartbeat-next">Next beats: {d.next.join(', ')}</div> : null}
      </div>
      <div className={NOTE}>
        On each beat the agent looks at your recent messages, its board and its running work, finishes and follows up on what is waiting. It starts new work only for a real need. It messages you only when something real happened, and not at night. Auto beats more often for an agent you talk to more.
      </div>
    </Card>
  )
}
