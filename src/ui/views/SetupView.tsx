// Setting up a machine: what bots think with, a first bot, a first message. What is
// done is read off the machine (/api/setup); the address only holds what was chosen.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type BotScreen, type BotState, type OllamaModel, type SetupLogin, type SetupNow, type SetupOllama, type SetupPull } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { useChatThread } from '../useChatThread.ts'
import { Command, Link } from '../components/bot-parts.tsx'
import { SIGN_IN_COMMAND } from '../../lib/claude/sign-in.ts'
import { botTabHref } from '../bot-tabs.ts'
import { Form, Progress, type Settled } from './NewBotView.tsx'
import { MIN_CONTEXT, modelLabel, Warn } from '../components/ProviderPanel.tsx'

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

function Step({ n, title, state, summary, change, children }: { n: number; title: string; state: 'done' | 'now' | 'later'; summary?: ReactNode; change?: ReactNode; children?: ReactNode }) {
  return (
    <section className={`card step ${state}`} data-testid={`step-${n}`} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
      <div className="step-head">
        <span className="step-n" aria-hidden="true">{state === 'done' ? '✓' : n}</span>
        <div className="wrap" style={{ flex: 1 }}>
          <b>{title}</b>
          {summary && <div className="small muted">{summary}</div>}
        </div>
        {change}
      </div>
      {state === 'now' && <div className="step-body">{children}</div>}
    </section>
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
  useEffect(() => { if (asked) setAnew(false) }, [asked])
  const on: On | undefined = asked === 'claude' || asked === 'ollama' ? asked : has?.provider ?? (anew ? undefined : going)

  // Keep to it when it ends, too.
  useEffect(() => { if (going && !asked && !bot && !anew) go(going) }, [going, asked, bot, anew])

  const ollama = usePoll(() => (on === 'ollama' ? api.setupOllama() : Promise.resolve(null)), on === 'ollama' ? 4000 : 0, [on, pv?.state])
  const found = ollama.data?.models.find(m => model && same(m.name, model))
  const thinks = on === 'claude' ? data?.claude.loggedIn === true : on === 'ollama' ? !!found && roomy(found) : false

  if (!data) return <div style={{ maxWidth: 640, margin: '0 auto' }}>{error ? <ErrorBox error={error} /> : <Loading what="Looking at this machine" />}</div>

  // A bot that is there has its model; nothing before it is asked again.
  const made = !!bot
  const others = data.bots.filter(b => b.name !== bot)
  const ready = !data.needs.length
  const now = made ? 4 : !ready || !on ? 1 : !thinks ? 2 : 3
  const state = (n: number) => (n < now ? 'done' as const : n === now ? 'now' as const : 'later' as const)

  return (
    <div style={{ maxWidth: 640, margin: '0 auto' }} data-testid="setup">
      <div className="row between" style={{ alignItems: 'baseline' }}>
        <h1 className="page">Set up {data.host}</h1>
        <Link className="linkish small" to="/fleet">{made || data.bots.length ? 'Close' : 'Skip for now'}</Link>
      </div>
      {error && <div style={{ marginBottom: 12 }}><ErrorBox error={error} /></div>}

      {!made && data.needs.length > 0 && <Needs needs={data.needs} again={reload} />}

      {!made && others.length > 0 && now < 3 && (
        <div className="card small" style={{ marginBottom: 12 }} data-testid="have">
          {others.length === 1 ? 'A bot is' : `${others.length} bots are`} set up here: {others.slice(0, 6).map((b, i) => <span key={b.name}>{i > 0 && ', '}<Link to={at(undefined, undefined, b.name)}>{b.name}</Link></span>)}{others.length > 6 && ' …'}. Go on to make another.
        </div>
      )}

      <Step n={1} title="How should your bots think?" state={state(1)}
        summary={now > 1 ? (on === 'ollama' ? 'A model on this machine, with Ollama' : on === 'claude' ? 'Claude' : undefined) : undefined}
        change={now > 1 && !made && <button className="btn ghost slim" onClick={() => { setAnew(true); go() }}>Change</button>}>
        <button className="choice" onClick={() => go('claude')} disabled={!ready}>
          <b>Log in with Claude {data.claude.loggedIn === true && <span className="tag ok">signed in</span>}{going === 'claude' && <span className="tag">going on</span>}</b>
          <span className="small muted">Uses your Claude subscription or Console account. What bots are made for.</span>
        </button>
        <button className="choice" onClick={() => go('ollama')} disabled={!ready}>
          <b>Try it with Ollama <span className="tag warn">experimental</span>{pv?.state === 'running' && <span className="tag">downloading</span>}</b>
          <span className="small muted">A free model that runs on this machine. No account. Much less able, and slower.</span>
        </button>
      </Step>

      <Step n={2} title={on === 'ollama' ? 'A model' : 'Log in with Claude'} state={state(2)}
        summary={now > 2 ? (on === 'ollama' ? (model ?? 'It has one.') : on === 'claude' && data.claude.loggedIn ? 'This machine is signed in.' : undefined) : undefined}
        change={now === 3 && on === 'ollama' && <button className="btn ghost slim" onClick={() => go('ollama')}>Change</button>}>
        {on === 'claude' && <Claude now={data} view={lv!} set={setLogin} reload={reload} />}
        {on === 'ollama' && <Ollama o={ollama.data} error={ollama.error} pull={pv!} set={setPull} ask={ollama.reload} />}
      </Step>

      <Step n={3} title="Your first bot" state={state(3)} summary={made ? bot : undefined}>
        {on && thinks && <FirstBot key={`${on} ${model}`} on={on} model={found} />}
      </Step>

      <Step n={4} title="Say hello" state={state(4)} summary={now < 4 ? 'Once it runs, right here.' : undefined}>
        {bot && <Hello key={bot} bot={bot} now={data} login={lv!} set={setLogin} reload={reload} back={at(on, model)} />}
      </Step>
    </div>
  )
}

function Needs({ needs, again }: { needs: SetupNow['needs']; again: () => void }) {
  return (
    <div className="card" style={{ marginBottom: 12 }} data-testid="needs">
      <div className="row between"><b>First, on this machine</b><button className="btn ghost slim" onClick={again}>Check again</button></div>
      {needs.map(c => (
        <div className="small nb" key={c.id}><b>{c.label}</b> <span className="muted">{c.detail}</span>{c.fix && <div>{c.fix.text}{c.fix.command && <Command>{c.fix.command}</Command>}</div>}</div>
      ))}
    </div>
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
  return <button className="btn ghost big" onClick={copy}>{said || 'Copy the link'}</button>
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
          {ended && view.detail && (view.state === 'cancelled' ? <p className="small muted" style={{ marginTop: 0 }}>{view.detail}</p> : <div style={{ marginBottom: 12 }}><ErrorBox error={view.detail} /></div>)}
          {!ended && <p className="small muted" style={{ marginTop: 0 }}>Opens Claude’s own sign-in page. You sign in there, it shows a code, and you paste the code here. Bots on this machine then use that sign-in.</p>}
          {now.claude.loggedIn === null && <Warn>Claude Code does not say whether it is signed in.</Warn>}
          <button className="btn big" disabled={sending} onClick={() => act(() => api.setupLogin('start'))}>{ended ? 'Try again' : 'Log in with Claude'}</button>
        </>
      )}
      {view.state === 'starting' && <p className="small muted" style={{ margin: 0 }}>Asking Claude Code for a sign-in link…</p>}
      {view.state === 'waiting' && view.url && (
        <>
          <div className="small"><b>1.</b> Sign in on Claude’s page.</div>
          <div className="row" style={{ flexWrap: 'wrap', margin: '8px 0 6px' }}>
            <a className="btn big" href={view.url} target="_blank" rel="noreferrer noopener">Open Claude’s sign-in page</a>
            <Copy text={view.url} />
          </div>
          <div className="tiny faint wrap">It goes to {new URL(view.url).host}. Any device will do.</div>
          <form className="nb" onSubmit={e => { e.preventDefault(); const c = code; setCode(''); void act(() => api.setupCode(c)) }}>
            <label className="small" htmlFor="su-code"><b>2.</b> Paste the code it shows you.</label>
            <div className="row" style={{ marginTop: 8 }}>
              <input id="su-code" className="field wide" value={code} onChange={e => setCode(e.target.value)} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="code" />
              <button className="btn big" disabled={!code.trim() || sending}>Continue</button>
            </div>
          </form>
          {view.problem && <div className="small field-err" role="alert">{view.problem}</div>}
        </>
      )}
      {view.state === 'checking' && <p className="small muted" style={{ margin: 0 }}>Claude Code is checking the code…</p>}
      {err && <div className="small field-err" role="alert">{err}</div>}
      {running && (
        <div className="row between small" style={{ marginTop: 14 }}>
          <span className="faint">{view.endsAt ? `Ends by itself in ${left(view.endsAt)}.` : ''}</span>
          <button className="btn ghost slim" onClick={() => act(() => api.setupLogin('cancel'))}>Cancel</button>
        </div>
      )}
      {ended && <details className="small muted nb"><summary>Or in a terminal on this machine</summary><Command>{SIGN_IN_COMMAND}</Command></details>}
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
        <p className="small muted" style={{ marginTop: 0 }}>{o.reason ?? 'Ollama does not answer on this machine'}.</p>
        <ol className="small" style={{ margin: '0 0 14px', paddingLeft: 20 }}>
          <li>Not installed? <a className="linkish" href={o.download} target="_blank" rel="noreferrer noopener">Get it from ollama.com/download</a>. Nothing here installs it.</li>
          <li>Installed? Start it: open the Ollama app, or in a terminal<Command>ollama serve</Command></li>
        </ol>
        <button className="btn ghost" onClick={ask}>Check again</button> <span className="tiny faint">This page keeps looking.</span>
      </div>
    )
  }

  const all = o.models
  const suggestedHere = all.some(m => same(m.name, o.suggested.name))
  const choice = pick || o.suggested.name
  const wanted = choice === '…' ? other.trim() : choice
  const here = all.find(m => same(m.name, wanted))
  const no = here?.cloud ? 'It runs on Ollama’s servers, not on this machine.' : here?.tools === false ? 'It cannot use tools, so it cannot be a bot.' : undefined
  const pct = pull.total ? Math.min(100, Math.round(((pull.done ?? 0) / pull.total) * 100)) : null
  if (pull.state === 'running') {
    return (
      <div data-testid="pull" data-state="running">
        <div className="row between small"><b className="wrap">{pull.model}</b><span className="muted">{pull.step}{pct !== null ? ` ${pct}%` : ''}</span></div>
        <div className="bar" style={{ margin: '8px 0' }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}><i style={{ width: `${pct ?? 0}%` }} /></div>
        <div className="row between small">
          <span className="faint">{pull.total ? `${gb(pull.done ?? 0)} of ${gb(pull.total)} GB. ` : ''}It goes on if you leave this page.</span>
          <button className="btn ghost slim" onClick={() => act(async () => set((await api.setupPullEnd('cancel')).pull))}>Cancel</button>
        </div>
        {err && <div className="small field-err" role="alert">{err}</div>}
      </div>
    )
  }
  return (
    <div data-testid="models">
      <div className="small muted">Ollama{o.version ? ` ${o.version}` : ''} is running.</div>
      <Warn>Experimental. A small model like the 2B often fails at using tools: expect wrong answers and unfinished work. Good for a look, not for real jobs.</Warn>
      {o.memory.map(m => <Warn key={m}>{m}</Warn>)}
      {pull.state === 'failed' && <div style={{ marginTop: 12 }}><ErrorBox error={`${pull.model}: ${pull.detail ?? 'not downloaded'}`} /></div>}
      {pull.state === 'cancelled' && <div className="small muted" style={{ marginTop: 12 }}>{pull.model}: {pull.detail}</div>}
      <div className="nb" role="radiogroup" aria-label="Model">
        {!suggestedHere && (
          <label className="pick"><input type="radio" name="su-model" checked={choice === o.suggested.name} onChange={() => { setPick(o.suggested.name); setErr(null) }} />
            <span>{o.suggested.name}<span className="tiny faint" style={{ display: 'block' }}>{o.suggested.what}. The smallest that is worth a try.</span></span></label>
        )}
        {all.map(m => (
          <label className="pick" key={m.name}><input type="radio" name="su-model" disabled={m.tools === false || m.cloud} checked={same(choice, m.name)} onChange={() => { setPick(m.name); setErr(null) }} />
            <span className="wrap">{modelLabel(m)}<span className="tiny faint" style={{ display: 'block' }}>{m.cloud ? 'Runs on Ollama’s servers, not on this machine, so it is not offered here.' : m.tools === false ? 'Cannot use tools, so it cannot be a bot.' : roomy(m) ? 'Already here, with room for Claude Code.' : 'Already here.'}</span></span></label>
        ))}
        <label className="pick"><input type="radio" name="su-model" checked={choice === '…'} onChange={() => { setPick('…'); setErr(null) }} /><span>Another one</span></label>
        {choice === '…' && <input className="field wide" aria-label="Model name" value={other} onChange={e => setOther(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="name:tag, from ollama.com/search?c=tools" />}
      </div>
      {no && choice === '…' && <div className="small field-err">{no} Choose another.</div>}
      {here && !no && !roomy(here) && <div className="small muted" style={{ marginTop: 8 }}>A copy of it with a larger context is made under another name. The model itself stays as it is; the copy shares its files.</div>}
      {err && <div style={{ marginTop: 12 }}><ErrorBox error={err} /></div>}
      <div className="nb">
        {here
          ? <button className="btn big" disabled={busy || !!no} onClick={() => use(here.name)}>{busy ? 'Getting it ready…' : `Use ${here.name}`}</button>
          : <button className="btn big" disabled={busy || !wanted} onClick={() => act(async () => set((await api.setupPull(wanted)).pull))}>{same(wanted, o.suggested.name) ? `Download it (${o.suggested.what.replace(' download', '')})` : 'Download it'}</button>}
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
    <div className="nb">
      <Claude now={now} view={login} set={set} reload={reload} />
      {now.claude.loggedIn === true && <div className="nb"><button className="btn big" disabled={busy} onClick={again}>{busy ? 'Restarting…' : `Restart ${s.bot}`}</button></div>}
      {err && <div className="nb"><ErrorBox error={err} /></div>}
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
  const terminal = <Link className="btn ghost slim" to={`/terminal?bot=${encodeURIComponent(s.bot)}`}>Open its terminal</Link>
  if (!asked) return <div className="small muted nb">Reading its screen…</div>
  if (!screen || (!screen.rows && !screen.enter)) {
    return (
      <div className="nb">
        {s.fix && <div className="small muted wrap">{s.fix.text}{s.fix.command && <Command>{s.fix.command}</Command>}</div>}
        {err && <div className="small field-err" role="alert">{err}</div>}
        <div className="nb">{terminal}</div>
      </div>
    )
  }
  return (
    <div className="nb" data-testid="question" data-stuck={screen.stuck}>
      <div className="small muted">These are Claude Code’s own words, on {s.bot}’s screen. Your tap presses the keys there.</div>
      <div className="term-body ask">{readable(screen.text, screen.rows ?? [])}</div>
      <div className="answers">
        {screen.rows?.map(r => <button key={r} className="btn ghost big" disabled={busy} onClick={() => answer(r)}>{r}</button>)}
        {screen.enter && <button className="btn ghost big" disabled={busy} onClick={() => answer('enter')}>Continue</button>}
      </div>
      {err && <div className="small field-err" role="alert">{err}</div>}
      <div className="nb">{terminal}</div>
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
    <div className="nb" data-testid="hello" data-answered={answered}>
      {lines.length > 0 && (
        <div className="chat-scroll" style={{ minHeight: 0 }}>
          {lines.slice(-30).map(l => <div key={l.id} className={`chat-row ${l.direction}`}><div className="chat-bubble small" style={{ whiteSpace: 'pre-wrap' }}>{l.text}</div></div>)}
          {waiting && <div className="tiny faint" aria-live="polite">{bot} is working on it{secs > 3 ? `, ${secs} s` : ''}.{secs > 45 ? ' A first answer can take minutes on a model that runs here.' : ''}</div>}
        </div>
      )}
      <form className="row" style={{ marginTop: 10 }} onSubmit={e => { e.preventDefault(); void send() }}>
        <input className="field wide" aria-label={`Message to ${bot}`} value={text} onChange={e => setText(e.target.value)} placeholder={`Message ${bot}`} />
        <button className="btn big" disabled={!text.trim()}>Send</button>
      </form>
      {(err || error) && <div className="small field-err" role="alert">{err ?? error}</div>}
      {answered && (
        <div className="done-row" data-testid="done">
          <b>It answers. You are done.</b>
          <div className="row" style={{ flexWrap: 'wrap', marginTop: 10 }}>
            <Link className="btn" to={`/talk?bot=${encodeURIComponent(bot)}`}>Go on talking</Link>
            <Link className="btn ghost" to={botTabHref(bot, 'settings')}>Its page</Link>
            <Link className="btn ghost" to="/fleet">All bots</Link>
          </div>
        </div>
      )}
    </div>
  )
}
