// New bot. The checks, the words and the work are the server's (new-agent/make.ts);
// this page asks it as you type and shows what it says.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FIRST_AGENT_NAME, FIRST_AGENT_PURPOSE } from '../../new-agent/view.ts'
import { usernameFromName } from '../../agents/view.ts'
import { AGENT_SDK_HINT, agentSdkOptionLabel, CLAUDE_CODE_OPTION_LABEL } from '../harness-choices.ts'
import { api, ApiError, type BotModelInfo, type BotState, type ModelList, type NewBotInfo, type NewBotPlan, type NewBotRequest, type NotSignedIn, type RunsOnId } from '../api.ts'
import { navigate } from '../hooks.ts'
import { ErrorBox } from '../components/basics.tsx'
import { BotStatus, Command, Link, useBotState } from '../components/bot-parts.tsx'
import { SIGN_IN_PAGE } from '../../ai-setup/view.ts'
import { MachinePanel } from '../components/MachinePanel.tsx'
import { callHref, talkHref } from '../../lib/core/links.ts'
import { handOffMessage } from '../chat-handoff.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { doubts, GIVES_UP, MIN_CONTEXT, modelLabel, NONE, REPLIES, Warn } from '../components/ProviderPanel.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Section } from '@/components/Section'
import { Field, FieldError, Pick, Toggle } from '../components/form-parts.tsx'
import { cn } from '@/lib/utils'
import { DEFAULT_HARNESS, aboutOf, jobNameOf } from '../../harness/view.ts'

export function NewBotView({ made }: { made?: string }) {
  // Create is at the foot of the form: how the start goes is at the top.
  useLayoutEffect(() => { if (made) window.scrollTo(0, 0) }, [made])
  return (
    <div className="max-w-[720px] mx-auto">
      <div className="small mb-3.5 text-right"><Link to="/setup">Step-by-step setup</Link></div>
      {made ? <Progress key={made} name={made} /> : <Form />}
      <MachinePanel />
    </div>
  )
}

const EMPTY: NewBotRequest = { name: '', purpose: '', where: 'new', dir: '', repo: '', provider: 'claude', model: '', context: '', replies: 'fallback', service: true, board: 'own' }

// What was typed survives a failed try; agreeing to it does not.
let draft = EMPTY

/** Said beside a choice that is not paid by Claude: the program's command, or how it is set. */
const runsOnHint = (id: RunsOnId): string => {
  const program = aboutOf(id)
  return !program ? 'a local model' : program.page.joins === 'by-hand' ? 'set by hand' : program.bin ?? ''
}

/** What was settled before the form (setup); the form then asks only for the rest. */
export interface Settled { provider: 'claude' | 'ollama'; model?: string; context?: string; replies?: string; noThinking?: boolean; remoteControl?: boolean }

