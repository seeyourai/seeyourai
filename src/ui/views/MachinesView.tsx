// Computers — the overview of every computer: totals (online, jobs and clones running), then one compact
// card per computer (this one first, then workers and peers) that opens that computer's own page
// (ComputerPage.tsx), where its specs, AI setup, jobs and settings are. Here too: Hidden and Forget, the workers
// (Add worker, join links not used yet, updating them all). The panels about agents moved to Agent settings
// (AgentSettingsView.tsx), About you to its own page; the panels about one computer are on its page.
// Read-only renderings of endpoints that already existed; the "last 7 days" line is totalled by the jobs route.

import { useState, type ReactNode, useSyncExternalStore } from 'react'
import { jobsHref } from '../activity-view.ts'
import { Link } from '../components/bot-parts.tsx'
import { computerHref, computerStatus } from '../computer-page.ts'
import { cloudLabelsKey, computerLabel, hostLabel, LOCAL_WORKER, MAX_LOCAL_AT_ONCE, onCloudLabels } from '../../lib/core/local-worker.ts'
import { workerAlias } from '../computer-merge.ts'
import { api, computerState, relative, type HiddenComputer, type Peer, type RefusedMailSender, type WorkerCapacitySetting, type WorkerInspectResult, type WorkerInstance, type WorkerJoinRequest } from '../api.ts'
import { comparable, newestKnown, workerUpdateHiddenReason, workerUpdateLine, workerUpdateResult, workersToUpdateAll } from '../update-home.ts'
import { SelfUpdate, useSelfUpdate } from '../components/HomeUpdate.tsx'
import { AddWorkerDialog, untilTime } from '../components/AddWorker.tsx'
import { AddCloudDialog, CloudCard, CloudNotes } from '../components/CloudAccounts.tsx'
import { WhatsNew } from '../components/WhatsNew.tsx'
import { InsightsSection } from '../components/InsightsSection.tsx'
import { AiSetupSection, PeerAiSetup } from '../components/AiSetupSection.tsx'
import type { AiSetup } from '../../ai-setup/view.ts'
import { usePoll, type Async } from '../hooks.ts'
import { useMayReadClones } from '../useClones.ts'
import { factsOfInfo, heldInUse, inUseWords, limitsInUse, metNeeds, type Unreachable, unreachableWords } from '../../workers/view.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { Section, SectionStack } from '../components/Section.tsx'
import { Empty, ErrorBox, Panel, Stat } from '../components/basics.tsx'
import { RunsList } from '../components/RunsList.tsx'
import { COMMAND_TIMEOUT_MS, commandErrorWords, commandWaitWords } from '../../workers/view.ts'
import { HarnessPanel } from '../components/HarnessPanel.tsx'
import { OldBuildsRow } from '../components/OldBuildsRow.tsx'
import { AllowedHostsSection } from '../components/AllowedHostsSection.tsx'
import { TrustedReposSection } from '../components/TrustedReposSection.tsx'
import { LandingSection } from '../components/LandingSection.tsx'
import { TrustedComputerSwitch } from '../components/TrustedComputerSwitch.tsx'
import { AutoRouteSwitch } from '../components/AutoRouteSwitch.tsx'
import { ComputerTakesJobs, LocalTakesJobs } from '../components/TakesJobsSwitch.tsx'
import { QuietWatchSwitch } from '../components/QuietWatchSwitch.tsx'
import { atOnceOf, autoWords, shareOf } from '../local-jobs-words.ts'
import { Input } from '@/components/ui/input'
import { KeepTailscaleRow } from '../components/KeepTailscale.tsx'
import { OwnResponsibilityRow } from '../components/OwnResponsibilityRow.tsx'
import { runsOf, durationWords } from '../run-rows.ts'
import { bytes } from '../format.ts'
import { peerUpdateLine } from '../update-home.ts'
import { brand } from '../brand.ts'
import { summarize, totals, withThisComputer, THIS_COMPUTER, runningWords, trendWords, versionWords, type ComputerSummary, sharingLine } from '../computer-overview.ts'
import { BusyBars } from '../components/ComputerBusy.tsx'
import { BuzzPanel } from '../components/BuzzPanel.tsx'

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
/** A computer's name: on the list it opens the computer's own page; on that page it is plain. */
const NameLink = ({ to, children, here }: { to: string; children: ReactNode; here?: boolean }) =>
  here ? <b>{children}</b> : <Link to={to} className="font-semibold hover:underline" data-testid="computer-link">{children}</Link>

