// Fleet: every bot on every host of the tailnet. /api/peers enumerates them; /api/fleet adds
// detail for this host only. An unreachable host is shown as such, never dropped.

import { api, modelMix, modelNotes, money, observedBeforeLaunch, relative, shortModel, type BotLink, type FleetBot, type Peer } from '../api.ts'
import { usePoll, navigate } from '../hooks.ts'
import { ErrorBox, Loading, Stat } from '../components/basics.tsx'
import { BotName, ChannelChips, LinkChips } from '../components/bot-badges.tsx'
import { Link } from '../components/bot-parts.tsx'
import { MachinePanel } from '../components/MachinePanel.tsx'
import { botChat } from '../bot-chat.ts'

// A bot on some host. `detail` is present only for local bots (from /api/fleet).
// `reachable`: whether its computer answers (a bot elsewhere).
interface HostBot { bot: string; host: string; running: boolean; local: boolean; detail?: FleetBot; hostAddr?: string; links?: BotLink[]; reachable?: boolean }

function BotCard({ b }: { b: HostBot }) {
  const href = `/bot/${encodeURIComponent(b.bot)}`
  // Local bots → in-dashboard detail page (SPA nav). Remote bots link OUT to that
  // bot's page on ITS host's dashboard, since the detail/files live on that host.
  const remoteHref = b.hostAddr ? `http://${b.hostAddr}:4300/bot/${encodeURIComponent(b.bot)}` : null
  const prevRun = observedBeforeLaunch(b.detail?.observedModelAt, b.detail?.uptimeSince)
  const inner = (
    <>
      {/* Wraps: the name is what it is all about, and gives way to no tag. */}
      <div className="row between" style={{ flexWrap: 'wrap', rowGap: 6 }}>
        <BotName bot={b.bot} host={b.host} dot />
        <div className="row" style={{ gap: 6 }}>
          {/* Sub-agents are in-process, so "running" alone hides the fact that a
              bot is driving several of them at once. Shown only when there are
              any — absent and zero must look the same (a remote host doesn't
              report this at all). */}
          {!!b.detail?.activeAgents && (
            <span className="tag" title="sub-agents running in this session">🤖 {b.detail.activeAgents}</span>
          )}
          {b.detail?.provider && (
            <span className={`tag ${b.detail.provider.error ? 'err' : 'warn'}`} title={b.detail.provider.error ?? 'runs on a local model, not on Claude'}>
              {b.detail.provider.name}{b.detail.provider.error ? ' · broken' : ''}
            </span>
          )}
          <span className={`tag ${b.running ? 'ok' : ''}`}>{b.running ? 'running' : 'stopped'}</span>
        </div>
      </div>
      {b.detail ? (
        <>
          <div className="small muted" style={{ marginTop: 8 }}>
            {/* OBSERVED beats DECLARED: `model` is only what BOT_CMD's --model
                flag says (almost nobody sets it), and it goes stale the instant
                a `/model` switch happens in the REPL — BOT_CMD never sees that.
                observedModel is read off the live transcript's newest turn, so
                it's what's actually running right now. A mismatch between the
                two is worth surfacing, not hiding. */}
            {/* A reading older than the current launch is the PREVIOUS run's model:
                dimmed, and the notes say "last run". */}
            {b.detail.observedModel ? (
              <span
                className={`mono-sm${prevRun ? ' faint' : ''}`}
                title={`${prevRun ? 'observed in the previous run' : 'observed on last turn'}${b.detail.observedModelAt ? ` · ${relative(b.detail.observedModelAt)}` : ''}`}
              >
                {shortModel(b.detail.observedModel)}
              </span>
            ) : (
              <span className="mono-sm">{shortModel(b.detail.model)}</span>
            )}
            {/* Everything that QUALIFIES the model above, in one dim group:
                that nothing is pinned ("system default"), that the declared flag
                disagrees, and — once the reading is old enough that a switch
                could have happened since — its age. Inline rather than in the
                tooltip above, because this page is read on a phone and nothing
                hovers there; a stale value that looks current is the one failure
                this field exists to prevent. */}
            {(() => {
              const notes = modelNotes(b.detail!.observedModel, b.detail!.model, b.detail!.observedModelAt, Date.now(), b.detail!.uptimeSince)
              return notes.length ? (
                <span className="tiny faint" title="how much to trust the model shown"> ({notes.join(' · ')})</span>
              ) : null
            })()}
            {b.detail.effort && b.detail.effort !== 'session-default' && (
              <> · <span className="mono-sm" title="reasoning effort (--effort)">{b.detail.effort}</span></>
            )}
            {b.detail.uptimeSince && <> · up {relative(b.detail.uptimeSince).replace(' ago', '')}</>}
          </div>
          <ChannelChips states={b.detail.channelStates} declared={b.detail.channels} delivery={b.detail.delivery} running={b.running} />
          {/* What this bot is serving — the dev server, the preview build. Only
              the local host can answer this; a remote bot's links live on its
              own host's dashboard, which its card already links out to. */}
          <LinkChips links={b.links ?? []} />
          <div className="row between" style={{ marginTop: 12 }}>
            <span className="tiny faint">today</span>
            <span className="mono-sm">{money(b.detail.costToday)}</span>
          </div>
          {/* Where today's money actually went, model by model. The line above
              is one number and the chip at the top is one model — neither shows
              a bot that spent the morning on Opus and the afternoon on Sonnet,
              which is exactly what a delegating bot does. 🤖 marks the share
              that ran inside sub-agents. Absent when the bot hasn't taken a turn
              today; nothing renders rather than a row of zeroes. */}
          {!!b.detail.modelsToday?.length && (
            <div className="tiny faint" style={{ marginTop: 4, lineHeight: 1.5 }} title="today's spend by model · 🤖 = share run by sub-agents">
              {modelMix(b.detail.modelsToday).join(' · ')}
            </div>
          )}
          {b.detail.error && <div className="err-box small" style={{ marginTop: 10 }}>{b.detail.error}</div>}
        </>
      ) : (
        <div className="tiny faint" style={{ marginTop: 10 }}>on {b.host}{remoteHref ? ' · open on that host ↗' : ' · detail lives on that host'}</div>
      )}
    </>
  )
  // The card opens the bot's page (a bot elsewhere: on its own host's dashboard); Chat sits
  // below it, outside the link, as the card's one button.
  const body = b.local ? (
    <a
      className="bot-card-open"
      href={href}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        navigate(href)
      }}
    >
      {inner}
    </a>
  ) // Cross-host: full navigation to the other host's dashboard (different origin).
    : remoteHref ? <a className="bot-card-open" href={remoteHref}>{inner}</a>
    : <div className="bot-card-open">{inner}</div>
  return <div className="card bot-card">{body}<BotCardActions b={b} /></div>
}

