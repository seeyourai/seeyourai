// Home (`/`): your bots, as a list of conversations, like a chat app. Each row is a bot (its
// emoji, its status dot, its name, the last line of its chat and when) and opens Talk with that
// bot; Talk's ⓘ menu leads on to the bot's page and its tabs. Bots are grouped by the computer they run on. Above the list, "Needs
// you": one plain line per problem, each with the button that fixes it. With no bot anywhere,
// a welcome takes the list's place.
//
// What is read: GET /api/bots (fast, with each bot's last chat line), GET /api/peers (this
// computer's name and address), and each local bot's own verdict, GET /api/bot/<name>/state,
// the same one its page shows. Nothing here has an endpoint of its own.

import { useState } from 'react'
import { runLabel, runParts } from '../run-label.ts'
import { useRunDrop } from '../hooks.ts'
import { api, computerState, type BoardWaiting, type BotBrief, type BotState, type Peer } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { Link } from '../components/bot-parts.tsx'
import { OLD_VERSION_TEXT, UpdateReadyTag } from '../components/bot-badges.tsx'
import { QrCode } from '../components/QrCode.tsx'
import { PriorityChip } from '../components/BoardTab.tsx'
import { HomeAppNotice } from '../components/AppNotice.tsx'
import { HomeNotifyRow } from '../components/NotifyRow.tsx'
import { Disclosure } from '../components/Disclosure.tsx'
import { FleetWork, Head } from '../components/WorkSections.tsx'
import { PeerUpdate, SelfUpdate, useSelfUpdate } from '../components/HomeUpdate.tsx'
import { newestKnown } from '../update-home.ts'
import { BotPicture, type PictureStatus } from '../components/BotPicture.tsx'
import { cardUrl, type PeerAddr } from '../work-links.ts'
import { botChat } from '../bot-chat.ts'
import { botTabHref } from '../bot-tabs.ts'
import { talkHref } from '../links.ts'
import { BOT_STATUS, needsYouItems, statusOf, type NeedsYouItem } from '../bot-status.ts'
import { deviceKV, seedSeen, unreadCount } from '../chat-seen.ts'
import { chatWhen, groupWaiting, homeGroups, lastOf, lastTs, isFirstRun, needsSetup, isWorking, offlineItems, phoneUrl, workingText, welcomeSteps, withRemembered, type HomeGroup } from '../home-list.ts'

/** Where a row goes: Talk with that bot. A bot elsewhere is talked to through this dashboard as
 *  `bot@host`; a computer not answering, nowhere (`why`). */
export function rowHref(b: Pick<BotBrief, 'bot' | 'remote'>): { href?: string; why?: string } {
  if (!b.remote) return { href: talkHref(b.bot) }
  return botChat({ bot: b.remote.bot, host: b.remote.host, local: false, reachable: b.remote.reachable })
}

/** The line under a bot's name. */
export function lastLine(b: Pick<BotBrief, 'lastChat' | 'lastActivity' | 'remote'>): string {
  const last = lastOf(b)
  if (last) return last.line
  if (b.remote) return b.remote.reachable ? `On ${b.remote.host}. Tap to chat.` : `On ${b.remote.host}, which is not answering.`
  return 'No messages yet. Say hello.'
}

const TONE_STATUS: Record<string, PictureStatus> = { ok: 'online', err: 'needs', warn: 'starting', off: 'off' }

function Avatar({ b, tone, working }: { b: BotBrief; tone: string; working: boolean }) {
  return <BotPicture bot={b.bot} picture={b.picture ?? ''} emoji={b.emoji ?? ''} size="md" status={working ? 'working' : TONE_STATUS[tone] ?? 'off'} />
}

