// Setting up a machine: what bots think with, a first bot, a first message. What is
// done is read off the machine (/api/setup); the address only holds what was chosen.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type BotScreen, type BotState, type BrainFolderInfo, type OllamaModel, type SetupLogin, type SetupNow, type SetupOllama, type SetupPull } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { useChatThread } from '../useChatThread.ts'
import { Command, Link } from '../components/bot-parts.tsx'
import { SIGN_IN_COMMAND } from '../../lib/claude/sign-in.ts'
import { botTabHref } from '../bot-tabs.ts'
import { ChannelsCheck } from '../components/ChannelsCheck.tsx'
import { Form, Progress, type Settled } from './NewBotView.tsx'
import { FieldError, Pick } from '../components/form-parts.tsx'
import { MIN_CONTEXT, modelLabel, Warn } from '../components/ProviderPanel.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress as Bar } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

type On = 'claude' | 'ollama'
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const at = (on?: string, model?: string, bot?: string) => {
  const q = new URLSearchParams({ ...(on ? { on } : {}), ...(model ? { model } : {}), ...(bot ? { bot } : {}) }).toString()
  return `/setup${q ? `?${q}` : ''}`
}
const go = (on?: string, model?: string, bot?: string) => navigate(at(on, model, bot))
const gb = (n: number) => (n / 1e9).toFixed(1)
/** `a` and `a:latest` are one model. */
const same = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '')
const roomy = (m: OllamaModel) => (m.numCtx ?? 0) >= MIN_CONTEXT && m.tools !== false && !m.cloud
/** Small enough to answer in plain text, and not to think first (docs/OLLAMA.md). */
const small = (m: OllamaModel | undefined) => (m?.size ?? 0) < 4e9
/** A big choice you tap: its name, and under it what it means. */
const CHOICE = 'h-auto w-full flex-col items-start gap-1 px-3.5 py-3.5 text-left whitespace-normal text-foreground bg-raised hover:border-line-strong disabled:opacity-50'

function Step({ n, title, state, summary, change, children }: { n: number; title: string; state: 'done' | 'now' | 'later'; summary?: ReactNode; change?: ReactNode; children?: ReactNode }) {
  return (
    <Card className={cn('mb-3 gap-0 px-4', state === 'later' && 'opacity-55')} data-testid={`step-${n}`} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className={cn('grid size-[26px] flex-none place-items-center rounded-full border border-line text-[13px] font-semibold text-dim',
          state === 'now' && 'border-transparent bg-linear-to-r from-accent-from to-accent-to text-primary-foreground', state === 'done' && 'border-ok/35 text-ok')}>{state === 'done' ? '✓' : n}</span>
        <div className="wrap flex-1">
          <b>{title}</b>
          {summary && <div className="small muted">{summary}</div>}
        </div>
        {change}
      </div>
      {state === 'now' && <div className="mt-3.5">{children}</div>}
    </Card>
  )
}

