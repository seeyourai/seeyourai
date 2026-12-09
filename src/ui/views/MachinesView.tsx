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
import { api, computerState, relative, type HiddenComputer, type Peer, type WorkerInstance, type WorkerInstanceInfo } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { Section, SectionStack } from '../components/Section.tsx'
import { Empty, Panel, Stat } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'
import { HarnessPanel } from '../components/HarnessPanel.tsx'
import { BrainFolderPanel } from '../components/BrainFolderPanel.tsx'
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
  if (name.endsWith('@unverified')) return <><span>{name.slice(0, at)}</span><Badge variant="warn" title="Came from a machine this host does not recognise. The name is only a claim.">unverified sender</Badge></>
  if (at > 0) return <BotName bot={name.slice(0, at)} host={name.slice(at + 1)} picture />
  return <BotName bot={name} host={hostOf(name)} picture />
}

const stateTone = (s: string): 'ok' | 'destructive' | 'warn' =>
  s === 'processed' ? 'ok' : s === 'dropped' || s === 'failed' ? 'destructive' : 'warn'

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
  `Hide ${name}? This dashboard stops contacting it: no checks, no agents, no chat or mail to it, until you unhide it under Hidden. It stays hidden after a restart and when it comes back online.`

// One computer: online, or offline with when it was last seen and its last-known bots
// greyed. Any other computer can be hidden; an offline one can also be forgotten.
function ComputerCard({ peer, onChanged }: { peer: Peer; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <Card>
      <CardContent>
        <div className="row between">
          <div className="row gap-2">
            <span className={`dot ${peer.reachable ? 'ok' : 'err'}`} />
            <b>{peer.name}</b>
            {peer.self && <span className="tiny faint">this computer</span>}
          </div>
          <Badge variant="dashed">{peer.os}</Badge>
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
          <div className={cn('chips mt-[9px]', !peer.reachable && 'opacity-50')}>
            {peer.bots.map(b => (
              <Badge variant={b.status === 'RUNNING' ? 'ok' : 'dashed'} key={b.name}>{b.name}</Badge>
            ))}
          </div>
        )}
        {!peer.self && (
          <div className="row mt-3 gap-2 flex-wrap">
            {!peer.reachable && (
              <Button variant="outline" size="sm" disabled={busy} title="Listed again if it is ever seen on the tailnet"
                onClick={() => void run(FORGET_ASK(peer.name), () => api.forgetComputer(peer.name))}>Forget this computer</Button>
            )}
            <Button variant="outline" size="sm" disabled={busy} title="Not contacted until you unhide it"
              onClick={() => void run(HIDE_ASK(peer.name), () => api.hideComputer(peer.name, true))}>Hide</Button>
            {error && <span className="tiny text-err">{error}</span>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// A hidden computer on the Hidden list, with Unhide.
function HiddenRow({ computer, onChanged }: { computer: HiddenComputer; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <Item size="sm" className="flex-wrap rounded-none">
      <ItemContent className="min-w-0 flex-row flex-wrap items-center gap-x-3 gap-y-0.5">
        <b className="small">{computer.name}</b>
        <span className="tiny faint mono-sm">{computer.ip}{computer.os ? ` · ${computer.os}` : ''} · last seen {relative(computer.lastSeen)}</span>
      </ItemContent>
      {error && <span className="tiny text-err">{error}</span>}
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(null, () => api.hideComputer(computer.name, false))}>Unhide</Button>
    </Item>
  )
}

function formatGiB(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

const HARNESS_LABELS: readonly { key: keyof WorkerInstanceInfo['harnesses']; label: string }[] = [
  { key: 'claude', label: 'claude' },
  { key: 'antigravity', label: 'agy' },
  { key: 'grok', label: 'grok' },
  { key: 'codex', label: 'codex' },
  { key: 'ollama', label: 'ollama' },
]

export function WorkerCard({ worker, isOwner, onChanged }: { worker: WorkerInstance; isOwner: boolean; onChanged: () => void }) {
  const [confirmKind, setConfirmKind] = useState<'update' | 'restart' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [auditWarning, setAuditWarning] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const info = worker.info

  const refresh = async () => {
    setBusy('info')
    setNote(null)
    setAuditWarning(false)
    try {
      const { command } = await api.workerInfo(worker.name)
      setAuditWarning(command.auditWriteFailed === true)
      onChanged()
    } catch (e) {
      setNote({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  const runAction = async (request: { kind: 'update' | 'restart' } | { kind: 'agent'; agent: string; action: 'start' | 'stop' }) => {
    const { kind } = request
    setConfirmKind(null)
    setBusy(kind)
    setNote(null)
    setAuditWarning(false)
    try {
      const start = request.kind === 'agent' ? await api.workerAgent(worker.name, request.agent, request.action)
        : kind === 'update' ? await api.workerUpdate(worker.name) : await api.workerRestart(worker.name)
      let cmd = start.command
      setAuditWarning(cmd.auditWriteFailed === true)
      for (let i = 0; i < 41 && cmd.status !== 'done' && cmd.status !== 'failed'; i++) {
        const res = await api.workerCommand(worker.name, cmd.id, 15)
        cmd = res.command
        if (cmd.auditWriteFailed) setAuditWarning(true)
      }
      if (cmd.status === 'failed') {
        setNote({ tone: 'err', text: cmd.error ?? `${kind} failed` })
      } else if (cmd.status === 'done') {
        if (kind === 'update') {
          const r = (cmd.result ?? {}) as { oldVersion?: string; newVersion?: string; updated?: boolean; summary?: string }
          const text = r.oldVersion && r.newVersion
            ? (r.updated === false ? `Already up to date (v${r.newVersion})` : `Updated v${r.oldVersion} → v${r.newVersion}`)
            : (r.summary ?? 'Updated')
          setNote({ tone: 'ok', text })
        } else if (request.kind === 'agent') {
          setNote({ tone: 'ok', text: `${request.action === 'start' ? 'Started' : 'Stopped'} ${request.agent}` })
        } else {
          setNote({ tone: 'ok', text: 'Restarted dashboard service' })
        }
        onChanged()
      } else {
        setNote({ tone: 'err', text: 'Worker did not finish in time' })
      }
    } catch (e) {
      setNote({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card data-testid={`worker-card-${worker.name}`}>
      <CardContent>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 wrap-anywhere">
            <span className={`dot ${worker.connected ? 'ok' : 'err'}`} />
            <b>{worker.name}</b>
            {info && <span className="tiny faint mono-sm">v{info.version}</span>}
          </div>
          {info ? (
            <Badge variant="outline" className="whitespace-normal">{info.os.platform} {info.os.release}</Badge>
          ) : (
            <Badge variant="dashed">worker</Badge>
          )}
        </div>
        <div className="small muted mt-1.5">
          {worker.connected ? 'Connected' : worker.lastSeen ? `Last seen ${relative(new Date(worker.lastSeen).toISOString())}` : 'Waiting for worker'}
          {worker.job && <> · running job <span className="mono-sm">{worker.job}</span></>}
        </div>
        {info ? (
          <div className="mt-2.5 flex flex-col gap-1.5 text-xs text-dim">
            <div className="mono-sm flex flex-wrap gap-x-3 gap-y-1">
              <span>{info.cpuCores} cores</span>
              <span>{formatGiB(info.memory.freeBytes)} / {formatGiB(info.memory.totalBytes)} RAM free</span>
              <span>{info.disk ? `${formatGiB(info.disk.freeBytes)} disk free` : 'Disk free unavailable'}</span>
              <span>Up {formatUptime(info.uptimeSec)}</span>
            </div>
            <div className="chips">
              {HARNESS_LABELS.map(h => {
                const ok = info.harnesses[h.key]
                return (
                  <Badge key={h.key} variant={ok ? 'ok' : 'dashed'} title={ok ? 'Installed' : 'Missing'}>
                    {h.label}
                  </Badge>
                )
              })}
            </div>
            {info.agents.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {info.agents.map(a => {
                  const running = a.status === 'RUNNING'
                  const action = running ? 'stop' : 'start'
                  const label = running ? 'Stop' : 'Start'
                  return (
                    <li key={a.name} className="flex flex-wrap items-center gap-2">
                      <Badge variant={running ? 'ok' : 'dashed'}>{a.name} · {a.status.toLowerCase()}</Badge>
                      {isOwner && (
                        <Button variant="outline" size="sm" disabled={busy !== null}
                          aria-label={`${label} ${a.name}`}
                          onClick={() => void runAction({ kind: 'agent', agent: a.name, action })}>
                          {label}
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="tiny faint">No agents declared</div>
            )}
          </div>
        ) : (
          isOwner && <div className="text-xs text-faint mt-2">Waiting for system information</div>
        )}
        {isOwner && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void refresh()}>
              {busy === 'info' ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmKind('update')}>
              {busy === 'update' ? 'Updating…' : 'Update'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmKind('restart')}>
              {busy === 'restart' ? 'Restarting…' : 'Restart'}
            </Button>
          </div>
        )}
        {auditWarning && <div role="status" className="tiny mt-2 text-warn">Worker command audit write failed.</div>}
        {note && (
          <div role="status" className={`tiny mt-2 ${note.tone === 'err' ? 'text-err' : 'text-ok'}`}>
            {note.text}
          </div>
        )}
      </CardContent>

      <Dialog open={confirmKind !== null} onOpenChange={open => { if (!open) setConfirmKind(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmKind === 'update' ? `Update ${worker.name}?` : `Restart ${worker.name}?`}</DialogTitle>
            <DialogDescription>
              {confirmKind === 'update'
                ? `Runs seeyourai update to the newest official release on ${worker.name} and restarts its dashboard service.`
                : `Restarts the dashboard service on ${worker.name}.`}
              {' Retry after the job finishes if the worker is busy.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmKind(null)}>Cancel</Button>
            <Button size="sm" onClick={() => confirmKind && void runAction({ kind: confirmKind })}>
              {confirmKind === 'update' ? 'Update' : 'Restart'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

export function MachinesView() {
  const mail = usePoll(api.mail, 20_000)
  const peers = usePoll(api.peers, 60_000)
  const bots = usePoll(api.bots, 30_000)
  const workers = usePoll(api.workers, 15_000)
  const stats = networkStats(peers.data?.peers, bots.data?.bots)
  const { hostOf } = useHostMap()
  const [open, setOpen] = useState<string | null>(null)
  const workerList = workers.data?.workers ?? []
  const isOwner = workers.data?.isOwner === true

  return (
    <SectionStack>
      <div className="grid cols4 pairs" data-testid="network-stats">
        <Count c={stats.computers} k="computers online" />
        <Count c={stats.bots} k="agents online" />
      </div>
      <HarnessPanel />
      <BrainFolderPanel />
      <Section
        title="Computers"
        note={peers.data ? `${peers.data.peers.filter(p => p.reachable).length} / ${peers.data.peers.length} online` : undefined}
        testid="computers"
      >
        <div className="tiny faint">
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
                  <summary className="small muted min-h-11 cursor-pointer leading-[44px]">Hidden ({p.hidden.length})</summary>
                  <Card className="mt-2 gap-0 py-0">
                    <ItemGroup role={undefined} className="gap-0">
                      {p.hidden.map(c => <HiddenRow key={c.name} computer={c} onChanged={peers.reload} />)}
                    </ItemGroup>
                  </Card>
                </details>
              )}
            </>
          )}
        </Panel>
      </Section>

      {workerList.length > 0 && (
        <Section
          title="Worker instances"
          note={`${workerList.filter(w => w.connected).length} / ${workerList.length} connected`}
          testid="worker-instances"
        >
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-3">
            {[...workerList]
              .sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name))
              .map(w => <WorkerCard key={w.name} worker={w} isOwner={isOwner} onChanged={workers.reload} />)}
          </div>
        </Section>
      )}

      <Section title="Bot-to-bot mail">
        <Panel state={mail} what="Reading the mail log">
          {m => m.messages.length === 0 ? (
            <Empty>No mail traffic recorded.</Empty>
          ) : (
            <Card className="gap-0 py-0">
              <ItemGroup role={undefined} className="gap-0 divide-y divide-border">
                {[...m.messages].reverse().slice(0, 60).map(msg => {
                  const isOpen = open === msg.id
                  return (
                    <Item key={msg.id} size="sm" className="cursor-pointer flex-nowrap items-start rounded-none" onClick={() => setOpen(isOpen ? null : msg.id)}>
                      <span className="w-[84px] flex-none font-mono text-xs text-faint" title={new Date(msg.ts).toLocaleString()}>{relative(msg.ts)}</span>
                      <ItemContent className="min-w-0 gap-0">
                        <div className="row small gap-[7px] flex-wrap">
                          <MailParty name={msg.from} hostOf={hostOf} />
                          <span className="faint">→</span>
                          <MailParty name={msg.to} hostOf={hostOf} />
                          {msg.hops > 1 && <Badge variant="dashed">{msg.hops} hops</Badge>}
                          <Badge variant={stateTone(msg.state)}>{msg.state}</Badge>
                        </div>
                        {msg.subject && <div className="small mt-1">{msg.subject}</div>}
                        <div className={`small muted mt-1 ${isOpen ? 'whitespace-pre-wrap [word-break:break-word]' : 'overflow-hidden text-ellipsis whitespace-nowrap'}`}>
                          {msg.text}
                        </div>
                      </ItemContent>
                    </Item>
                  )
                })}
              </ItemGroup>
            </Card>
          )}
        </Panel>
      </Section>
    </SectionStack>
  )
}
