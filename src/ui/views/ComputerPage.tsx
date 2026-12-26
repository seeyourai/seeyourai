// One computer on a page of its own (/machines/<name>): what is running there now (jobs and clones), then the same card the
// Computers list shows for it (version, auto-update, the Trusted mark, harnesses, self-check, Update/Restart, its recent runs).
// Every "on <computer>" in the dashboard (a job, a clone, a card) opens this. Read-only data from the calls the list already makes.

import { computerSectionHref, computerSectionOf, COMPUTER_SECTIONS, type ComputerSection } from '../computer-sections.ts'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { useMayReadClones } from '../useClones.ts'
import { computerHref, resolveComputer, clonesOn, dashboardOffer, runningJobWords } from '../computer-page.ts'
import { cloneHref, cloneLine, cloneName } from '../clones.ts'
import { newestKnown } from '../update-home.ts'
import { awayDetail } from '../worker-away.ts'
import { chatWhen } from '../home-list.ts'
import { awayLine, runsOf } from '../run-rows.ts'
import { openWork } from '../../workers/view.ts'
import { cloudLabelsKey, isCloudWorker, LOCAL_WORKER, onCloudLabels } from '../../lib/core/local-worker.ts'
import { findMachine, machines } from '../../computers/view.ts'
import { useComputerNames } from '../useBotList.ts'
import { RenameComputer } from '../components/RenameComputer.tsx'
import { THIS_COMPUTER, withThisComputer } from '../computer-overview.ts'
import { useSelfUpdate } from '../components/HomeUpdate.tsx'
import { ComputerApiKeys } from '../components/ApiKeys.tsx'
import { ClaudeAccounts, WorkerClaudeAccounts } from '../components/ClaudeAccounts.tsx'
import { WorkerKeepTailscale } from '../components/KeepTailscale.tsx'
import { jobHref } from '../job-detail.ts'
import { Link } from '../components/bot-parts.tsx'
import { CloudAccountPage } from '../components/CloudAccounts.tsx'
import { ComputerBusy } from '../components/ComputerBusy.tsx'
import { ComputerTerminal } from '../components/ComputerTerminal.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { Empty, Loading } from '../components/basics.tsx'
import { Badge } from '@/components/ui/badge'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { ComputerCard, LocalJobsPanel, ThisComputerPanels, WorkerCard } from './MachinesView.tsx'

/** Jobs not ended and clones running on this computer. */
function Now({ jobWorker, names }: { jobWorker: string; names: string[] }) {
  const jobs = usePoll(() => api.jobs({ worker: jobWorker, live: '1' }), 10_000, [jobWorker])
  const clones = usePoll(api.allInstances, 10_000, [], useMayReadClones())
  const open = openWork(runsOf(jobs.data?.jobs ?? []).filter(j => j.worker === jobWorker))
  const listed = [...open.running, ...open.waiting]
  const here = clonesOn({ names }, clones.data?.instances ?? [])
  if (listed.length === 0 && here.length === 0) return null
  const now = Date.now()
  return (
    <Section title="Running here now" note={`${open.running.length} ${open.running.length === 1 ? 'job' : 'jobs'}${open.waiting.length ? `, ${open.waiting.length} waiting` : ''}${isCloudWorker(jobWorker) ? '' : `, ${here.filter(c => !c.waiting).length} ${here.filter(c => !c.waiting).length === 1 ? 'clone' : 'clones'}${here.some(c => c.waiting) ? `, ${here.filter(c => c.waiting).length} not started` : ''}`}`} testid="computer-now">
      <ItemGroup className="gap-1.5">
        {listed.map(j => (
          <Item key={j.id} role="listitem" variant="muted" size="sm" data-testid={`now-job-${j.id}`} className="min-h-11 cursor-pointer hover:bg-muted/70" tabIndex={0}
            onClick={() => navigate(jobHref(j.id))} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(jobHref(j.id)) } }}>
            <ItemContent>
              <ItemTitle className="min-w-0 [overflow-wrap:anywhere]">{runningJobWords(j, now)}</ItemTitle>
              {j.status === 'queued' && <ItemDescription className="line-clamp-none text-xs text-faint">{awayLine(j, now) ?? 'Waiting to start'}</ItemDescription>}
            </ItemContent>
          </Item>
        ))}
        {here.map(c => (
          <Item key={c.id} asChild variant="outline" size="sm" className="min-h-11">
            <Link to={cloneHref(c.agent, c.id)}>
              <ItemContent className="min-w-0" data-testid={`now-clone-${c.id}`}>
                <ItemTitle className="flex-wrap"><Badge variant="outline">clone</Badge><span className="min-w-0 [overflow-wrap:anywhere]">{cloneName(c)}</span></ItemTitle>
                <ItemDescription className="line-clamp-2 text-xs wrap-anywhere">{cloneLine(c)}</ItemDescription>
                {c.waiting && <ItemDescription className="line-clamp-none text-xs text-faint">Waiting to start</ItemDescription>}
              </ItemContent>
            </Link>
          </Item>
        ))}
      </ItemGroup>
    </Section>
  )
}

export function DashboardLine({ offer }: { offer: ReturnType<typeof dashboardOffer> }) {
  if (offer.kind === 'link') {
    return <a className="small" href={offer.href} target="_blank" rel="noopener noreferrer" data-testid="computer-dashboard-link">Open its dashboard</a>
  }
  if (offer.kind === 'none') {
    return (
      <div className="tiny faint" data-testid="computer-no-dashboard">
        This computer runs jobs only; it has no dashboard of its own. Its jobs and clones are listed on this page.
      </div>
    )
  }
  return null
}

