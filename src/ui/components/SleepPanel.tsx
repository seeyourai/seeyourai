// "Sleep when idle" for one agent: SLEEP_AFTER_MINUTES in its .env, written through the config API.
// Off by default. Refused for an agent on Claude Code's Telegram plugin (lib/bot/sleep-rules.ts); the server refuses it too.

import { useState } from 'react'
import { api } from '../api.ts'
import { minutesLabel } from '../../lib/bot/idle-defaults.ts'
import { SLEEP_KEY, sleepMinutes, sleepRefusal, sleepSummary } from '../../lib/bot/sleep-rules.ts'
import { ErrorBox } from './basics.tsx'
import { Card } from './ui/card.tsx'
import { Label } from './ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'

const NOTE = 'text-[11px] text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'
const TRIGGER = 'w-full max-w-full min-w-0 sm:w-auto sm:min-w-44 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11'
const MINUTES = [15, 30, 60, 120, 240]

export function SleepPanel({ bot, minutes, botCmd, onSaved }: {
  bot: string
  /** SLEEP_AFTER_MINUTES as it is now ('' = not set = off). */
  minutes: string
  /** Its launch command: the stock Telegram plugin in it refuses sleep. */
  botCmd: string
  onSaved: () => void
}) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const refusal = sleepRefusal(botCmd)
  const cur = sleepMinutes(minutes)
  const opts = [...new Set([...MINUTES, ...(cur ? [cur] : [])])].sort((a, b) => a - b)
  const set = async (value: string) => {
    setBusy(true); setErr(null)
    try { await api.setConfig(bot, SLEEP_KEY, value); onSaved() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <Card className="mb-3 gap-2 p-3" data-testid="sleep-when-idle">
      <div className="text-sm font-semibold">Sleep when idle</div>
      <div className="text-sm" data-testid="sleep-summary">{sleepSummary(minutes, refusal)}</div>
      {refusal && <div className="small text-warn wrap" data-testid="sleep-refused">{refusal}</div>}
      {err && <ErrorBox error={err} />}
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label>Idle for</Label>
        <Select value={String(cur)} onValueChange={v => void set(v)} disabled={busy || (!!refusal && cur === 0)}>
          <SelectTrigger aria-label="Sleep after idle for" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            {[{ value: '0', label: 'Off' }, ...opts.map(x => ({ value: String(x), label: minutesLabel(x) }))].map(o =>
              <SelectItem key={o.value} value={o.value} className={TOUCH}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className={NOTE}>
        An agent asleep frees the memory its session used. A web message, mail, a schedule, opening its terminal or Wake starts it again, and what came in while it slept is delivered then. Waking takes as long as a start.
      </div>
    </Card>
  )
}
