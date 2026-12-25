// Home (`/`): three views, remembered on the device (home-board.ts). Feed, the first: what every agent learned and
// which cards it started and finished, day by day (components/HomeFeed.tsx), with "Working on now" folded below it.
// Agents: your bots, as a list of conversations, like a chat app. Each row is a bot (its
// picture with its status mark, its name, ONE line: the card it is on, else its last message, and when)
// and opens Talk with that bot; Talk's ⓘ menu leads on to the bot's page and its tabs. Bots are grouped
// by the computer they run on, and inside a computer a bot that needs you comes first, then one that is
// working, then the rest, newest conversation first: the same rows, line and order as the bot list down
// the left of a wide screen (bot-list.ts). Above the list, "Needs you": one plain line per problem, each
// with the button that fixes it. With no bot anywhere, a welcome takes the list's place.
//
// What is read: GET /api/bots (fast, with each bot's last chat line), GET /api/peers (this
// computer's name and address), each local bot's own verdict, GET /api/bot/<name>/state (the same
// one its page shows), the work on the boards and the cards waiting on you. They are read once for
// the page (useBotList.ts), so the list down the left shares them. Nothing here has an endpoint of its own.

import { FleetRequestCards } from '../components/FleetRequests.tsx'
import { PlusIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { runLabel, runParts } from '../run-label.ts'
import { useRunDrop } from '../hooks.ts'
import { api, computerState, type BoardWaiting, type InstanceBrief, type BotBrief, type BotState, type Peer, type WaitingScheduleCheck } from '../api.ts'
import { CheckWaitingRow } from '../components/CheckWaiting.tsx'
import { navigate, usePoll, useAccess as useAccessState } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { Link } from '../components/bot-parts.tsx'
import { OLD_VERSION_TEXT, UpdateReadyTag } from '../components/bot-badges.tsx'
import { QrCode } from '../components/QrCode.tsx'
import { PriorityChip } from '../components/BoardTab.tsx'
import { computersAction } from '../app-computers.ts'
import { computerLabel, homeLoad } from '../home-load.ts'
import { HomeAppNotice } from '../components/AppNotice.tsx'
import { AccessBanner, useAccess } from '../components/AccessBanner.tsx'
import { BackgroundBanner } from '../components/BackgroundBanner.tsx'
import { GapNotice } from '../components/GapNotice.tsx'
import { HomeNotifyRow } from '../components/NotifyRow.tsx'
import { HomePushOffer } from '../components/PushRow.tsx'
import { Disclosure } from '../components/Disclosure.tsx'
import { FleetWork, Head } from '../components/WorkSections.tsx'
import { FleetBoard } from '../components/HomeBoard.tsx'
import { HomeFeed } from '../components/HomeFeed.tsx'
import { HomeSearch } from '../components/HomeSearch.tsx'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.tsx'
import { homeViewFor, storedHomeView, writeHomeView, type HomeViewMode } from '../home-board.ts'
import { feedHasRecent, feedIsEmpty } from '../home-feed.ts'
import { PeerUpdate, SelfUpdate, useSelfUpdate, WorkerUpdate } from '../components/HomeUpdate.tsx'
import { newestKnown } from '../update-home.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { OnCallTag } from '../components/CallFloat.tsx'
import { useLiveCallBot } from '../CallSession.tsx'
import { Badge } from '../components/ui/badge.tsx'
import { Button } from '../components/ui/button.tsx'
import { AttentionCard } from '../components/AttentionCard.tsx'
import { SectionStack } from '../components/Section.tsx'
import { cardUrl, type PeerAddr } from '../work-links.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { BOT_STATUS, needsYouItems, type NeedsYouItem } from '../bot-status.ts'
import { isLead, rowFacts, rowHref, rowLine, rowMark, rowWord, type RowFacts } from '../bot-list.ts'
import { deviceKV, seedSeen, unreadCount } from '../chat-seen.ts'
import { askingItems, chatWhen, groupWaiting, lastTs, isFirstRun, isNewBesideOthers, stewardHere, helloSteward, WELCOME_CLOSED_KEY, needsSetup, groupId, offlineItems, permissionItems, phoneLink, HTTPS_SETUP_PATH, workingText, welcomeSteps, type HomeGroup } from '../home-list.ts'
import { computerHref } from '../computer-page.ts'
import { hostLabel } from '../../lib/core/local-worker.ts'
import { useAllClones } from '../useClones.ts'
import { clonesNeedingYou, cloneHref, cloneLine, cloneName } from '../clones.ts'
import { useBoardWaiting, useBotList } from '../useBotList.ts'
import { useBotLabel, useBotUsername } from '../useBotLabel.ts'

// Where a row goes and its last line are bot-list.ts's (the list down the left uses them too).
export { lastLine, rowHref } from '../bot-list.ts'

/** A bot's row. `facts`: what the page knows of it (useBotList.ts); without them, what its verdict says. */
export function BotRow({ b, state, seenTs, now, facts }: { b: BotBrief; state?: BotState | null; seenTs?: string; now: Date; facts?: RowFacts }) {
  const f = facts ?? rowFacts(b, state, null, null)
  const { tone } = BOT_STATUS[f.kind]
  const word = rowWord(f)
  const id = b.remote?.bot ?? b.bot
  const name = useBotLabel(b.bot, id)
  const registeredHandle = useBotUsername(b.bot, id)
  const handle = b.username || registeredHandle
  const unread = unreadCount(b.lastChat, seenTs)
  // A live call with it: "On call" in place of its status word.
  const callBot = useLiveCallBot()
  const onCall = !b.remote && callBot === b.bot
  const go = rowHref(b)
  const drop = useRunDrop()
  const parts = runParts(b)
  const runs = parts ? runLabel(parts, drop) : ''
  const runsTitle = parts ? `${runLabel(parts)}${parts.effort ? ' (effort is the configured setting)' : ''}` : ''
  // The row is for reading at a glance: its @handle and what it runs are said on hover (and on its page), not in the row.
  const showHandle = handle.toLowerCase() !== name.toLowerCase()
  const hover = [showHandle ? `@${handle}` : '', runs ? runsTitle : ''].filter(Boolean).join(' · ') || undefined
  const inner = (
    <>
      <BotPicture bot={b.bot} picture={b.picture ?? ''} emoji={b.emoji ?? ''} size="md" status={rowMark(f)} lead={isLead(b)} />
      <span className="t">
        <span className="n">
          <span className="botrow-name" title={name !== id ? id : undefined}>{name}</span>
          {unread > 0 && <span className="unread" title={`${unread} new repl${unread === 1 ? 'y' : 'ies'}`}>{unread}</span>}
          {f.needsYou && <Badge variant="attention" data-testid="needs-you-badge">Needs you</Badge>}
          {onCall && <OnCallTag bot={b.bot} />}
          {word && !onCall && <span className={`botrow-status ${tone}`}>{word}</span>}
          {f.working && <span className="botrow-working" data-testid="working">Working</span>}
          <UpdateReadyTag bot={b} />
          {b.provider?.error && <Badge variant="destructive" title={b.provider.error}>broken</Badge>}
        </span>
        {b.description && <span className="block truncate text-xs text-muted-foreground" data-testid="botrow-description">{b.description}</span>}
        <span className="last">{rowLine(b, f)}</span>
      </span>
      <span className="when">{lastTs(b) ? chatWhen(lastTs(b)!, now) : ''}</span>
    </>
  )
  return go.href
    ? <Link className="botrow" to={go.href} title={hover} data-handle={showHandle ? handle : undefined}>{inner}</Link>
    : <div className="botrow" title={[go.why, hover].filter(Boolean).join(' · ')} data-handle={showHandle ? handle : undefined} data-testid="no-chat">{inner}</div>
}

export function HostHead({ g, peer, now }: { g: HomeGroup; peer?: Peer; now: Date }) {
  const note = [g.self && g.host.toLowerCase() !== 'this computer' ? 'this computer' : '', peer?.os ?? ''].filter(Boolean).join(' · ')
  return (
    <div className="hosthead">
      <span className={`st ${g.reachable ? 'ok' : 'off'}`} />
      <b>{hostLabel(g.host)}</b>
      {note && <span>{note}</span>}
      <span className="sp" />
      {workingText(g.bots) && <span className="botrow-working" data-testid="host-working">{workingText(g.bots)}</span>}
      <span className={g.reachable ? 'faint' : 'warn-t'}>
        {computerState({ reachable: g.reachable, lastSeen: peer?.lastSeen ?? g.seenAt ?? undefined }, now.getTime())}{g.answering === false ? ' · agents not answering' : ''}
      </span>
    </div>
  )
}

/** Schedules waiting because Claude Code's input box is not found: they are kept and run once it is. */
export function HeldSchedules({ bots }: { bots: BotBrief[] }) {
  const held = bots.filter(b => !b.remote && (b.schedulesHeld ?? 0) > 0)
  if (!held.length) return null
  const n = held.reduce((t, b) => t + (b.schedulesHeld ?? 0), 0)
  return (
    <AttentionCard
      tone="warn" testid="held-schedules"
      title={`${n} schedule${n === 1 ? '' : 's'} held: input box not found`}
      detail={<>Claude Code's input box is not on the screen of {held.map(b => b.bot).join(', ')}, so nothing is typed. The schedules are kept and run when it is back. If its terminal shows an ordinary empty input box, the screen may have changed in this Claude Code version.</>}
    />
  )
}

/** Bots that run old code, and the one action for all of them: restarted one at a time, each when idle. */
function StaleBots({ bots, onDone }: { bots: BotBrief[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const stale = bots.filter(b => !b.remote && b.updateReady && !b.restartWhenIdle)
  const queued = bots.filter(b => !b.remote && b.restartWhenIdle).length
  if (!stale.length && !queued) return null
  const go = async () => {
    setBusy(true); setErr(null)
    try { await api.restartStaleWhenIdle() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); onDone() }
  }
  return (
    <AttentionCard
      tone="warn" testid="stale-bots"
      title={stale.length ? `${stale.length} agent${stale.length === 1 ? '' : 's'} can update` : 'Restarting to update'}
      detail={<>{OLD_VERSION_TEXT}{queued ? ` ${queued} waiting until idle, one at a time.` : ' They restart one at a time, each when it is idle.'}</>}
      action={stale.length > 0 && <Button variant="outline" size="sm" className="flex-none" disabled={busy} onClick={go}>Restart all when idle</Button>}
    >
      {err && <ErrorBox error={err} />}
    </AttentionCard>
  )
}

function NeedsYou({ items }: { items: NeedsYouItem[] }) {
  if (!items.length) return null
  return (
    <SectionStack className="gap-2.5 mb-2.5" data-testid="needs-you">
      {items.map(i => (
        <AttentionCard key={i.key} tone={i.tone === 'warn' ? 'warn' : 'err'} title={i.title} detail={i.detail} to={i.action.href} label={i.action.label} />
      ))}
    </SectionStack>
  )
}

/**
 * Tasks on the bots' boards that are assigned to you, so a bot that is stuck on you is not waiting unseen, and the
 * schedules that do not run until you approve their check. `cards` off (the Board view, which shows the cards itself):
 * the schedules alone.
 */
function WaitingOnYou({ peers, cards = true }: { peers?: readonly Peer[]; cards?: boolean }) {
  const w = useBoardWaiting()
  const checks = usePoll(() => api.checksWaiting(), 30_000)
  const clones = useAllClones(10_000).data?.instances ?? []
  return <WaitingList clones={clonesNeedingYou(clones)} items={cards ? w.data?.waiting ?? [] : []} checks={checks.data?.waiting} refusal={checks.data?.refusal ?? null} onChecksDone={checks.reload} peers={peers} />
}

type WaitingBlock = { bot: string; host?: string; items: (BoardWaiting & { host?: string })[]; checks: WaitingScheduleCheck[] }

/** One block per bot: its schedules waiting on a check first (they do not run at all), then its cards. */
export function waitingBlocks(items: readonly (BoardWaiting & { host?: string })[], checks: readonly WaitingScheduleCheck[]): WaitingBlock[] {
  const blocks: WaitingBlock[] = groupWaiting(items).map(g => ({ bot: g.bot, ...(g.host ? { host: g.host } : {}), items: g.items, checks: [] }))
  for (const c of checks) {
    // Schedules are this computer's: they join this computer's block for the bot, never one on another computer.
    let b = blocks.find(x => !x.host && x.bot === c.bot)
    if (!b) { b = { bot: c.bot, items: [], checks: [] }; blocks.push(b) }
    b.checks.push(c)
  }
  return blocks.map((b, n) => ({ b, n })).sort((x, y) => Number(y.b.checks.length > 0) - Number(x.b.checks.length > 0) || x.n - y.n).map(e => e.b)
}

/** The list itself, folded to one line ("Waiting on you" and a count) until opened: one block per bot, shaped like "Working on now"; each line opens that task's page. */
export function WaitingList({ items, clones = [], checks = [], refusal = null, onChecksDone, peers, open, now }: {
  items: (BoardWaiting & { host?: string })[]
  /** Running clones that wait for an answer to a prompt: a line each, opening that clone's chat. */
  clones?: InstanceBrief[]
  /** Schedules whose check waits for your OK (GET /api/schedules/checks-waiting). */
  checks?: WaitingScheduleCheck[]
  /** Why this device may not approve one (null: it may). */
  refusal?: string | null
  onChecksDone?: () => void
  peers?: readonly PeerAddr[]
  open?: boolean
  now?: number
}) {
  if (!items.length && !checks.length && !clones.length) return null
  return (
    <section data-testid="waiting-on-you">
      <Disclosure id="home-waiting" title="Waiting on you" count={items.length + checks.length + clones.length} alert defaultOpen={open || checks.length > 0 || clones.length > 0}>
      <div className="botlist">
        {clones.map(c => (
          <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={`clone/${c.id}`} data-testid="waiting-clone">
            <Link className="flex flex-col min-h-11 justify-center text-inherit" to={cloneHref(c.agent, c.id)}>
              <span className="text-base leading-snug text-fg">{cloneLine(c) || cloneName(c)}</span>
              <span className="text-xs text-faint">{cloneName(c)} needs an answer to a prompt in its terminal</span>
            </Link>
          </div>
        ))}
        {waitingBlocks(items, checks).map(g => (
          <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={`${g.host ?? ''}/${g.bot}`} data-testid="waiting-bot">
            <Head b={g} peers={peers} />
            <ul className="list-none m-0 mt-1.5 p-0">
              {g.checks.map(c => <CheckWaitingRow key={`check/${c.name}`} c={c} refusal={refusal} onDone={() => onChecksDone?.()} now={now} />)}
              {g.items.map(i => {
                const to = cardUrl(i, i.id, peers)
                const body = (
                  <>
                    <span className="flex-1 min-w-0 [overflow-wrap:anywhere]">
                      <span className="block text-base leading-snug text-fg">{i.title}</span>
                      <span className="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-faint">
                        <span>{i.status}</span>
                        {(i.priority !== 'none' || i.blocks > 0) && (
                          <span className="bd-meta mt-0" data-testid="waiting-meta">
                            <PriorityChip priority={i.priority} />
                            {i.blocks > 0 && <Badge variant="outline" title={`${i.blocks} other task${i.blocks === 1 ? '' : 's'} wait for this one`}>blocks {i.blocks}</Badge>}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="flex-none mt-0.5 text-xs tabular-nums text-faint">{i.updated ? i.updated.slice(5, 16).replace('-', '/') : ''}</span>
                  </>
                )
                const cls = 'flex items-start gap-2.5 py-1.5 min-h-11 text-inherit'
                return <li key={i.id}>{to ? <Link className={cls} to={to}>{body}</Link> : <div className={cls}>{body}</div>}</li>
              })}
            </ul>
          </div>
        ))}
      </div>
      </Disclosure>
    </section>
  )
}

const SearchUnlessNew = ({ newHere, bots, children }: { newHere: boolean; bots: BotBrief[]; children: ReactNode }) =>
  newHere ? <>{children}</> : <HomeSearch bots={bots}>{children}</HomeSearch>

const NewBot = () => <Button asChild variant="outline" size="sm"><Link to="/new"><PlusIcon aria-hidden />New agent</Link></Button>

export function HomeView() {
  const { list, peers, stateOf, groups, factsOf } = useBotList()
  const selfUpdate = useSelfUpdate()
  // Enrolled workers of this computer (the owner may update them from here); a poll that fails is no workers.
  const workers = usePoll(api.workers, 30_000)
  const { access, setAccess } = useAccess()
  // Which view Home draws: the owner's choice, remembered on this device. With none, the first read of the feed decides
  // once (Feed when it has something recent, else Agents), so a new install opens on its agents and the page never jumps later.
  const [chosen, setChosen] = useState<HomeViewMode | null>(() => storedHomeView(deviceKV))
  // The feed carries what agents learned: an Owner device's (access/scope-policy). A device below it is not asked to
  // read it at all, and the tab says so once instead of an error that retries.
  const level = useAccessState()
  const feedAllowed = mayCall(level, 'GET', '/api/brain-changes/feed')
  const feed = usePoll(() => api.homeFeed(), 20_000, [], level.loaded && feedAllowed)
  const [auto, setAuto] = useState<boolean | null>(null)
  useEffect(() => {
    if (auto !== null) return
    if (level.loaded && !feedAllowed) setAuto(false)
    else if (feed.data) setAuto(feedHasRecent(feed.data, Date.now()))
    else if (feed.error) setAuto(false)
  }, [auto, feed.data, feed.error, level.loaded, feedAllowed])
  const view = homeViewFor(chosen, auto)
  // An empty (or unreadable) Feed keeps the agents in sight below it.
  const feedBare = !feedAllowed || (!feed.data ? !!feed.error : feedIsEmpty(feed.data))

  const [welcomeClosed, setWelcomeClosed] = useState(() => deviceKV.get(WELCOME_CLOSED_KEY) === '1')
  const closeWelcome = () => { deviceKV.set(WELCOME_CLOSED_KEY, '1'); setWelcomeClosed(true) }

  // The first read of the list: loading, or (it failed, or the dashboard never answered) can't reach, with Retry.
  const [retryAt, setRetryAt] = useState<number | null>(null)
  const load = homeLoad(list, retryAt)
  if (load.kind !== 'loaded' || !list.data) {
    const switchComputer = typeof window === 'undefined' ? null : computersAction(window)
    return (
      <>
        <div className="ph"><h1>Home</h1><span className="sp" /><NewBot /></div>
        {load.kind === 'cant-reach'
          ? (
            <div className="empty" data-testid="home-cant-reach" role="status">
              <p className="m-0 mb-1 font-semibold text-fg">Can't reach {computerLabel(typeof location === 'undefined' ? undefined : location.host)}</p>
              <p className="m-0 mb-3 text-dim" title={load.error}>It did not answer. Check that it is on and that this device is on the same network, then try again.</p>
              <div className="flex gap-2 justify-center flex-wrap">
                <Button type="button" data-testid="home-retry" onClick={() => { setRetryAt(list.seq ?? 0); list.reload() }}>Retry</Button>
                {switchComputer && <Button type="button" variant="outline" data-testid="home-switch-computer" onClick={switchComputer}>Switch computer</Button>}
              </div>
            </div>
          )
          : <Loading what="Loading your agents" />}
      </>
    )
  }
  const steward = stewardHere(list.data)
  const welcome = { peers: peers.data?.peers ?? null, steward: steward ? rowHref(steward).href : undefined, onClose: closeWelcome }
  if (isFirstRun(list.data, welcomeClosed)) return <Welcome {...welcome} />
  const newHere = isNewBesideOthers(list.data, welcomeClosed)

  const now = new Date()
  const workerOf = new Map((workers.data?.workers ?? []).map(w => [w.name, w]))
  const newest = newestKnown([...(peers.data?.peers ?? []), ...(workers.data?.workers ?? []).map(w => ({ version: w.info?.version }))], selfUpdate.info?.binary ? selfUpdate.info.latest : undefined)
  const peerOf = new Map((peers.data?.peers ?? []).map(p => [p.name, p]))
  const items = [
    ...askingItems(list.data.bots, b => rowHref({ bot: b }).href ?? '/'),
    ...needsYouItems([...stateOf.values()], b => botTabHref(b, 'settings')),
    ...offlineItems(groups, iso => chatWhen(iso, now), workers.data?.workers, peers.data?.peers, computerHref),
    ...permissionItems(list.data.bots, b => botTabHref(b, 'settings')),
  ]
  const seen = seedSeen(deviceKV, list.data.bots)

  return (
    <div className="home" data-testid="home">
      {newHere
        ? <><Welcome {...welcome} others /><div className="ph mt-8"><h2>On your other computers</h2></div></>
        : <div className="ph"><h1>Home</h1><span className="sp" /><NewBot /></div>}
      {/* With no agent of its own (newHere) there is nothing here to search. */}
      <SearchUnlessNew newHere={newHere} bots={list.data.bots}>
        {list.error && <div className="mb-2.5"><ErrorBox error={`${list.error}. Showing the last good list.`} /></div>}
        <BackgroundBanner />
        <GapNotice />
        <AccessBanner access={access} onChanged={setAccess} />
        <HeldSchedules bots={list.data.bots} />
        <StaleBots bots={list.data.bots} onDone={list.reload} />
        <FleetRequestCards />
        <NeedsYou items={items} />
        <Tabs value={view} onValueChange={v => { setChosen(v as HomeViewMode); writeHomeView(deviceKV, v as HomeViewMode) }} className="mb-3">
          <TabsList aria-label="Show Home as" className="h-10 max-desk:h-11 pointer-coarse:h-11">
            <TabsTrigger value="feed" className="px-4">Feed</TabsTrigger>
            <TabsTrigger value="list" className="px-4">Agents</TabsTrigger>
            <TabsTrigger value="board" className="px-4">Board</TabsTrigger>
          </TabsList>
        </Tabs>
        {/* The board holds the cards Waiting on you and Working on now show, so only one of them is drawn; schedules waiting on a check are not on it. */}
        {view === 'board' ? <><WaitingOnYou peers={peers.data?.peers} cards={false} /><FleetBoard peers={peers.data?.peers} /></> : view === 'feed' ? (
          <>
            <WaitingOnYou peers={peers.data?.peers} />
            <HomeFeed data={feed} refused={!feedAllowed} />
            <FleetWork peers={peers.data?.peers} folded />
          </>
        ) : (
          <>
            <WaitingOnYou peers={peers.data?.peers} />
            <FleetWork peers={peers.data?.peers} />
          </>
        )}
        {(view !== 'feed' || feedBare) && groups.filter(g => !(newHere && g.self)).map(g => (
          <section key={groupId(g)} data-testid={`host-${g.self ? 'self' : g.host}`}>
            <HostHead g={g} peer={peerOf.get(g.host)} now={now} />
            {g.self ? <SelfUpdate u={selfUpdate} /> : workerOf.has(g.workerName ?? g.host) ? <WorkerUpdate worker={workerOf.get(g.workerName ?? g.host)!} newest={newest} isOwner={workers.data?.isOwner === true} onChanged={workers.reload} /> : peerOf.has(g.host) && <PeerUpdate peer={peerOf.get(g.host)!} newest={newest} peers={peers.data?.peers} />}
            {/* A computer not answering: its last-known bots, greyed. */}
            <div className={g.reachable ? 'botlist' : 'botlist opacity-55'}>
              {g.bots.length
                ? g.bots.map(b => <BotRow key={b.bot} b={b} state={stateOf.get(b.bot)} facts={factsOf(b)} seenTs={seen[b.bot]} now={now} />)
                : <div className="botrow empty-row"><span className="text-xs text-muted-foreground">No agents on this computer yet.</span><span className="sp" /><NewBot /></div>}
            </div>
          </section>
        ))}
        <HomeNotifyRow />
        <HomePushOffer />
        <HomeAppNotice />
        {(view !== 'feed' || feedBare) && <p className="hint">Tap an agent to chat with it. An agent that needs you is at the top, then those working. Its status dot: green online, red needs you, amber starting, grey stopped or offline; a pulsing ring and “Working” while it is on a task.</p>}
      </SearchUnlessNew>
    </div>
  )
}

// ---------------------------------------------------------------- first run

const MARK: Record<string, string> = { done: '✓', failed: '✗' }

/**
 * `steward`: the address of the Steward's chat, when this computer has one; only then can the welcome be closed. One
 * not made yet (the brain's place is not settled) is still the last step, and is made when that is tapped.
 * `others`: this computer sees agents on other computers, listed below the welcome, so its phone card is left out.
 */
export function Welcome({ peers, steward, onClose, others = false }: { peers: Peer[] | null; steward?: string; onClose: () => void; others?: boolean }) {
  const machine = usePoll(api.machine, 10_000)
  const hello = !!steward || (machine.data ? machine.data.steward === true : !machine.error)
  const steps = welcomeSteps(machine.data?.checks ?? (machine.error ? [] : null), hello)
  const notReady = needsSetup(steps)
  return (
    <div className="welcome" data-testid="first-run">
      <div className="ph"><h1>Welcome</h1></div>
      <p className="muted">An agent is an assistant that keeps running on this computer and answers you here, on your phone or on Telegram.</p>
      <div className="card">
        {steps.map((s, i) => (
          <div key={s.id} className="wstep" data-step={s.id} data-state={s.state}>
            <span className={`wbx ${s.state === 'done' ? 'ok' : s.state === 'failed' ? 'err' : 'todo'}`}>{MARK[s.state] ?? i + 1}</span>
            <span className="wrap"><b>{s.title}</b><div className="text-xs text-muted-foreground">{s.state === 'checking' ? 'Checking…' : s.detail}</div></span>
          </div>
        ))}
        {/* First, what comes next. With a Steward, New agent is second. */}
        {notReady
          ? <Button asChild size="lg" className="welcome-go"><Link to="/setup" data-testid="setup-link">Set up this computer</Link></Button>
          : hello
            ? <>
                {steward ? <Button asChild size="lg" className="welcome-go"><Link to={steward} data-testid="welcome-steward">Say hello to your Steward</Link></Button> : <HelloSteward />}
                <Button asChild size="lg" variant="outline" className="welcome-go"><Link to="/new" data-testid="welcome-new">New agent</Link></Button>
              </>
            : <Button asChild size="lg" className="welcome-go"><Link to="/new">Make my first agent</Link></Button>}
        {steward && <Button type="button" variant="ghost" className="welcome-go" data-testid="welcome-close" onClick={onClose}>Close these steps</Button>}
      </div>
      {!others && <PhoneCard self={peers?.find(p => p.self) ?? null} />}
    </div>
  )
}

/** Hello to a Steward that is not made yet: makes it, then opens its chat. */
function HelloSteward() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try {
      const r = await helloSteward(api.helloSteward)
      navigate('go' in r ? r.go : rowHref({ bot: r.name }).href ?? '/')
    } catch (e) {
      setErr(`Your Steward is not ready yet: ${e instanceof Error ? e.message : String(e)}. Tap again to try once more.`)
      setBusy(false)
    }
  }
  return (
    <>
      <Button type="button" size="lg" className="welcome-go" data-testid="welcome-steward" disabled={busy} onClick={() => void go()}>{busy ? 'Getting your Steward ready…' : 'Say hello to your Steward'}</Button>
      {err && <ErrorBox error={err} />}
    </>
  )
}

function PhoneCard({ self }: { self: Peer | null }) {
  const link = phoneLink(location, self)
  const url = link?.url ?? null
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const copy = () => {
    if (!url) return
    navigator.clipboard?.writeText(url).then(() => setCopied('yes'), () => setCopied('no')) ?? setCopied('no')
  }
  return (
    <div className="card phone-card" data-testid="phone-card">
      {url && <QrCode text={url} />}
      <div className="wrap min-w-0">
        <b>Then use it from your phone</b>
        <div className="text-xs text-muted-foreground">
          {url
            ? (link?.https ? 'Scan to open this page on your phone, with chat and voice.' : 'Scan to open this page on your phone.')
            : `Open this page on your phone at this computer's network address, port ${location.port || '4300'}.`}
        </div>
        {url && (
          <div className="phone-url">
            <code className="mono-sm">{url}</code>
            <Button variant="outline" size="sm" onClick={copy}>{copied === 'yes' ? 'Copied' : 'Copy'}</Button>
          </div>
        )}
        {url && link && !link.https && (
          <div className="tiny faint" data-testid="phone-voice-note">
            Chat works anywhere on your network; voice needs HTTPS. <Link className="chat-link" to={HTTPS_SETUP_PATH}>How to turn it on</Link>
          </div>
        )}
        {copied === 'no' && <div className="tiny faint">This browser would not copy it here: select it and copy.</div>}
      </div>
    </div>
  )
}
