// "This machine": is it ready for bots? The checks are commands/machine-check.ts,
// the same ones `seeyourai doctor` prints.

import { api, type MachineCheck } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Command } from './bot-parts.tsx'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

const MARK: Record<MachineCheck['state'], string> = { ok: '✓', warn: '!', fail: '✗', unknown: '?' }
const TONE: Record<MachineCheck['state'], 'ok' | 'warn' | 'destructive'> = { ok: 'ok', warn: 'warn', fail: 'destructive', unknown: 'warn' }

export function MachinePanel() {
  const { data, error, loading, reload } = usePoll(() => api.machine(), 30_000)
  return (
    <div data-testid="machine">
      <div className="row between">
        <div className="h2">This computer</div>
        <Button variant="outline" size="sm" className="mt-3.5" onClick={reload}>Check again</Button>
      </div>
      <div className="card">
        {error && <ErrorBox error={error} />}
        {!data && loading && <Loading what="Checking" />}
        {data?.checks.map(c => (
          <div className="check" key={c.id}>
            <Badge variant={TONE[c.state]} className="w-5 flex-none px-0" title={c.state}>{MARK[c.state]}</Badge>
            <div className="wrap">
              <b className="small">{c.label}</b>
              {!c.required && <span className="tiny faint"> optional</span>}
              <div className="small muted">{c.detail}</div>
              {c.state !== 'ok' && c.fix && (
                <div className="small mt-1">{c.fix.text}{c.fix.command && <Command>{c.fix.command}</Command>}</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