/** The card's Chat button, or why there is none. */
export function BotCardActions({ b }: { b: Pick<HostBot, 'bot' | 'host' | 'local' | 'reachable'> }) {
  const chat = botChat(b)
  return (
    <div className="bot-card-actions">
      {chat.href
        ? <Link className="btn slim" to={chat.href}>💬 Chat</Link>
        : <span className="tiny faint" data-testid="no-chat">{chat.why}</span>}
    </div>
  )
}

// Nothing here yet: what a bot is, and how to get one.
function FirstRun() {
  return (
    <div className="card" data-testid="first-run">
      <b>No bots on this machine yet</b>
      <p className="muted" style={{ margin: '8px 0 14px', maxWidth: 640 }}>
        A bot is a folder with an AGENTS.md (what it is for) and a memory, and a Claude Code session that keeps
        running in tmux. You reach it from Bot Mail and Talk here.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Link className="btn" to="/setup">Set up this machine</Link>
        <Link className="btn ghost" to="/new">New bot, without the steps</Link>
      </div>
    </div>
  )
}

function LocalBots({ bots, loaded }: { bots: HostBot[]; loaded: boolean }) {
  if (bots.length) return <div className="grid cols3">{bots.map(b => <BotCard key={`${b.bot}@${b.host}`} b={b} />)}</div>
  return loaded ? <><FirstRun /><MachinePanel /></> : <Loading what="Loading this host's bots" />
}

const NewBotButton = () => <Link className="btn slim" to="/new">New bot</Link>

function HostGroup({ peer, bots, loaded = true }: { peer: Peer; bots: HostBot[]; loaded?: boolean }) {
  return (
    <>
      <div className="row between" style={{ margin: '22px 0 10px' }}>
        <div className="row" style={{ gap: 9 }}>
          <span className={`dot ${peer.reachable ? 'ok' : 'err'}`} />
          <b className="mono-sm">@{peer.name}</b>
          <span className="tiny faint">
            {peer.self ? 'this host' : peer.hostname || peer.ip}{peer.os ? ` · ${peer.os}` : ''}
            {peer.rttMs !== null && peer.reachable ? ` · ${peer.rttMs}ms` : ''}
          </span>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <span className={`tag ${peer.reachable ? '' : 'err'}`}>
            {peer.reachable ? `${bots.length} bot${bots.length === 1 ? '' : 's'}` : 'unreachable'}
          </span>
          {peer.self
            ? <NewBotButton />
            // Bots are made on their own host, never across.
            : peer.reachable && <a className="linkish small" href={`http://${peer.ip || peer.hostname || peer.name}:4300/new`} title={`Opens ${peer.name}'s dashboard`}>New bot on {peer.name} ↗</a>}
        </div>
      </div>
      {peer.self ? <LocalBots bots={bots} loaded={loaded} /> : !peer.reachable && bots.length === 0 ? (
        <div className="empty">Host unreachable — its bots can’t be enumerated right now.</div>
      ) : (
        <div className="grid cols3">
          {bots.map(b => <BotCard key={`${b.bot}@${b.host}`} b={b} />)}
        </div>
      )}
    </>
  )
}

