// What the bot is really doing (BotBanner, above a bot page's tabs; BotHelp when it is broken), and start, stop, restart,
// (BotAdmin, "This bot", on its Settings tab) and remove (BotRemove, its "Danger zone", last on that tab). The page reads the state once (useBotState) and hands
// it to both.

import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { BotStatus, Command, Link, type useBotState } from './bot-parts.tsx'
import { BotHelp } from './BotHelp.tsx'
import { OLD_VERSION_TEXT, UpdateReadyTag } from './bot-badges.tsx'
import { usePoll } from '../hooks.ts'
import { useReach } from '../reach-page.ts'
import { usePeers } from '../useBotList.ts'
import { oldVersionFor } from '../../session/view.ts'
import { shortenHomePath } from '../../lib/core/home-path.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from 'cn'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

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
  // That the computer cannot be reached is said once, over the page (Unreachable.tsx).
  const error = useReach().down ? null : live.error
  if (s?.trouble) {
    return (
      <div className="bot-banner mb-3.5" data-testid="bot-banner">
        {error && <ErrorBox error={error} />}
        <BotHelp s={s} trouble={s.trouble} reload={live.reload} />
      </div>
    )
  }
  const down = !!s && (s.state === 'stopped' || s.state === 'stuck')
  // Disabled: its own banner, saying what it means and offering Enable.
  if (s?.disabled) {
    return (
      <Card className="bot-banner mb-3.5 gap-0 p-4" data-testid="bot-banner">
        {error && <ErrorBox error={error} />}
        <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="bot-tag" data-testid="bot-disabled">Disabled</Badge><span>Nothing starts {s.bot}: not a message, mail or a schedule.</span></div>
        <div className="mt-2"><EnableButton bot={s.bot} reload={live.reload} /></div>
      </Card>
    )
  }
  // Running and nothing wrong (or still looking): nothing to say, on any screen. The picture's status dot in the header says it.
  const quiet = !error && (!s || s.state === 'ready')
  if (quiet) return null
  const body = (
    <>
      {error && <ErrorBox error={error} />}
      {s ? <BotStatus s={s} /> : !live.gone && <div className="small muted">Looking…</div>}
      {s?.state === 'asleep' && <div className="mt-2"><WakeButton bot={s.bot} reload={live.reload} size="sm" /></div>}
      {s?.sleepWhy && <div className="small muted wrap mt-1.5" data-testid="sleep-why">Not asleep: {s.sleepWhy}.</div>}
      {/* Stopped or stuck with nothing more to say: the buttons are in Settings. */}
      {settings && down && (
        <div className="small mt-2"><Link to={settings}>Start, stop and restart are in Settings →</Link></div>
      )}
    </>
  )
  const frame = 'bot-banner mb-3.5'
  return down
    ? <Card className={cn(frame, 'gap-0 p-4')} data-testid="bot-banner">{body}</Card>
    : <div className={frame} data-testid="bot-banner">{body}</div>
}

/** The outcome of an action that outlasted its request. */
async function outcome(bot: string, what: string): Promise<{ did?: string[] }> {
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

/** "Running" / "Stopped" / "Stuck", in a word. */
export const stateWord = (state: string | undefined, disabled?: boolean): string => (!state ? 'Looking…' : disabled ? 'Disabled' : state === 'stopped' ? 'Stopped' : state === 'stuck' ? 'Stuck' : state === 'asleep' ? 'Sleeping' : 'Running')

/** Lets a disabled agent start again (session/lifecycle.ts enableBot). It does not start it: Start does. */
export function EnableButton({ bot, reload }: { bot: string; reload: () => unknown }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const enable = async () => {
    setBusy(true); setErr(null)
    try { await api.enableBot(bot) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); void reload() }
  }
  return (
    <>
      <Button disabled={busy} onClick={() => void enable()} data-testid="enable-bot">{busy ? 'Enabling…' : 'Enable'}</Button>
      {err && <div className="mt-2"><ErrorBox error={err} /></div>}
    </>
  )
}

/** Wake an agent that sleeps when idle (session/idle-sleep.ts). Its page shows it waking, then ready. */
export function WakeButton({ bot, reload, size }: { bot: string; reload: () => unknown; size?: 'sm' }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const wake = async () => {
    setBusy(true); setErr(null)
    try { await api.wakeBot(bot) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); void reload() }
  }
  return (
    <>
      <Button size={size} disabled={busy} onClick={() => void wake()} data-testid="wake-bot">{busy ? 'Waking…' : 'Wake'}</Button>
      {err && <div className="mt-2"><ErrorBox error={err} /></div>}
    </>
  )
}