export function ComputerCard({ peer, localSetup, onChanged, worker, isOwner = false, newest = null, onWorkerChanged, here = false, ownVersion, selfName }: { selfName?: string; ownVersion?: string | null; here?: boolean; peer: Peer; localSetup: Async<AiSetup>; onChanged: () => void; worker?: WorkerInstance; isOwner?: boolean; newest?: string | null; onWorkerChanged?: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <Card data-testid={peer.self ? "local-computer-card" : undefined}>
      <CardContent>
        <div className="row between">
          <div className="row gap-2">
            <span className={`st ${peer.reachable ? 'ok' : worker?.connected ? 'warn' : 'err'}`} />
            <NameLink to={computerHref(peer.self ? LOCAL_WORKER : peer.name)} here={here}>{hostLabel(peer.name)}</NameLink>
            {hostLabel(peer.name) !== peer.name && <span className="text-xs text-faint" data-testid="computer-host">{peer.name}</span>}
            {peer.self && peer.name !== THIS_COMPUTER && <span className="text-xs text-faint">this computer</span>}
          </div>
          {peer.os && <span className="text-xs text-faint">{peer.os}</span>}
        </div>
        {/* One status line: online or not, its worker's connection, version and round trip. The address is on hover. */}
        {(() => {
          const st = computerStatus(peer, worker, undefined, peer.self ? null : ownVersion)
          return (
            <div className="mt-1.5" title={peer.port > 0 ? `${peer.ip}:${peer.port}` : undefined}>
              <div className={`text-sm tabular-nums ${st.tone === 'alarm' ? 'text-err' : 'text-dim'}`} data-testid="computer-status">{st.text}</div>
              {st.detail && <div className="text-xs tabular-nums text-faint" data-testid="computer-version">{st.detail}</div>}
            </div>
          )
        })()}
        {sharingLine(peer, selfName) && <div className="small muted mt-2 break-words" data-testid="computer-not-sharing">{sharingLine(peer, selfName)}</div>}
        {peer.bots.length > 0 && (
          <div className={cn('chips mt-2', !peer.reachable && 'opacity-50')}>
            {peer.bots.map(b => (
              <Badge variant={b.status === 'RUNNING' ? 'ok' : 'outline'} key={b.name}>{b.name}</Badge>
            ))}
          </div>
        )}
        {peer.self ? <InsightsSection /> : peer.reachable ? <InsightsSection computer={peer.name} title="Specs and space" /> : null}
        {/* One AI setup: this computer's, else the computer's own answer, else what its worker last reported. */}
        {peer.self ? <AiSetupSection setup={localSetup.data} pending={localSetup.loading} tiers />
          : peer.reachable ? <PeerAiSetup computer={peer.name} />
          : worker?.info ? <AiSetupSection setup={worker.info.aiSetup} legacy={worker.info.harnesses} note={worker.info.aiSetup ? `Reported ${relative(worker.info.aiSetup.readAt)}` : undefined} />
          : null}
        {worker && <WorkerCard worker={worker} isOwner={isOwner} newest={newest} onChanged={onWorkerChanged ?? onChanged} embedded here={here} alias={workerAlias(peer, worker)} />}
        {/* On its own page only: the switch is this computer's, read and changed by the owner here. */}
        {!peer.self && here && <QuietWatchSwitch name={peer.name} />}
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

// Mail this computer refused, because it came from a computer not on its list of trusted ones (access/mail-trust).
function RefusedMail({ senders }: { senders: RefusedMailSender[] }) {
  const total = senders.reduce((n, s) => n + (Number(s.count) || 0), 0)
  return (
    <Card className="mt-3 gap-1 px-4 py-3" data-testid="mail-refused">
      <p className="small">
        <strong>Mail refused: {total}</strong> from {senders.length} computer{senders.length === 1 ? '' : 's'} this one does not trust
      </p>
      {senders.map(s => (
        <p className="small muted" key={`${s.name}-${s.ip}`}>
          {s.name || s.ip}{s.name ? ` (${s.ip})` : ''} · {s.count} · last {relative(new Date(s.lastAt).toISOString())}, for {s.lastTo}
        </p>
      ))}
      <p className="tiny faint">
        If one is yours, let it in with Add computer on the Access page, or on this computer: <code>seeyourai auth hosts add &lt;name&gt;</code>. Otherwise leave it: its mail never reaches an agent.
      </p>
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
        <span className="text-xs text-faint tabular-nums">{computer.ip}{computer.os ? ` · ${computer.os}` : ''} · last seen {relative(computer.lastSeen)}</span>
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

/** What Inspect brought back: the facts in one line, then the log tail as plain text (never markup). */
function InspectPanel({ inspect: i, onClose }: { inspect: WorkerInspectResult; onClose: () => void }) {
  const check = i.selfCheck ? `self-check ${i.selfCheck.status} on v${i.selfCheck.version}` : 'no self-check yet'
  return (
    <div className="mt-2.5 rounded-md border border-line p-2.5 text-xs" data-testid="worker-inspect-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>Inspect</b>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-dim tabular-nums">
        <span>v{i.version}</span>
        <span>{check}</span>
        {i.disk && <span>{`${formatGiB(i.disk.freeBytes)} / ${formatGiB(i.disk.totalBytes)} disk free`}</span>}
        <span>{i.jobRunning ? 'A job is running' : 'No job running'}{i.paused ? ' · paused' : ''}</span>
        <span>Up {formatUptime(i.uptimeSec)}</span>
        <span>Checked {relative(new Date(i.collectedAt).toISOString())}</span>
      </div>
      {i.selfCheck?.reason && <div className="mt-1 text-err">{i.selfCheck.reason}</div>}
      <div className="mt-1 text-dim">
        Agents: {i.agents.length ? i.agents.map(a => `${a.name} (${a.status.toLowerCase()})`).join(', ') : 'none'}
      </div>
      <div className="text-xs text-faint mt-1.5">Last {i.log.length} lines of its manage log, secrets redacted{i.truncated ? ', shortened to fit' : ''}</div>
      <pre className="mono-sm mt-1 max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere">{i.log.length ? i.log.join('\n') : '(empty)'}</pre>
    </div>
  )
}

/** "Cannot reach git.example.com since 14:05": repo jobs of that host go to other computers for now. */
function CannotReach({ list }: { list?: Unreachable[] }) {
  const words = unreachableWords(list, Date.now())
  return words && <div role="status" className="small mt-1.5 text-warn [overflow-wrap:anywhere]" data-testid="cannot-reach">{words[0]!.toUpperCase()}{words.slice(1)}</div>
}

/**
 * A worker. On its own it is a card; `embedded` (the same machine is listed as a computer) it is the
 * Worker section of that computer's card, and `alias` is the name the owner gave it when it differs.
 */
export function WorkerCard({ worker, isOwner, newest = null, onChanged, embedded = false, alias = null, here = false }: { worker: WorkerInstance; isOwner: boolean; newest?: string | null; onChanged: () => void; embedded?: boolean; alias?: string | null; here?: boolean }) {
  const [confirmKind, setConfirmKind] = useState<'update' | 'restart' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [auditWarning, setAuditWarning] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  // While a command waits: "Waiting for <worker> to connect…" until it is taken, then "Updating…" and so on.
  const [waitWords, setWaitWords] = useState<string | null>(null)
  const info = worker.info
  const [inspected, setInspected] = useState<WorkerInspectResult | null>(null)

  // Read-only: no confirmation. A worker on an older release is refused with "update it first" by the computer.
  const inspect = async () => {
    setBusy('inspect')
    setNote(null)
    setAuditWarning(false)
    try {
      const { inspect, command } = await api.workerInspect(worker.name)
      setAuditWarning(command.auditWriteFailed === true)
      setInspected(inspect)
    } catch (e) {
      setNote({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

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

  const runAction = async (request: { kind: 'update' | 'restart' | 'resume' } | { kind: 'agent'; agent: string; action: 'start' | 'stop' }) => {
    const { kind } = request
    setConfirmKind(null)
    setBusy(kind)
    setNote(null)
    setAuditWarning(false)
    try {
      const start = request.kind === 'agent' ? await api.workerAgent(worker.name, request.agent, request.action)
        : kind === 'update' ? await api.workerUpdate(worker.name) : kind === 'resume' ? await api.workerResume(worker.name) : await api.workerRestart(worker.name)
      let cmd = start.command
      setAuditWarning(cmd.auditWriteFailed === true)
      setWaitWords(commandWaitWords(kind, cmd.status, start.connected, worker.name))
      // The computer fails a command its worker never took after COMMAND_TIMEOUT_MS; a minute more before this gives up.
      const giveUpAt = Date.now() + COMMAND_TIMEOUT_MS + 60_000
      while (cmd.status !== 'done' && cmd.status !== 'failed' && Date.now() < giveUpAt) {
        const res = await api.workerCommand(worker.name, cmd.id, 15)
        cmd = res.command
        setWaitWords(commandWaitWords(kind, cmd.status, res.connected, worker.name))
        if (cmd.auditWriteFailed) setAuditWarning(true)
      }
      if (cmd.status === 'failed') {
        setNote({ tone: 'err', text: commandErrorWords(cmd.error, worker.name, cmd.reason) })
      } else if (cmd.status === 'done') {
        if (kind === 'update') {
          setNote(workerUpdateResult(cmd))
        } else if (request.kind === 'agent') {
          setNote({ tone: 'ok', text: `${request.action === 'start' ? 'Started' : 'Stopped'} ${request.agent}` })
        } else if (kind === 'resume') {
          setNote({ tone: 'ok', text: 'Resumed: it is checking again before it takes jobs' })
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
      setWaitWords(null)
    }
  }

  // Stable element types (never components made per render, which would remount the card's contents).
  const Wrap = embedded ? 'div' : Card
  const Body = embedded ? 'div' : CardContent
  return (
    <Wrap data-testid={`worker-card-${worker.name}`} className={embedded ? 'mt-3 border-t border-line pt-3' : undefined}>
      <Body>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 wrap-anywhere">
            {!embedded && <span className={`st ${worker.connected ? 'ok' : 'err'}`} />}
            {embedded ? <b>Worker</b> : <NameLink to={computerHref(worker.name)} here={here}>{computerLabel(worker.name)}</NameLink>}
            {!embedded && computerLabel(worker.name) !== worker.name && <span className="text-xs text-faint">worker name: {worker.name}</span>}
            {embedded && alias && <span className="text-xs text-faint" data-testid="worker-alias">worker name: {alias}</span>}
            {info && !embedded && <span className="text-xs text-faint tabular-nums">v{info.version}</span>}
          </div>
          {info ? (
            embedded ? null : <span className="text-xs text-faint">{info.os.platform} {info.os.release}</span>
          ) : (
            <Badge variant="outline">worker</Badge>
          )}
        </div>
        {(() => {
          const offer = workerUpdateLine(worker, newest, isOwner)
          return offer && (
            <div className="small mt-1.5 flex flex-wrap items-center gap-2" data-testid="worker-behind">
              <span className="text-warn">{offer.text}</span>
              <WhatsNew from={offer.from} to={offer.to} />
            </div>
          )
        })()}
        {worker.selfCheck?.text && (
          <div className={`small mt-1.5 ${worker.selfCheck.status === 'failed' ? 'text-err' : 'muted'}`} data-testid="worker-self-check">
            {worker.selfCheck.text}
          </div>
        )}
        {worker.autoUpdate?.text && (
          <div className={`small mt-1.5 [overflow-wrap:anywhere] ${worker.autoUpdate.status === 'failed' || worker.autoUpdate.status === 'held' ? 'text-err' : 'muted'}`} data-testid="worker-auto-update">
            Auto-update: {worker.autoUpdate.text}
          </div>
        )}
        {(() => {
          // Embedded, the computer's status line already says connected or not: this line says only what it is doing.
          const doing = [
            worker.job && (worker.slots ?? 1) <= 1 && !worker.capacity?.auto ? <span key="job">running job {worker.job}</span> : null,
            (worker.slots ?? 1) > 1 || worker.capacity?.auto ? <span key="slots" data-testid="worker-slots-busy">{workerSlotsBusy(worker)}</span> : null,
          ].filter(Boolean)
          const state = embedded ? null : worker.connected ? 'Connected' : worker.lastSeen ? `Last seen ${relative(new Date(worker.lastSeen).toISOString())}` : 'Waiting for worker'
          const parts = [state, ...doing].filter(Boolean)
          return parts.length > 0 && (
            <div className="mt-1.5 text-sm text-dim tabular-nums">
              {parts.map((p, n) => <span key={n}>{n > 0 && ' · '}{p}</span>)}
            </div>
          )
        })()}
        <CannotReach list={worker.unreachable} />
        {(() => {
          const most = worker.connected && worker.capacity ? heldInUse(worker.capacity, worker.info) : null
          return most !== null && (
            <div role="status" className="small mt-1.5 text-warn" data-testid="worker-in-use">
              {inUseWords(`${worker.name} (since ${timeOf(worker.info!.inUse!.since)})`, most).replace(/^s/, 'S')}.
            </div>
          )
        })()}
        <WorkerSlotsRow worker={worker} isOwner={isOwner} onChanged={onChanged} />
        {info ? (
          <div className="mt-2.5 flex flex-col gap-1.5 text-xs text-dim">
            <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
              <span>{info.cpuCores} cores</span>
              <span>{formatGiB(info.memory.freeBytes)} / {formatGiB(info.memory.totalBytes)} RAM free</span>
              {info.disk && <span>{formatGiB(info.disk.freeBytes)} disk free</span>}
              <span>Up {formatUptime(info.uptimeSec)}</span>
            </div>
            {info.agents.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {info.agents.map(a => {
                  const running = a.status === 'RUNNING'
                  const action = running ? 'stop' : 'start'
                  const label = running ? 'Stop' : 'Start'
                  return (
                    <li key={a.name} className="flex flex-wrap items-center gap-2">
                      <Badge variant={running ? 'ok' : 'outline'}>{a.name} · {a.status.toLowerCase()}</Badge>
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
            ) : null}
          </div>
        ) : (
          isOwner && <div className="text-xs text-faint mt-2">Waiting for system information</div>
        )}
        {/* Embedded, the computer's card has the one AI setup list. */}
        {!embedded && (info || worker.connected) && <AiSetupSection setup={info?.aiSetup} legacy={info?.harnesses} pending={worker.connected && !info}
          note={info?.aiSetup ? `Reported ${relative(info.aiSetup.readAt)}` : undefined} />}
        {isOwner && (
          <div className="mt-3 flex flex-wrap gap-2">
            {worker.selfCheck?.status === 'failed' && (
              <Button size="sm" disabled={busy !== null} onClick={() => void runAction({ kind: 'resume' })} data-testid="worker-resume">
                {busy === 'resume' ? (waitWords ?? 'Resuming…') : 'Resume'}
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void refresh()}>
              {busy === 'info' ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void inspect()} data-testid="worker-inspect">
              {busy === 'inspect' ? 'Inspecting…' : 'Inspect'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmKind('update')}>
              {busy === 'update' ? (waitWords ?? 'Updating…') : 'Update'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmKind('restart')}>
              {busy === 'restart' ? (waitWords ?? 'Restarting…') : 'Restart'}
            </Button>
          </div>
        )}
        <ComputerTakesJobs name={worker.name} label={worker.name} off={worker.off} running={worker.running} isOwner={isOwner} onChanged={onChanged} />
        <AutoRouteSwitch name={worker.name} label={worker.name} on={worker.autoRoute} isOwner={isOwner} onChanged={onChanged} />
        <TrustedComputerSwitch name={worker.name} label={worker.name} isOwner={isOwner} />
        {!isOwner && <div className="tiny faint mt-3" data-testid="worker-update-why">{workerUpdateHiddenReason(isOwner)}</div>}
        {waitWords?.startsWith('Waiting') && (
          <div role="status" className="tiny mt-2 text-warn" data-testid="worker-command-waiting">
            {waitWords} The command runs when it does, or fails after {COMMAND_TIMEOUT_MS / 60_000} minutes.
          </div>
        )}
        {inspected && <InspectPanel inspect={inspected} onClose={() => setInspected(null)} />}
        {auditWarning && <div role="status" className="tiny mt-2 text-warn">Worker command audit write failed.</div>}
        {note && (
          <div role="status" className={`tiny mt-2 [overflow-wrap:anywhere] ${note.tone === 'err' ? 'text-err' : 'text-ok'}`}>
            {note.text}
          </div>
        )}
        <div className="mt-3"><RunsList filter={{ worker: worker.name }} hide="computer" testid={`computer-runs-${worker.name}`} /></div>
      </Body>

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
    </Wrap>
  )
}

/**
 * "Update all workers": for the owner, when at least one connected worker is behind the newest known
 * release. One confirm, then the same update command each worker's own Update button sends, one
 * worker at a time, with each worker's result line as it comes. Not the owner: nothing.
 */
export function UpdateAllWorkers({ workers, newest, isOwner, onChanged }: { workers: readonly WorkerInstance[]; newest: string | null; isOwner: boolean; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const [waitWords, setWaitWords] = useState<string | null>(null)
  const [results, setResults] = useState<{ name: string; tone: 'ok' | 'err'; text: string }[]>([])
  const names = workersToUpdateAll(workers, newest, isOwner)
  if (!isOwner || (names.length === 0 && running === null && results.length === 0)) return null

  const updateAll = async () => {
    const todo = [...names]
    setConfirming(false)
    setResults([])
    for (const name of todo) {
      setRunning(name)
      let result: { tone: 'ok' | 'err'; text: string }
      try {
        const start = await api.workerUpdate(name)
        let cmd = start.command
        setWaitWords(commandWaitWords('update', cmd.status, start.connected, name))
        // As each worker's own Update: the computer fails a command not taken after COMMAND_TIMEOUT_MS; a minute more here.
        const giveUpAt = Date.now() + COMMAND_TIMEOUT_MS + 60_000
        while (cmd.status !== 'done' && cmd.status !== 'failed' && Date.now() < giveUpAt) {
          const res = await api.workerCommand(name, cmd.id, 15)
          cmd = res.command
          setWaitWords(commandWaitWords('update', cmd.status, res.connected, name))
        }
        result = cmd.status === 'failed' ? { tone: 'err', text: commandErrorWords(cmd.error, name, cmd.reason) } : workerUpdateResult(cmd)
      } catch (e) {
        result = { tone: 'err', text: e instanceof Error ? e.message : String(e) }
      }
      setResults(r => [...r, { name, ...result }])
      onChanged()
    }
    setRunning(null)
    setWaitWords(null)
  }

  return (
    <div data-testid="update-all-workers">
      {names.length > 0 && running === null && (
        <Button size="sm" onClick={() => setConfirming(true)} data-testid="update-all-workers-button">
          Update all workers ({names.length})
        </Button>
      )}
      {running !== null && (
        <div role="status" className="small muted" data-testid="update-all-workers-running">
          {waitWords?.startsWith('Waiting') ? waitWords : `Updating ${running}…`}
        </div>
      )}
      {results.map(r => (
        <div key={r.name} role="status" className={`tiny mt-1 [overflow-wrap:anywhere] ${r.tone === 'err' ? 'text-err' : 'text-ok'}`} data-testid={`update-all-result-${r.name}`}>
          {r.name}: {r.text}
        </div>
      ))}
      <Dialog open={confirming} onOpenChange={open => { if (!open) setConfirming(false) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Update ${names.length} worker${names.length === 1 ? '' : 's'} now?`}</DialogTitle>
            <DialogDescription>
              {`Runs seeyourai update to the newest official release on ${names.join(', ')}, one at a time, and restarts each one's dashboard service. A worker busy with a job says so; update it again after the job finishes.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void updateAll()}>Update</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Jobs on this computer itself, with no worker enrolled: off until the owner turns it on (on by default when trusted); Auto decides how many at once, up to the owner's count. */
export function LocalJobsPanel() {
  const poll = usePoll(api.localJobs, 15_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ memoryPct?: string; cpuPct?: string; maxAtOnce?: string }>({})
  // An older computer, or one that is not answering, has no such setting: nothing to show.
  const st = poll.data
  if (!st) return null
  const change = async (patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number }) => {
    setBusy(true)
    setError(null)
    try {
      await api.setLocalJobs(patch)
      setDraft({})
      poll.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const numberInput = (key: 'memoryPct' | 'cpuPct' | 'maxAtOnce', label: string, aria: string, min: number, max: number, step: number, read: (text: string) => number | null) => (
    <label className="row gap-1 tiny faint">
      {label}
      <Input type="number" min={min} max={max} step={step} inputMode="numeric" className="min-h-11 w-20" aria-label={aria} data-testid={`local-jobs-${key}`}
        disabled={busy || !st.isOwner} value={draft[key] ?? String(st[key])}
        onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
        onBlur={() => { const v = draft[key] === undefined ? null : read(draft[key]!); if (v !== null && v !== st[key]) void change({ [key]: v }); else setDraft(d => ({ ...d, [key]: undefined })) }} />
      {key !== 'maxAtOnce' && '%'}
    </label>
  )
  return (
    <Section title="Jobs on this computer" note={st.enabled ? (st.running.length ? `${st.running.length} running` : 'on') : 'off'} testid="local-jobs">
      <Card>
        <CardContent>
          <div>
            <div className="small muted">
              Let this computer run jobs itself, in a folder of their own, inside Claude Code's sandbox (Claude and Ollama jobs only). No second computer is needed.
              {st.trusted ? ' This computer is trusted: on unless you turn it off, and your agents may start jobs here too.' : ' Only you can start one: an agent cannot.'}
              {!st.isOwner && ' Only the owner can change this.'}
            </div>
          </div>
          <LocalTakesJobs state={st} onChanged={poll.reload} />
          {st.enabled && (
            <div className="mt-3" data-testid="local-jobs-auto">
              <div className="small">{autoWords(st)}</div>
              <div className="tiny faint">A new job starts only while memory in use and the load stay under these shares with one more job (about 2 GB and one core) added, and never more than the count at once; the rest wait, and say why.</div>
              <CannotReach list={st.unreachable} />
              {st.waiting && <div role="status" className="tiny mt-1 text-warn" data-testid="local-jobs-waiting">{st.waiting}</div>}
              <div className="row mt-2 gap-3 flex-wrap">
                {numberInput('maxAtOnce', 'Jobs at once, up to', 'Most jobs this computer runs at once', 1, MAX_LOCAL_AT_ONCE, 1, atOnceOf)}
                {numberInput('memoryPct', 'Memory', 'Memory share, percent', 10, 95, 5, shareOf)}
                {numberInput('cpuPct', 'CPU', 'CPU share, percent', 10, 95, 5, shareOf)}
              </div>
            </div>
          )}
          {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
          {st.enabled && <AutoRouteSwitch name={st.worker} label="this computer" on={st.autoRoute} isOwner={st.isOwner} onChanged={poll.reload} />}
          <TrustedComputerSwitch name={st.worker} label="this computer" isOwner={st.isOwner} onChanged={poll.reload} />
          <div className="mt-3"><RunsList filter={{ worker: st.worker }} hide="computer" title="Runs here" testid="local-runs" /></div>
        </CardContent>
      </Card>
    </Section>
  )
}

/** Install-wide: do the workers follow this computer's release on their own? The owner changes it. */
/** "2 of up to 10 running · memory 41% · CPU 12%": what a worker that takes several jobs at once is doing; empty for one that takes one. */
export function workerSlotsBusy(w: Pick<WorkerInstance, 'slots' | 'busy' | 'capacity' | 'info'>): string {
  const cap = w.slots ?? 1
  const i = w.info
  const free = i ? (i.memoryAvailableBytes ?? i.memory.freeBytes) : null
  const mem = i && free !== null && i.memory.totalBytes > 0 ? ` · memory ${Math.round(Math.max(0, 1 - free / i.memory.totalBytes) * 100)}%` : ''
  const cpu = i && typeof i.load1 === 'number' && i.cpuCores > 0 ? ` · CPU ${Math.round(i.load1 / i.cpuCores * 100)}%` : ''
  return `${Math.min(w.busy ?? 0, cap)} of ${w.capacity?.auto ? 'up to ' : ''}${cap} running${mem}${cpu}`
}

const timeOf = (t: number): string => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** How a worker takes jobs: Auto (by memory, CPU and free disk) or a fixed number; the most it takes at once; and the most while someone is using it. The owner changes it; anyone else reads it. */
function WorkerSlotsRow({ worker, isOwner, onChanged }: { worker: WorkerInstance; isOwner: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!worker.capacity) return null // an older computer does not know of capacity
  const c = worker.capacity
  const change = async (patch: Partial<WorkerCapacitySetting>) => {
    setBusy(true)
    setError(null)
    try { await api.setWorkerCapacity(worker.name, patch); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const numbers = Array.from({ length: 10 }, (_, i) => i + 1)
  const select = 'min-h-11 rounded-md border border-line bg-transparent px-2'
  return (
    <div className="small muted mt-1.5" data-testid="worker-slots">
      <div className="row gap-2 flex-wrap">
        <label className="row gap-2">
          Jobs at once
          <select className={select} aria-label={`How ${worker.name} takes jobs`} data-testid="worker-slots-mode" disabled={busy || !isOwner}
            value={c.auto ? 'auto' : String(c.cap)} onChange={e => void change(e.target.value === 'auto' ? { auto: true } : { auto: false, cap: Number(e.target.value) })}>
            <option value="auto">Auto</option>
            {numbers.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        {c.auto && (
          <label className="row gap-2">
            up to
            <select className={select} aria-label={`Most jobs ${worker.name} takes at once`} data-testid="worker-slots-cap" disabled={busy || !isOwner}
              value={c.cap} onChange={e => void change({ cap: Number(e.target.value) })}>
              {numbers.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        {c.inUseCap !== undefined && (
          <label className="row gap-2">
            while someone is using it
            <select className={select} aria-label={`Most jobs ${worker.name} takes while someone is using it`} data-testid="worker-slots-in-use" disabled={busy || !isOwner}
              value={c.inUseCap} onChange={e => void change({ inUseCap: Number(e.target.value) })}>
              <option value={0}>no limit</option>
              {numbers.map(n => <option key={n} value={n}>at most {n}</option>)}
            </select>
          </label>
        )}
        {!isOwner && <span className="tiny faint">Only the owner can change this.</span>}
      </div>
      {c.auto && <div className="tiny faint mt-1">Takes another job while memory stays under {c.memoryPct}%, CPU under {c.cpuPct}% and {c.minFreeDiskGb} GB of disk is free.</div>}
      {limitsInUse(c) && (
        <div className="tiny faint mt-1">
          In use: a key or the mouse in the last 10 minutes. Jobs that already run go on.
          {worker.info && worker.info.inUse === undefined && ' It follows this only after an update of this computer.'}
          {worker.info?.os.platform !== undefined && worker.info.os.platform !== 'macOS' && ' On Linux only a GNOME desktop can tell.'}
        </div>
      )}
      {error && <div role="status" className="tiny mt-1 text-err">{error}</div>}
    </div>
  )
}

function WorkerAutoUpdateRow({ enabled, isOwner, onChanged }: { enabled: boolean; isOwner: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (on: boolean) => {
    setBusy(true)
    setError(null)
    try { await api.setWorkerAutoUpdate(on); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return (
    <div data-testid="worker-auto-update-setting">
      <div className="row between gap-3">
        <div className="small muted">
          Update workers with this computer: when it moves to a newer release, each worker is updated to the same one once no job is running there.
          {!isOwner && ' Only the owner can change this.'}
        </div>
        <Switch checked={enabled} disabled={busy || !isOwner} aria-label="Update workers with this computer" data-testid="worker-auto-update-switch"
          onCheckedChange={on => void change(on)} />
      </div>
      {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
    </div>
  )
}

/** A join link not used yet: who it is for, until when, and Revoke. */
function InviteRow({ invite, onChanged }: { invite: { name: string; expiresAt: number }; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  return (
    <Item size="sm" className="flex-wrap rounded-none" data-testid={`worker-invite-${invite.name}`}>
      <ItemContent className="min-w-0 flex-row flex-wrap items-center gap-x-3 gap-y-0.5">
        <b className="small">{invite.name}</b>
        <span className="tiny faint">join link not used yet · works until {untilTime(invite.expiresAt)}</span>
      </ItemContent>
      {error && <span className="tiny text-err">{error}</span>}
      <Button variant="outline" size="sm" disabled={busy}
        onClick={() => void run(`Revoke the join link for ${invite.name}? It stops working now.`, () => api.workerCancelInvite(invite.name))}>Revoke</Button>
    </Item>
  )
}

/**
 * A computer on another person's Tailscale account that presented a valid code and waits for the owner (workers/worker-approvals.ts):
 * its name, the account it is signed in to, and Approve (that one machine only) or Decline.
 */
export function JoinRequestRow({ request, onChanged }: { request: WorkerJoinRequest; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  const who = request.machine || 'A computer'
  return (
    <Item size="sm" className="flex-wrap rounded-none" data-testid={`worker-request-${request.name}`}>
      <ItemContent className="min-w-0 basis-60">
        <div className="row flex-wrap items-center gap-x-2 gap-y-0.5">
          <b className="small">{who}</b>
          <Badge variant="outline">another person's account</Badge>
        </div>
        <span className="tiny muted">
          Signed in to {request.login || 'another Tailscale account'}. Wants to join as the worker <b>{request.name}</b>: it could then run jobs for this computer. Approving lets this one machine in, not the rest of that account.
        </span>
        <span className="tiny faint">asked {relative(new Date(request.requestedAt).toISOString())}</span>
      </ItemContent>
      {error && <span className="tiny text-err">{error}</span>}
      <div className="row gap-2">
        <Button variant="outline" size="sm" disabled={busy}
          onClick={() => void run(`Decline ${who}? It does not join, and its code no longer works.`, () => api.workerDecline(request.name, request.nodeId))}>Decline</Button>
        <Button size="sm" disabled={busy} data-testid={`worker-approve-${request.name}`}
          onClick={() => void run(`Let ${who} (${request.login || 'another person\'s Tailscale account'}) join as the worker ${request.name}? It can run jobs for this computer until you revoke it.`, () => api.workerApprove(request.name, request.nodeId))}>Approve</Button>
      </div>
    </Item>
  )
}

export function DashboardService() {
  const service = usePoll(api.daemonService, 30_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const install = async () => {
    setBusy(true); setError(null)
    try { await api.installDaemonService() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { service.reload(); setBusy(false) }
  }
  return (
    <Section title="Dashboard on this computer">
      <Panel state={service} what="Checking the dashboard service">
        {status => (
          <Item className="flex-wrap" variant="outline">
            <ItemContent className="min-w-0 basis-40">
              <span className="text-sm font-medium">Start at login</span>
              <span className="text-xs text-muted-foreground">{status.installed ? 'Service installed' : 'Service not installed'}</span>
            </ItemContent>
            {!status.installed && status.isOwner && <Button variant="outline" className="min-h-11" disabled={busy} onClick={install}>{busy ? 'Installing…' : 'Install service'}</Button>}
          </Item>
        )}
      </Panel>
      {error && <ErrorBox error={error} />}
    </Section>
  )
}

/** The panels about this one computer (not a worker), shown on its page: `settings` (this install) or `jobs` (what its jobs may reach). */
export function ThisComputerPanels({ isOwner, part }: { isOwner: boolean; part: 'settings' | 'jobs' }) {
  return part === 'jobs' ? (
    <>
      <AllowedHostsSection isOwner={isOwner} />
      <TrustedReposSection isOwner={isOwner} />
      <LandingSection isOwner={isOwner} />
    </>
  ) : (
    <>
      <HarnessPanel />
      <DashboardService />
      <BuzzPanel isOwner={isOwner} />
      <KeepTailscaleRow />
      <OwnResponsibilityRow />
      <OldBuildsRow />
    </>
  )
}

/** One computer, compact: the whole card opens its page; Forget and Hide sit under it, apart from the link. */
export function SummaryCard({ row, newest, trusted, onChanged, selfUpdate, selfName, takes }: { /** Its "Takes jobs" switch, for a computer that runs jobs. */ takes?: ReactNode; selfName?: string; selfUpdate?: ReturnType<typeof useSelfUpdate>; row: ComputerSummary; newest: string | null; trusted: boolean; onChanged: () => void }) {
  const { busy, error, run } = useComputerAction(onChanged)
  const running = runningWords(row)
  const mem = row.memory, disk = row.disk
  const load = [
    row.cpuCores ? `${row.cpuCores} CPU` : null,
    // The bars say memory, from a newer reading.
    mem && !row.busy ? `RAM ${bytes(mem.freeBytes)} free` : null,
    disk ? `disk ${bytes(disk.freeBytes)} free` : null,
  ].filter(Boolean).join(' · ')
  const peer = row.peer
  const shown = peer ? hostLabel(row.name) : computerLabel(row.name)
  const needs = metNeeds(factsOfInfo(row.worker?.info))
  // Its dashboard does not answer but its worker is connected: not off, and the worker knows the version.
  const workerOnly = !peer?.reachable && !!row.worker?.connected
  const update = peer && !workerOnly ? peerUpdateLine(peer, newest, undefined) : row.worker ? workerUpdateLine(row.worker, newest, false) : null
  const current = comparable(row.version) && newest && !(row.self && selfUpdate?.info?.available) ? 'up to date' : null
  const version = versionWords(row, update?.text ?? current)
  const notSharing = peer ? sharingLine(peer, selfName) : null
  return (
    <Card data-testid={`computer-summary-${row.to}`} data-self={row.self ? 'true' : undefined}>
      <CardContent>
        <Link to={computerHref(row.to)} className="block no-underline hover:no-underline" data-testid="computer-link">
          <div className="row between">
            <div className="row gap-x-2 gap-y-1 min-w-0 flex-wrap">
              <span className={`st ${row.online ? 'ok' : 'err'}`} />
              <b className="whitespace-nowrap">{shown}</b>
              {shown !== row.name && <span className="text-xs text-faint" data-testid="computer-host">{row.name}</span>}
              {row.self && row.name !== THIS_COMPUTER && <span className="text-xs text-faint">this computer</span>}
              {trusted && <Badge variant="ok" data-testid="computer-trusted">trusted</Badge>}
            </div>
            {peer?.os && <span className="text-xs text-faint">{peer.os}</span>}
          </div>
          <div className={`small mt-1.5 ${row.online ? 'muted' : 'text-err'}`}>
            {peer ? (workerOnly ? computerStatus(peer, row.worker).text : computerState(peer)) : row.online ? 'Connected worker' : 'Worker not connected'}
          </div>
          {version && <div className="mt-1 text-xs text-faint tabular-nums" data-testid="computer-version">{version}</div>}
          {row.busy && <BusyBars now={row.busy} />}
          {(running || !notSharing) && <div className="small mt-1.5" data-testid="computer-running">{running ?? <span className="text-faint">Nothing running</span>}</div>}
          {load && <div className="tiny faint mt-1" data-testid="computer-load">{load}</div>}
          {needs.length > 0 && (
            <div className="row mt-1.5 gap-1 flex-wrap" data-testid="computer-needs">
              {needs.map(n => <Badge variant="outline" key={n}>{n}</Badge>)}
            </div>
          )}
          {row.trend && <div className="tiny faint mt-1" data-testid="computer-trend">{trendWords(row.trend, durationWords)}</div>}
        </Link>
        {/* Outside the link, so the command can be selected and copied. */}
        {notSharing && <div className="small muted mt-1.5 break-words" data-testid="computer-not-sharing">{notSharing}</div>}
        {takes}
        {row.self && selfUpdate && <div className="-mx-3.5 mt-1"><SelfUpdate u={selfUpdate} /></div>}
        {peer && !row.self && (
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

export function MachinesView() {
  useSyncExternalStore(onCloudLabels, cloudLabelsKey, cloudLabelsKey)
  const peers = usePoll(api.peers, 60_000)
  const workers = usePoll(api.workers, 15_000)
  const jobs = usePoll(() => api.jobs({ limit: '0' }), 30_000) // running jobs and the week's totals, never the history
  const clones = usePoll(api.allInstances, 15_000, [], useMayReadClones())
  const trusted = usePoll(api.trustedComputers, 60_000)
  const selfUpdate = useSelfUpdate()
  const localJobs = usePoll(api.localJobs, 15_000)
  const workerList = workers.data?.workers ?? []
  const peerList = peers.data || workers.data ? withThisComputer(peers.data?.peers ?? [], selfUpdate.info?.version?.split('+')[0]) : []
  const newest = newestKnown([...peerList, ...workerList.map(w => ({ version: w.info?.version }))], selfUpdate.info?.binary ? selfUpdate.info.latest : undefined)
  const invites = workers.data?.invites ?? []
  const requests = workers.data?.requests ?? []
  const isOwner = workers.data?.isOwner === true
  const cloud = workers.data?.cloud ?? []
  const [adding, setAdding] = useState(false)
  const [addingCloud, setAddingCloud] = useState(false)
  const rows = summarize(peerList, workerList, runsOf(jobs.data?.jobs ?? []), clones.data?.instances ?? [], Date.now(), jobs.data?.week, workers.data?.busyHere)
  // A cloud account's jobs run too; it is never "online", so the computers' count leaves it out.
  const inCloud = (of: 'running' | 'waiting') => cloud.reduce((n, c) => n + c[of], 0)
  const all = totals(rows)
  const sum = { ...all, jobs: all.jobs + inCloud('running'), waiting: all.waiting + inCloud('waiting') }
  const trustedNames = trusted.data?.computers ?? []
  const known = !!(peers.data || workers.data)

  return (
    <SectionStack>
      <h1 className="page m-0">Computers</h1>
      <div className="grid cols4 pairs" data-testid="network-stats">
        <Stat n={known ? `${sum.online}/${sum.of}` : '…'} k="computers online" tone={known ? (sum.online === sum.of ? 'ok' : 'warn') : undefined} />
        <Link to={jobsHref()} className="block text-inherit no-underline" data-testid="jobs-running-link"><Stat n={jobs.data ? sum.jobs : '…'} k={jobs.data && sum.waiting ? `jobs running · ${sum.waiting} waiting` : 'jobs running'} /></Link>
        <Stat n={clones.data ? sum.clones : '…'} k="clones running" />
      </div>
      <Section
        title="Computers"
        note={known ? `${sum.online} / ${sum.of} online` : undefined}
        action={isOwner && workers.data?.cloud ? <Button variant="outline" size="sm" onClick={() => setAddingCloud(true)} data-testid="add-cloud">Add Claude cloud</Button> : undefined}
        testid="computers"
      >
        {rows.length > 1 && (
          <div className="tiny faint">
            Open a computer to see its specs, AI setup, jobs and settings. Forget a computer that is gone for good: it is listed again if it is ever seen. Hide one this dashboard should leave alone: it is not contacted until you unhide it.
          </div>
        )}
        <CloudNotes unreadable={workers.data?.cloudUnreadable} unusable={workers.data?.cloudUnusable} />
        <Panel state={peers} what="Looking for computers">
          {p => (
            <>
              {rows.length === 0 ? (
                <Empty>No {brand().name} computers found on the tailnet.</Empty>
              ) : (
                <div className="grid cols3">
                  {rows.map(r => (
                    <SummaryCard key={`${r.name}-${r.peer?.ip ?? 'worker'}`} row={r} newest={newest} onChanged={peers.reload} selfUpdate={selfUpdate} selfName={rows.find(x => x.self)?.name}
                      trusted={trustedNames.includes(r.self ? LOCAL_WORKER : r.worker?.name ?? r.name)}
                      takes={r.self ? localJobs.data && <LocalTakesJobs state={localJobs.data} onChanged={localJobs.reload} testid="takes-jobs-this-computer" />
                        : r.worker && <ComputerTakesJobs name={r.worker.name} label={r.name} off={r.worker.off} running={r.worker.running} isOwner={isOwner} onChanged={workers.reload} />} />
                  ))}
                  {cloud.map(c => <CloudCard key={c.name} account={c} isOwner={isOwner} onChanged={workers.reload} />)}
                </div>
              )}
              {!!p.mailRefused?.length && <RefusedMail senders={p.mailRefused} />}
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
        {isOwner && <AddCloudDialog open={addingCloud} onOpenChange={setAddingCloud} names={cloud.map(c => c.name)} />}
      </Section>

      {(workerList.length > 0 || invites.length > 0 || workers.data !== null) && (
        <Section
          title="Workers"
          note={workerList.length > 0 ? `${workerList.filter(w => w.connected).length} / ${workerList.length} connected` : undefined}
          action={<Button variant="outline" size="sm" onClick={() => setAdding(true)}>Add worker</Button>}
          testid="worker-instances"
        >
          {workers.data?.autoUpdate !== undefined && workerList.length > 0 && (
            <WorkerAutoUpdateRow enabled={workers.data.autoUpdate} isOwner={isOwner} onChanged={workers.reload} />
          )}
          <UpdateAllWorkers workers={workerList} newest={newest} isOwner={isOwner} onChanged={workers.reload} />
          {(workers.data?.legacyWorkers ?? 0) > 0 && <div className="small text-warn" data-testid="legacy-workers">Some workers joined before join links and are no longer accepted: revoke each and add it again.</div>}
          {workerList.length === 0 && (
            <Empty>No workers yet: a worker is another of your computers that runs jobs for this one.</Empty>
          )}
          {requests.length > 0 && (
            <Card className="gap-0 py-0" data-testid="worker-requests">
              <ItemGroup role={undefined} className="gap-0 divide-y divide-border">
                {requests.map(r => <JoinRequestRow key={r.name} request={r} onChanged={workers.reload} />)}
              </ItemGroup>
            </Card>
          )}
          {invites.length > 0 && (
            <Card className="gap-0 py-0" data-testid="worker-invites">
              <ItemGroup role={undefined} className="gap-0 divide-y divide-border">
                {invites.map(i => <InviteRow key={i.name} invite={i} onChanged={workers.reload} />)}
              </ItemGroup>
            </Card>
          )}
          <AddWorkerDialog open={adding} onOpenChange={setAdding} onMade={workers.reload} />
        </Section>
      )}
    </SectionStack>
  )
}
