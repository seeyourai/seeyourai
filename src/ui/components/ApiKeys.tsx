// The owner's Anthropic API keys (/api/api-keys, for the signed-in owner only). On the Usage page: the list in the order they are used
// up, about how much of each is used this month, and the form to add or change one. A key is pasted once and never comes back: the page
// knows its last 4 characters. On a computer's page: whether jobs that agents start may use one there.

import { Fragment, useEffect, useRef, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import type { ApiKeyChange, ApiKeysAnswer, ApiKeyView } from '../../api-keys/view.ts'
import { api } from '../api.ts'
import { amountOf, computerWords, formChange, formOf, type KeyForm, keysOn, keyState, planWords, today, usd, usedWords } from '../api-key-words.ts'
import { DEFAULT_MAX_BUDGET_USD } from '../../workers/view.ts'
import { moved } from '../claude-account-words.ts'
import { useAccess, usePoll } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { Bar } from './Bar.tsx'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Section } from './Section.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

const ONLY_OWNER = 'Only the owner, signed in here with Require sign-in on, can see and change the API keys.'

/** The list as it is read, and one change at a time. */
function useKeys() {
  const { data, error, reload } = usePoll(api.apiKeys, 30_000)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const act = async (c: ApiKeyChange): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    setFailed(null)
    try { await api.changeApiKeys(c); return true }
    catch (e) { setFailed(e instanceof Error ? e.message : String(e)); return false }
    finally { setBusy(false); reload() }
  }
  return { data, error, busy, failed, setFailed, act }
}

export function ApiKeys() {
  return mayCall(useAccess(), 'GET', '/api/api-keys') ? <List /> : null
}

function List() {
  const { data, error, busy, failed, setFailed, act } = useKeys()
  const [form, setForm] = useState<{ of: ApiKeyView | null } | null>(null)
  const [removing, setRemoving] = useState<ApiKeyView | null>(null)
  // A row that moves gives the focus back to the button that was pressed.
  const pressed = useRef<string | null>(null)
  const order = data?.keys.map(k => k.id).join()
  useEffect(() => { if (pressed.current) { document.getElementById(pressed.current)?.focus(); pressed.current = null } }, [order])
  if (!data) return error ? <Section title="API keys" testid="api-keys"><p className="m-0 text-sm text-dim">{ONLY_OWNER}</p></Section> : null
  const { keys, problem, computers } = data
  const old = computers.find(c => c.here && c.ownKey)
  const open = (of: ApiKeyView | null) => { setFailed(null); setForm({ of }) }
  const mover = (k: ApiKeyView, by: -1 | 1) => {
    const c = moved(keys, k.id, by)
    const id = `api-key-${by < 0 ? 'up' : 'down'}-${k.id}`
    return (
      <Button id={id} variant="outline" size="icon" className="size-11 aria-disabled:opacity-50" aria-disabled={busy || !c || undefined} aria-label={`Move ${k.name} ${by < 0 ? 'up' : 'down'}`}
        onClick={() => { if (c?.do === 'order' && !busy) { pressed.current = id; void act(c) } }}>{by < 0 ? <ChevronUpIcon /> : <ChevronDownIcon />}</Button>
    )
  }
  return (
    <Section title="API keys" note={keys.length ? `${keys.length}` : undefined} testid="api-keys"
      action={!problem && keys.length < data.max ? <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => open(null)}>Add a key</Button> : undefined}>
      <p className="m-0 text-sm text-dim">When the Claude accounts are out, jobs go on with the first key here that has something left. A key with “Use it up” goes before the accounts. A job that a key cannot finish is not lost: it starts again on a Claude account. Always-on agents and clones never use a key.</p>
      {problem && (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-warn" data-testid="api-keys-problem">
          {problem.text}
          {problem.what === 'count' && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void act({ do: 'recount' })}>Begin the count again at $0</Button>}
        </div>
      )}
      {keys.length > 0 && (
        <ItemGroup className="gap-0 border-t border-border has-data-[size=sm]:gap-0">
          {keys.map((k, n) => {
            const state = keyState(k, data)
            return (
              <Fragment key={k.id}>
                {n > 0 && <ItemSeparator className="my-0" />}
                <Item role="listitem" size="sm" className="rounded-none px-0" data-testid={`api-key-${k.id}`}>
                  <ItemContent className="min-w-0">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <ItemTitle className="flex-wrap wrap-anywhere">{keys.length > 1 ? `${n + 1}. ` : ''}{k.name}<Badge variant={state.tone}>{state.text}</Badge>{k.useUp && <Badge variant="outline">use it up</Badge>}</ItemTitle>
                        <div className="text-xs text-dim wrap-anywhere">Ends in {k.last4}{k.workspaceId ? ` · workspace ${k.workspaceId}` : ''}{k.computers.length ? ` · on ${computers.filter(c => k.computers.includes(c.name)).map(computerWords).join(', ')}` : ''}</div>
                      </div>
                      <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm text-dim">
                        {k.on ? 'On' : 'Off'}
                        <Switch checked={k.on} aria-label={`Use ${k.name}`} onCheckedChange={on => void act({ do: 'change', id: k.id, on })} />
                      </label>
                    </div>
                    <div className="mt-1 mb-1 text-sm tabular-nums">{usedWords(k)}</div>
                    {k.amountUsd > 0 && <Bar pct={(k.usedUsd / k.amountUsd) * 100} />}
                    <div className="mt-1 text-xs text-dim">{state.detail ?? planWords(k)}</div>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {keys.length > 1 && <>{mover(k, -1)}{mover(k, 1)}</>}
                      <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Change ${k.name}`} onClick={() => open(k)}>Change</Button>
                      <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Remove ${k.name}`} onClick={() => setRemoving(k)}>Remove</Button>
                      {k.refused && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void act({ do: 'good', id: k.id })}>{k.refused === 'credit' ? 'It has credit again' : 'The key is good'}</Button>}
                    </div>
                  </ItemContent>
                </Item>
              </Fragment>
            )
          })}
        </ItemGroup>
      )}
      {keys.length > 0 && <p className="m-0 text-xs text-dim">The amounts are estimates, added up from what each job reported. The Claude Console has the real bill. Days and months are in UTC.</p>}
      {old && !problem && <MoveOld busy={busy} move={(name, amountUsd) => act({ do: 'move-old', name, amountUsd })} />}
      {failed && !form && <ErrorBox error={failed} />}
      {form && <KeyDialog key={form.of?.id ?? 'new'} of={form.of} data={data} busy={busy} failed={failed} close={() => { setForm(null); setFailed(null) }} save={async c => { if (await act(c)) setForm(null) }} />}
      <Dialog open={removing !== null} onOpenChange={o => { if (!o) setRemoving(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing?.name}?</DialogTitle>
            <DialogDescription>The key is deleted here, with the count of what it used. A job that runs on it goes on to its end. In the Claude Console the key stays as it is.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button size="sm" className="min-h-11" onClick={() => { const k = removing!; setRemoving(null); void act({ do: 'remove', id: k.id }) }}>Remove the key</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  )
}