export function BotAdmin({ bot, live, userHome }: { bot: string; live: LiveBot; userHome?: string }) {
  const { state: s, reload } = live
  const [ask, setAsk] = useState<'stop' | 'restart' | 'disable' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [did, setDid] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [stoppedAt, setStoppedAt] = useState(0)
  const [now, setNow] = useState(0)
  // Whether it runs old code, and whether a restart is queued for when it is idle.
  const brief = usePoll(api.bots, 5_000)
  const mine = brief.data?.bots.find(b => b.bot === bot && !b.remote)
  // Started on a different version than this computer runs now (nothing said when either is unknown).
  const peers = usePeers()
  const oldText = mine ? oldVersionFor(mine, peers.data?.peers.find(p => p.self)?.version) : null

  useEffect(() => {
    if (!stoppedAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [stoppedAt])

  const act = async (what: 'start' | 'stop') => {
    setBusy(what); setErr(null); setDid([]); setStoppedAt(0)
    try {
      const first = await api.botAction(bot, what)
      const r = first.pending ? await outcome(bot, what) : first
      setAsk(null)
      setDid(r.did ?? [])
      if (what === 'stop') { setStoppedAt(Date.now()); setNow(Date.now()) }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null); void reload() }
  }

  const disable = async () => {
    setBusy('disable'); setErr(null); setDid([]); setStoppedAt(0); setAsk(null)
    try { setDid((await api.disableBot(bot)).did) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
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

  const setService = async (enabled: boolean) => {
    setBusy('service'); setErr(null); setDid([]); setAsk(null)
    try {
      const first = await api.setBotService(bot, enabled)
      const result = first.pending ? await outcome(bot, 'service') : first
      setDid(result.did ?? [])
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { await reload(); setBusy(null) }
  }

  const queue = async (cancel: boolean) => {
    setErr(null)
    try { await api.restartWhenIdle(bot, cancel) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { brief.reload() }
  }

  const open = (what: typeof ask) => { setAsk(a => (a === what ? null : what)); setErr(null) }
  const running = s ? s.state !== 'stopped' : true
  const back = stoppedAt > 0 && running
  const watching = stoppedAt > 0 && !back
  return (
    <Card className="mb-[18px] gap-0 p-4" data-testid="bot-admin">
      {back && <div className="mb-2.5"><ErrorBox error={`Something started ${bot} again${s?.service ? ` (its ${s.service.manager} service is ${s.service.id})` : ''}.`} /></div>}

      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h2 className="text-base font-semibold">This agent</h2>
        <span className="text-sm text-muted-foreground" data-testid="bot-state-word">{stateWord(s?.state, s?.disabled)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {s?.disabled && <EnableButton bot={bot} reload={reload} />}
        {s && !running && !s.disabled && <Button disabled={!!busy} onClick={() => act('start')}>{busy === 'start' ? 'Starting…' : 'Start'}</Button>}
        {s?.state === 'asleep' && <WakeButton bot={bot} reload={reload} />}
        {s && running && !s.managed && <Button variant="outline" disabled={!!busy} onClick={() => open('stop')}>{busy === 'stop' ? 'Stopping…' : 'Stop'}</Button>}
        {s && !s.disabled && !s.managed && <Button variant="outline" disabled={!!busy} onClick={() => open('disable')} data-testid="disable-bot">{busy === 'disable' ? 'Disabling…' : 'Disable'}</Button>}
        {running && <Button variant="outline" disabled={!!busy} onClick={() => open('restart')}>{busy === 'restart' ? 'Restarting…' : 'Restart'}</Button>}
      </div>
      {s?.managed && <div className="small muted wrap mt-2.5">{s.managed}</div>}
      {s?.canSetService && (
        <div className="mt-2 flex min-h-11 items-center justify-between gap-2">
          <Label htmlFor="agent-start-at-login" className="min-h-11 flex-1">Start at login</Label>
          <Switch id="agent-start-at-login" checked={!!s.service} disabled={!!busy || !!s.job?.running} onCheckedChange={setService} />
        </div>
      )}

      {running && mine && (mine.updateReady || mine.restartWhenIdle || oldText) && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5" data-testid="update-ready-card">
          <UpdateReadyTag bot={mine} />
          <span className="small muted" data-testid="old-version">{oldText ?? OLD_VERSION_TEXT}</span>
          {mine.startedPath && <span className="small faint mono-sm break-all" data-testid="started-from">Started from the {mine.startedKind === 'binary' ? 'installed program' : 'source checkout'} at {shortenHomePath(mine.startedPath, userHome)}</span>}
          {mine.restartWhenIdle === 'waiting'
            ? <Button variant="outline" size="sm" onClick={() => queue(true)}>Cancel</Button>
            : !mine.restartWhenIdle && <Button size="sm" onClick={() => queue(false)}>Restart when idle</Button>}
        </div>
      )}

      {ask === 'restart' && (
        <Ask text={`Restart ${bot}? What it is doing is interrupted.`} action="Restart it" onYes={restart} onNo={() => setAsk(null)} busy={!!busy} />
      )}
      {ask === 'disable' && (
        <Ask text={`Disable ${bot}?`} action="Disable it" onYes={disable} onNo={() => setAsk(null)} busy={!!busy}>
          <p className="small muted wrap">It is stopped and kept off: nothing starts it, not a message, mail, a schedule or a restart, until you enable it. Its settings, folder and history stay.</p>
        </Ask>
      )}
      {ask === 'stop' && s && (
        <Ask text={`Stop ${bot}? What it is doing is interrupted.`} action="Stop it" onYes={() => act('stop')} onNo={() => setAsk(null)} busy={!!busy}>
          {s.service && <p className="small muted wrap">Its {s.service.manager} service ({s.service.id}) is unloaded too, so nothing starts it again now. At your next login it starts again, unless you delete {shortenHomePath(s.service.file, userHome)}.</p>}
        </Ask>
      )}
      {err && <div className="mt-3"><ErrorBox error={err} /></div>}
      {did.length > 0 && <ul className="small muted wrap mt-3 mb-0 mx-0 pl-[18px]">{did.map(d => <li key={d}>{d}</li>)}</ul>}
      {watching && <div className="small muted mt-1.5">{now - stoppedAt < WATCH_MS ? 'Watching that it stays stopped…' : 'Still stopped.'}</div>}
    </Card>
  )
}

/** The last thing on a bot's Settings: taking the bot off this machine. Asks first, and names the bot. */
export function BotRemove({ bot, live, userHome, onRemoved }: { bot: string; live: LiveBot; userHome?: string; onRemoved: (did: string[]) => void }) {
  const { state: s, reload } = live
  const [asking, setAsking] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (s?.managed) return null // another system runs it: BotAdmin says so, and it is not ours to remove
  const remove = async () => {
    setBusy(true); setErr(null)
    try {
      const first = await api.botAction(bot, 'remove', typed)
      const r = first.pending ? await outcome(bot, 'remove') : first
      onRemoved(r.did ?? [])
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); void reload() }
  }
  return (
    <Card className="mt-6 gap-0 border-destructive/40 p-4" data-testid="bot-danger-zone">
      <h2 className="text-base font-semibold text-destructive">Danger zone</h2>
      <p className="small muted mt-1 mb-3">Remove {bot} from this machine. Its folder stays on disk.</p>
      <div><Button variant="destructive" disabled={busy} onClick={() => { setAsking(a => !a); setTyped(''); setErr(null) }}>Remove {bot}…</Button></div>
      {asking && (
        <Ask text={`Remove ${bot}? Its folder stays on disk.`} action="Remove it" onYes={() => void remove()} onNo={() => setAsking(false)} busy={busy} disabled={typed !== bot} danger>
          <p className="small muted wrap">
            {bot} is stopped, and its declaration{s?.envPath ? ` (${shortenHomePath(s.envPath, userHome)})` : ''} is deleted. Its folder, memory and files are not touched; they stay at:
            <Command>{shortenHomePath(s?.dir ?? '', userHome)}</Command>
            {s?.service && <>Its service file stays too: {shortenHomePath(s.service.file, userHome)}</>}
          </p>
          <Label htmlFor="ba-name" className="mb-1.5">Type <b>{bot}</b> to remove it</Label>
          <Input id="ba-name" value={typed} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={e => setTyped(e.target.value)} />
        </Ask>
      )}
      {err && <div className="mt-3"><ErrorBox error={err} /></div>}
    </Card>
  )
}

function Ask({ text, action, children, onYes, onNo, busy, disabled, danger }: {
  text: string; action: string; children?: React.ReactNode; onYes: () => void; onNo: () => void; busy: boolean; disabled?: boolean; danger?: boolean
}) {
  return (
    <Card size="sm" className="mt-4 gap-0 bg-muted/40 px-3.5" role="group" aria-label={text} data-testid="ask">
      <div className="wrap"><b>{text}</b></div>
      {children}
      <div className="mt-3 flex gap-2">
        <Button variant={danger ? 'destructive' : 'default'} disabled={busy || disabled} onClick={onYes}>{busy ? '…' : action}</Button>
        <Button variant="outline" disabled={busy} onClick={onNo}>Cancel</Button>
      </div>
    </Card>
  )
}

/** Said in place of a bot's page, once it is gone. */
export function Removed({ bot, did }: { bot: string; did: string[] }) {
  return (
    <Card className="gap-0 p-4" data-testid="removed">
      <b>{bot} is removed</b>
      <ul className="small muted wrap mt-2 mb-3.5 mx-0 pl-[18px]">{did.map(d => <li key={d}>{d}</li>)}</ul>
      <Button asChild className="self-start"><Link to="/">All agents</Link></Button>
    </Card>
  )
}