export function ComputerPage({ name }: { name: string }) {
  return isCloudWorker(name) ? <CloudAccountPage name={name} now={<Now jobWorker={name} names={[]} />} /> : <OneComputer name={name} />
}

function OneComputer({ name }: { name: string }) {
  useSyncExternalStore(onCloudLabels, cloudLabelsKey, cloudLabelsKey)
  const peers = usePoll(api.peers, 60_000)
  const workers = usePoll(api.workers, 15_000)
  const localSetup = usePoll(signal => api.aiSetup(undefined, signal), 60_000)
  const selfUpdate = useSelfUpdate()
  const workerList = workers.data?.workers ?? []
  const peerList = peers.data || workers.data ? withThisComputer(peers.data?.peers ?? [], selfUpdate.info?.version?.split('+')[0]) : []
  const isOwner = workers.data?.isOwner === true
  const newest = newestKnown([...peerList, ...workerList.map(w => ({ version: w.info?.version }))], selfUpdate.info?.binary ? selfUpdate.info.latest : undefined)
  const ref = resolveComputer(name, peerList, workerList)
  const given = useComputerNames().data?.names
  const machine = findMachine(machines(peerList, workerList, given), name)
  // Only this computer has sections; any other computer's page is the one list.
  const address = usePathname() + (typeof location === 'undefined' ? '' : location.hash)
  const section: ComputerSection = ref?.self ? computerSectionOf(address) : 'computer'
  const settled = (peers.data || peers.error) && (workers.data || workers.error)
  return (
    <SectionStack>
      <h1 className="page m-0 [overflow-wrap:anywhere]" data-testid="computer-title">{machine?.shown ?? (name === LOCAL_WORKER ? 'This computer' : name)}</h1>
      {machine && machine.shown !== machine.host && <p className="-mt-2 m-0 text-sm text-dim [overflow-wrap:anywhere]" data-testid="computer-host">Host name: {machine.host}</p>}
      {/* Not for the placeholder row of an install with no other computer: there is nothing to tell it from. */}
      {machine && isOwner && machine.host !== THIS_COMPUTER && <RenameComputer computer={name} shown={machine.shown} />}
      {!ref ? (
        !settled ? <Loading what="Looking for this computer" /> : (
          <Empty>
            <span data-testid="computer-missing">No computer called {name} is known here (it may have been forgotten or renamed). </span>
            <Link to="/machines">All computers</Link>
          </Empty>
        )
      ) : (
        <>
          {ref.self && (
            <Tabs value={section} activationMode="manual" onValueChange={v => navigate(computerSectionHref(computerHref(LOCAL_WORKER), v as ComputerSection))}>
              <TabsList aria-label="This computer" className="h-10 w-full max-desk:h-11 pointer-coarse:h-11" data-testid="computer-sections">
                {COMPUTER_SECTIONS.map(c => <TabsTrigger key={c.id} value={c.id} className="px-2">{c.label}</TabsTrigger>)}
              </TabsList>
            </Tabs>
          )}
          {ref.worker?.away && (
            <Item variant="muted" size="sm" data-testid="computer-away">
              <ItemContent>
                <ItemTitle className="[overflow-wrap:anywhere]">{awayDetail(ref.worker.away, iso => chatWhen(iso, new Date()))}</ItemTitle>
              </ItemContent>
            </Item>
          )}
          {section === 'computer' && (ref.self || ref.worker) && <ComputerTerminal worker={ref.self ? undefined : ref.worker} onChanged={workers.reload} />}
          {section === 'computer' && isOwner && (ref.self || ref.worker) && <ComputerBusy name={ref.self ? LOCAL_WORKER : ref.worker!.name} />}
          {section === 'computer' && <Now jobWorker={ref.worker?.name ?? LOCAL_WORKER} names={ref.names} />}
          {section === 'computer' && (ref.peer ? (
            <ComputerCard here peer={ref.peer} localSetup={localSetup} onChanged={peers.reload} worker={ref.worker} isOwner={isOwner} newest={newest} ownVersion={peerList.find(p => p.self)?.version} selfName={peerList.find(p => p.self)?.name} onWorkerChanged={workers.reload} />
          ) : ref.worker ? (
            <WorkerCard here worker={ref.worker} isOwner={isOwner} newest={newest} onChanged={workers.reload} />
          ) : null)}
          {ref.self && section === 'computer' && <ClaudeAccounts />}
          {!ref.self && ref.worker && <WorkerClaudeAccounts worker={ref.worker} isOwner={isOwner} onChanged={workers.reload} />}
          {section === 'computer' && (ref.self || ref.worker) && <ComputerApiKeys computer={ref.self ? LOCAL_WORKER : ref.worker!.name} />}
          {!ref.self && ref.worker && <WorkerKeepTailscale worker={ref.worker} isOwner={isOwner} onChanged={workers.reload} />}
          {section === 'computer' && <DashboardLine offer={dashboardOffer(ref, peerList)} />}
          {ref.self && section === 'jobs' && <LocalJobsPanel />}
          {ref.self && (section === 'jobs' || section === 'settings') && <ThisComputerPanels isOwner={isOwner} part={section} />}
          {ref.peer && !ref.worker && !ref.self && (
            <div className="tiny faint" data-testid="computer-not-worker">This computer is not enrolled as a worker, so no jobs run here.</div>
          )}
        </>
      )}
    </SectionStack>
  )
}
