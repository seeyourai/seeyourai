// New bot. The checks, the words and the work are the server's (commands/bot-new.ts);
// this page asks it as you type and shows what it says.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, type BotState, type ModelList, type NewBotInfo, type NewBotPlan, type NewBotRequest, type NotSignedIn } from '../api.ts'
import { navigate } from '../hooks.ts'
import { ErrorBox } from '../components/basics.tsx'
import { BotStatus, Command, Link, useBotState } from '../components/bot-parts.tsx'
import { SIGN_IN_PAGE } from '../../lib/claude/sign-in.ts'
import { MachinePanel } from '../components/MachinePanel.tsx'
import { chatHref } from '../links.ts'
import { botTabHref } from '../bot-tabs.ts'
import { doubts, GIVES_UP, MIN_CONTEXT, modelLabel, REPLIES, Warn } from '../components/ProviderPanel.tsx'

export function NewBotView({ made }: { made?: string }) {
  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }}>
      <div className="small row between" style={{ marginBottom: 14 }}><Link to="/">← all bots</Link><Link to="/setup">Step-by-step setup</Link></div>
      {made ? <Progress key={made} name={made} /> : <Form />}
      <MachinePanel />
    </div>
  )
}

const EMPTY: NewBotRequest = { name: '', purpose: '', where: 'new', dir: '', repo: '', provider: 'claude', model: '', context: '', replies: 'fallback', remoteControl: true, service: false }

// What was typed survives a failed try; agreeing to it does not.
let draft = EMPTY

const WHERE = [
  ['new', 'A new folder'],
  ['existing', 'A folder I already have'],
  ['repo', 'A git repository to clone'],
] as const

/** What was settled before the form (setup); the form then asks only for the rest. */
export interface Settled { provider: 'claude' | 'ollama'; model?: string; context?: string; replies?: string; noThinking?: boolean; remoteControl?: boolean }

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div className="nb">
      <label className="small" style={{ display: 'block', marginBottom: 5 }} htmlFor={id}><b>{label}</b>{hint && <span className="faint"> {hint}</span>}</label>
      {children}
      {error && <div className="small field-err" role="alert">{error}</div>}
    </div>
  )
}