export function BotRow({ b, state, seenTs, now }: { b: BotBrief; state?: BotState | null; seenTs?: string; now: Date }) {
  const kind = statusOf(b, state)
  const { word, tone } = BOT_STATUS[kind]
  const name = b.remote?.bot ?? b.bot
  const unread = unreadCount(b.lastChat, seenTs)
  const go = rowHref(b)
  const drop = useRunDrop()
  const working = isWorking(b)
  const parts = runParts(b)
  const runs = parts ? runLabel(parts, drop) : ''
  const runsTitle = parts ? `${runLabel(parts)}${parts.effort ? ' (effort is the configured setting)' : ''}` : ''
  const inner = (
    <>
      <Avatar b={b} tone={tone} working={working} />
      <span className="t">
        <span className="n">
          <span className="botrow-name">{name}</span>
          {unread > 0 && <span className="unread" title={`${unread} new repl${unread === 1 ? 'y' : 'ies'}`}>{unread}</span>}
          {kind !== 'online' && <span className={`botrow-status ${tone}`}>{word}</span>}
          {working && <span className="botrow-working" data-testid="working">Working</span>}
          {runs && <span className="botrow-runs" title={runsTitle}>{runs}</span>}
          <UpdateReadyTag bot={b} />
          {b.provider?.error && <span className="tag err" title={b.provider.error}>broken</span>}
        </span>
        <span className="last">{lastLine(b)}</span>
      </span>
      <span className="when">{lastTs(b) ? chatWhen(lastTs(b)!, now) : ''}</span>
    </>
  )
  return go.href
    ? <Link className="botrow" to={go.href}>{inner}</Link>
    : <div className="botrow" title={go.why} data-testid="no-chat">{inner}</div>
}

function HostHead({ g, peer, now }: { g: HomeGroup; peer?: Peer; now: Date }) {
  const note = [g.self ? 'this computer' : '', peer?.os ?? ''].filter(Boolean).join(' · ')
  return (
    <div className="hosthead">
      <span className={`st ${g.reachable ? 'ok' : 'off'}`} />
      <b>{g.host}</b>
      {note && <span>{note}</span>}
      <span className="sp" />
      {workingText(g.bots) && <span className="botrow-working" data-testid="host-working">{workingText(g.bots)}</span>}
      <span className={g.reachable ? 'faint' : 'warn-t'}>
        {computerState({ reachable: g.reachable, lastSeen: peer?.lastSeen ?? g.seenAt ?? undefined }, now.getTime())}
      </span>
    </div>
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
    <div className="attn warn" data-testid="stale-bots">
      <span className="attn-ic" aria-hidden>⬆️</span>
      <span className="t">
        <b>{stale.length ? `${stale.length} bot${stale.length === 1 ? '' : 's'} can update` : 'Restarting to update'}</b>
        <span className="small muted">
          {OLD_VERSION_TEXT}{queued ? ` ${queued} waiting until idle, one at a time.` : ' They restart one at a time, each when it is idle.'}
        </span>
        {err && <ErrorBox error={err} />}
      </span>
      {stale.length > 0 && <button className="btn slim ghost" disabled={busy} onClick={go}>Restart all when idle</button>}
    </div>
  )
}

function NeedsYou({ items, iconOf }: { items: NeedsYouItem[]; iconOf: (key: string) => string }) {
  if (!items.length) return null
  return (
    <div className="attn-list" data-testid="needs-you">
      {items.map(i => (
        <Link key={i.key} className={`attn ${i.tone === 'warn' ? 'warn' : ''}`} to={i.action.href}>
          <span className="attn-ic" aria-hidden>{iconOf(i.key)}</span>
          <span className="t"><b>{i.title}</b><span className="small muted">{i.detail}</span></span>
          <span className={`btn slim ${i.tone === 'warn' ? 'ghost' : ''}`}>{i.action.label}</span>
        </Link>
      ))}
    </div>
  )
}

/** Tasks on the bots' boards that are assigned to you, so a bot that is stuck on you is not waiting unseen. */
function WaitingOnYou({ peers }: { peers?: readonly Peer[] }) {
  const w = usePoll(api.boardWaiting, 30_000)
  return <WaitingList items={w.data?.waiting ?? []} peers={peers} />
}

