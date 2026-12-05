// Machines — how many computers and bots are up (the boxes that were on Home), this harness
// (its version and the Update button), the other harnesses on the tailnet, and the mail bots
// send each other.
//
// Both panels are read-only renderings of endpoints that already existed. The
// message bodies are shown as TEXT and never as markup: this is content written
// by autonomous agents, which is exactly the sort of thing that should not be
// able to inject anything into the page that watches them. React escaping does
// that by default here, and that default is the point — it is not to be
// replaced with dangerouslySetInnerHTML for formatting's sake.

import { useState } from 'react'
import { api, relative } from '../api.ts'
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
  if (name.endsWith('@unverified')) return <><span>{name.slice(0, at)}</span><span className="tag" style={{ color: 'var(--warn, #e0a030)' }} title="Came from a machine this host does not recognise. The name is only a claim.">unverified sender</span></>
  if (at > 0) return <BotName bot={name.slice(0, at)} host={name.slice(at + 1)} dot />
  return <BotName bot={name} host={hostOf(name)} dot />
}

const stateTone = (s: string): string =>
  s === 'processed' ? 'var(--ok)' : s === 'dropped' || s === 'failed' ? 'var(--err)' : 'var(--warn)'

export function MachinesView() {
  const mail = usePoll(api.mail, 20_000)
  const peers = usePoll(api.peers, 60_000)
  const bots = usePoll(api.bots, 30_000)
  const stats = networkStats(peers.data?.peers, bots.data?.bots)
  const { hostOf } = useHostMap()
  const [open, setOpen] = useState<string | null>(null)

  return (
    <>
      <div className="grid cols4 pairs" data-testid="network-stats" style={{ marginBottom: 6 }}>
        <Count c={stats.computers} k="computers online" />
        <Count c={stats.bots} k="bots online" />
      </div>
      <HarnessPanel />
      <div className="h2">Other harnesses on the network</div>
      <Panel state={peers} what="Discovering peers">
        {p => p.peers.length === 0 ? (
          <Empty>No other seeyourai instances found on the tailnet.</Empty>
        ) : (
          <div className="grid cols3">
            {p.peers.map(peer => (
              <div className="card" key={`${peer.name}-${peer.ip}`}>
                <div className="row between">
                  <div className="row" style={{ gap: 8 }}>
                    <span className={`dot ${peer.reachable ? 'ok' : 'off'}`} />
                    <b>{peer.hostname || peer.name}</b>
                  </div>
                  <span className="tag">{peer.os}</span>
                </div>
                <div className="tiny faint mono-sm" style={{ marginTop: 6 }}>
                  {peer.ip}:{peer.port}
                  {peer.rttMs !== null && <> · {peer.rttMs}ms</>}
                  {peer.version && <> · v{peer.version}</>}
                </div>
                {peer.bots.length > 0 && (
                  <div className="chips" style={{ marginTop: 9 }}>
                    {peer.bots.map(b => (
                      <span className="tag" key={b.name} style={{ color: b.status === 'RUNNING' ? 'var(--ok)' : undefined }}>
                        {b.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <div className="h2">Bot-to-bot mail</div>
      <Panel state={mail} what="Reading the mail log">
        {m => m.messages.length === 0 ? (
          <Empty>No mail traffic recorded.</Empty>
        ) : (
          <div className="card list">
            {[...m.messages].reverse().slice(0, 60).map(msg => {
              const isOpen = open === msg.id
              return (
                <div key={msg.id} className="item" style={{ alignItems: 'flex-start', cursor: 'pointer' }} onClick={() => setOpen(isOpen ? null : msg.id)}>
                  <span className="when" title={new Date(msg.ts).toLocaleString()}>{relative(msg.ts)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row small" style={{ gap: 7, flexWrap: 'wrap' }}>
                      <MailParty name={msg.from} hostOf={hostOf} />
                      <span className="faint">→</span>
                      <MailParty name={msg.to} hostOf={hostOf} />
                      {msg.hops > 1 && <span className="tag">{msg.hops} hops</span>}
                      <span className="tag" style={{ color: stateTone(msg.state) }}>{msg.state}</span>
                    </div>
                    {msg.subject && <div className="small" style={{ marginTop: 4 }}>{msg.subject}</div>}
                    <div
                      className="small muted"
                      style={{
                        marginTop: 4,
                        ...(isOpen
                          ? { whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
                          : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
                      }}
                    >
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
