// Claude cloud accounts as computers: a card each on the Computers page, a page of its own (/machines/cloud.<account>) with its
// limit, its repos and the sessions to clear, and the form that adds an account or a repo. The data is part of GET /api/workers
// (workers/cloud/rows.ts); the changes are the owner's (workers/cloud/routes.ts). There is no CPU, memory, version or "offline"
// for one, so none is shown. The token goes from its field to the daemon and is kept nowhere on the page.

import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import { computerLabel, CLOUD_PREFIX } from '../../lib/core/local-worker.ts'
import { CLOUD_LABEL_MAX, CLOUD_LIMIT_MAX, CLOUD_SET_UP, CLOUD_UNREADABLE, CLOUD_UNREADABLE_HELP, clearWarnings, type CloudAccountRow, cloudCreditWords, cloudJobsWords, type CloudSessionToClear, repoName, ROUTINE_TEXT, ROUTINES_PAGE, toClearWords, unusableWords } from '../../workers/view.ts'
import { api, ApiError, relative } from '../api.ts'
import { type CloudDraft, cloudDraft, intoAddress, nameFromEmail } from '../cloud-draft.ts'
import { computerHref } from '../computer-page.ts'
import { navigate, usePoll } from '../hooks.ts'
import { jobHref } from '../job-detail.ts'
import { CopyLine } from './AddWorker.tsx'
import { ComputerTakesJobs } from './TakesJobsSwitch.tsx'
import { Empty, ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { RunsList } from './RunsList.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/** One change at a time, its refusal in words, and the list read again after it. */
function useChange(onChanged: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await change(); return true }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
    finally { setBusy(false); onChanged() }
  }
  return { busy, error, run }
}