/** The key file of before there was a list. */
function MoveOld({ busy, move }: { busy: boolean; move: (name: string, amountUsd: number) => Promise<boolean> }) {
  const [amount, setAmount] = useState('')
  const usd = amount.trim() ? amountOf(amount) : null
  return (
    <form className="flex flex-col gap-2 border-t border-border pt-3" data-testid="api-key-old" onSubmit={e => { e.preventDefault(); if (usd !== null) void move('Jobs key', usd) }}>
      <p className="m-0 text-sm">This computer also has a jobs key from before this list. It is used last, only by a job you start on the Agent SDK yourself, and has no amount. Move it into the list to have it counted with the others.</p>
      <div className="flex items-end gap-2">
        <Label className="min-w-0 flex-1 flex-col items-start gap-1">Use about this much a month ($)
          <Input value={amount} inputMode="decimal" className="min-h-11" onChange={e => setAmount(e.target.value)} /></Label>
        <Button type="submit" variant="outline" className="min-h-11" disabled={busy || usd === null}>Move it</Button>
      </div>
    </form>
  )
}

function KeyDialog({ of, data, busy, failed, close, save }: { of: ApiKeyView | null; data: ApiKeysAnswer; busy: boolean; failed: string | null; close: () => void; save: (c: ApiKeyChange) => void }) {
  const [f, setF] = useState<KeyForm>(() => formOf(of))
  const [missing, setMissing] = useState<string | null>(null)
  const set = (more: Partial<KeyForm>) => { setMissing(null); setF({ ...f, ...more }) }
  const submit = () => { const r = formChange(f, of); if ('change' in r) save(r.change); else setMissing(r.missing) }
  const plain = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, autoComplete: 'off' } as const
  return (
    <Dialog open onOpenChange={o => { if (!o) close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{of ? `Change ${of.name}` : 'Add an API key'}</DialogTitle>
          <DialogDescription>{of ? `The key ends in ${of.last4}.` : 'From the Claude Console. It is kept on this computer, and never shown again.'}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); submit() }}>
          <Field id="api-key-name" label="Name"><Input id="api-key-name" value={f.name} maxLength={40} className="min-h-11" onChange={e => set({ name: e.target.value })} {...plain} /></Field>
          <Field id="api-key-key" label={of ? 'New key, if you have another one' : 'Key'}><Input id="api-key-key" type="password" value={f.key} placeholder="sk-ant-api…" className="min-h-11" onChange={e => set({ key: e.target.value })} {...plain} autoComplete="new-password" /></Field>
          <Field id="api-key-date" label="Its credit runs out on (optional)"><Input id="api-key-date" type="date" min={of ? undefined : today()} value={f.date} className="min-h-11" onChange={e => set({ date: e.target.value })} /></Field>
          {f.date && <Toggle label="On that day of every month" on={f.monthly} set={monthly => set({ monthly })} />}
          <Field id="api-key-amount" label={f.date && !f.monthly ? 'Use about this much until that date ($)' : 'Use about this much a month ($)'} help={`0 leaves the key alone. One job has a cap of its own too (${usd(DEFAULT_MAX_BUDGET_USD)}, unless you set another one): there it stops, and starts again from the beginning on a Claude account. A job you start on the Agent SDK yourself ends there. The last job may go over the amount, by up to its cap.`}>
            <Input id="api-key-amount" value={f.amount} inputMode="decimal" placeholder="0" className="min-h-11" onChange={e => set({ amount: e.target.value })} {...plain} /></Field>
          <Toggle label="Use it up" help="Each day a share of the amount goes before the Claude accounts, so that all of it is used in time. When the accounts are out, jobs may use more than that share. Off: used only when the accounts are out." on={f.useUp} set={useUp => set({ useUp })} />
          <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
            <legend className="p-0 text-sm font-medium">Computers that may use it</legend>
            <p className="m-0 text-xs text-dim">A computer that runs a job on the key could read it. Choose only ones you trust.</p>
            {data.computers.map(c => (
              <Toggle key={c.name} label={computerWords(c)} {...(c.old ? { help: 'Needs an update of seeyourai first.' } : {})} on={f.computers.includes(c.name)}
                set={on => set({ computers: on ? [...f.computers, c.name] : f.computers.filter(x => x !== c.name) })} />
            ))}
          </fieldset>
          <Field id="api-key-workspace" label="Workspace ID (optional)" help="Only for a key of a whole organization: it starts with wrkspc_ and is on the workspace’s page in the Console.">
            <Input id="api-key-workspace" value={f.workspaceId} placeholder="wrkspc_…" className="min-h-11" onChange={e => set({ workspaceId: e.target.value })} {...plain} /></Field>
          {(missing ?? failed) && <div role="alert" className="text-sm text-err wrap-anywhere">{missing ?? failed}</div>}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={close}>Cancel</Button>
            <Button type="submit" className="min-h-11" disabled={busy}>{of ? 'Save' : 'Add the key'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({ id, label, help, children }: { id: string; label: string; help?: string; children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1.5"><Label htmlFor={id}>{label}</Label>{children}{help && <p className="m-0 text-xs text-dim">{help}</p>}</div>
}

function Toggle({ label, help, on, set }: { label: string; help?: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <span className="min-w-0 flex-1 text-sm wrap-anywhere">{label}{help && <span className="block text-xs text-dim">{help}</span>}</span>
      <Switch checked={on} aria-label={label} onCheckedChange={set} />
    </label>
  )
}

/** On a computer's page: may the jobs that agents start use the owner's API keys there? `computer`: its worker name, or the reserved one of this computer. */
export function ComputerApiKeys({ computer }: { computer: string }) {
  return mayCall(useAccess(), 'GET', '/api/api-keys') ? <OnComputer computer={computer} /> : null
}

function OnComputer({ computer }: { computer: string }) {
  const { data, busy, failed, act } = useKeys()
  const at = data?.computers.find(c => c.name === computer)
  if (!data || !at) return null
  const names = keysOn(data, computer)
  return (
    <Section title="API keys" testid="computer-api-keys">
      <label className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1 text-sm">Jobs may use API keys
          <span className="block text-xs text-dim">For jobs that agents start: when the Claude accounts here are out, and before them on a key with “Use it up”. The amounts you set still hold. Jobs you start yourself may use a key without this.</span>
        </span>
        <Switch checked={at.agents} disabled={busy || !!data.problem} aria-label="Jobs may use API keys" onCheckedChange={on => void act({ do: 'agents', computer, on })} />
      </label>
      <p className="m-0 text-sm text-warn">While such a job runs, the key is on {computerWords(at)}, and that computer could read it.</p>
      <p className="m-0 text-xs text-dim wrap-anywhere">{at.old ? 'This worker cannot be sent a key yet: update seeyourai on it. ' : ''}{names.length ? `Keys for this computer: ${names.join(', ')}. ` : 'No key is for this computer yet. '}<Link to="/usage" className="underline">Change them on the Usage page</Link></p>
      {failed && <ErrorBox error={failed} />}
    </Section>
  )
}