export function SetupView({ on: asked, model, bot }: { on?: string; model?: string; bot?: string }) {
  const [every, setEvery] = useState(1500)
  const { data, error, reload } = usePoll(() => api.setup(), every)
  // Between two looks, what a button just said.
  const [login, setLogin] = useState<SetupLogin | null>(null)
  const [pull, setPull] = useState<SetupPull | null>(null)
  useEffect(() => { setLogin(null); setPull(null) }, [data])
  const lv = login ?? data?.login
  const pv = pull ?? data?.pull
  const busy = !!lv && ['starting', 'waiting', 'checking'].includes(lv.state) || pv?.state === 'running'
  useEffect(() => { if (data) setEvery(busy ? 1500 : 8000) }, [busy, !data])

  // Something is going on here already: that is the way that was chosen.
  const going: On | undefined = lv && ['starting', 'waiting', 'checking'].includes(lv.state) ? 'claude' : pv?.state === 'running' ? 'ollama' : undefined
  const has = data?.bots.find(b => b.name === bot)
  // "Change": the question again, whatever is going on.
  const [anew, setAnew] = useState(false)
  const [changeBrain, setChangeBrain] = useState(false)
  useEffect(() => { if (asked) setAnew(false) }, [asked])
  const on: On | undefined = asked === 'claude' || asked === 'ollama' ? asked : has?.provider ?? (anew ? undefined : going)

  // Keep to it when it ends, too.
  useEffect(() => { if (going && !asked && !bot && !anew) go(going) }, [going, asked, bot, anew])

  const ollama = usePoll(() => (on === 'ollama' ? api.setupOllama() : Promise.resolve(null)), on === 'ollama' ? 4000 : 0, [on, pv?.state])
  const found = ollama.data?.models.find(m => model && same(m.name, model))
  const thinks = on === 'claude' ? data?.claude.loggedIn === true : on === 'ollama' ? !!found && roomy(found) : false

  if (!data) return <div className="max-w-[640px] mx-auto">{error ? <ErrorBox error={error} /> : <Loading what="Looking at this machine" />}</div>

  // A bot that is there has its model; nothing before it is asked again.
  const made = !!bot
  const others = data.bots.filter(b => b.name !== bot)
  const ready = !data.needs.length
  const brain = data.brain
  const brainDone = !brain || brain.source !== 'default' || data.bots.length > 0
  const askBrain = ready && ((!brainDone && !asked && !going) || changeBrain)
  const now = made ? 5 : !ready || askBrain ? 1 : !on ? 2 : !thinks ? 3 : 4
  const state = (n: number) => (n < now ? 'done' as const : n === now ? 'now' as const : 'later' as const)

  return (
    <div className="max-w-[640px] mx-auto" data-testid="setup">
      <div className="row between items-baseline">
        <h1 className="page">Set up {data.host}</h1>
        <Link className="linkish small" to="/">{made || data.bots.length ? 'Close' : 'Skip for now'}</Link>
      </div>
      {error && <div className="mb-3"><ErrorBox error={error} /></div>}

      {!made && data.needs.length > 0 && <Needs needs={data.needs} again={reload} />}

      {!made && others.length > 0 && now < 4 && (
        <Card className="mb-3 gap-0 px-4 text-xs" data-testid="have">
          {others.length === 1 ? 'An agent is' : `${others.length} agents are`} set up here: {others.slice(0, 6).map((b, i) => <span key={b.name}>{i > 0 && ', '}<Link to={at(undefined, undefined, b.name)}>{b.name}</Link></span>)}{others.length > 6 && ' …'}. Go on to make another.
        </Card>
      )}

      {brain && (
        <Step n={1} title="Where should your brain live?" state={state(1)}
          summary={now > 1 ? <>{brain.path}{brain.remote ? ` · ${brain.remote}` : ''}</> : undefined}
          change={now > 1 && !made && brain.source !== 'env' && <Button variant="outline" size="sm" onClick={() => setChangeBrain(true)}>Change</Button>}>
          <BrainStep brain={brain} onDone={() => { setChangeBrain(false); reload() }} onCancel={changeBrain ? () => setChangeBrain(false) : undefined} />
        </Step>
      )}

      <Step n={brain ? 2 : 1} title="How should your agents think?" state={state(2)}
        summary={now > 2 ? (on === 'ollama' ? 'A model on this machine, with Ollama' : on === 'claude' ? 'Claude' : undefined) : undefined}
        change={now > 2 && !made && <Button variant="outline" size="sm" onClick={() => { setAnew(true); go() }}>Change</Button>}>
        <div className="flex flex-col gap-2.5">
          <Button variant="outline" className={CHOICE} onClick={() => go('claude')} disabled={!ready}>
            <b className="flex flex-wrap items-center gap-1.5">Log in with Claude {data.claude.loggedIn === true && <Badge variant="ok">signed in</Badge>}{going === 'claude' && <Badge variant="outline">going on</Badge>}</b>
            <span className="small text-dim">Uses your Claude subscription or Console account. What agents are made for.</span>
          </Button>
          <Button variant="outline" className={CHOICE} onClick={() => go('ollama')} disabled={!ready}>
            <b className="flex flex-wrap items-center gap-1.5">Try it with Ollama <Badge variant="warn">experimental</Badge>{pv?.state === 'running' && <Badge variant="outline">downloading</Badge>}</b>
            <span className="small text-dim">A free model that runs on this machine. No account. Much less able, and slower.</span>
          </Button>
        </div>
      </Step>

      <Step n={brain ? 3 : 2} title={on === 'ollama' ? 'A model' : 'Log in with Claude'} state={state(3)}
        summary={now > 3 ? (on === 'ollama' ? (model ?? 'It has one.') : on === 'claude' && data.claude.loggedIn ? 'This machine is signed in.' : undefined) : undefined}
        change={now === 4 && on === 'ollama' && <Button variant="outline" size="sm" onClick={() => go('ollama')}>Change</Button>}>
        {on === 'claude' && <Claude now={data} view={lv!} set={setLogin} reload={reload} />}
        {on === 'ollama' && <Ollama o={ollama.data} error={ollama.error} pull={pv!} set={setPull} ask={ollama.reload} />}
      </Step>

      <Step n={brain ? 4 : 3} title="Your first agent" state={state(4)} summary={made ? bot : undefined}>
        {on === 'claude' && thinks && <ChannelsCheck />}
        {on && thinks && <FirstBot key={`${on} ${model}`} on={on} model={found} />}
      </Step>

      <Step n={brain ? 5 : 4} title="Say hello" state={state(5)} summary={now < 5 ? 'Once it runs, right here.' : undefined}>
        {bot && <Hello key={bot} bot={bot} now={data} login={lv!} set={setLogin} reload={reload} back={at(on, model)} />}
      </Step>

      {!made && <JoinAsWorker />}
    </div>
  )
}

