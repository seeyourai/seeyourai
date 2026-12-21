// "Bill to" of a Claude Code agent: its plan (the signed-in Claude subscription) or an Anthropic
// API key. The rules live on the server (agent-settings/billing-change.ts); this only shows what it says.
// The key is never sent to this page: a saved one is a blank field a new one can be typed over,
// and it shows only behind "Reveal secrets", as BOT_ANTHROPIC_API_KEY in the config below.

import { useEffect, useState } from 'react'
import { api, type BillingChange, type BillingState } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Section } from '@/components/Section'
import { Field, Pick } from './form-parts.tsx'

const CREDIT_WARNING = "Billed to the key's organization balance. Promotional credit may not apply; if that balance is empty the agent stops with 'Credit balance is too low'. Check the Console first."
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function BillingPanel({ bot, edits, onSaved, initial }: {
  bot: string
  /** Bumped when the config changes elsewhere, so this re-reads. */
  edits: number
  /** Saved: the config re-reads, and a restart is due (its Restart button shows). */
  onSaved: () => void
  /** A state to start from, for the media scene; the page asks the server. */
  initial?: BillingState
}) {
  const [st, setSt] = useState<BillingState | null>(initial ?? null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [to, setTo] = useState<BillingState['to']>(initial?.to ?? 'plan')
  const [key, setKey] = useState('')
  const [workspace, setWorkspace] = useState(initial?.workspace ?? '')
  const [done, setDone] = useState<string | null>(null)

  const take = (s: BillingState) => { setSt(s); setTo(s.to); setWorkspace(s.workspace) }
  useEffect(() => {
    if (initial) return
    api.billing(bot).then(s => { take(s); setErr(null) }, e => setErr(msg(e)))
  }, [bot, edits])

  if (!st) return err ? <div className="mb-3"><ErrorBox error={err} /></div> : <Loading what="Bill to" />
  if (!st.applies && !st.handSettings) return null

  const send = async (change: BillingChange, said: string) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      const r = await api.setBilling(bot, change)
      setKey(''); take(r)
      setDone(r.changed ? said : 'Nothing to change.')
      if (r.changed) onSaved()
    } catch (e) { setErr(msg(e)) } finally { setBusy(false) }
  }
  const typed = key.trim()
  const changed = to !== st.to || typed !== '' || workspace.trim() !== st.workspace
  const needsKey = to === 'api-key' && !st.hasKey && !typed
  const locked = st.restricted
  const blockedByHand = to === 'api-key' && !!st.handSettings
  const save = () => void send({ to, workspace: workspace.trim(), ...(typed ? { key: typed } : {}) }, 'Saved. Applies at the next restart.')

  return (
    <Card size="sm" className="mb-3 gap-0 px-3.5" data-testid="billing-panel">
      <Section title="Bill to">
        {locked ? <div className="text-xs text-faint" data-testid="billing-locked">This agent is locked down: its launch command's --settings holds the lockdown rules, so billing a key is not offered here.</div> : st.applies ? (
          <div role="radiogroup" aria-label="Bill to">
            <Pick name={`bill-to-${bot}`} value="plan" checked={to === 'plan'} disabled={busy}
              hint="The Claude subscription this computer is signed in with." onChange={() => { setTo('plan'); setDone(null) }}>Plan</Pick>
            <Pick name={`bill-to-${bot}`} value="api-key" checked={to === 'api-key'} disabled={busy}
              hint="An Anthropic API key: billed per token to its organization." onChange={() => { setTo('api-key'); setDone(null) }}>API key</Pick>
          </div>
        ) : <div className="text-xs text-faint">Bill to is for Claude Code agents on Claude.</div>}
      </Section>

      {st.applies && !locked && to === 'api-key' && (
        <div className="mt-3">
          <Field id={`billing-key-${bot}`} label="Anthropic API key" hint={<span className="tag ml-1">secret</span>}>
            <Input id={`billing-key-${bot}`} className="mono-sm" type="password" autoComplete="off" spellCheck={false}
              value={key} placeholder={st.hasKey ? '••••• saved; type to replace' : 'sk-ant-…'}
              onChange={e => { setKey(e.target.value); setDone(null) }} />
          </Field>
          <Field id={`billing-ws-${bot}`} label="Workspace ID" hint="optional, sent as the anthropic-workspace-id header">
            <Input id={`billing-ws-${bot}`} className="mono-sm" autoComplete="off" spellCheck={false}
              value={workspace} placeholder="wrkspc_…" onChange={e => { setWorkspace(e.target.value); setDone(null) }} />
          </Field>
          <div className="mt-2 text-xs text-warn" data-testid="billing-credit-warning">{CREDIT_WARNING}</div>
          {typed && !typed.startsWith('sk-ant-') && <div className="mt-2 text-xs text-warn">This does not start with sk-ant-: check it is an Anthropic API key.</div>}
          {blockedByHand && <div className="mt-2 text-xs text-warn">Remove the hand-written settings below first: a second --settings may replace one.</div>}
          {needsKey && <div className="mt-2 text-xs text-warn">Type an API key: it cannot bill a key without one.</div>}
        </div>
      )}

      {st.handSettings && !locked && (
        <div className="mt-3 border-t border-line pt-3 text-xs" data-testid="billing-hand-settings">
          <div>Its launch command has settings written in by hand, which may also pick what it bills:</div>
          <code className="mono-sm mt-1 block wrap-anywhere">{st.handSettings}</code>
          <Button className="mt-2" variant="outline" disabled={busy}
            onClick={() => { if (window.confirm('Remove this from the launch command? It may also carry other settings (hooks, permissions) the agent then loses.')) void send({ dropHandSettings: true }, 'Removed from the launch command. Applies at the next restart.') }}>Remove it from the launch command</Button>
        </div>
      )}

      {err && <div className="mt-2.5"><ErrorBox error={`Not saved: ${err}`} /></div>}
      {st.applies && !locked && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button disabled={busy || !changed || needsKey || blockedByHand} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
          {st.hasKey && to === 'plan' && (
            <Button variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`Remove ${bot}'s saved API key?`)) void send({ removeKey: true }, 'API key removed.') }}>Remove saved key</Button>
          )}
          <span className="text-xs text-faint">{done ?? 'Applies at the next restart.'}</span>
          {st.hasKey && to === 'plan' && <span className="basis-full text-xs text-faint">A saved API key stays saved, unused, until you remove it.</span>}
        </div>
      )}
    </Card>
  )
}
