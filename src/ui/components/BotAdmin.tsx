// What the bot is really doing (BotBanner, above a bot page's tabs; BotHelp when it is broken), and start, stop, restart,
// remove (BotAdmin, on its Settings tab). The page reads the state once (useBotState) and hands
// it to both.

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { BotStatus, Command, Link, type useBotState } from './bot-parts.tsx'
import { BotHelp } from './BotHelp.tsx'
import { OLD_VERSION_TEXT, UpdateReadyTag } from './bot-badges.tsx'
import { usePoll } from '../hooks.ts'

/** How long to watch that a stopped bot stays stopped. */
const WATCH_MS = 20_000

/** A bot's observed state, as useBotState keeps it. */
export type LiveBot = ReturnType<typeof useBotState>

/**
 * What the bot is doing. Seen from every tab: one line when it is fine; when it is not, the help
 * banner (BotHelp) says what is wrong and has the button that helps.
 */
export function BotBanner({ live, settings }: {
  live: LiveBot
  /** Off the Settings tab: where its Start / Restart are, for a bot that is stopped or stuck. */
  settings?: string
}) {
  const s = live.state
  if (s?.trouble) {
    return (
      <div className="bot-banner" data-testid="bot-banner">
        {live.error && <ErrorBox error={live.error} />}
        <BotHelp s={s} trouble={s.trouble} reload={live.reload} />
      </div>
    )
  }
  const down = !!s && (s.state === 'stopped' || s.state === 'stuck')
  return (
    <div className={`bot-banner${down ? ' card' : ''}`} data-testid="bot-banner">
      {live.error && <ErrorBox error={live.error} />}
      {s ? <BotStatus s={s} /> : !live.gone && <div className="small muted">Looking…</div>}
      {/* Stopped or stuck with nothing more to say: the buttons are in Settings. */}
      {settings && down && (
        <div className="small" style={{ marginTop: 8 }}><Link to={settings}>Start, stop and restart are in Settings →</Link></div>
      )}
    </div>
  )
}