/**
 * Or make this computer a worker of another: paste the join link from that one's Computers page
 * (Add worker). The server checks the link (https, the certificate pin) and joins; nothing here
 * is trusted beyond passing the text along.
 */
function JoinAsWorker() {
  const svc = usePoll(() => api.workerService(), 15_000)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const joined = svc.data?.joined
  const submit = async () => {
    if (busy || !link.trim()) return
    setBusy(true); setErr(null)
    try {
      await api.workerJoin(link.trim())
      setLink('')
      svc.reload()
    } catch (e) {
      setErr(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="mb-3 gap-0 px-4" data-testid="join-as-worker">
      <b>Or make this computer a worker</b>
      {joined ? (
        <div className="small mt-1.5">
          This computer is the worker <b>{joined.name}</b> of <span className="mono-sm break-all">{joined.url}</span>
          {svc.data?.paused ? ' (paused)' : svc.data?.stuck ? '.' : svc.data?.running ? ', taking jobs.' : '.'}
          {svc.data?.stuck && <div className="small text-warn" data-testid="worker-stuck">Not taking jobs: {svc.data.stuck}.</div>}
        </div>
      ) : (
        <form className="mt-1.5 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void submit() }}>
          {svc.data?.legacyPrimary && <div className="small text-warn">This computer joined its primary before join links and is no longer accepted: ask the owner to revoke it there and add it again.</div>}
          {svc.data?.isOwner === false && <div className="small text-warn" data-testid="join-needs-signin">Sign in on this dashboard first (PIN, password or passkey), or use the terminal command from the join page: seeyourai worker join '&lt;link&gt;'.</div>}
          <div className="small text-dim">On your main computer, open Computers and press Add worker. Paste the join link it gives you here.</div>
          <Label htmlFor="su-join-link" className="text-xs">Join link</Label>
          <Input id="su-join-link" value={link} onChange={e => setLink(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false}
            placeholder="seeyourai://join?…" />
          {err && <FieldError>{err}</FieldError>}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={busy || !link.trim() || svc.data?.isOwner === false}>{busy ? 'Joining…' : 'Join'}</Button>
          </div>
        </form>
      )}
    </Card>
  )
}

function BrainStep({ brain, onDone, onCancel }: { brain: BrainFolderInfo; onDone: () => void; onCancel?: () => void }) {
  const [mode, setMode] = useState<'default' | 'folder' | 'clone'>('default')
  const [customPath, setCustomPath] = useState(brain.path)
  const [repo, setRepo] = useState('')
  const [clonePath, setClonePath] = useState(brain.path)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try {
      const target = mode === 'default' ? brain.path : mode === 'folder' ? customPath.trim() : clonePath.trim() || brain.path
      await api.setBrainFolder(target, mode !== 'clone', mode === 'clone' ? repo.trim() : undefined)
      onDone()
    } catch (e) {
      setErr(message(e))
    } finally {
      setBusy(false)
    }
  }

  const canSubmit = !busy && (mode === 'default' || (mode === 'folder' && !!customPath.trim()) || (mode === 'clone' && !!repo.trim() && !!(clonePath.trim() || brain.path)))
  return (
    <form data-testid="brain-step" onSubmit={e => { e.preventDefault(); void submit() }}>
      <div role="radiogroup" aria-label="Brain folder">
        <Pick name="su-brain" checked={mode === 'default'} hint="Default folder — where your agents, boards and skills will live." onChange={() => { setMode('default'); setErr(null) }}>
          <code className="break-all">{brain.path}</code>
        </Pick>
        <Pick name="su-brain" checked={mode === 'folder'} hint="Pick an existing folder or a new path on this machine." onChange={() => { setMode('folder'); setErr(null) }}>
          A different folder
        </Pick>
        <Pick name="su-brain" checked={mode === 'clone'} hint="Clone an existing brain git repository into a folder." onChange={() => { setMode('clone'); setErr(null) }}>
          Clone an existing brain repository
        </Pick>
      </div>
      {mode === 'folder' && (
        <div className="mt-2.5">
          <Label htmlFor="su-brain-path" className="text-xs">Folder</Label>
          <Input id="su-brain-path" className="mt-1" value={customPath} onChange={e => setCustomPath(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="~/brain" />
        </div>
      )}
      {mode === 'clone' && (
        <div className="mt-2.5 flex flex-col gap-2.5">
          <div>
            <Label htmlFor="su-brain-repo" className="text-xs">Repository</Label>
            <Input id="su-brain-repo" className="mt-1" value={repo} onChange={e => setRepo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://… or git@host:path" />
          </div>
          <div>
            <Label htmlFor="su-brain-clone-path" className="text-xs">Into folder</Label>
            <Input id="su-brain-clone-path" className="mt-1" value={clonePath} onChange={e => setClonePath(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={brain.path} />
          </div>
        </div>
      )}
      {err && <div className="mt-3"><ErrorBox error={err} /></div>}
      <div className="row mt-4 flex-wrap">
        <Button type="submit" size="lg" disabled={!canSubmit} data-testid="brain-continue">
          {busy ? (mode === 'clone' ? 'Cloning…' : 'Saving…') : mode === 'clone' ? 'Clone and use this folder' : 'Use this folder'}
        </Button>
        {onCancel && <Button type="button" variant="outline" size="lg" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}

function Needs({ needs, again }: { needs: SetupNow['needs']; again: () => void }) {
  return (
    <Card className="mb-3 gap-0 px-4" data-testid="needs">
      <div className="row between"><b>First, on this machine</b><Button variant="outline" size="sm" onClick={again}>Check again</Button></div>
      {needs.map(c => (
        <div className="small mt-4" key={c.id}><b>{c.label}</b> <span className="muted">{c.detail}</span>{c.fix && <div>{c.fix.text}{c.fix.command && <Command>{c.fix.command}</Command>}</div>}</div>
      ))}
    </Card>
  )
}

/** Copies where the browser lets a page, on plain http too. */
function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState('')
  const copy = async () => {
    let ok = false
    try { await navigator.clipboard.writeText(text); ok = true } catch {
      const t = document.createElement('textarea')
      t.value = text
      t.style.position = 'fixed'
      t.style.opacity = '0'
      document.body.append(t)
      t.select()
      try { ok = document.execCommand('copy') } catch { /* said below */ }
      t.remove()
    }
    setSaid(ok ? 'Copied' : 'Not copied: press and hold the link')
    setTimeout(() => setSaid(''), 2500)
  }
  return <Button variant="outline" size="lg" onClick={copy}>{said || 'Copy the link'}</Button>
}

/** Nobody likes a clock that jumps: minutes, until the last one. */
const left = (endsAt: number) => {
  const s = Math.max(0, Math.round((endsAt - Date.now()) / 1000))
  return s > 60 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`
}

function Claude({ now, view, set, reload }: { now: SetupNow; view: SetupLogin; set: (l: SetupLogin) => void; reload: () => void }) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const act = async (fn: () => Promise<{ login: SetupLogin }>) => {
    if (sending) return
    setSending(true); setErr(null)
    try { set((await fn()).login) } catch (e) { setErr(message(e)) } finally { setSending(false); reload() }
  }
  const running = ['starting', 'waiting', 'checking'].includes(view.state)
  if (now.claude.loggedIn === true && !running) return <div className="small">This machine is signed in to Claude.</div>
  if (!now.claude.installed) return <div className="small muted">Claude Code is not installed yet; see above.</div>
  const ended = ['failed', 'cancelled', 'timeout'].includes(view.state)
  return (
    <div data-testid="login" data-state={view.state}>
      {now.claude.note && <Warn>{now.claude.note}</Warn>}
      {(view.state === 'idle' || view.state === 'done' || ended) && (
        <>
          {ended && view.detail && (view.state === 'cancelled' ? <p className="small muted mt-0">{view.detail}</p> : <div className="mb-3"><ErrorBox error={view.detail} /></div>)}
          {!ended && <p className="small muted mt-0">Opens Claude’s own sign-in page. You sign in there, it shows a code, and you paste the code here. Agents on this machine then use that sign-in.</p>}
          {now.claude.loggedIn === null && <Warn>Claude Code does not say whether it is signed in.</Warn>}
          <Button size="lg" disabled={sending} onClick={() => act(() => api.setupLogin('start'))}>{ended ? 'Try again' : 'Log in with Claude'}</Button>
        </>
      )}
      {view.state === 'starting' && <p className="small muted m-0">Asking Claude Code for a sign-in link…</p>}
      {view.state === 'waiting' && view.url && (
        <>
          <div className="small"><b>1.</b> Sign in on Claude’s page.</div>
          <div className="row flex-wrap mt-2 mb-1.5">
            <Button asChild size="lg"><a href={view.url} target="_blank" rel="noreferrer noopener">Open Claude’s sign-in page</a></Button>
            <Copy text={view.url} />
          </div>
          <div className="tiny faint wrap">It goes to {new URL(view.url).host}. Any device will do.</div>
          <form className="mt-4" onSubmit={e => { e.preventDefault(); const c = code; setCode(''); void act(() => api.setupCode(c)) }}>
            <Label htmlFor="su-code" className="text-xs"><b>2.</b> Paste the code it shows you.</Label>
            <div className="row mt-2">
              <Input id="su-code" value={code} onChange={e => setCode(e.target.value)} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="code" />
              <Button size="lg" disabled={!code.trim() || sending}>Continue</Button>
            </div>
          </form>
          {view.problem && <FieldError>{view.problem}</FieldError>}
        </>
      )}
      {view.state === 'checking' && <p className="small muted m-0">Claude Code is checking the code…</p>}
      {err && <FieldError>{err}</FieldError>}
      {running && (
        <div className="row between small mt-3.5">
          <span className="faint">{view.endsAt ? `Ends by itself in ${left(view.endsAt)}.` : ''}</span>
          <Button variant="outline" size="sm" onClick={() => act(() => api.setupLogin('cancel'))}>Cancel</Button>
        </div>
      )}
      {ended && <details className="small muted mt-4"><summary>Or in a terminal on this machine</summary><Command>{SIGN_IN_COMMAND}</Command></details>}
    </div>
  )
}

function Ollama({ o, error, pull, set, ask }: { o: SetupOllama | null; error: string | null; pull: SetupPull; set: (p: SetupPull) => void; ask: () => void }) {
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const use = (name: string) => act(async () => { const r = await api.setupModel(name); ask(); go('ollama', r.model) })
  // A download that ended while this page watched goes straight on.
  const was = useRef(pull.state)
  useEffect(() => {
    const before = was.current
    was.current = pull.state
    if (before === 'running' && pull.state === 'done' && pull.model) void use(pull.model)
  }, [pull.state])

  if (!o) return error ? <ErrorBox error={error} /> : <Loading what="Looking for Ollama" />
  if (!o.running) {
    return (
      <div data-testid="no-ollama">
        <p className="small muted mt-0">{o.reason ?? 'Ollama does not answer on this machine'}.</p>
        <ol className="small mt-0 mx-0 mb-3.5 pl-5">
          <li>Not installed? <a className="linkish" href={o.download} target="_blank" rel="noreferrer noopener">Get it from ollama.com/download</a>. Nothing here installs it.</li>
          <li>Installed? Start it: open the Ollama app, or in a terminal<Command>ollama serve</Command></li>
        </ol>
        <Button variant="outline" onClick={ask}>Check again</Button> <span className="tiny faint">This page keeps looking.</span>
      </div>
    )
  }

  const all = o.models
  const suggestedHere = all.some(m => same(m.name, o.suggested.name))
  const choice = pick || o.suggested.name
  const wanted = choice === '…' ? other.trim() : choice
  const here = all.find(m => same(m.name, wanted))
  const no = here?.cloud ? 'It runs on Ollama’s servers, not on this machine.' : here?.tools === false ? 'It cannot use tools, so it cannot be an agent.' : undefined
  const pct = pull.total ? Math.min(100, Math.round(((pull.done ?? 0) / pull.total) * 100)) : null
  if (pull.state === 'running') {
    return (
      <div data-testid="pull" data-state="running">
        <div className="row between small"><b className="wrap">{pull.model}</b><span className="muted">{pull.step}{pct !== null ? ` ${pct}%` : ''}</span></div>
        <Bar className="my-2" value={pct} aria-label="Download" />
        <div className="row between small">
          <span className="faint">{pull.total ? `${gb(pull.done ?? 0)} of ${gb(pull.total)} GB. ` : ''}It goes on if you leave this page.</span>
          <Button variant="outline" size="sm" onClick={() => act(async () => set((await api.setupPullEnd('cancel')).pull))}>Cancel</Button>
        </div>
        {err && <FieldError>{err}</FieldError>}
      </div>
    )
  }
  return (
    <div data-testid="models">
      <div className="small muted">Ollama{o.version ? ` ${o.version}` : ''} is running.</div>
      <Warn>Experimental. A small model like the 2B often fails at using tools: expect wrong answers and unfinished work. Good for a look, not for real jobs.</Warn>
      {o.memory.map(m => <Warn key={m}>{m}</Warn>)}
      {pull.state === 'failed' && <div className="mt-3"><ErrorBox error={`${pull.model}: ${pull.detail ?? 'not downloaded'}`} /></div>}
      {pull.state === 'cancelled' && <div className="small muted mt-3">{pull.model}: {pull.detail}</div>}
      <div className="mt-4 first:mt-0" role="radiogroup" aria-label="Model">
        {!suggestedHere && (
          <Pick name="su-model" hint={`${o.suggested.what}. The smallest that is worth a try.`} checked={choice === o.suggested.name} onChange={() => { setPick(o.suggested.name); setErr(null) }}>{o.suggested.name}</Pick>
        )}
        {all.map(m => (
          <Pick key={m.name} name="su-model" className="wrap" disabled={m.tools === false || m.cloud} checked={same(choice, m.name)} onChange={() => { setPick(m.name); setErr(null) }}
            hint={m.cloud ? 'Runs on Ollama’s servers, not on this machine, so it is not offered here.' : m.tools === false ? 'Cannot use tools, so it cannot be an agent.' : roomy(m) ? 'Already here, with room for Claude Code.' : 'Already here.'}>{modelLabel(m)}</Pick>
        ))}
        <Pick name="su-model" checked={choice === '…'} onChange={() => { setPick('…'); setErr(null) }}>Another one</Pick>
        {choice === '…' && <Input aria-label="Model name" value={other} onChange={e => setOther(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="name:tag, from ollama.com/search?c=tools" />}
      </div>
      {no && choice === '…' && <FieldError>{no} Choose another.</FieldError>}
      {here && !no && !roomy(here) && <div className="small muted mt-2">A copy of it with a larger context is made under another name. The model itself stays as it is; the copy shares its files.</div>}
      {err && <div className="mt-3"><ErrorBox error={err} /></div>}
      <div className="mt-4">
        {here
          ? <Button size="lg" disabled={busy || !!no} onClick={() => use(here.name)}>{busy ? 'Getting it ready…' : `Use ${here.name}`}</Button>
          : <Button size="lg" disabled={busy || !wanted} onClick={() => act(async () => set((await api.setupPull(wanted)).pull))}>{same(wanted, o.suggested.name) ? `Download it (${o.suggested.what.replace(' download', '')})` : 'Download it'}</Button>}
      </div>
    </div>
  )
}

function FirstBot({ on, model }: { on: On; model?: OllamaModel }) {
  const settled: Settled = on === 'claude'
    ? { provider: 'claude', model: '', context: '', remoteControl: true, noThinking: false }
    : { provider: 'ollama', model: model!.name, context: String(model!.numCtx), replies: small(model) ? 'text' : 'fallback', noThinking: small(model), remoteControl: false }
  return <Form settled={settled} madeAt={name => at(on, model?.name.replace(/:latest$/, ''), name)} />
}

function Hello({ bot, now, login, set, reload, back }: { bot: string; now: SetupNow; login: SetupLogin; set: (l: SetupLogin) => void; reload: () => void; back: string }) {
  return (
    <Progress name={bot} again={back} next={(s, look) => (
      s.state === 'ready' ? <Chat bot={bot} />
        : s.state === 'stuck' && s.stuck === 'login' ? <NeedsLogin s={s} now={now} login={login} set={set} reload={reload} look={look} />
          : s.state === 'stuck' ? <Question s={s} look={look} />
            : undefined
    )} />
  )
}

/** Started before anybody was signed in: sign in, then start it again. */
function NeedsLogin({ s, now, login, set, reload, look }: { s: BotState; now: SetupNow; login: SetupLogin; set: (l: SetupLogin) => void; reload: () => void; look: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const again = async () => {
    setBusy(true); setErr(null)
    try { await api.botAction(s.bot, 'stop'); await api.botAction(s.bot, 'start') } catch (e) { setErr(message(e)) } finally { setBusy(false); look() }
  }
  return (
    <div className="mt-4 first:mt-0">
      <Claude now={now} view={login} set={set} reload={reload} />
      {now.claude.loggedIn === true && <div className="mt-4"><Button size="lg" disabled={busy} onClick={again}>{busy ? 'Restarting…' : `Restart ${s.bot}`}</Button></div>}
      {err && <div className="mt-4"><ErrorBox error={err} /></div>}
    </div>
  )
}

/** The same words for a narrow page: without rules and the menu (the buttons), a broken line joined again. */
export function readable(text: string, rows: string[]): string {
  const out: string[] = []
  for (const l of text.split('\n')) {
    const t = l.trim()
    if (/^[─━═╌-]{3,}$/.test(t) || rows.includes(t.replace(/^❯\s*/, ''))) continue
    const indent = (x: string) => x.length - x.trimStart().length
    const prev = out[out.length - 1]
    if (t && prev?.trim() && prev.length > 45 && indent(prev) === indent(l) && !/^(\d+\.|❯|[-•*])\s|^https?:/.test(t)) out[out.length - 1] = `${prev} ${t}`
    else out.push(l)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '')
}

const ANSWER = 'h-auto justify-start py-2.5 text-left whitespace-normal text-foreground'

/** Claude Code asks something before it starts: its words, its answers, your tap. */
function Question({ s, look }: { s: BotState; look: () => void }) {
  const [screen, setScreen] = useState<BotScreen | null>(null)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const see = () => api.botScreen(s.bot).then(r => { setScreen(r.screen); setAsked(true) }, e => { setErr(message(e)); setAsked(true) })
  useEffect(() => {
    void see()
    const t = setInterval(see, 2000)
    return () => clearInterval(t)
  }, [s.bot])
  const answer = async (choice: string) => {
    if (!screen || busy) return
    setBusy(true); setErr(null)
    try { await api.answerScreen(s.bot, screen.id, choice) } catch (e) { setErr(message(e)) } finally { setBusy(false); void see(); look() }
  }
  const terminal = <Button asChild variant="outline" size="sm"><Link to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link></Button>
  if (!asked) return <div className="small muted mt-4 first:mt-0">Reading its screen…</div>
  if (!screen || (!screen.rows && !screen.enter)) {
    return (
      <div className="mt-4 first:mt-0">
        {s.fix && <div className="small muted wrap">{s.fix.text}{s.fix.command && <Command>{s.fix.command}</Command>}</div>}
        {err && <FieldError>{err}</FieldError>}
        <div className="mt-4">{terminal}</div>
      </div>
    )
  }
  return (
    <div className="mt-4 first:mt-0" data-testid="question" data-stuck={screen.stuck}>
      <div className="small muted">These are Claude Code’s own words, on {s.bot}’s screen. Your tap presses the keys there.</div>
      <div className="term-body ask">{readable(screen.text, screen.rows ?? [])}</div>
      <div className="flex flex-col gap-2">
        {screen.rows?.map(r => <Button key={r} variant="outline" size="lg" className={ANSWER} disabled={busy} onClick={() => answer(r)}>{r}</Button>)}
        {screen.enter && <Button variant="outline" size="lg" className={ANSWER} disabled={busy} onClick={() => answer('enter')}>Continue</Button>}
      </div>
      {err && <FieldError>{err}</FieldError>}
      <div className="mt-4">{terminal}</div>
    </div>
  )
}

function Chat({ bot }: { bot: string }) {
  const { lines, error, refresh } = useChatThread(bot, THREAD)
  const [text, setText] = useState('Hello! Who are you?')
  const [sentAt, setSentAt] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [, tick] = useState(0)
  const answered = lines.some(l => l.direction === 'out')
  const waiting = lines.length > 0 && lines[lines.length - 1]!.direction === 'in'
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(t)
  }, [waiting])
  const send = async () => {
    const t = text.trim()
    if (!t) return
    setErr(null)
    try { await api.chatSend(bot, THREAD, t); setText(''); setSentAt(Date.now()); refresh() } catch (e) { setErr(message(e)) }
  }
  const since = sentAt || (waiting ? Date.parse(lines[lines.length - 1]!.ts) : 0)
  const secs = since ? Math.max(0, Math.round((Date.now() - since) / 1000)) : 0
  return (
    <div className="mt-4 first:mt-0" data-testid="hello" data-answered={answered}>
      {lines.length > 0 && (
        <div className="chat-scroll min-h-0">
          {lines.slice(-30).map(l => <div key={l.id} className={`chat-row ${l.direction}`}><div className="chat-bubble small whitespace-pre-wrap">{l.text}</div></div>)}
          {waiting && <div className="tiny faint" aria-live="polite">{bot} is working on it{secs > 3 ? `, ${secs} s` : ''}.{secs > 45 ? ' A first answer can take minutes on a model that runs here.' : ''}</div>}
        </div>
      )}
      <form className="row mt-2.5" onSubmit={e => { e.preventDefault(); void send() }}>
        <Input aria-label={`Message to ${bot}`} value={text} onChange={e => setText(e.target.value)} placeholder={`Message ${bot}`} />
        <Button size="lg" disabled={!text.trim()}>Send</Button>
      </form>
      {(err || error) && <FieldError>{err ?? error}</FieldError>}
      {answered && (
        <div className="mt-4 border-t border-line pt-3.5" data-testid="done">
          <b>It answers. You are done.</b>
          <div className="row flex-wrap mt-2.5">
            <Button asChild><Link to={`/talk?bot=${encodeURIComponent(bot)}`}>Go on talking</Link></Button>
            <Button asChild variant="outline"><Link to={botTabHref(bot, 'settings')}>Its page</Link></Button>
            <Button asChild variant="outline"><Link to="/">All agents</Link></Button>
          </div>
        </div>
      )}
    </div>
  )
}