/** The most jobs at once: the owner changes it, anyone else reads it. */
function LimitRow({ account, isOwner, onChanged }: { account: CloudAccountRow; isOwner: boolean; onChanged: () => void }) {
  const { busy, error, run } = useChange(onChanged)
  return (
    <div className="mt-2 text-sm text-dim">
      <label className="flex flex-wrap items-center gap-2">
        Jobs at once, up to
        <select className="min-h-11 rounded-md border border-line bg-transparent px-2" aria-label={`Most jobs at once on ${computerLabel(account.name)}`} data-testid="cloud-limit"
          disabled={busy || !isOwner} value={account.maxAtOnce} onChange={e => void run(() => api.setCloudAccount(account.name, { maxAtOnce: Number(e.target.value) }))}>
          {Array.from({ length: CLOUD_LIMIT_MAX }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        {!isOwner && <span className="text-xs text-faint">Only the owner can change this.</span>}
      </label>
      {error && <div role="status" className="mt-1 text-xs text-err">{error}</div>}
    </div>
  )
}

/** What is used of its plan; told to the owner only. */
const Credit = ({ account }: { account: CloudAccountRow }) => account.credit
  ? <div className={`mt-1 text-xs [overflow-wrap:anywhere] ${account.credit.spent ? 'text-warn' : 'text-dim'}`} data-testid="cloud-credit">{cloudCreditWords(account.credit, Date.now())}</div>
  : null

/** A small job on each repo that takes jobs, to see that the account works: the owner's press, never by itself. */
function TestJobs({ account }: { account: CloudAccountRow }) {
  const { busy, error, run } = useChange(() => {})
  // One test job a repo while this page is open: a second press must not start another.
  const [sent, setSent] = useState<Readonly<Record<string, string>>>({})
  const going = useRef(new Set<string>())
  const send = async (repo: string) => {
    if (going.current.has(repo)) return
    going.current.add(repo)
    if (!await run(async () => { const { job } = await api.testCloudRepo(account.name, repo); setSent(was => ({ ...was, [repo]: job.id })) })) going.current.delete(repo)
  }
  const repos = account.repos?.filter(r => r.on) ?? []
  if (!repos.length || account.off) return null
  return (
    <div className="mt-3 flex flex-col gap-1.5" data-testid="cloud-test">
      {repos.map(r => sent[r.repo]
        ? <div key={r.repo} role="status" className="text-sm">Test job sent to {repoName(r.repo)}. <Link to={jobHref(sent[r.repo]!)}>Watch it</Link></div>
        : (
          <Button key={r.repo} variant="outline" className="h-auto min-h-11 self-start whitespace-normal [overflow-wrap:anywhere]" disabled={busy} onClick={() => void send(r.repo)}>
            {repos.length > 1 ? `Send a test job to ${repoName(r.repo)}` : 'Send a test job'}
          </Button>
        ))}
      {repos.some(r => !sent[r.repo]) && <div className="text-xs text-faint">Adds one small file on a branch of its own, and uses a little of the plan.</div>}
      {error && <div role="alert" className="text-sm text-err">{error}</div>}
    </div>
  )
}

/** One account among the computers: the card opens its page; its limit is under the link. */
export function CloudCard({ account, isOwner, onChanged }: { account: CloudAccountRow; isOwner: boolean; onChanged: () => void }) {
  return (
    <Card data-testid={`cloud-card-${account.name}`}>
      <CardContent>
        <Link to={computerHref(account.name)} className="block no-underline hover:no-underline" data-testid="cloud-link">
          <b className="[overflow-wrap:anywhere]">{computerLabel(account.name)}</b>
          <div className="mt-1.5 text-sm" data-testid="cloud-jobs">{cloudJobsWords(account)}</div>
          <Credit account={account} />
          {account.repos
            ? account.repos.map(r => <div key={r.repo} className="mt-1 text-xs text-faint [overflow-wrap:anywhere]">{[repoName(r.repo), r.model, r.on ? null : 'switched off'].filter(Boolean).join(' · ')}</div>)
            : <div className="mt-1 text-xs text-faint">{account.repoCount} {account.repoCount === 1 ? 'repo' : 'repos'}</div>}
          {account.toClearCount > 0 && <Badge variant="warn" className="mt-2" data-testid="cloud-to-clear">{toClearWords(account.toClearCount)}</Badge>}
        </Link>
        <ComputerTakesJobs name={account.name} label={computerLabel(account.name)} off={account.off} words={false} isOwner={isOwner} onChanged={onChanged} />
        <LimitRow account={account} isOwner={isOwner} onChanged={onChanged} />
      </CardContent>
    </Card>
  )
}

/** What is wrong with the accounts file, and what to do; nothing when all of it is read. */
export function CloudNotes({ unreadable, unusable }: { unreadable?: boolean; unusable?: readonly string[] }) {
  if (unreadable) {
    return (
      <div role="alert" className="text-sm [overflow-wrap:anywhere]" data-testid="cloud-unreadable">
        <b className="text-err">{CLOUD_UNREADABLE}.</b>
        <div className="text-dim">{CLOUD_UNREADABLE_HELP}</div>
      </div>
    )
  }
  return unusable?.length ? <div className="text-sm text-warn [overflow-wrap:anywhere]" data-testid="cloud-unusable">{unusableWords(unusable)}</div> : null
}

/** The most sessions shown at once; the rest come up as these are cleared. */
const SHOWN = 20

/** The sessions whose job has ended, until the owner says each is archived. */
export function SessionsToClear({ account, onChanged }: { account: CloudAccountRow; onChanged: () => void }) {
  const { busy, error, run } = useChange(onChanged)
  const list = account.toClear ?? []
  if (!list.length) return null
  const row = (s: CloudSessionToClear) => (
    <Item key={s.session} role="listitem" size="sm" variant="outline" data-testid={`to-clear-${s.session}`}>
      <ItemContent className="min-w-0 basis-60">
        <ItemTitle className="min-w-0 [overflow-wrap:anywhere]"><Link to={jobHref(s.job)}>{s.title}</Link></ItemTitle>
        <ItemDescription className="line-clamp-none text-xs">
          Ended {relative(new Date(s.endedAt).toISOString())}
          {clearWarnings(s).map(w => <span key={w} className="text-warn"> · {w}</span>)}
        </ItemDescription>
        {s.notBack && <ItemDescription className="line-clamp-none text-xs [overflow-wrap:anywhere]">Branch: <a href={`${s.notBack.repo}/tree/${s.notBack.branch}`} target="_blank" rel="noopener noreferrer">{s.notBack.branch}</a></ItemDescription>}
      </ItemContent>
      <div className="flex gap-2">
        <Button asChild variant="outline" size="sm" className="min-h-11"><a href={s.url} target="_blank" rel="noopener noreferrer">Open session</a></Button>
        <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={`Done: ${s.title}`} onClick={() => void run(() => api.cloudSessionCleared(account.name, s.session))}>Done</Button>
      </div>
    </Item>
  )
  return (
    <Section title="Sessions to clear" note={`${list.length}`} testid="cloud-sessions">
      <div className="text-sm text-dim">These jobs have ended, and their work is safe here unless a line below says otherwise. Archive each session on claude.ai (it keeps showing as active there until you do), then tap Done.</div>
      <ItemGroup className="gap-2">{list.slice(0, SHOWN).map(row)}</ItemGroup>
      {list.length > SHOWN && <div className="text-xs text-faint">{list.length - SHOWN} more come up as you clear these.</div>}
      {error && <ErrorBox error={error} />}
    </Section>
  )
}

function Repos({ account, isOwner, onChanged }: { account: CloudAccountRow; isOwner: boolean; onChanged: () => void }) {
  const { busy, error, run } = useChange(onChanged)
  const [adding, setAdding] = useState(false)
  return (
    <Section title="Repos" note={`${account.repoCount}`} testid="cloud-repos" action={isOwner ? <Button variant="outline" size="sm" onClick={() => setAdding(true)}>Add a repo</Button> : undefined}>
      {account.repos ? (
        <>
          <ItemGroup className="gap-2">
            {account.repos.map(r => (
              <Item key={r.repo} role="listitem" size="sm" variant="outline" className="flex-nowrap" data-testid={`cloud-repo-${repoName(r.repo)}`}>
                <ItemContent className="min-w-0">
                  <ItemTitle className="[overflow-wrap:anywhere]">{repoName(r.repo)}</ItemTitle>
                  <ItemDescription className="line-clamp-none text-xs">{r.model ? `Model: ${r.model}` : 'Model: as chosen on claude.ai'}{r.on ? '' : ' · Off: no new jobs, those that run go on'}</ItemDescription>
                  {r.mainNotProtected && <ItemDescription className="line-clamp-none text-xs text-warn">Its default branch is not protected: a session could push to it. You accepted that.</ItemDescription>}
                </ItemContent>
                <Switch checked={r.on} disabled={busy || !isOwner} aria-label={`New jobs for ${repoName(r.repo)}`} onCheckedChange={on => void run(() => api.setCloudRepo(account.name, r.repo, on))} />
              </Item>
            ))}
            {account.unusableRepos?.map((r, i) => (
              <Item key={`unusable-${i}`} role="listitem" size="sm" variant="outline">
                <ItemContent className="min-w-0">
                  <ItemTitle className="[overflow-wrap:anywhere]">{r}</ItemTitle>
                  <ItemDescription className="line-clamp-none text-xs text-warn">Cannot be used: its entry in cloud-accounts.json is kept as written. Add the repo again to replace it.</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
          <div className="text-xs text-faint">A repo that is off gets no new jobs; the ones that run go on.</div>
        </>
      ) : <div className="text-sm text-dim">Only the owner sees which.</div>}
      {error && <ErrorBox error={error} />}
      {isOwner && <AddCloudDialog open={adding} onOpenChange={setAdding} account={account.name} names={[account.name]} accounts={[account]} onAdded={onChanged} />}
    </Section>
  )
}

/** Its email or label, and taking the account away. */
function AccountSettings({ account, onChanged }: { account: CloudAccountRow; onChanged: () => void }) {
  const { busy, error, run } = useChange(onChanged)
  const own = account.label === account.name.slice(CLOUD_PREFIX.length) ? '' : account.label
  const [label, setLabel] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const jobs = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`
  return (
    <Section title="This account" testid="cloud-settings">
      <form className="flex flex-col gap-1.5" onSubmit={e => { e.preventDefault(); void run(() => api.setCloudAccount(account.name, { label: label ?? own })).then(ok => { if (ok) setLabel(null) }) }}>
        <Label htmlFor="cloud-label-edit">Email of that Claude account</Label>
        <div className="flex gap-2">
          <Input id="cloud-label-edit" className="min-h-11 min-w-0 flex-1" value={label ?? own} placeholder="you@example.com" maxLength={CLOUD_LABEL_MAX} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={busy} onChange={e => setLabel(e.target.value)} />
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy || label === null || label.trim() === own}>Save</Button>
        </div>
      </form>
      <Button variant="outline" className="min-h-11 self-start text-err" disabled={busy} onClick={() => setRemoving(true)} data-testid="cloud-remove">Remove this account</Button>
      {error && <ErrorBox error={error} />}
      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="pr-8 [overflow-wrap:anywhere]">Remove {computerLabel(account.name)}?</DialogTitle>
            <DialogDescription>Its repos and their tokens are forgotten here, and no job goes there any more. Nothing changes on claude.ai.</DialogDescription>
          </DialogHeader>
          {account.running > 0 && (
            <p className="m-0 text-sm text-warn" data-testid="cloud-remove-running">
              {jobs(account.running)} {account.running === 1 ? 'runs' : 'run'} there now and {account.running === 1 ? 'ends' : 'end'} here as failed. What was pushed is not brought back: it stays on the job's branch on GitHub. {account.running === 1 ? 'The session goes on until you stop it' : 'The sessions go on until you stop them'} on claude.ai. To let {account.running === 1 ? 'it' : 'them'} finish, switch the repos off and remove the account later.
            </p>
          )}
          {account.waiting > 0 && <p className="m-0 text-sm">{jobs(account.waiting)} waiting for it {account.waiting === 1 ? 'ends' : 'end'} as failed too.</p>}
          {account.toClearCount > 0 && <p className="m-0 text-sm">{toClearWords(account.toClearCount)} {account.toClearCount === 1 ? 'is' : 'are'} still active on claude.ai, and this list goes with the account: archive them first.</p>}
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setRemoving(false)}>Cancel</Button>
            <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => void run(() => api.removeCloudAccount(account.name)).then(ok => { setRemoving(false); if (ok) navigate('/machines') })}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  )
}

/** One account on a page of its own. `now`: the jobs that run there, as every computer's page shows them. */
export function CloudAccountPage({ name, now }: { name: string; now: ReactNode }) {
  const workers = usePoll(api.workers, 15_000)
  const account = workers.data?.cloud?.find(c => c.name === name)
  const isOwner = workers.data?.isOwner === true
  return (
    <SectionStack>
      <h1 className="page m-0 [overflow-wrap:anywhere]" data-testid="computer-title">{computerLabel(name)}</h1>
      {workers.data?.cloudUnreadable ? <CloudNotes unreadable /> : !account ? (!workers.data && !workers.error ? <Loading what="Looking for this account" /> : workers.error && !workers.data ? <ErrorBox error={workers.error} /> : (
        <Empty>
          <span data-testid="computer-missing">No Claude cloud account called {name.slice(CLOUD_PREFIX.length)} is set up here. </span>
          <Link to="/machines">All computers</Link>
        </Empty>
      )) : (
        <>
          <Card data-testid="cloud-account">
            <CardContent>
              <div data-testid="cloud-jobs">{cloudJobsWords(account)}</div>
              <Credit account={account} />
              <ComputerTakesJobs name={account.name} label={computerLabel(account.name)} off={account.off} words={false} isOwner={isOwner} onChanged={workers.reload} />
              <LimitRow account={account} isOwner={isOwner} onChanged={workers.reload} />
              {isOwner && <TestJobs account={account} />}
              <div className="mt-2 text-xs text-faint">Only a job that names it goes there: <code className="[overflow-wrap:anywhere]">--on {account.name}</code>. Work there uses this account's plan.</div>
            </CardContent>
          </Card>
          <SessionsToClear account={account} onChanged={workers.reload} />
          {now}
          <Repos account={account} isOwner={isOwner} onChanged={workers.reload} />
          <RunsList filter={{ worker: name }} hide="computer" testid={`computer-runs-${name}`} />
          {isOwner && <AccountSettings account={account} onChanged={workers.reload} />}
        </>
      )}
    </SectionStack>
  )
}

/** A step's words, with claude.ai as a link. */
const linked = (step: string): ReactNode => step.split(ROUTINES_PAGE).flatMap((part, i) => i
  ? [<a key={i} href={`https://${ROUTINES_PAGE}`} target="_blank" rel="noopener noreferrer" className="underline [overflow-wrap:anywhere]">{ROUTINES_PAGE}</a>, part]
  : [part])

/** Values to tap instead of typing them. */
function Choices({ label, options, value, onPick }: { label: string; options: readonly { value: string; words: string }[]; value: string; onPick: (v: string) => void }) {
  if (!options.length) return null
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(o => <Button key={o.value} type="button" size="sm" variant={value === o.value ? 'default' : 'outline'} aria-pressed={value === o.value} className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]" onClick={() => onPick(o.value)}>{o.words}</Button>)}
    </div>
  )
}

const FIELD = { autoCapitalize: 'none', autoCorrect: 'off', autoComplete: 'off', spellCheck: false, className: 'min-h-11' } as const

/** Add an account with its first repo, or (`account`) a repo to one: what to do on claude.ai in numbered steps, then the fields. */
export function AddCloudDialog({ open, onOpenChange, names, account, accounts = [], onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; /** The accounts there are. */ names: readonly string[]; account?: string; /** With their repos and emails, for what can be tapped. */ accounts?: readonly CloudAccountRow[]; onAdded?: () => void }) {
  const fresh = (): CloudDraft => ({ name: account?.slice(CLOUD_PREFIX.length) ?? (names.length ? '' : 'main'), label: '', repo: '', address: '', model: '' })
  const [draft, setDraft] = useState<CloudDraft>(fresh)
  const [token, setToken] = useState('')
  const [accept, setAccept] = useState<'no' | 'asked' | 'yes'>('no')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [emails, setEmails] = useState<readonly string[]>([])
  const [trusted, setTrusted] = useState<readonly string[]>([])
  const [pasted, setPasted] = useState<'' | 'address' | 'both' | 'none'>('')
  // What this dashboard already knows, to tap instead of typing; without an answer the fields are typed.
  useEffect(() => {
    if (!open) return
    let gone = false
    if (!account) api.cloudSignIns().then(r => { if (!gone) setEmails(r.emails) }, () => {})
    api.trustedJobRepos().then(r => { if (!gone) setTrusted(r.repos) }, () => {})
    return () => { gone = true }
  }, [open, account])
  // A phone may load this page again after the trip to claude.ai: what was typed is there, but never the token.
  useEffect(() => {
    if (open) setDraft({ ...fresh(), ...cloudDraft.get(account) })
    setToken(''); setAccept('no'); setError(null); setPasted('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account])
  const set = (patch: Partial<CloudDraft>) => { const next = { ...draft, ...patch }; setDraft(next); cloudDraft.set(account, next, token); if (patch.repo !== undefined) { setAccept('no'); setError(null) } }
  const field = (key: keyof CloudDraft) => ({ ...FIELD, id: `cloud-${key}`, value: draft[key], onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }) })
  // Cancel, and closing the form any other way, forgets what was typed; leaving or loading the page again does not.
  const close = (next: boolean) => { if (!next) cloudDraft.clear(account); onOpenChange(next) }
  const tokenPasted = useRef(false)
  // The curl example pasted whole: only the address, and the token in its own field, are kept.
  const takeAddress = (text: string) => {
    const got = intoAddress(draft.address, text)
    const next = { ...draft, address: got.address }
    setDraft(next)
    // A token that came with an earlier address does not belong to this one.
    const old = !got.token && tokenPasted.current && got.address !== draft.address
    if (got.token || old) { setToken(got.token ?? ''); tokenPasted.current = !!got.token }
    cloudDraft.set(account, next, got.token ?? token)
    setPasted(got.took ?? (old ? 'address' : ''))
  }
  // Text of several words is read from the clipboard: the field itself would drop its line breaks.
  const pasteAddress = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text')
    if (!/\s/.test(text.trim())) return
    e.preventDefault()
    takeAddress(text)
  }
  const takenNames = names.map(n => n.slice(CLOUD_PREFIX.length))
  const made = account ? '' : nameFromEmail(draft.label.trim(), takenNames)
  const name = draft.name.trim().toLowerCase() || made
  const added = new Set(accounts.map(a => a.label.toLowerCase()))
  const emailChoices = emails.filter(e => !added.has(e)).map(e => ({ value: e, words: e }))
  const mine = new Set(accounts.find(a => a.name === account)?.repos?.map(r => r.repo))
  const repoChoices = [...new Set([...accounts.flatMap(a => a.repos?.map(r => r.repo) ?? []), ...trusted])]
    .filter(r => r.startsWith('https://github.com/') && !mine.has(r)).slice(0, 6).map(r => ({ value: r, words: repoName(r) }))
  const taken = !account && names.includes(`${CLOUD_PREFIX}${name}`)
  const ready = !!name && !taken && !!draft.repo.trim() && !!draft.address.trim() && !!token.trim() && accept !== 'asked'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true); setError(null)
    const text = (v: string, key: string) => (v.trim() ? { [key]: v.trim() } : {})
    try {
      await api.addCloudRepo(`${CLOUD_PREFIX}${name}`, { repo: draft.repo.trim(), address: draft.address.trim(), token: token.trim(), ...text(draft.label, 'label'), ...text(draft.model, 'model'), ...(accept === 'yes' ? { mainNotProtected: true } : {}) })
      cloudDraft.clear(account)
      onOpenChange(false)
      onAdded?.()
      if (!account) navigate(computerHref(`${CLOUD_PREFIX}${name}`))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (err instanceof ApiError && err.reason === 'branch-not-protected') setAccept('asked')
    } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" data-testid="add-cloud-dialog" onInteractOutside={e => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="pr-8 [overflow-wrap:anywhere]">{account ? `Add a repo to ${computerLabel(account)}` : 'Add a Claude cloud account'}</DialogTitle>
          <DialogDescription>Jobs for one private GitHub repo can then run in Claude cloud sessions. They use that account's plan, and with usage credits turned on they can spend money past it.</DialogDescription>
        </DialogHeader>
        <ol className="m-0 flex list-decimal flex-col gap-2 pl-5 text-sm leading-snug" data-testid="add-cloud-steps">
          {CLOUD_SET_UP.map(step => (
            <li key={step}>
              {linked(step)}
              {step.includes(ROUTINES_PAGE) && <div className="mt-1.5"><CopyLine text={`https://${ROUTINES_PAGE}`} label="address" /></div>}
              {step.includes(ROUTINE_TEXT) && <div className="mt-1.5"><CopyLine text={ROUTINE_TEXT} label="instructions" /></div>}
            </li>
          ))}
        </ol>
        <form className="flex min-w-0 flex-col gap-3" autoComplete="off" onSubmit={e => void submit(e)}>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cloud-repo">Repo</Label>
            <Choices label="Repos known here" options={repoChoices} value={draft.repo} onPick={repo => set({ repo })} />
            <Input {...field('repo')} inputMode="url" placeholder="https://github.com/example/shop" />
            <span className="text-xs text-faint">A GitHub repo: https://github.com/… and git@github.com:… both work.</span>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cloud-address">Fire URL, or paste the whole curl example</Label>
            <Input {...FIELD} id="cloud-address" value={draft.address} onChange={e => takeAddress(e.target.value)} onPaste={pasteAddress} placeholder="curl -X POST https://api.anthropic.com/…/fire" />
            {pasted && <span role="status" className="text-xs text-dim" data-testid="cloud-pasted">{pasted === 'both' ? 'Took the address and the token from it.' : pasted === 'address' ? 'Took the address from it. Now the token.' : 'No Fire URL found in that, so none of it was kept. It starts with https://api.anthropic.com/.'}</span>}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cloud-token">Token</Label>
            <Input {...FIELD} id="cloud-token" type="password" autoComplete="new-password" value={token} onChange={e => { tokenPasted.current = false; setToken(e.target.value); cloudDraft.set(account, draft, e.target.value) }} />
            <span className="text-xs text-faint">Kept on this computer only, and never shown again.</span>
          </div>
          {!account && (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="cloud-label">Email of that Claude account</Label>
                <Choices label="Accounts signed in on this computer" options={emailChoices} value={draft.label.trim().toLowerCase()} onPick={label => set({ label })} />
                <Input {...field('label')} inputMode="email" placeholder="you@example.com" maxLength={CLOUD_LABEL_MAX} />
                <span className="text-xs text-faint">It shows how much of the plan is used. Left empty: the credit is not known, and no message can go to a running job.</span>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="cloud-name">Short name</Label>
                <Input {...field('name')} placeholder={made} maxLength={30} />
                <span className={`text-xs ${taken ? 'text-err' : 'text-faint'}`}>{taken ? 'There is an account of this name: add the repo on its page, or choose another name.' : name ? `A job names it: --on cloud.${name}. Lowercase letters, digits and dashes.` : 'Type one: lowercase letters, digits and dashes.'}</span>
              </div>
            </>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="cloud-model">Model you chose there (optional)</Label>
            <Input {...field('model')} placeholder="opus" maxLength={80} />
          </div>
          {error && <div role="alert" className="text-sm text-err" data-testid="add-cloud-error">{error[0]?.toUpperCase()}{error.slice(1)}</div>}
          {accept !== 'no' && (
            <label className="flex min-h-11 items-center gap-3 text-sm" data-testid="add-cloud-accept">
              <Switch checked={accept === 'yes'} aria-label="Accept that a session could push to the default branch" onCheckedChange={on => { setAccept(on ? 'yes' : 'asked'); if (on) setError(null) }} />
              I accept that a session could push to this repo's default branch.
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" className="min-h-11" disabled={busy || !ready}>{busy ? 'Checking the repo…' : account ? 'Add the repo' : 'Add the account'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
