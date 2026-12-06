// Machines — how many computers and bots are up (the boxes that were on Home), this harness
// (its version and the Update button), every seeyourai computer on the tailnet (online, or seen
// before and offline, which can be forgotten; any of them can be hidden, and the hidden ones are
// listed apart with Unhide), and the mail bots send each other.
//
// Both panels are read-only renderings of endpoints that already existed. The
// message bodies are shown as TEXT and never as markup: this is content written
// by autonomous agents, which is exactly the sort of thing that should not be
// able to inject anything into the page that watches them. React escaping does
// that by default here, and that default is the point — it is not to be
// replaced with dangerouslySetInnerHTML for formatting's sake.

import { useState } from 'react'
import { api, computerState, relative, type HiddenComputer, type Peer } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Empty, Panel, Stat } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'
import { HarnessPanel } from '../components/HarnessPanel.tsx'
import { networkStats } from '../home-list.ts'

/** "2/3", and its colour: all up is green, some down amber. */
function Count({ c, k }: { c: { up: number; of: number } | null; k: string }) {
  return <Stat n={c ? `${c.up}/${c.of}` : '…'} k={k} tone={c ? (c.up === c.of ? 'ok' : 'warn') : undefined} />
}

// A mail from/to may ALREADY be qualified (bot@host, stamped on a cross-host
// send) or a bare local name. Render both as bot@host: split an existing
// qualifier, else resolve the host from discovery.
function MailParty({ name, hostOf }: { name: string; hostOf: (b: string) => string | null }) {
  const at = name.indexOf('@')
  // The harness sets this: it could not tell which machine the message came from.
  if (name.endsWith('@unverified')) return <><span>{name.slice(0, at)}</span><span className="tag text-warn" title="Came from a machine this host does not recognise. The name is only a claim.">unverified sender</span></>
  if (at > 0) return <BotName bot={name.slice(0, at)} host={name.slice(at + 1)} picture />
  return <BotName bot={name} host={hostOf(name)} picture />
}

const stateTone = (s: string): string =>
  s === 'processed' ? 'text-ok' : s === 'dropped' || s === 'failed' ? 'text-err' : 'text-warn'