export function Form({ settled, madeAt = name => `/new?made=${encodeURIComponent(name)}` }: { settled?: Settled; madeAt?: (name: string) => string }) {
  const [r, setR] = useState<NewBotRequest>({ ...draft, ...(settled ? { ...settled, where: 'new' as const, repo: '', gitSync: undefined } : {}), consent: false })
  /** Once the username is edited by hand it is no longer filled in from the name. */
  const [userEdited, setUserEdited] = useState(false)
  const [id] = useState(() => `agent_${crypto.randomUUID().replaceAll('-', '')}`) // the shape of agents/id.ts, which needs node:crypto
  const [info, setInfo] = useState<NewBotInfo | null>(null)
  /** The computer's Remote Control setting, which a new agent follows unless it is changed here. */
  const [rcDefault, setRcDefault] = useState(false)
  useEffect(() => { void api.installDefaults().then(s => setRcDefault(s.defaults.remoteControl === true)).catch(() => {}) }, [])
  const [plan, setPlan] = useState<NewBotPlan | null>(null)
  /** What `plan` is about: a field typed in since is not called wrong for what it was. */
  const [planned, setPlanned] = useState<NewBotRequest | null>(null)
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [err, setErr] = useState<{ text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<ModelList | null>(null)
  const [codexList, setCodexList] = useState<NonNullable<BotModelInfo['choices']> | null>(null)
  const sending = useRef(false)

  const set = (change: Partial<NewBotRequest>) => {
    setR(p => ({ ...p, ...change }))
    setTouched(p => new Set([...p, ...Object.keys(change)]))
    setErr(null)
  }

  useEffect(() => { draft = settled ? { ...EMPTY, name: r.name, purpose: r.purpose } : r }, [r])
  // The first agent on this computer starts as a personal assistant: filled in, and still editable.
  useEffect(() => {
    let live = true
    void api.botsHere().then(l => {
      if (!live || l.bots.some(b => !b.maintainer)) return
      setR(p => (p.name || p.purpose || (p.displayName ?? '')) ? p : { ...p, displayName: FIRST_AGENT_NAME, name: usernameFromName(FIRST_AGENT_NAME), purpose: FIRST_AGENT_PURPOSE })
    }).catch(() => {})
    return () => { live = false }
  }, [])
  useEffect(() => { api.newBot().then(setInfo, e => setErr({ text: e instanceof Error ? e.message : String(e) })) }, [])

  // Ask as it is typed; only the newest answer counts.
  const asked = useRef(0)
  useEffect(() => {
    const n = ++asked.current
    const t = setTimeout(() => {
      api.newBotPlan({ ...r, id }).then(p => { if (n === asked.current) { setPlan(p); setPlanned(r) } }, e => { if (n === asked.current) setErr({ text: e instanceof Error ? e.message : String(e) }) })
    }, 250)
    return () => clearTimeout(t)
  }, [r])

  const loadModels = async () => {
    setList(null)
    try {
      const l = await api.newBotModels()
      setList(l.reason ? { ok: false, reason: l.reason } : { ok: true, url: '', models: l.models })
    } catch (e) { setList({ ok: false, reason: e instanceof Error ? e.message : String(e) }) }
  }
  useEffect(() => { if (r.provider === 'ollama' && !settled) void loadModels() }, [r.provider])

  const pickModel = (name: string) => {
    const m = list?.ok ? list.models.find(x => x.name === name) : undefined
    set({ model: name, ...(m ? { context: m.numCtx ? String(m.numCtx) : '' } : {}) })
  }

  const shown = (f: string) => (touched.has(f) && planned?.[f as keyof NewBotRequest] === r[f as keyof NewBotRequest] ? plan?.errors[f] : undefined)
  const runsOn: RunsOnId = r.provider === 'ollama' ? 'ollama' : (r.harness && aboutOf(r.harness)?.page.newAgent ? r.harness : DEFAULT_HARNESS.kind as RunsOnId)
  const ollama = runsOn === 'ollama'
  // Signed in with Claude: Remote Control and the sign-in step are for it.
  const onClaudePlan = aboutOf(runsOn)?.account === 'claude-plan'
  // Made with a model (and effort) chosen here: the program lists its own.
  const codex = aboutOf(runsOn)?.page.newAgent === 'with-model' && !ollama
  useEffect(() => {
    if (!codex || settled) return
    let live = true
    api.newBotProgramModels(runsOn).then(
      ({ choices }) => { if (live) setCodexList(choices) },
      e => { if (live) setCodexList({ models: [], at: null, error: e instanceof Error ? e.message : String(e) }) },
    )
    return () => { live = false }
  }, [codex, settled]) // eslint-disable-line react-hooks/exhaustive-deps
  const codexEfforts = codexList?.models.find(m => m.id === r.model)?.efforts ?? []
  const availableHarnesses = (info?.harnesses ?? [{ id: DEFAULT_HARNESS.kind as RunsOnId, label: DEFAULT_HARNESS.label, available: true, lacks: [] }]).filter(h => h.id === DEFAULT_HARNESS.kind || h.available)
  const consentKey = runsOn === 'ollama' ? runsOn : jobNameOf(runsOn)
  const models = list?.ok ? list.models : []
  const wrong = plan ? Object.entries(plan.errors) : []
  const canSend = !busy && !!plan && wrong.length === 0 && !!r.consent

  const create = async () => {
    if (sending.current) return
    sending.current = true
    setBusy(true); setErr(null)
    const name = r.name.trim()
    try {
      await api.createBot({ ...r, id })
      navigate(madeAt(name))
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      // No answer is not a no: if the host is making it, watch that.
      const there = status ? null : await api.botState(name).catch(() => null)
      if (there?.job?.what === 'create') navigate(madeAt(name))
      else setErr({ text: status ? (e as Error).message : `No answer from the dashboard (${e instanceof Error ? e.message : e}). Look at your agents on the Agents page before trying again.` })
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const replies = (
    <>
      <Section title="How it answers" className="mt-4">
        <div role="radiogroup" aria-label="How it answers">
          {REPLIES.map(([v, title, what]) => <Pick key={v} name="nb-replies" hint={what} checked={r.replies === v} onChange={() => set({ replies: v })}>{title}</Pick>)}
        </div>
      </Section>
      <Toggle hint="A small model can think for minutes about one line, or never finish." checked={!!r.noThinking} onCheckedChange={on => set({ noThinking: on })}>Thinking off</Toggle>
    </>
  )
  const posted = r.replies !== 'tool' && <Warn>What it wrote last, also about files or tool output, then reaches everyone who can open the chat.</Warn>
  const givesUp = (
    <>
      {!settled && posted}
      <div className="small muted mt-3">An Ollama agent gives up</div>
      <ul className="small muted mt-1 mb-0 mx-0 pl-[18px]">{GIVES_UP.map(g => <li key={g}>{g}</li>)}</ul>
    </>
  )

  return (
    <>
      {!settled && <h1 className="page">New agent{info && <span className="botname-host text-lg"> on {info.host}</span>}</h1>}
      <Card className={cn('gap-0 px-4', settled && 'bg-transparent p-0 ring-0')} data-testid="new-bot">
        <Field id="nb-display" label="Name" hint="what people see; you can change it later in Settings" error={shown('displayName')}>
          <Input id="nb-display" value={r.displayName ?? ''} maxLength={60} placeholder="Helper's Agent"
            onChange={e => set({ displayName: e.target.value, ...(userEdited ? {} : { name: usernameFromName(e.target.value) }) })} />
        </Field>
        <Field id="nb-name" label="Username" hint="its handle for @ and mail; filled in from the name" error={shown('name')}>
          <Input id="nb-name" value={r.name} maxLength={64} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="helpers-agent" onChange={e => { setUserEdited(true); set({ name: e.target.value }) }} />
        </Field>

        <Field id="nb-purpose" label="What it is for" hint="its AGENTS.md" error={plan?.instructionsFile ? undefined : shown('purpose')}>
          {plan?.instructionsFile
            ? <div className="small muted">That folder has a {plan.instructionsFile}. It is kept as it is.</div>
            : <Textarea id="nb-purpose" rows={5} value={r.purpose} placeholder="Plans my trips, finds good places nearby, helps me write, and keeps my to-dos." onChange={e => set({ purpose: e.target.value })} />}
        </Field>

        {!settled && <>
        <div className="small muted mt-3" data-testid="where-path">Its folder will be inside your brain folder: {info?.agentsFolder ?? '~/brain/agents'}/agent_… · <Link to="/agent-settings#brain-folder">Change in Brain folder</Link></div>

        <Section title="Runs on" className="mt-4">
          <div role="radiogroup" aria-label="Runs on">
            {availableHarnesses.map(h => (
              <Pick key={h.id} name="nb-on" hint={aboutOf(h.id)?.account === 'api-key' ? AGENT_SDK_HINT : undefined} checked={runsOn === h.id} onChange={() => set({
                provider: h.id === 'ollama' ? 'ollama' : 'claude',
                // Only a program of its own is named: the default one is no BOT_HARNESS, and the SDK and Pi are not made here.
                harness: h.id !== 'ollama' && h.id !== DEFAULT_HARNESS.kind && aboutOf(h.id)?.page.newAgent ? h.id as NewBotRequest['harness'] : undefined,
                consent: false,
                ...(h.id !== runsOn && (aboutOf(h.id)?.page.newAgent === 'with-model' || codex) ? { model: '', effort: '' } : {}),
              })}>
                {aboutOf(h.id)?.account === 'claude-plan' ? CLAUDE_CODE_OPTION_LABEL : aboutOf(h.id)?.account === 'api-key' ? agentSdkOptionLabel() : h.label}
                {(h.id === 'ollama' || aboutOf(h.id)?.account === 'own') && <>{' '}<span className="text-xs text-faint">{runsOnHint(h.id)}</span></>}
              </Pick>
            ))}
          </div>
          {codex && (
            <div className="grid gap-3 mt-3">
              <Field id="nb-codex-model" label="Model" error={shown('model')}>
                <Select value={r.model || NONE} onValueChange={v => set({ model: v === NONE ? '' : v, effort: '' })}>
                  <SelectTrigger id="nb-codex-model" className="w-full min-w-0 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>System default</SelectItem>
                    {r.model && !codexList?.models.some(m => m.id === r.model) && <SelectItem value={r.model}>{r.model}</SelectItem>}
                    {codexList?.models.map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              {!codexList && <div className="tiny faint">Asking Codex which models it has…</div>}
              {codexList?.error && <Warn>{codexList.error}</Warn>}
              {codexEfforts.length > 0 && (
                <Field id="nb-codex-effort" label="Reasoning effort" error={shown('effort')}>
                  <Select value={r.effort || NONE} onValueChange={v => set({ effort: v === NONE ? '' : v })}>
                    <SelectTrigger id="nb-codex-effort" className="w-full min-w-0 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>System default</SelectItem>
                      {codexEfforts.map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>
          )}
        </Section>

        <Section title="Its board" className="mt-4">
          <div role="radiogroup" aria-label="Its board">
            <Pick name="nb-board" hint="The one board every agent that has none of its own works in" checked={r.board === 'shared'} onChange={() => set({ board: 'shared' })}>Shared</Pick>
            <Pick name="nb-board" hint="A new board named after it, with its own card prefix" checked={r.board !== 'shared'} onChange={() => set({ board: 'own' })}>Its own new board (default)</Pick>
          </div>
        </Section>

        </>}

        {ollama && !settled && (
          <Card size="sm" className="mt-4 gap-0 bg-raised px-3.5">
            <Field id="nb-model" label="Model" error={shown('model')}>
              <div className="row gap-2">
                {models.length > 0 ? (
                  <Select value={r.model || NONE} onValueChange={v => pickModel(v === NONE ? '' : v)}>
                    <SelectTrigger id="nb-model" className="w-full min-w-0 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE} className="max-desk:min-h-11 pointer-coarse:min-h-11">Pick a model…</SelectItem>
                      {models.map(m => <SelectItem key={m.name} value={m.name} className="max-desk:min-h-11 pointer-coarse:min-h-11">{modelLabel(m)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : <Input id="nb-model" value={r.model} placeholder="model name" onChange={e => set({ model: e.target.value })} />}
                <Button variant="outline" onClick={loadModels} disabled={!list} aria-label="Ask Ollama again" title="Ask Ollama again">↻</Button>
              </div>
            </Field>
            {!list && <div className="tiny faint mt-1.5">Asking Ollama…</div>}
            {list?.ok && !models.length && <Warn>Ollama runs here, but has no models. Get one that can use tools (ollama.com/search?c=tools): ollama pull &lt;model&gt;</Warn>}
            {list && !list.ok && <Warn>{list.reason}. Start it and press ↻.</Warn>}
            <Field id="nb-context" label="Context" hint="tokens, the model’s num_ctx" error={shown('context')}>
              <Input id="nb-context" className="w-[140px]" inputMode="numeric" value={r.context} placeholder={String(MIN_CONTEXT)} onChange={e => set({ context: e.target.value })} />
            </Field>
            {r.model && doubts(r.model, r.context ?? '', list).map(d => <Warn key={d}>{d}</Warn>)}
            {replies}
            {givesUp}
          </Card>
        )}

        {ollama && settled && r.replies !== 'tool' && <Warn>It answers in plain text: what it wrote last, also about files or tool output, reaches everyone who can open the chat.</Warn>}
        {(
          <details className="mt-4">
            <summary className="small muted">Advanced</summary>
            {ollama && settled && <>{replies}{givesUp}</>}
            {onClaudePlan && (
              <Toggle className="mt-2" hint="Also reach it from the Claude app. Needs a Claude subscription login." checked={r.remoteControl ?? rcDefault} onCheckedChange={on => set({ remoteControl: on })}>Remote Control</Toggle>
            )}
            <Toggle className="mt-2" hint="Installs a service that also starts it again when it ends." checked={r.service} onCheckedChange={on => set({ service: on })}>Start at login</Toggle>
          </details>
        )}

        <Card size="sm" className="mt-4 gap-0 bg-raised px-3.5" data-testid="will">
          <div className="small"><b>What this does</b></div>
          {r.name.trim() && plan && !plan.errors.name
            ? <ol className="small muted wrap mt-1.5 mb-0 mx-0 pl-5">{plan.will.map(w => <li key={w}>{w}</li>)}</ol>
            : <div className="small faint mt-1">Give it a name to see.</div>}
          {plan?.warnings.map(w => <Warn key={w}>{w}</Warn>)}
          {plan?.notSignedIn && onClaudePlan && <SignIn why={plan.notSignedIn} lead="Claude is not signed in on this machine, so it is made but not started yet." />}
        </Card>

        <div className="mt-4 rounded-sm border border-warn/40 bg-warn/5 px-3.5" data-testid="consent">
          <Toggle checked={!!r.consent} onCheckedChange={on => set({ consent: on })}>{info ? (info.consent[consentKey] ?? info.consent.claude) : '…'} <b>I understand.</b></Toggle>
        </div>

        {err && <div className="mt-3.5"><ErrorBox error={`Not made: ${err.text}`} /></div>}
        <div className="row mt-4 flex-wrap">
          <Button size="lg" data-testid="create" disabled={!canSend} onClick={create}>{busy ? 'Making it…' : plan?.notSignedIn && onClaudePlan ? 'Create (start after you sign in)' : 'Create and start'}</Button>
          {!busy && !canSend && plan && <span className="small faint">{wrong.length ? missing(wrong) : 'Turn on the switch above first.'}</span>}
        </div>
      </Card>
    </>
  )
}

/** Not signed in to Claude: why we think so, and the one way to sign in (ai-setup/sign-in.ts). */
function SignIn({ why, lead, children }: { why: NotSignedIn; lead: string; children?: ReactNode }) {
  return (
    <div className="small mt-2.5 py-2.5 px-3 rounded-[8px] border border-[rgba(245,165,36,.35)] bg-[rgba(245,165,36,.05)] wrap-anywhere" data-testid="not-signed-in">
      <div><b>{lead}</b> <span className="muted">{why.detail}</span></div>
      <div className="mt-1.5">{why.fix.text}<Command>{why.fix.command}</Command></div>
      <div className="row mt-2 flex-wrap">
        <Button asChild size="sm"><Link to={SIGN_IN_PAGE}>Sign in on the setup page</Link></Button>
        {children}
      </div>
    </div>
  )
}

/** Start it, once signed in. */
function StartIt({ name, then }: { name: string; then: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const start = async () => {
    setBusy(true)
    setErr(null)
    try { await api.botAction(name, 'start') } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false); then() }
  }
  return <><Button variant="outline" size="sm" disabled={busy} onClick={() => void start()}>{busy ? 'Starting…' : 'I signed in: start it'}</Button>{err && <FieldError>{err}</FieldError>}</>
}

const CALLED: Record<string, string> = { name: 'username', displayName: 'name', purpose: 'what it is for', dir: 'folder', repo: 'repository', model: 'model', effort: 'reasoning effort', context: 'context', replies: 'how it answers' }
const missing = (wrong: [string, string][]) => `Still to settle: ${wrong.map(([f]) => CALLED[f] ?? f).join(', ')}.`

export function StoppedAfterCreate({ name }: { name: string }) {
  return <>It stays, stopped. Start or remove it on <Link to={botTabHref(name, 'settings')} className="linkish underline underline-offset-2">its page</Link>.</>
}

/** Made (or being made): what it is really doing, until it can be reached. In setup, `next` is what to do about it. */
export function Progress({ name, next, again = '/new' }: { name: string; next?: (s: BotState, reload: () => void) => ReactNode; again?: string }) {
  const { state: s, gone, error, reload } = useBotState(name, 1500)
  const [seen, setSeen] = useState<{ key: string; n: number }>({ key: '', n: 0 })
  useEffect(() => { if (s) setSeen(p => { const key = s.state + s.detail; return { key, n: p.key === key ? p.n + 1 : 1 } }) }, [s])

  const begun = useRef(false)
  if (s?.state === 'starting') begun.current = true

  useEffect(() => { if (s?.state === 'ready') draft = EMPTY }, [s?.state])

  const job = s?.job?.what === 'create' ? s.job : undefined
  const failed = job?.failed
  // The agent's display name (its id until the lists have said one), never its username.
  const label = useBotLabel(name)
  useEffect(() => { if (s?.state === 'ready') void api.botsHere().catch(() => {}) }, [s?.state])
  const title = failed || gone ? `${label} was not made` : s?.state === 'ready' && seen.n >= 2 ? `${label} is ready` : s?.state === 'stuck' && seen.n >= 2 ? `${label} needs you` : s?.state === 'none' ? `Making ${label}` : s?.state === 'stopped' ? `${label} is made, but not running` : `Starting ${label}`
  const enc = encodeURIComponent(name)
  // A screen is redrawn while it is read: believe an end state the second time.
  const settled = s && (s.state === 'starting' || s.state === 'none' || seen.n >= 2)
  const starting = job?.running
  const instead = next && s && settled ? next(s, () => void reload()) : undefined
  return (
    <>
      {next ? <b>{title}</b> : <h1 className="page">{title}</h1>}
      <Card className={cn('gap-0 px-4', next && 'mt-4 bg-transparent p-0 ring-0 first:mt-0')} data-testid="progress" data-state={failed ? 'failed' : settled ? s.state : 'starting'}>
        {error && <ErrorBox error={error} />}
        {job?.result?.made?.warnings?.map(warning => <Warn key={warning}>{warning}</Warn>)}
        {failed && <><ErrorBox error={failed.error} /><p className="small muted">Nothing was left behind.</p><Button asChild><Link to={again}>Try again</Link></Button></>}
        {gone && <p className="small muted m-0">There is no agent called {name} on this machine. <Link to={again}>New agent</Link></p>}
        {!failed && !gone && (
          !s ? <div className="small muted">Looking…</div>
            : s.state === 'none' ? <div className="small muted">{starting ? 'Making its folder. Cloning a repository can take minutes.' : s.detail}</div>
              : s.state === 'stopped' && starting ? <div className="small muted">Starting its session.</div>
                : settled ? <BotStatus s={s} instead={instead} />
                  : begun.current ? <BotStatus s={{ ...s, state: 'starting', detail: 'Checking.', fix: undefined }} />
                    : <div className="small muted">Checking.</div>
        )}
        {!failed && s?.state === 'stopped' && (job?.result?.made?.notSignedIn
          ? <SignIn why={job.result.made.notSignedIn} lead="Not started: Claude is not signed in on this machine."><StartIt name={name} then={() => void reload()} /></SignIn>
          : job?.result?.notStarted && <div className="mt-2.5"><ErrorBox error={`It could not be started: ${job.result.notStarted}`} /></div>)}
        {s?.state === 'ready' && settled && !next && (
          <div className="row mt-3.5 flex-wrap">
            <Button asChild><Link to={talkHref(name)}>Talk to it</Link></Button>
            <Button asChild variant="outline"><Link to={callHref(name)}>Call</Link></Button>
            <Button asChild variant="outline"><Link to={`/bot/${enc}`}>Its page</Link></Button>
          </div>
        )}
        {s && s.state !== 'none' && s.state !== 'ready' && !failed && (
          <div className="small muted mt-3.5">
            {s.state === 'stopped' && !starting ? <StoppedAfterCreate name={name} /> : <>This page keeps looking.{s.state === 'stuck' ? '' : ' A start takes up to a minute or two.'} <Link to={`/bot/${enc}`}>Its page</Link></>}
          </div>
        )}
        {s?.state === 'ready' && settled && !next && <ThingsToTry name={name} />}
        {s?.dir && <div className="tiny faint mono-sm wrap mt-3">{s.dir}</div>}
      </Card>
    </>
  )
}

/** Asks a new assistant can take at once. Each is a button: it opens the chat with the words in the box, not sent. */
export const THINGS_TO_TRY = [
  "Plan a weekend trip and keep track of it while I'm away",
  'Find a good place for dinner near me',
  'Help me write a short post about my week',
  'Every morning, brief me on my day',
  "Add 'call the plumber' to my to-dos",
]

/** Open this agent's chat with `text` in the box. The words go by an in-memory hand-off, never the URL. */
export function tryThis(name: string, text: string): void {
  handOffMessage(name, THREAD, text)
  navigate(talkHref(name))
}

export function ThingsToTry({ name }: { name: string }) {
  // Only for the first agent on this computer (itself the only one).
  const [first, setFirst] = useState(false)
  useEffect(() => { void api.botsHere().then(l => setFirst(l.bots.filter(b => !b.maintainer).length <= 1)).catch(() => {}) }, [])
  if (!first) return null
  return (
    <div className="mt-3.5" data-testid="things-to-try">
      <div className="small muted">Things to try</div>
      <ul className="m-0 mt-1.5 flex list-none flex-col gap-2 p-0">
        {THINGS_TO_TRY.map(t => (
          <li key={t}>
            <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-left font-normal" onClick={() => tryThis(name, t)}>{t}</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
