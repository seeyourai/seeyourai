// "This machine": is it ready for bots? The checks are commands/machine-check.ts,
// the same ones `seeyourai doctor` prints.

import { api, type MachineCheck } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Command } from './bot-parts.tsx'
import { Button } from '@/components/ui/button'

const MARK: Record<MachineCheck['state'], string> = { ok: '✓', warn: '!', fail: '✗', unknown: '?' }
const TONE: Record<MachineCheck['state'], string> = { ok: 'ok', warn: 'warn', fail: 'err', unknown: 'warn' }

export function MachinePanel() {
  const { data, error, loading, reload } = usePoll(() => api.machine(), 30_000)
  return (
    <div data-testid="machine">
      <div className="row between">
        <div className="h2">This machine</div>
        <Button variant="outline" size="sm" className="mt-3.5" onClick={reload}>Check again</Button>
      </div>
      <div className="card">
        {error && <ErrorBox error={error} />}
        {!data && loading && <Loading what="Checking" />}
        {data?.checks.map(c => (
          <div className="check" key={c.id}>
            <span className={`tag ${TONE[c.state]}`} title={c.state}>{MARK[c.state]}</span>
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