/** The list itself, folded to one line ("Waiting on you" and a count) until opened: one block per bot, shaped like "Working on now"; each line opens that task's page. */
export function WaitingList({ items, peers, open }: { items: (BoardWaiting & { host?: string })[]; peers?: readonly PeerAddr[]; open?: boolean }) {
  if (!items.length) return null
  return (
    <section data-testid="waiting-on-you">
      <Disclosure id="home-waiting" title="Waiting on you" count={items.length} alert defaultOpen={open}>
      <div className="botlist">
        {groupWaiting(items).map(g => (
          <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={`${g.host ?? ''}/${g.bot}`} data-testid="waiting-bot">
            <Head b={g} peers={peers} />
            <ul className="list-none m-0 mt-1.5 p-0">
              {g.items.map(i => {
                const to = cardUrl(i, i.id, peers)
                const body = (
                  <>
                    <span className="flex-1 min-w-0 [overflow-wrap:anywhere]">
                      <span className="block text-[14px] leading-[1.35] text-fg">{i.title}</span>
                      <span className="flex flex-wrap items-center gap-1.5 mt-1 text-[11.5px] text-faint">
                        <span>{i.status}</span>
                        {(i.priority !== 'none' || i.blocks > 0) && (
                          <span className="bd-meta mt-0" data-testid="waiting-meta">
                            <PriorityChip priority={i.priority} />
                            {i.blocks > 0 && <span className="bd-blocks" title={`${i.blocks} other task${i.blocks === 1 ? '' : 's'} wait for this one`}>blocks {i.blocks}</span>}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="flex-none mt-0.5 font-mono text-[11.5px] text-faint">{i.updated ? i.updated.slice(5, 16).replace('-', '/') : ''}</span>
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

const NewBot = () => <Link className="btn slim ghost" to="/new">＋ New bot</Link>

export function HomeView() {
  const list = usePoll(api.bots, 15_000)
  const peers = usePoll(api.peers, 30_000)
  const local = (list.data?.bots ?? []).filter(b => !b.remote).map(b => b.bot)
  // Each bot's own verdict, the one its page shows: what the strip and the dots say.
  const selfUpdate = useSelfUpdate()
  const states = usePoll(() => Promise.all(local.map(n => api.botState(n).catch(() => null))), 15_000, [local.join(',')])

  if (!list.data) {
    return (
      <>
        <div className="ph"><h1>Your bots</h1><span className="sp" /><NewBot /></div>
        {list.error ? <ErrorBox error={list.error} /> : <Loading what="Loading your bots" />}
      </>
    )
  }
  if (isFirstRun(list.data)) return <Welcome peers={peers.data?.peers ?? null} />

  const now = new Date()
  const stateOf = new Map((states.data ?? []).filter((s): s is BotState => !!s).map(s => [s.bot, s]))
  // A computer seen before and not answering stays listed, offline, with its last-known bots.
  const listed = withRemembered(list.data, peers.data?.peers, (host, bot, seenAt): BotBrief =>
    ({ bot: `${bot}@${host}`, running: false, channels: [], remote: { host, bot, reachable: false, source: 'last-known', seenAt } }))
  const groups = homeGroups(listed, peers.data?.peers)
  const newest = newestKnown(peers.data?.peers, selfUpdate.info?.binary ? selfUpdate.info.latest : undefined)
  const peerOf = new Map((peers.data?.peers ?? []).map(p => [p.name, p]))
  const items = [
    ...needsYouItems([...stateOf.values()], b => botTabHref(b, 'settings')),
    ...offlineItems(groups, iso => chatWhen(iso, now)),
  ]
  const emojiOf = new Map(list.data.bots.map(b => [b.bot, b.emoji]))
  const seen = seedSeen(deviceKV, list.data.bots)

  return (
    <div className="home" data-testid="home">
      <div className="ph"><h1>Your bots</h1><span className="sp" /><NewBot /></div>
      {list.error && <div className="mb-2.5"><ErrorBox error={`${list.error}. Showing the last good list.`} /></div>}
      <StaleBots bots={list.data.bots} onDone={list.reload} />
      <NeedsYou items={items} iconOf={k => (k.startsWith('host:') ? '🖥️' : emojiOf.get(k.slice(4)) || '⚠️')} />
      <WaitingOnYou peers={peers.data?.peers} />
      <FleetWork peers={peers.data?.peers} />
      {groups.map(g => (
        <section key={g.host} data-testid={`host-${g.self ? 'self' : g.host}`}>
          <HostHead g={g} peer={peerOf.get(g.host)} now={now} />
          {g.self ? <SelfUpdate u={selfUpdate} /> : peerOf.has(g.host) && <PeerUpdate peer={peerOf.get(g.host)!} newest={newest} peers={peers.data?.peers} />}
          {/* A computer not answering: its last-known bots, greyed. */}
          <div className={g.reachable ? 'botlist' : 'botlist opacity-55'}>
            {g.bots.length
              ? g.bots.map(b => <BotRow key={b.bot} b={b} state={stateOf.get(b.bot)} seenTs={seen[b.bot]} now={now} />)
              : <div className="botrow empty-row"><span className="muted small">No bots on this computer yet.</span><span className="sp" /><NewBot /></div>}
          </div>
        </section>
      ))}
      <HomeNotifyRow />
      <HomeAppNotice />
      <p className="hint">Tap a bot to chat with it. Its status dot: green online, red needs you, amber starting, grey stopped or offline; a pulsing ring and “Working” while it is on a task.</p>
    </div>
  )
}

// ---------------------------------------------------------------- first run

const MARK: Record<string, string> = { done: '✓', failed: '✗' }

function Welcome({ peers }: { peers: Peer[] | null }) {
  const machine = usePoll(api.machine, 10_000)
  const steps = welcomeSteps(machine.data?.checks ?? (machine.error ? [] : null))
  const notReady = needsSetup(steps)
  return (
    <div className="welcome" data-testid="first-run">
      <div className="ph"><h1>Welcome 👋</h1></div>
      <p className="muted">
        A bot is an assistant that keeps running on this computer, remembers what you tell it, and answers you here,
        in the phone app or on Telegram.
      </p>
      <div className="card">
        {steps.map((s, i) => (
          <div key={s.id} className="wstep" data-step={s.id} data-state={s.state}>
            <span className={`wbx ${s.state === 'done' ? 'ok' : s.state === 'failed' ? 'err' : 'todo'}`}>{MARK[s.state] ?? i + 1}</span>
            <span className="wrap"><b>{s.title}</b><div className="small muted">{s.state === 'checking' ? 'Checking…' : s.detail}</div></span>
          </div>
        ))}
        {notReady && <Link className="btn welcome-go" to="/setup" data-testid="setup-link">Set up this machine</Link>}
        <Link className={`btn big welcome-go ${notReady ? 'ghost' : ''}`} to="/new">Make my first bot</Link>
      </div>
      <PhoneCard self={peers?.find(p => p.self) ?? null} />
      <p className="hint text-center">Already have bots? This screen only shows when there are none.</p>
    </div>
  )
}

function PhoneCard({ self }: { self: Peer | null }) {
  const url = phoneUrl(location, self)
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
        <div className="small muted">
          {url
            ? 'Scan to open this page on your phone. Chat works anywhere on your network.'
            : `Open this page on your phone at this computer's network address, port ${location.port || '4300'}.`}
        </div>
        {url && (
          <div className="phone-url">
            <code className="mono-sm">{url}</code>
            <button className="btn slim ghost" onClick={copy}>{copied === 'yes' ? 'Copied' : 'Copy'}</button>
          </div>
        )}
        {copied === 'no' && <div className="tiny faint">This browser would not copy it here: select it and copy.</div>}
      </div>
    </div>
  )
}