export function FleetView() {
  // /api/fleet (this host, fast) never waits for /api/peers, so a slow or unreachable remote host
  // can't hang the view.
  const fleetState = usePoll(() => api.fleet(), 20_000)
  const peersState = usePoll(() => api.peers(), 20_000)
  // Declared links for every local bot. NOT probed here: the fleet page would
  // otherwise fire a request per link per poll for bots you aren't looking at.
  // Chips render neutral, and the bot's own page is where "is it up" is asked.
  const linksState = usePoll(() => api.allLinks(), 60_000)

  // Block only on the fast local call; peers streams in after.
  if (!fleetState.data && !peersState.data) {
    return (
      <>
        <div className="row between" style={{ margin: '0 0 10px' }}><b className="mono-sm">this host</b><NewBotButton /></div>
        {fleetState.error ? <ErrorBox error={fleetState.error} /> : <Loading what="Loading the fleet" />}
      </>
    )
  }

  const peers = peersState.data
    ? [...peersState.data.peers].sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name))
    : []
  // /api/fleet also lists other hosts' bots (`remote`, named bot@host) for the
  // talk picker; this view draws those per host from /api/peers instead.
  const localBots = (fleetState.data?.bots ?? []).filter(b => !b.remote)
  const selfPeer = peers.find(p => p.self)

  // The local host group, from /api/fleet — shown even before discovery returns.
  const linksOf = new Map<string, BotLink[]>((linksState.data?.bots ?? []).map(b => [b.bot, b.links]))
  const localGroup = {
    peer: selfPeer,
    bots: localBots.map<HostBot>(b => ({
      bot: b.bot, host: selfPeer?.name ?? '', running: b.running, local: true, detail: b, links: linksOf.get(b.bot),
    })),
  }
  // Remote host groups, from discovery — appended as peers resolves.
  const remoteGroups = peers.filter(p => !p.self).map(peer => ({
    peer,
    bots: peer.bots.map<HostBot>(b => ({ bot: b.name, host: peer.name, running: b.status === 'RUNNING', local: false, hostAddr: peer.ip || peer.hostname || peer.name, reachable: peer.reachable })),
  }))

  const knownBots = localGroup.bots.length + remoteGroups.flatMap(g => g.bots).length
  const running = localGroup.bots.filter(b => b.running).length + remoteGroups.flatMap(g => g.bots).filter(b => b.running).length
  const discovering = !peersState.data

  return (
    <>
      {fleetState.error && <div style={{ marginBottom: 10 }}><ErrorBox error={`${fleetState.error} — showing the last good data`} /></div>}
      <div className="grid cols4 pairs">
        <Stat n={knownBots} k={discovering ? 'bots · this host' : 'bots on the network'} />
        <Stat n={running} k="running" tone={running === knownBots ? 'ok' : 'warn'} />
        <Stat
          n={discovering ? '…' : `${peers.filter(p => p.reachable).length}/${peers.length}`}
          k="hosts reachable"
        />
        <Stat n={money(fleetState.data?.totals.costToday ?? 0)} k="cost today · this host" />
      </div>

      {/* local host first, always; remote hosts stream in behind it */}
      {selfPeer
        ? <HostGroup peer={selfPeer} bots={localGroup.bots} loaded={!!fleetState.data} />
        : <LocalGroupFallback bots={localGroup.bots} loaded={!!fleetState.data} />}
      {remoteGroups.map(g => <HostGroup key={g.peer.name} peer={g.peer} bots={g.bots} />)}
      {discovering && <div className="empty" style={{ marginTop: 18 }}>Discovering other hosts on the tailnet…</div>}
    </>
  )
}

// Local group header when discovery hasn't returned yet (so we don't have the
// self peer's short name). Shows the bots immediately; the @host fills in when
// peers arrives and this is replaced by the full HostGroup.
function LocalGroupFallback({ bots, loaded }: { bots: HostBot[]; loaded: boolean }) {
  return (
    <>
      <div className="row between" style={{ margin: '22px 0 10px' }}>
        <div className="row" style={{ gap: 9 }}>
          <span className="dot ok" />
          <b className="mono-sm">this host</b>
        </div>
        <div className="row">
          <span className="tag">{bots.length} bot{bots.length === 1 ? '' : 's'}</span>
          <NewBotButton />
        </div>
      </div>
      <LocalBots bots={bots} loaded={loaded} />
    </>
  )
}