export function BotAdmin({ bot, live, onRemoved }: { bot: string; live: LiveBot; onRemoved: (did: string[]) => void }) {
  const { state: s, reload } = live
  const [ask, setAsk] = useState<'stop' | 'remove' | 'restart' | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [did, setDid] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [stoppedAt, setStoppedAt] = useState(0)
  const [now, setNow] = useState(0)
  // Whether it runs old code, and whether a restart is queued for when it is idle.
  const brief = usePoll(api.bots, 5_000)
  const mine = brief.data?.bots.find(b => b.bot === bot && !b.remote)

  useEffect(() => {
    if (!stoppedAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [stoppedAt])

  /** The outcome of an action that outlasted its request. */
  const outcome = async (what: string): Promise<{ did?: string[] }> => {
    for (let i = 0; i < 240; i++) {
      await new Promise(r => setTimeout(r, 1000))
      const st = await api.botState(bot)
      if (st.job?.what === what && !st.job.running) {
        if (st.job.failed) throw new Error(st.job.failed.error)
        return st.job.result ?? {}
      }
    }
    throw new Error('It is taking very long; look again later.')
  }

  const act = async (what: 'start' | 'stop' | 'remove') => {
    setBusy(what); setErr(null); setDid([]); setStoppedAt(0)
    try {
      const first = await api.botAction(bot, what, what === 'remove' ? typed : undefined)
      const r = first.pending ? await outcome(what) : first
      setAsk(null); setTyped('')
      if (what === 'remove') return onRemoved(r.did ?? [])
      setDid(r.did ?? [])
      if (what === 'stop') { setStoppedAt(Date.now()); setNow(Date.now()) }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null); void reload() }
  }

  const restart = async () => {
    setBusy('restart'); setErr(null); setDid([]); setStoppedAt(0); setAsk(null)
    try {
      await api.restartBot(bot)
      setDid(['Restart asked for; what it is doing is above.'])
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null); void reload() }
  }

  const queue = async (cancel: boolean) => {
    setErr(null)
    try { await api.restartWhenIdle(bot, cancel) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { brief.reload() }
  }

  const open = (what: typeof ask) => { setAsk(a => (a === what ? null : what)); setTyped(''); setErr(null) }
  const running = s ? s.state !== 'stopped' : true
  const back = stoppedAt > 0 && running
  const watching = stoppedAt > 0 && !back
  return (
    <div className="card" style={{ marginBottom: 18 }} data-testid="bot-admin">
      {back && <div style={{ marginBottom: 10 }}><ErrorBox error={`Something started ${bot} again${s?.service ? ` (its ${s.service.manager} service is ${s.service.id})` : ''}.`} /></div>}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {s && !running && <button className="btn" disabled={!!busy} onClick={() => act('start')}>{busy === 'start' ? 'Starting…' : 'Start'}</button>}
        {s && running && !s.managed && <button className="btn ghost" disabled={!!busy} onClick={() => open('stop')}>{busy === 'stop' ? 'Stopping…' : 'Stop'}</button>}
        {running && <button className="btn ghost" disabled={!!busy} onClick={() => open('restart')}>{busy === 'restart' ? 'Restarting…' : 'Restart'}</button>}
        {s && !s.managed && <button className="btn ghost danger" disabled={!!busy} onClick={() => open('remove')}>{busy === 'remove' ? 'Removing…' : 'Remove'}</button>}
      </div>
      {s?.managed && <div className="small muted wrap" style={{ marginTop: 10 }}>{s.managed}</div>}

      {running && mine && (mine.updateReady || mine.restartWhenIdle) && (
        <div className="row" style={{ gap: 10, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }} data-testid="update-ready-card">
          <UpdateReadyTag bot={mine} />
          <span className="small muted">{OLD_VERSION_TEXT}</span>
          {mine.restartWhenIdle === 'waiting'
            ? <button className="btn slim ghost" onClick={() => queue(true)}>Cancel</button>
            : !mine.restartWhenIdle && <button className="btn slim" onClick={() => queue(false)}>Restart when idle</button>}
        </div>
      )}

      {ask === 'restart' && (
        <Ask text={`Restart ${bot}? What it is doing is interrupted.`} action="Restart it" onYes={restart} onNo={() => setAsk(null)} busy={!!busy} />
      )}
      {ask === 'stop' && s && (
        <Ask text={`Stop ${bot}? What it is doing is interrupted.`} action="Stop it" onYes={() => act('stop')} onNo={() => setAsk(null)} busy={!!busy}>
          {s.service && <p className="small muted wrap">Its {s.service.manager} service ({s.service.id}) is unloaded too, so nothing starts it again now. At your next login it starts again, unless you delete {s.service.file}.</p>}
        </Ask>
      )}
      {ask === 'remove' && s && (
        <Ask text={`Remove ${bot} from this machine?`} action="Remove it" onYes={() => act('remove')} onNo={() => setAsk(null)} busy={!!busy} disabled={typed !== bot} danger>
          <p className="small muted wrap">
            It is stopped, and its declaration{s.envPath ? ` (${s.envPath})` : ''} is deleted. Its folder is not touched; it stays at:
            <Command>{s.dir ?? ''}</Command>
            {s.service && <>Its service file stays too: {s.service.file}</>}
          </p>
          <label className="small" htmlFor="ba-name">Type <b>{bot}</b> to remove it</label>
          <input id="ba-name" className="field wide" style={{ marginTop: 5 }} value={typed} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={e => setTyped(e.target.value)} />
        </Ask>
      )}

      {err && <div style={{ marginTop: 12 }}><ErrorBox error={err} /></div>}
      {did.length > 0 && <ul className="small muted wrap" style={{ margin: '12px 0 0', paddingLeft: 18 }}>{did.map(d => <li key={d}>{d}</li>)}</ul>}
      {watching && <div className="small muted" style={{ marginTop: 6 }}>{now - stoppedAt < WATCH_MS ? 'Watching that it stays stopped…' : 'Still stopped.'}</div>}
    </div>
  )
}

function Ask({ text, action, children, onYes, onNo, busy, disabled, danger }: {
  text: string; action: string; children?: React.ReactNode; onYes: () => void; onNo: () => void; busy: boolean; disabled?: boolean; danger?: boolean
}) {
  return (
    <div className="inset" role="group" aria-label={text} data-testid="ask">
      <div className="wrap"><b>{text}</b></div>
      {children}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className={danger ? 'btn danger-fill' : 'btn'} disabled={busy || disabled} onClick={onYes}>{busy ? '…' : action}</button>
        <button className="btn ghost" disabled={busy} onClick={onNo}>Cancel</button>
      </div>
    </div>
  )
}

/** Said in place of a bot's page, once it is gone. */
export function Removed({ bot, did }: { bot: string; did: string[] }) {
  return (
    <div className="card" data-testid="removed">
      <b>{bot} is removed</b>
      <ul className="small muted wrap" style={{ margin: '8px 0 14px', paddingLeft: 18 }}>{did.map(d => <li key={d}>{d}</li>)}</ul>
      <Link className="btn" to="/">All bots</Link>
    </div>
  )
}
