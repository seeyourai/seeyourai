// On an agent's page: for each setting kept once per install, whether this agent uses the
// computer's default or its own value, a way to change it for this agent only, and a way back.

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import type { Inherited, InheritField } from '../../lib/bot/install-defaults-types.ts'
import { ErrorBox } from './basics.tsx'

const LABEL: Record<InheritField, string> = { model: 'Model', effort: 'Effort', permissionMode: 'Permission checks', remoteControl: 'Remote Control', delivery: 'How messages arrive' }
/** Where the control for this agent only is on the page. */
const WHERE: Record<InheritField, string> = { model: 'agent-model-effort', effort: 'agent-model-effort', permissionMode: 'agent-config', remoteControl: 'agent-config', delivery: 'agent-config' }

export function InheritedRows({ fields, busy, onReset, onChange }: { fields: Inherited[]; busy: boolean; onReset: (f: InheritField) => void; onChange: (f: InheritField) => void }) {
  return (
    <Card className="mb-3 gap-1 p-3" data-testid="inherited-settings">
      <div className="text-sm font-medium">Settings from this computer</div>
      {fields.map(f => (
        <div key={f.field} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm" data-testid={`inherited-${f.field}`}>
          <span className="min-w-[130px] text-faint">{LABEL[f.field]}</span>
          {f.own === null
            ? <><span>Using the computer's default ({f.computer})</span><Button variant="link" className="h-auto min-h-11 p-0" onClick={() => onChange(f.field)}>Change for this agent only</Button></>
            : <><span>This agent only: {f.own}</span><span className="text-[11px] text-faint">computer's default is {f.computer}</span>
              <Button variant="link" className="h-auto min-h-11 p-0" disabled={busy} onClick={() => onReset(f.field)}>Use the computer's default</Button></>}
        </div>
      ))}
    </Card>
  )
}

export function InheritedSettings({ bot, edits = 0 }: { bot: string; edits?: number }) {
  const [fields, setFields] = useState<Inherited[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [restart, setRestart] = useState(false)
  useEffect(() => { api.botInheritance(bot).then(r => { setFields(r.fields); setErr(null) }, e => setErr(e instanceof Error ? e.message : String(e))) }, [bot, edits])
  if (!fields) return err ? <ErrorBox error={err} /> : null
  const reset = async (f: InheritField) => {
    setBusy(true); setErr(null)
    try { const r = await api.useComputerDefault(bot, f); setFields(r.fields); setRestart(true) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <InheritedRows fields={fields} busy={busy} onReset={reset} onChange={f => document.getElementById(WHERE[f])?.scrollIntoView({ behavior: 'smooth' })} />
      {restart && <div className="mb-2 text-xs text-muted-foreground">Back on the computer's default. It applies when this agent next restarts.</div>}
      {err && <ErrorBox error={err} />}
    </>
  )
}