// Forget and Hide, and Unhide on the Hidden list: one way to call them, and say a failure.
function useComputerAction(done: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (ask: string | null, act: () => Promise<unknown>) => {
    if (ask && !confirm(ask)) return
    setBusy(true)
    setError(null)
    try {
      await act()
      done()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

const FORGET_ASK = (name: string) =>
  `Forget ${name}? Do this for a computer that is gone for good. If it is seen on the tailnet again, it is listed again (hide it to keep it out).`
const HIDE_ASK = (name: string) =>
  `Hide ${name}? This dashboard stops contacting it: no checks, no bots, no chat or mail to it, until you unhide it under Hidden. It stays hidden after a restart and when it comes back online.`

// One computer: online, or offline with when it was last seen and its last-known bots
// greyed. Any other computer can be hidden; an offline one can also be forgotten.
function ComputerCard({ peer, onChanged }: { peer: Peer; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <div className="card">
      <div className="row between">
        <div className="row gap-2">
          <span className={`dot ${peer.reachable ? 'ok' : 'err'}`} />
          <b>{peer.name}</b>
          {peer.self && <span className="tiny faint">this computer</span>}
        </div>
        <span className="tag">{peer.os}</span>
      </div>
      <div className={`small mt-1.5 ${peer.reachable ? 'muted' : 'text-err'}`}>
        {computerState(peer)}
      </div>
      <div className="tiny faint mono-sm mt-1">
        {peer.ip}:{peer.port}
        {peer.reachable && typeof peer.rttMs === 'number' && <> · {peer.rttMs}ms</>}
        {peer.version && <> · v{peer.version}</>}
      </div>
      {peer.bots.length > 0 && (
        <div className={`chips mt-[9px] ${peer.reachable ? '' : 'opacity-50'}`}>
          {peer.bots.map(b => (
            <span className={`tag ${b.status === 'RUNNING' ? 'text-ok' : ''}`} key={b.name}>
              {b.name}
            </span>
          ))}
        </div>
      )}
      {!peer.self && (
        <div className="row mt-3 gap-2 flex-wrap">
          {!peer.reachable && (
            <button className="btn ghost slim" disabled={busy} title="Listed again if it is ever seen on the tailnet"
              onClick={() => void run(FORGET_ASK(peer.name), () => api.forgetComputer(peer.name))}>Forget this computer</button>
          )}
          <button className="btn ghost slim" disabled={busy} title="Not contacted until you unhide it"
            onClick={() => void run(HIDE_ASK(peer.name), () => api.hideComputer(peer.name, true))}>Hide</button>
          {error && <span className="tiny text-err">{error}</span>}
        </div>
      )}
    </div>
  )
}

// A hidden computer on the Hidden list, with Unhide.
function HiddenRow({ computer, onChanged }: { computer: HiddenComputer; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <div className="item">
      <b className="small">{computer.name}</b>
      <span className="tiny faint mono-sm">{computer.ip}{computer.os ? ` · ${computer.os}` : ''} · last seen {relative(computer.lastSeen)}</span>
      <span className="flex-1" />
      {error && <span className="tiny text-err">{error}</span>}
      <button className="btn ghost slim" disabled={busy} onClick={() => void run(null, () => api.hideComputer(computer.name, false))}>Unhide</button>
    </div>
  )
}

export function MachinesView() {
  const mail = usePoll(api.mail, 20_000)
  const peers = usePoll(api.peers, 60_000)
  const bots = usePoll(api.bots, 30_000)
  const stats = networkStats(peers.data?.peers, bots.data?.bots)
  const { hostOf } = useHostMap()
  const [open, setOpen] = useState<string | null>(null)

  return (
    <>
      <div className="grid cols4 pairs mb-1.5" data-testid="network-stats">
        <Count c={stats.computers} k="computers online" />
        <Count c={stats.bots} k="bots online" />
      </div>
      <HarnessPanel />
      <section data-testid="computers">
        <div className="h2">
          Computers
          {peers.data && <span className="tiny faint ml-2.5">{peers.data.peers.filter(p => p.reachable).length} / {peers.data.peers.length} online</span>}
        </div>
        <div className="tiny faint -mt-1 mb-2.5">
          Forget a computer that is gone for good: it is listed again if it is ever seen. Hide one this dashboard should leave alone: it is not contacted until you unhide it.
        </div>
        <Panel state={peers} what="Looking for computers">
          {p => (
            <>
              {p.peers.length === 0 ? (
                <Empty>No seeyourai computers found on the tailnet.</Empty>
              ) : (
                <div className="grid cols3">
                  {[...p.peers]
                    .sort((a, b) => Number(b.self) - Number(a.self) || Number(b.reachable) - Number(a.reachable) || a.name.localeCompare(b.name))
                    .map(peer => <ComputerCard key={`${peer.name}-${peer.ip}`} peer={peer} onChanged={peers.reload} />)}
                </div>
              )}
              {!!p.hidden?.length && (
                <details data-testid="hidden-computers" className="mt-3">
                  <summary className="small muted cursor-pointer">Hidden ({p.hidden.length})</summary>
                  <div className="card list mt-2">
                    {p.hidden.map(c => <HiddenRow key={c.name} computer={c} onChanged={peers.reload} />)}
                  </div>
                </details>
              )}
            </>
          )}
        </Panel>
      </section>

      <div className="h2">Bot-to-bot mail</div>
      <Panel state={mail} what="Reading the mail log">
        {m => m.messages.length === 0 ? (
          <Empty>No mail traffic recorded.</Empty>
        ) : (
          <div className="card list">
            {[...m.messages].reverse().slice(0, 60).map(msg => {
              const isOpen = open === msg.id
              return (
                <div key={msg.id} className="item items-start cursor-pointer" onClick={() => setOpen(isOpen ? null : msg.id)}>
                  <span className="when" title={new Date(msg.ts).toLocaleString()}>{relative(msg.ts)}</span>
                  <div className="flex-1 min-w-0">
                    <div className="row small gap-[7px] flex-wrap">
                      <MailParty name={msg.from} hostOf={hostOf} />
                      <span className="faint">→</span>
                      <MailParty name={msg.to} hostOf={hostOf} />
                      {msg.hops > 1 && <span className="tag">{msg.hops} hops</span>}
                      <span className={`tag ${stateTone(msg.state)}`}>{msg.state}</span>
                    </div>
                    {msg.subject && <div className="small mt-1">{msg.subject}</div>}
                    <div className={`small muted mt-1 ${isOpen ? 'whitespace-pre-wrap [word-break:break-word]' : 'overflow-hidden text-ellipsis whitespace-nowrap'}`}>
                      {msg.text}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Panel>
    </>
  )
}
