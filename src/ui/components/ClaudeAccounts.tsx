// "Claude accounts" on a computer's page: each account signed in there, what is left of its plan, and which one new jobs
// and clones use. The owner switches by hand; nothing here or behind it switches by itself. This computer's accounts are
// added and signed in here (/api/claude-accounts); a worker's are shown from its report and switched over its connection.

import { Fragment, type ReactNode, useState } from 'react'
import type { ClaudeAccountView } from '../../ai-setup/view.ts'
import { COMMAND_TIMEOUT_MS, commandErrorWords, commandWaitWords } from '../../workers/view.ts'
import { api, type WorkerInstance } from '../api.ts'
import { accountState } from '../claude-account-words.ts'
import { useAccess, usePoll } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { usageRows } from '../ai-setup-rows.ts'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { ClaudeSignIn, signingIn } from './ClaudeSignIn.tsx'
import { Section } from './Section.tsx'
import { UsageBars } from './UsageBars.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemGroup, ItemSeparator, ItemTitle } from '@/components/ui/item'

function Accounts({ accounts, children, actions }: {
  accounts: readonly ClaudeAccountView[]
  children?: (a: ClaudeAccountView) => ReactNode
  actions: (a: ClaudeAccountView) => ReactNode
}) {
  return (
    <ItemGroup className="gap-0 border-t border-border has-data-[size=sm]:gap-0">
      {accounts.map((a, n) => {
        const state = accountState(a)
        const buttons = actions(a)
        return (
          <Fragment key={a.id}>
            {n > 0 && <ItemSeparator className="my-0" />}
            <Item role="listitem" size="sm" className="rounded-none px-0" data-testid={`claude-account-${a.id}`} data-primary={a.primary ? 'true' : undefined}>
              <ItemContent className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <ItemTitle className="min-w-0 wrap-anywhere">{a.name}{a.primary && <Badge>used first</Badge>}</ItemTitle>
                  <Badge variant={state.tone}>{state.text}</Badge>
                </div>
                {state.detail && <div className="text-xs text-dim">{state.detail}</div>}
                <UsageBars name={a.name} usage={usageRows(a.usage, 'Claude Code')} />
                {buttons && <div className="mt-1.5 flex flex-wrap gap-2">{buttons}</div>}
                {children?.(a)}
              </ItemContent>
            </Item>
          </Fragment>
        )
      })}
    </ItemGroup>
  )
}

const WHAT = 'New jobs and clones on this computer use the account marked "used first". What already runs stays on the account it started with, and always-on agents stay on the first account. Only you switch; nothing switches by itself.'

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
    if (await act(async () => { made = (await api.addClaudeAccount(name)).accounts.at(-1)?.id })) { setName(''); if (made) setOpen(made) }
  }
  if (!data) return error ? <Section title="Claude accounts" testid="claude-accounts"><ErrorBox error={error} /></Section> : null
  const { accounts, canChange, logins = {}, inUse = {} } = data
  const using = (removing && inUse[removing.id]) || []
  return (
    <Section title="Claude accounts" note={`${accounts.length}`} testid="claude-accounts">
      <div className="small muted">{WHAT}</div>
      <Accounts accounts={accounts} actions={a => canChange && (
        <>
          {!a.primary && <Button variant="outline" size="sm" className="min-h-11" disabled={busy || a.signedIn === false} onClick={() => void act(() => api.useClaudeAccount(a.id), `New jobs and clones here use ${a.name} now.`)}>Use this one first</Button>}
          {a.signedIn !== true && (a.first
            ? <Button asChild variant="outline" size="sm" className="min-h-11"><Link to="/setup">Sign in</Link></Button>
            : open !== a.id && !signingIn(logins[a.id]) && <Button variant="outline" size="sm" className="min-h-11" onClick={() => setOpen(a.id)}>Sign in</Button>)}
          {!a.first && !a.primary && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Remove ${a.name}`} onClick={() => setRemoving(a)}>Remove</Button>}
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
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
          <Input value={name} placeholder="A short name, like second" aria-label="Name of the account to add" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={24}
            className="min-h-11 min-w-0 flex-1" disabled={busy} onChange={e => setName(e.target.value)} data-testid="claude-account-name" />
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy || !name.trim()}>Add an account</Button>
        </form>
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
  const [waiting, setWaiting] = useState<{ id: string; words: string } | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const accounts = worker.info?.claudeAccounts
  if (!accounts) return null
  const choose = async (a: ClaudeAccountView) => {
    const words = (status: string, connected?: boolean) => commandWaitWords('claude-account', status, connected, worker.name)
    setNote(null); setWaiting({ id: a.id, words: 'Switching…' })
    try {
      const start = await api.workerClaudeAccount(worker.name, a.id)
      let cmd = start.command
      setWaiting({ id: a.id, words: words(cmd.status, start.connected) })
      const giveUpAt = Date.now() + COMMAND_TIMEOUT_MS + 60_000
      while (cmd.status !== 'done' && cmd.status !== 'failed' && Date.now() < giveUpAt) {
        const r = await api.workerCommand(worker.name, cmd.id, 15)
        cmd = r.command
        setWaiting({ id: a.id, words: words(cmd.status, r.connected) })
      }
      setNote(cmd.status === 'done' ? { ok: true, text: `New jobs and clones on ${worker.name} use ${a.name} now.` }
        : { ok: false, text: cmd.status === 'failed' ? commandErrorWords(cmd.error, worker.name) : `${worker.name} did not finish in time` })
    } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }) } finally { setWaiting(null); onChanged() }
  }
  return (
    <Section title="Claude accounts" note={`${accounts.length}`} testid="claude-accounts">
      {accounts.length > 1 && <div className="small muted">{WHAT}</div>}
      <Accounts accounts={accounts} actions={a => isOwner && !a.primary && (
        <Button variant="outline" size="sm" className="min-h-11" disabled={waiting !== null || a.signedIn === false} onClick={() => void choose(a)}>{waiting?.id === a.id ? waiting.words : 'Use this one first'}</Button>
      )} />
      <div className="tiny faint">Accounts are added and signed in on {worker.name} itself: on this page of its own dashboard, or at its terminal with <code>seeyourai worker claude add NAME</code>.</div>
      {note && <div role="status" className={note.ok ? 'tiny text-ok' : 'tiny text-err'}>{note.text}</div>}
    </Section>
  )
}