export function Form({ settled, madeAt = name => `/new?made=${encodeURIComponent(name)}` }: { settled?: Settled; madeAt?: (name: string) => string }) {
  const [r, setR] = useState<NewBotRequest>({ ...draft, ...(settled ? { ...settled, where: 'new' as const, repo: '', gitSync: undefined } : {}), consent: false })
  const [info, setInfo] = useState<NewBotInfo | null>(null)
  const [plan, setPlan] = useState<NewBotPlan | null>(null)
  /** What `plan` is about: a field typed in since is not called wrong for what it was. */
  const [planned, setPlanned] = useState<NewBotRequest | null>(null)
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [err, setErr] = useState<{ text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<ModelList | null>(null)
  const sending = useRef(false)

  const set = (change: Partial<NewBotRequest>) => {
    setR(p => ({ ...p, ...change }))
    setTouched(p => new Set([...p, ...Object.keys(change)]))
    setErr(null)
  }

  useEffect(() => { draft = settled ? { ...EMPTY, name: r.name, purpose: r.purpose } : r }, [r])
  useEffect(() => { api.newBot().then(setInfo, e => setErr({ text: e instanceof Error ? e.message : String(e) })) }, [])

  // Ask as it is typed; only the newest answer counts.
  const asked = useRef(0)
  useEffect(() => {
    const n = ++asked.current
    const t = setTimeout(() => {
      api.newBotPlan(r).then(p => { if (n === asked.current) { setPlan(p); setPlanned(r) } }, e => { if (n === asked.current) setErr({ text: e instanceof Error ? e.message : String(e) }) })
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
  const ollama = r.provider === 'ollama'
  const models = list?.ok ? list.models : []
  const wrong = plan ? Object.entries(plan.errors) : []
  const canSend = !busy && !!plan && wrong.length === 0 && !!r.consent

  const create = async () => {
    if (sending.current) return
    sending.current = true
    setBusy(true); setErr(null)
    const name = r.name.trim()
    try {
      await api.createBot(r)
      navigate(madeAt(name))
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      // No answer is not a no: if the host is making it, watch that.
      const there = status ? null : await api.botState(name).catch(() => null)
      if (there?.job?.what === 'create') navigate(madeAt(name))
      else setErr({ text: status ? (e as Error).message : `No answer from the dashboard (${e instanceof Error ? e.message : e}). Look at your bots on the Bots page before trying again.` })
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const dirField = (
    <Field id="nb-dir" label="Folder" error={shown('dir')}>
      <input id="nb-dir" className="field wide" value={r.dir} autoCapitalize="off" autoCorrect="off" spellCheck={false}
        placeholder={r.where === 'existing' ? '/full/path/to/the/folder' : `${info?.botsFolder ?? '~/bots'}/${r.name.trim() || '<name>'}`} onChange={e => set({ dir: e.target.value })} />
    </Field>
  )

  const replies = (
    <>
      <div style={{ marginTop: 16 }} role="radiogroup" aria-labelledby="nb-replies">
        <div className="small" id="nb-replies"><b>How it answers</b></div>
        {REPLIES.map(([v, title, what]) => (
          <label key={v} className="pick">
            <input type="radio" name="nb-replies" checked={r.replies === v} onChange={() => set({ replies: v })} />
            <span>{title}<span className="tiny faint" style={{ display: 'block' }}>{what}</span></span>
          </label>
        ))}
      </div>
      <label className="pick" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={!!r.noThinking} onChange={e => set({ noThinking: e.target.checked })} />
        <span>Thinking off<span className="tiny faint" style={{ display: 'block' }}>A small model can think for minutes about one line, or never finish.</span></span>
      </label>
    </>
  )
  const posted = r.replies !== 'tool' && <Warn>What it wrote last, also about files or tool output, then reaches everyone who can open the chat.</Warn>
  const givesUp = (
    <>
      {!settled && posted}
      <div className="small muted" style={{ marginTop: 12 }}>An Ollama bot gives up</div>
      <ul className="small muted" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{GIVES_UP.map(g => <li key={g}>{g}</li>)}</ul>
    </>
  )

  return (
    <>
      {!settled && <h1 className="page">New bot{info && <span className="botname-host" style={{ fontSize: 16 }}> on {info.host}</span>}</h1>}
      <div className={settled ? '' : 'card'} data-testid="new-bot">
        <Field id="nb-name" label="Name" error={shown('name')}>
          <input id="nb-name" className="field wide" value={r.name} maxLength={64} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="scout" onChange={e => set({ name: e.target.value })} />
        </Field>

        <Field id="nb-purpose" label="What it is for" hint="its AGENTS.md" error={plan?.instructionsFile ? undefined : shown('purpose')}>
          {plan?.instructionsFile
            ? <div className="small muted">That folder has a {plan.instructionsFile}. It is kept as it is.</div>
            : <textarea id="nb-purpose" className="field wide" rows={5} value={r.purpose} placeholder="Keeps an eye on the build and tells me what broke and why." onChange={e => set({ purpose: e.target.value })} />}
        </Field>

        {!settled && <>
        <div style={{ marginTop: 16 }} role="radiogroup" aria-labelledby="nb-where">
          <div className="small" id="nb-where"><b>Where it lives</b></div>
          {WHERE.map(([v, title]) => (
            <label key={v} className="pick">
              <input type="radio" name="nb-where" checked={r.where === v} onChange={() => set({ where: v, gitSync: undefined })} />{title}
            </label>
          ))}
        </div>
        {r.where === 'repo' && (
          <Field id="nb-repo" label="Repository" error={shown('repo')}>
            <input id="nb-repo" className="field wide" value={r.repo} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://… or git@host:path" onChange={e => set({ repo: e.target.value })} />
          </Field>
        )}
        {r.where === 'existing' && dirField}
        {r.where !== 'new' && (
          <label className="pick" style={{ marginTop: 10 }}>
            <input type="checkbox" checked={!!r.gitSync} onChange={e => set({ gitSync: e.target.checked })} />
            <span>Commit and push everything in this folder every minute<span className="tiny faint" style={{ display: 'block' }}>All of it, not only what the bot changes. Leave it off for a project you work in.</span></span>
          </label>
        )}

        <div style={{ marginTop: 16 }} role="radiogroup" aria-labelledby="nb-on">
          <div className="small" id="nb-on"><b>Runs on</b></div>
          {(['claude', 'ollama'] as const).map(v => (
            <label key={v} className="pick">
              <input type="radio" name="nb-on" checked={r.provider === v} onChange={() => set({ provider: v, consent: false })} />
              {v === 'claude' ? 'Claude' : 'Ollama'} <span className="tiny faint">{v === 'claude' ? 'your login' : 'a local model'}</span>
            </label>
          ))}
        </div>

        </>}

        {ollama && !settled && (
          <div className="inset">
            <Field id="nb-model" label="Model" error={shown('model')}>
              <div className="row" style={{ gap: 8 }}>
                {models.length > 0 ? (
                  <select id="nb-model" className="field" style={{ width: '100%' }} value={r.model} onChange={e => pickModel(e.target.value)}>
                    <option value="">Pick a model…</option>
                    {models.map(m => <option key={m.name} value={m.name}>{modelLabel(m)}</option>)}
                  </select>
                ) : <input id="nb-model" className="field" style={{ width: '100%' }} value={r.model} placeholder="model name" onChange={e => set({ model: e.target.value })} />}
                <button className="btn ghost" onClick={loadModels} disabled={!list} aria-label="Ask Ollama again" title="Ask Ollama again">↻</button>
              </div>
            </Field>
            {!list && <div className="tiny faint" style={{ marginTop: 6 }}>Asking Ollama…</div>}
            {list?.ok && !models.length && <Warn>Ollama runs here, but has no models. Get one that can use tools (ollama.com/search?c=tools): ollama pull &lt;model&gt;</Warn>}
            {list && !list.ok && <Warn>{list.reason}. Start it and press ↻.</Warn>}
            <Field id="nb-context" label="Context" hint="tokens, the model’s num_ctx" error={shown('context')}>
              <input id="nb-context" className="field" style={{ width: 140 }} inputMode="numeric" value={r.context} placeholder={String(MIN_CONTEXT)} onChange={e => set({ context: e.target.value })} />
            </Field>
            {r.model && doubts(r.model, r.context ?? '', list).map(d => <Warn key={d}>{d}</Warn>)}
            {replies}
            {givesUp}
          </div>
        )}

        {ollama && settled && r.replies !== 'tool' && <Warn>It answers in plain text: what it wrote last, also about files or tool output, reaches everyone who can open the chat.</Warn>}
        {(r.where !== 'existing' || !ollama) && (
          <details style={{ marginTop: 16 }} open={(r.where !== 'existing' && !!shown('dir')) || undefined}>
            <summary className="small muted">Advanced</summary>
            {ollama && settled && <>{replies}{givesUp}</>}
            {r.where !== 'existing' && dirField}
            {!ollama && (
              <label className="pick" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={r.remoteControl} onChange={e => set({ remoteControl: e.target.checked })} />
                <span>Remote Control<span className="tiny faint" style={{ display: 'block' }}>Also reach it from the Claude app. Needs a Claude subscription login.</span></span>
              </label>
            )}
            <label className="pick" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={r.service} onChange={e => set({ service: e.target.checked })} />
              <span>Start at login<span className="tiny faint" style={{ display: 'block' }}>Installs a service that also starts it again when it ends.</span></span>
            </label>
          </details>
        )}

        <div className="inset" data-testid="will">
          <div className="small"><b>What this does</b></div>
          {r.name.trim() && plan && !plan.errors.name
            ? <ol className="small muted wrap" style={{ margin: '6px 0 0', paddingLeft: 20 }}>{plan.will.map(w => <li key={w}>{w}</li>)}</ol>
            : <div className="small faint" style={{ marginTop: 4 }}>Give it a name to see.</div>}
          {plan?.warnings.map(w => <Warn key={w}>{w}</Warn>)}
          {plan?.notSignedIn && r.provider === 'claude' && <SignIn why={plan.notSignedIn} lead="Claude is not signed in on this machine, so it is made but not started yet." />}
        </div>

        <label className="pick consent" data-testid="consent">
          <input type="checkbox" checked={!!r.consent} onChange={e => set({ consent: e.target.checked })} />
          <span>{info ? info.consent[r.provider] : '…'} <b>I understand.</b></span>
        </label>

        {err && <div style={{ marginTop: 14 }}><ErrorBox error={`Not made: ${err.text}`} /></div>}
        <div className="row" style={{ marginTop: 16, flexWrap: 'wrap' }}>
          <button className="btn big" disabled={!canSend} onClick={create}>{busy ? 'Making it…' : plan?.notSignedIn && r.provider === 'claude' ? 'Create (start after you sign in)' : 'Create and start'}</button>
          {!busy && !canSend && plan && <span className="small faint">{wrong.length ? missing(wrong) : 'Tick the box above first.'}</span>}
        </div>
      </div>
    </>
  )
}

/** Not signed in to Claude: why we think so, and the one way to sign in (lib/claude/sign-in.ts). */
function SignIn({ why, lead, children }: { why: NotSignedIn; lead: string; children?: ReactNode }) {
  return (
    <div className="small" data-testid="not-signed-in" style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, border: '1px solid rgba(245,165,36,.35)', background: 'rgba(245,165,36,.05)', overflowWrap: 'anywhere' }}>
      <div><b>{lead}</b> <span className="muted">{why.detail}</span></div>
      <div style={{ marginTop: 6 }}>{why.fix.text}<Command>{why.fix.command}</Command></div>
      <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Link className="btn slim" to={SIGN_IN_PAGE}>Sign in on the setup page</Link>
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
  return <><button className="btn slim ghost" disabled={busy} onClick={() => void start()}>{busy ? 'Starting…' : 'I signed in: start it'}</button>{err && <span className="small field-err">{err}</span>}</>
}

const CALLED: Record<string, string> = { name: 'name', purpose: 'what it is for', dir: 'folder', repo: 'repository', model: 'model', context: 'context', replies: 'how it answers' }
const missing = (wrong: [string, string][]) => `Still to settle: ${wrong.map(([f]) => CALLED[f] ?? f).join(', ')}.`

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
  const title = failed || gone ? `${name} was not made` : s?.state === 'ready' && seen.n >= 2 ? `${name} is ready` : s?.state === 'stuck' && seen.n >= 2 ? `${name} needs you` : s?.state === 'none' ? `Making ${name}` : s?.state === 'stopped' ? `${name} is made, but not running` : `Starting ${name}`
  const enc = encodeURIComponent(name)
  // A screen is redrawn while it is read: believe an end state the second time.
  const settled = s && (s.state === 'starting' || s.state === 'none' || seen.n >= 2)
  const starting = job?.running
  const instead = next && s && settled ? next(s, () => void reload()) : undefined
  return (
    <>
      {next ? <b>{title}</b> : <h1 className="page">{title}</h1>}
      <div className={next ? 'nb' : 'card'} data-testid="progress" data-state={failed ? 'failed' : settled ? s.state : 'starting'}>
        {error && <ErrorBox error={error} />}
        {failed && <><ErrorBox error={failed.error} /><p className="small muted">Nothing was left behind.</p><Link className="btn" to={again}>Try again</Link></>}
        {gone && <p className="small muted" style={{ margin: 0 }}>There is no bot called {name} on this machine. <Link to={again}>New bot</Link></p>}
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
          : job?.result?.notStarted && <div style={{ marginTop: 10 }}><ErrorBox error={`It could not be started: ${job.result.notStarted}`} /></div>)}
        {s?.state === 'ready' && settled && !next && (
          <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
            <Link className="btn" to={chatHref(name)}>Chat with it</Link>
            <Link className="btn ghost" to={`/talk?bot=${enc}`}>Talk</Link>
            <Link className="btn ghost" to={`/bot/${enc}`}>Its page</Link>
          </div>
        )}
        {s && s.state !== 'none' && s.state !== 'ready' && !failed && (
          <div className="small muted" style={{ marginTop: 14 }}>
            {s.state === 'stopped' && !starting ? <>It stays, stopped. <Link to={botTabHref(name, 'settings')}>Start or remove it on its page.</Link></> : <>This page keeps looking.{s.state === 'stuck' ? '' : ' A start takes up to a minute or two.'} <Link to={`/bot/${enc}`}>Its page</Link></>}
          </div>
        )}
        {s?.dir && <div className="tiny faint mono-sm wrap" style={{ marginTop: 12 }}>{s.dir}</div>}
      </div>
    </>
  )
}
