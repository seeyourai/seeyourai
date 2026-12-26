// "Claude accounts" on a computer's page: each account signed in there in the order the owner set, on or off, what is left of its
// plan, and which one new jobs and clones use now. Only the owner changes it; it goes on to the next account by itself only with
// that switch on. This computer's accounts are added and signed in over /api/claude-accounts, and only here is it shown in full who
// each one is; a worker's are shown from its report, and changed, added and signed in over its connection (WorkerSignIn.tsx).

import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { type ClaudeAccountChange, type ClaudeAccountView, MAX_CLAUDE_ACCOUNTS } from '../../ai-setup/view.ts'
import { api, type WorkerInstance, type WorkerManageCommand } from '../api.ts'
import { accountsStop, accountState, moved } from '../claude-account-words.ts'
import { useAccess, usePoll } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { runWorkerCommand } from '../worker-command-wait.ts'
import { usageRows } from '../ai-setup-rows.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ClaudeSignIn, signingIn } from './ClaudeSignIn.tsx'
import { Section } from './Section.tsx'
import { UsageBars } from './UsageBars.tsx'
import { useWorkerSignIn, WorkerSignIn } from './WorkerSignIn.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'

type Change = (c: ClaudeAccountChange, done: string) => Promise<unknown>

/** The accounts in order. `change`: this visitor may change them (absent: only shown). `emails`: who each is, for the owner on this computer. */
export function Accounts({ accounts, next, emails = {}, busy = false, change, children, actions }: {
  accounts: readonly ClaudeAccountView[]
  /** undefined = an older worker, which has no order. */
  next: boolean | undefined
  emails?: Record<string, string>
  busy?: boolean
  change?: Change
  children?: (a: ClaudeAccountView) => ReactNode
  actions?: (a: ClaudeAccountView) => ReactNode
}) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  // The keyboard's focus stays where it was: no arrow or switch is disabled while a change is under way, and a row that moves gives it
  // back to the button that was pressed.
  const pressed = useRef<string | null>(null)
  const order = accounts.map(a => a.id).join()
  useEffect(() => { if (pressed.current) { document.getElementById(pressed.current)?.focus(); pressed.current = null } }, [order])
  const many = accounts.length > 1
  const stop = next === undefined ? null : accountsStop(accounts, next)
  const first = accounts.find(a => a.first)
  const move = (a: ClaudeAccountView, by: -1 | 1) => {
    const c = moved(accounts, a.id, by)
    if (!c || busy) return
    const button = `claude-account-${by < 0 ? 'up' : 'down'}-${a.id}`
    pressed.current = button
    void change!(c, `${a.name} is number ${accounts.indexOf(a) + 1 + by} now.`)
  }
  const mover = (a: ClaudeAccountView, by: -1 | 1) => {
    const off = busy || !moved(accounts, a.id, by)
    return (
      <Button id={`claude-account-${by < 0 ? 'up' : 'down'}-${a.id}`} variant="outline" size="icon" className="size-11 aria-disabled:opacity-50" aria-disabled={off || undefined}
        aria-label={`Move ${a.name} ${by < 0 ? 'up' : 'down'}`} onClick={() => move(a, by)}>{by < 0 ? <ChevronUpIcon /> : <ChevronDownIcon />}</Button>
    )
  }
  return (
    <>
      {stop && <div role="status" className="text-sm text-warn wrap-anywhere" data-testid="claude-accounts-stop">{stop}</div>}
      <ItemGroup className="gap-0 border-t border-border has-data-[size=sm]:gap-0">
        {accounts.map((a, n) => {
          const state = accountState(a)
          const extra = actions?.(a)
          return (
            <Fragment key={a.id}>
              {n > 0 && <ItemSeparator className="my-0" />}
              <Item role="listitem" size="sm" className="rounded-none px-0" data-testid={`claude-account-${a.id}`} data-primary={a.primary ? 'true' : undefined}>
                <ItemContent className="min-w-0">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <ItemTitle className="flex-wrap wrap-anywhere">{many && next !== undefined ? `${n + 1}. ` : ''}{a.name}{a.primary && many && <Badge>{next === undefined ? 'used first' : 'used now'}</Badge>}<Badge variant={state.tone}>{state.text}</Badge></ItemTitle>
                      {emails[a.id] && <div className="text-sm text-dim wrap-anywhere">{emails[a.id]}</div>}
                      {state.detail && <div className="text-xs text-dim">{state.detail}</div>}
                    </div>
                    {a.on !== undefined && (
                      <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm text-dim">
                        {a.on ? 'On' : 'Off'}
                        <Switch checked={a.on} disabled={!change} aria-label={`Use ${a.name}`} data-testid={`claude-account-on-${a.id}`}
                          onCheckedChange={on => void (!busy && change?.({ do: on ? 'on' : 'off', id: a.id }, on ? `${a.name} is on.` : `${a.name} is off. What already runs on it goes on.`))} />
                      </label>
                    )}
                  </div>
                  <UsageBars name={a.name} usage={usageRows(a.usage, 'Claude Code')} />
                  {renaming?.id === a.id && change ? (
                    <form className="mt-1.5 flex gap-2" onSubmit={e => { e.preventDefault(); void change({ do: 'name', id: a.id, name: renaming.name }, `${a.name} is called ${renaming.name.trim()} now.`).then(ok => { if (ok !== false) setRenaming(null) }) }}>
                      <Input autoFocus value={renaming.name} aria-label={`New name for ${a.name}`} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={24} className="min-h-11 min-w-0 flex-1" onChange={e => setRenaming({ id: a.id, name: e.target.value })} />
                      <Button type="submit" variant="outline" className="min-h-11" disabled={busy || !renaming.name.trim()}>Save</Button>
                      <Button type="button" variant="ghost" className="min-h-11" onClick={() => setRenaming(null)}>Cancel</Button>
                    </form>
                  ) : (change || extra) && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {change && many && <>{mover(a, -1)}{mover(a, 1)}</>}
                      {extra}
                      {change && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Rename ${a.name}`} onClick={() => setRenaming({ id: a.id, name: a.name })}>Rename</Button>}
                    </div>
                  )}
                  {children?.(a)}
                </ItemContent>
              </Item>
            </Fragment>
          )
        })}
      </ItemGroup>
      {many && next !== undefined && (
        <label className="flex min-h-11 items-center gap-3 border-t border-border pt-2">
          <span className="min-w-0 flex-1 text-sm">Use the next one when one is out
            <span className="block text-xs text-dim">{next ? 'New work goes to the first account that has something left, and back up when an earlier one has room again.' : 'Off: new work stays on the first account that is on, even when it is out.'}</span>
          </span>
          <Switch checked={next} disabled={!change} aria-label="Use the next one when one is out" data-testid="claude-accounts-next"
            onCheckedChange={on => void (!busy && change?.({ do: 'next', on }, on ? 'New work goes on to the next account when one is out.' : 'New work stays on the first account that is on.'))} />
        </label>
      )}
      {many && <div className="text-xs text-dim">This is for new jobs and clones. What already runs stays on its account, and always-on agents stay on {first?.name ?? 'the first account'}.</div>}
    </>
  )
}

function AddAccount({ name, setName, busy, add }: { name: string; setName: (n: string) => void; busy: boolean; add: () => void }) {
  return (
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); add() }}>
      <Input value={name} placeholder="A name, if you want one" aria-label="Name of the account to add" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={24}
        className="min-h-11 min-w-0 flex-1" disabled={busy} onChange={e => setName(e.target.value)} data-testid="claude-account-name" />
      <Button type="submit" variant="outline" className="min-h-11" disabled={busy}>Add an account</Button>
    </form>
  )
}

export function ClaudeAccounts() {
  const may = mayCall(useAccess(), 'GET', '/api/claude-accounts')
  return may ? <Local /> : null
}

function Local() {
  const [every, setEvery] = useState(30_000)
  const { data, error, reload } = usePoll(api.claudeAccounts, every)
  const [name, setName] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ClaudeAccountView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const quick = Object.values(data?.logins ?? {}).some(signingIn) ? 1500 : 30_000
  if (quick !== every) setEvery(quick)

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setFailed(null); setSaid(null)
    try { await fn(); if (done) setSaid(done); return true }
    catch (e) { setFailed(e instanceof Error ? e.message : String(e)); return false }
    finally { setBusy(false); reload() }
  }
  const add = async () => {
    let made: string | undefined
    if (await act(async () => { made = (await api.addClaudeAccount(name.trim() || undefined)).accounts.at(-1)?.id })) { setName(''); if (made) setOpen(made) }
  }
  if (!data) return error ? <Section title="Claude accounts" testid="claude-accounts"><ErrorBox error={error} /></Section> : null
  const { accounts, next, canChange, emails, logins = {}, inUse = {} } = data
  const using = (removing && inUse[removing.id]) || []
  return (
    <Section title="Claude accounts" note={`${accounts.length}`} testid="claude-accounts">
      <Accounts accounts={accounts} next={next} emails={emails} busy={busy} change={canChange ? (c, done) => act(() => api.changeClaudeAccounts(c), done) : undefined} actions={a => canChange && (
        <>
          {a.signedIn !== true && (a.first
            ? <Button asChild variant="outline" size="sm" className="min-h-11"><Link to="/setup">Sign in</Link></Button>
            : open !== a.id && !signingIn(logins[a.id]) && <Button variant="outline" size="sm" className="min-h-11" onClick={() => setOpen(a.id)}>Sign in</Button>)}
          {!a.first && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Remove ${a.name}`} onClick={() => setRemoving(a)}>Remove</Button>}
        </>
      )}>
        {a => canChange && !a.first && a.signedIn !== true && (open === a.id || signingIn(logins[a.id])) && (
          <div className="mt-3">
            <ClaudeSignIn view={logins[a.id] ?? { state: 'idle' }} set={() => {}} reload={reload}
              intro={`Opens Claude’s own sign-in page. Sign in there with the account you mean by "${a.name}", it shows a code, and you paste the code here.`}
              calls={{ start: () => api.claudeAccountLogin(a.id), cancel: () => api.claudeAccountLoginCancel(a.id), code: c => api.claudeAccountLoginCode(a.id, c) }} />
          </div>
        )}
      </Accounts>
      {canChange ? accounts.length < data.max && (
        <AddAccount name={name} setName={setName} busy={busy} add={() => void add()} />
      ) : <div className="tiny faint" data-testid="claude-accounts-why">Only the owner, signed in here with Require sign-in on, can change this.</div>}
      {said && <div role="status" className="tiny text-ok">{said}</div>}
      {failed && <ErrorBox error={failed} />}
      <Dialog open={removing !== null} onOpenChange={o => { if (!o) setRemoving(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing?.name}?</DialogTitle>
            <DialogDescription>{using.length ? 'It cannot be removed yet. This still uses it:' : 'It leaves this list only. Its files stay on this computer, with its sign-in and history, and nothing is signed out.'}</DialogDescription>
          </DialogHeader>
          {using.length > 0 && (
            <div className="small" data-testid="claude-account-in-use">
              <ul className="list-disc pl-5 break-words">{using.map(u => <li key={u}>{u}</li>)}</ul>
              <p className="muted mt-2">End it, or wait until it has ended. A clone’s conversation is kept with its account.</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button size="sm" disabled={using.length > 0} onClick={() => { const a = removing!; setRemoving(null); void act(() => api.removeClaudeAccount(a.id), `${a.name} is off the list. Its files stay on this computer.`) }}>Remove from the list</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  )
}

/** A worker's accounts, from its last report. */
export function WorkerClaudeAccounts({ worker, isOwner, onChanged }: { worker: WorkerInstance; isOwner: boolean; onChanged: () => void }) {
  const [waiting, setWaiting] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [name, setName] = useState('')
  const signIn = useWorkerSignIn(worker.name, onChanged)
  const at = signIn.now
  // Just signed in from here: said at once, not when the worker's next report comes.
  const accounts = worker.info?.claudeAccounts?.map(a => at?.view.state === 'done' && a.id === at.account.id ? { ...a, signedIn: true, plan: at.who?.plan ?? a.plan } : a)
  // The sign-in from here is a release newer than the accounts themselves.
  const old = !!worker.info && !worker.info.commands?.includes('claude-login')
  if (!accounts && !old) return null
  const next = worker.info?.claudeNext
  const send = async (ask: () => Promise<{ command: WorkerManageCommand; connected?: boolean }>, done: string): Promise<boolean> => {
    setNote(null); setWaiting('Switching…')
    try {
      const r = await runWorkerCommand(worker.name, ask, setWaiting)
      setNote(r.ok ? { ok: true, text: done } : r)
      return r.ok
    } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); return false } finally { setWaiting(null); onChanged() }
  }
  const older = next === undefined
  const may = isOwner && !old
  // One that was just added is not in the worker's report yet.
  const listed = !!at && !!accounts?.some(a => a.id === at.account.id)
  return (
    <Section title="Claude accounts" note={accounts ? `${accounts.length}` : undefined} testid="claude-accounts">
      {accounts && <Accounts accounts={accounts} next={next} busy={waiting !== null}
        change={isOwner && !older ? (c, done) => send(() => api.workerClaudeAccounts(worker.name, c), done) : undefined}
        actions={a => (
          <>
            {may && a.signedIn !== true && at?.account.id !== a.id && <Button variant="outline" size="sm" className="min-h-11" disabled={signIn.busy} aria-label={`Sign in ${a.name}`} onClick={() => signIn.open(a)}>Sign in</Button>}
            {isOwner && older && !a.primary && (
              <Button variant="outline" size="sm" className="min-h-11" disabled={waiting !== null || a.signedIn === false} onClick={() => void send(() => api.workerClaudeAccount(worker.name, a.id), `New jobs and clones on ${worker.name} use ${a.name} now.`)}>Use this one first</Button>
            )}
          </>
        )}>
        {a => at?.account.id === a.id && <WorkerSignIn worker={worker.name} signIn={signIn} />}
      </Accounts>}
      {at && !listed && <WorkerSignIn worker={worker.name} signIn={signIn} named />}
      {may && accounts && accounts.length < MAX_CLAUDE_ACCOUNTS && !(at && signingIn(at.view)) && (
        <AddAccount name={name} setName={setName} busy={signIn.busy} add={() => void signIn.add(name.trim()).then(ok => { if (ok) setName('') })} />
      )}
      {signIn.failed && <ErrorBox error={signIn.failed} />}
      {old && <div className="text-sm text-dim wrap-anywhere" data-testid="claude-accounts-old">Update {worker.name} to add or sign in an account from here: it runs v{worker.info!.version}, which cannot do that yet. Until then, do it at its terminal: <code>seeyourai worker claude add</code></div>}
      {!old && <div className="tiny faint">Sign-ins stay on {worker.name}. The email of each account is shown in full on its own dashboard only.</div>}
      {waiting && <div role="status" className="tiny muted">{waiting}</div>}
      {note && <div role="status" className={note.ok ? 'tiny text-ok' : 'tiny text-err'}>{note.text}</div>}
    </Section>
  )
}
