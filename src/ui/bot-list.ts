// The bot list, worked out without a DOM: what one row says and in what order the rows go. The column
// of bots down the left of a wide screen (components/BotSidebar.tsx) and Home's rows (views/HomeView.tsx)
// both draw from here, so a bot reads the same in both: this computer's first, then each other computer's
// (computerGroups); in each, needs you first, then working, then the rest, newest conversation first; and ONE
// line under the name.
//
// Nothing here is fetched: it reads what Home already reads (GET /api/bots, each bot's verdict, the work
// on the boards, the cards waiting on you). Pure and DOM-free, so the tests compile it.

import { botChat } from './bot-chat.ts'
import { BOT_STATUS, statusOf, type BotStatusKind, type Verdict } from './bot-status.ts'
import { botTabHref, type BotTab } from '../lib/core/bot-tabs.ts'
import { groupId, homeGroups, lastOf, type GroupPeer, type HomeBot, type HomeGroup, type HomeLast, type HomeList, type HomeWorker } from './home-list.ts'
import { hostLabel } from '../lib/core/local-worker.ts'
import { MAINTAINER_USERNAME } from '../host/view.ts'

/** What is read of a bot (api.ts BotBrief). */
export interface ListBot extends HomeBot {
  /** The lead bot (see isLead). */
  lead?: boolean
  /** This computer's Steward (see isMaintainer). */
  maintainer?: boolean
  remote?: { host: string; bot: string; reachable: boolean; seenAt: string }
  lastChat?: { direction: 'in' | 'out'; text: string; ts: string }
  lastActivity?: HomeLast
  /** A trusted worker's Steward (api.ts FleetBot.workerSteward). */
  workerSteward?: 'ready' | 'off' | 'offline' | 'update'
  /** Its computer is on (the worker is connected) but the dashboard it is read from does not answer (computerGroups). */
  computerUp?: boolean
  /** The other address of the same Steward, not listed beside it (computerGroups). */
  also?: string[]
}
/** What is read of one bot's work (api.ts BotWork): the cards it is on now, and how many are queued. */
export interface WorkRef { bot: string; host?: string; now: readonly { title: string }[]; counts?: { now: number; queue: number } }
/** What is read of a card waiting on you (api.ts BoardWaiting). */
export interface WaitRef { bot: string; host?: string; title: string }

/** The lead bot: this computer's bot the owner chose as the main one (agents/lead.ts, `lead` on its row). A bot on another computer never is. */
export const isLead = (b: { lead?: boolean; remote?: unknown }): boolean => b.lead === true && !b.remote

/** This computer's Steward (docs/STEWARD.md, `maintainer` on its row). Another computer's is shown as its own. */
export const isMaintainer = (b: { maintainer?: boolean; remote?: unknown }): boolean => b.maintainer === true && !b.remote

/** Inside a group, the lead bot first, the others in the order they were. Home's rows: the lead is the bot shown first. */
export function leadFirst<B extends { lead?: boolean; remote?: unknown }>(bots: readonly B[]): B[] {
  const i = bots.findIndex(isLead)
  return i <= 0 ? [...bots] : [bots[i]!, ...bots.slice(0, i), ...bots.slice(i + 1)]
}

/** A bot's one name across the lists: `name` here, `name@host` on another computer. */
export const listKey = (bot: string, host?: string): string => (host ? `${bot}@${host}` : bot)
const keyOf = (b: Pick<ListBot, 'bot' | 'remote'>): string => (b.remote ? listKey(b.remote.bot, b.remote.host) : b.bot)

/** Is this bot on a turn right now? Only when its host said so and it is running and answering. */
const working = (b: Pick<HomeBot, 'working' | 'running' | 'remote'>): boolean =>
  b.working === true && b.running && (!b.remote || b.remote.reachable)

/** What the boards say of one bot (by its list key): the card it is on, how many it is on, how many are queued, how many wait on the person. The row and the call's greeting both read it, so "what is it working on" is worked out once. */
export function workFacts(key: string, work: readonly WorkRef[] | null | undefined, waiting: readonly WaitRef[] | null | undefined) {
  const mine = work?.find(w => listKey(w.bot, w.host) === key)
  return {
    known: !!mine,
    nowTitle: mine?.now[0]?.title?.trim() || null,
    nowCount: mine?.counts?.now ?? mine?.now.length ?? 0,
    queued: mine?.counts?.queue ?? 0,
    waiting: (waiting ?? []).filter(w => listKey(w.bot, w.host) === key).length,
  }
}

/** What a row knows about its bot. */
export interface RowFacts {
  /** Its status word's kind (bot-status.ts): needs is a stuck verdict. */
  kind: BotStatusKind
  working: boolean
  /** Live and blocking: stuck, or it asks to use a tool and waits on your Allow or Deny. Cards waiting on you do NOT count (they show inside the agent's page). */
  needsYou: boolean
  /** Tool permission prompts waiting on you (the card is in its chat). */
  asking?: number
  /** Cards waiting on you. */
  waiting: number
  /** The card it is on now, when its board has one in progress. */
  nowTitle: string | null
  /** The active plan limit takes the place of the last-message preview. */
  limitDetail?: string
  /** It cannot be reached, though its computer is on. */
  computerUp?: boolean
}

/** What is known of each bot, from the four reads. A read not back yet counts as nothing. */
export function rowFacts(b: ListBot, state: Verdict | null | undefined, work: readonly WorkRef[] | null | undefined, waiting: readonly WaitRef[] | null | undefined): RowFacts {
  const key = keyOf(b)
  const kind = statusOf(b, state)
  const w = workFacts(key, work, waiting)
  const cards = w.waiting
  const asking = b.remote ? 0 : b.permissionsWaiting ?? 0
  return {
    // Its line says why it cannot be written to, or that a message starts it: "stopped" would read as something to fix.
    kind: b.workerSteward && b.workerSteward !== 'offline' && kind === 'stopped' ? 'online' : kind,
    working: working(b),
    // One on another computer that waits for an Allow or Deny needs you too; the answer is given there, so it is not `asking` here.
    needsYou: kind === 'needs' || asking > 0 || (!!b.remote?.reachable && (b.permissionsWaiting ?? 0) > 0),
    asking,
    waiting: cards,
    nowTitle: w.nowTitle,
    ...(b.computerUp ? { computerUp: true } : {}),
    ...(kind === 'limited' && state ? { limitDetail: state.detail } : {}),
  }
}

/** The line under a bot's name when there is no card to name: its newest message on any channel. */
export function lastLine(b: Pick<ListBot, 'lastChat' | 'lastActivity' | 'remote' | 'workerSteward' | 'computerUp'> & { running?: boolean }): string {
  if (b.workerSteward === 'update') return 'Update this worker to talk to it'
  if (b.workerSteward === 'off') return 'Talking to it from here is turned off there'
  const last = lastOf(b)
  if (last) return last.line
  if (b.workerSteward === 'offline') return 'Offline'
  if (b.workerSteward) return b.running ? 'No messages yet. Say hello.' : 'Your first message starts it.'
  if (b.computerUp) return 'Can’t be reached right now'
  if (b.remote) return b.remote.reachable ? `On ${hostLabel(b.remote.host)}. Tap to chat.` : `On ${hostLabel(b.remote.host)}, which is not answering.`
  return 'No messages yet. Say hello.'
}

/** The ONE line under the name: the card it is on, else its newest message. */
export const rowLine = (b: ListBot, f: Pick<RowFacts, 'nowTitle' | 'asking' | 'limitDetail'>): string =>
  f.asking ? (f.asking > 1 ? `Asks to use a tool (${f.asking}): open its chat to answer` : 'Asks to use a tool: open its chat to answer') : f.limitDetail ?? f.nowTitle ?? lastLine(b)

/** The status word beside the name, or '' when there is nothing to say (online), or the needs-you badge says it. */
export const rowWord = (f: Pick<RowFacts, 'kind' | 'needsYou' | 'computerUp'>): string => (f.kind === 'online' || f.needsYou ? '' : f.kind === 'offline' && f.computerUp ? 'not reachable' : BOT_STATUS[f.kind].word)

const rank = (f: RowFacts): number => (f.needsYou ? 0 : f.working ? 1 : 2)

/** Needs you first, then working, then the rest in the order given (Home's: newest conversation first). Stable. */
export function listOrder<B>(bots: readonly B[], factsOf: (b: B) => RowFacts): B[] {
  return bots.map((b, n) => ({ b, n, r: rank(factsOf(b)) })).sort((x, y) => x.r - y.r || x.n - y.n).map(e => e.b)
}

/** How many bots need you (the "N need you" on Everything, and on the phone's Menu button). */
export const needYouCount = (facts: readonly Pick<RowFacts, 'needsYou'>[]): number => facts.filter(f => f.needsYou).length

/** "2 need you" ('' for none). */
export const needYouText = (n: number): string => (n > 0 ? `${n} need${n === 1 ? 's' : ''} you` : '')

/** The picture's corner mark: working, else needs you (a live prompt), else the status word's. */
export function rowMark(f: Pick<RowFacts, 'kind' | 'working' | 'needsYou'> & { asking?: number }): 'online' | 'working' | 'needs' | 'starting' | 'off' {
  // A bot blocked on a prompt reads as working on its screen: waiting on you is the truer mark.
  if (f.asking) return 'needs'
  if (f.kind === 'limited') return 'needs'
  if (f.working) return 'working'
  if (f.needsYou) return 'needs'
  return f.kind === 'online' ? 'online' : f.kind === 'starting' ? 'starting' : 'off'
}

/** Where Home's row goes: Talk with that bot. A bot elsewhere is talked to through this dashboard as
 *  `bot@host`; a computer not answering, nowhere (`why`). */
export function rowHref(b: Pick<ListBot, 'bot' | 'remote' | 'workerSteward'>): { href?: string; why?: string } {
  // Always opens: what it said is kept here, and its page says why it cannot be written to.
  if (b.workerSteward) return { href: botTabHref(b.bot, 'chat') }
  if (!b.remote) return botChat({ bot: b.bot, local: true })
  return botChat({ bot: b.remote.bot, host: b.remote.host, local: false, reachable: b.remote.reachable })
}

/** What a page is, as the list needs it (App.tsx Route). */
export interface ListRoute { kind: string; bot?: string; botTab?: BotTab; /** The agent whose chat Talk has open (`/talk?bot=`): where a row of another computer goes. */ talk?: string }

/** Where the column's row goes: the bot's page, on the tab open now when another bot's page is open
 *  (Board to Board), else its Chat. A bot on another computer: as Home's row. */
export function switchHref(b: Pick<ListBot, 'bot' | 'remote' | 'workerSteward'>, route: ListRoute): string | undefined {
  if (b.remote) return rowHref(b).href
  return botTabHref(b.bot, route.kind === 'bot' ? route.botTab ?? 'chat' : 'chat')
}

/** This bot's page (or one of its cards) is the page shown. */
export const isOpenBot = (b: Pick<ListBot, 'bot' | 'remote' | 'workerSteward' | 'also'>, route: ListRoute): boolean =>
  [b.bot, ...(b.also ?? [])].some(bot => ((route.kind === 'bot' || route.kind === 'task') && route.bot === bot) || (!!b.remote && route.talk === bot))

/**
 * A computer's Steward is one agent, though it can be known twice: as the computer's own, and through its worker. One row is
 * kept, and it answers to both addresses. This computer's own always wins. Elsewhere: the one that can be talked to now, and of
 * two that can, the one with the newer conversation (so nothing new is hidden), the worker's when neither is newer.
 */
function oneSteward<B extends ListBot>(bots: readonly B[]): B[] {
  const worker = bots.find(b => b.workerSteward)
  const own = worker && bots.find(b => !b.workerSteward && (b.maintainer || b.remote?.bot === MAINTAINER_USERNAME))
  if (!worker || !own) return [...bots]
  const usable = worker.workerSteward === 'ready'
  const ts = (b: B) => Date.parse(lastOf(b)?.ts ?? '') || 0
  const keepOwn = !own.remote || (own.remote.reachable && (!usable || ts(own) > ts(worker)))
  const [kept, dropped] = keepOwn ? [own, worker] : [worker, own]
  return bots.filter(b => b !== dropped).map(b => (b === kept ? { ...b, also: [dropped.bot] } : b))
}

/**
 * The agents by computer, in the ONE order Home and the list share: this computer first, then the others that are on, then those
 * that are not, each by name (home-list.ts homeGroups); in each, needs you, then working, then the newest conversation. Two computers
 * that go by one name share one group, because `agent@name` is all that tells their agents apart: an address is listed once.
 */
export function computerGroups<B extends ListBot>(list: HomeList<B>, peers: readonly GroupPeer[] | null | undefined, factsOf: (b: B) => RowFacts, workers: readonly HomeWorker[] = []): HomeGroup<B>[] {
  return homeGroups(list, peers, workers).map(g => {
    const once = new Map<string, B>()
    for (const b of g.bots) if (!once.has(b.bot) || (b.remote?.reachable && !once.get(b.bot)!.remote?.reachable)) once.set(b.bot, b)
    const bots = oneSteward([...once.values()]).map(b => (g.answering === false && !b.workerSteward && b.remote ? { ...b, computerUp: true } : b))
    return { ...g, bots: listOrder(bots, factsOf) }
  })
}

/** The workers' Stewards apart from the agents: each stands under its computer's name, by name. */
export function splitStewards<B extends ListBot>(bots: readonly B[]): { agents: B[]; stewards: B[] } {
  return {
    agents: bots.filter(b => !b.workerSteward),
    stewards: bots.filter(b => b.workerSteward).sort((a, b) => (a.remote?.host ?? '').localeCompare(b.remote?.host ?? '')),
  }
}

/** The cookie shadcn's Sidebar keeps its open/folded state in (components/ui/sidebar.tsx). */
export const SIDEBAR_COOKIE = 'sidebar_state'

/** Whether the column was left open on this device, from `document.cookie`: open unless it was folded. */
export function sidebarOpenFrom(cookie: string): boolean {
  const m = new RegExp(`(?:^|;\\s*)${SIDEBAR_COOKIE}=([^;]*)`).exec(cookie)
  return m?.[1] !== 'false'
}

/** How long nobody writes to an agent before it counts as idle: 7 days. */
export const IDLE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Is this agent sleeping, for the list? It is stopped (or already put to sleep), or nobody has written to it for 7 days
 * (or ever); AND it does not need you, has no unread messages, is not working now, and is not the lead.
 * Only talk counts: its web chat, or a newest message that came by web or Telegram. Mail between agents and
 * schedules do not keep it awake. Pure, so Home can reuse it.
 */
export function isSleeping(b: ListBot, f: Pick<RowFacts, 'kind' | 'working' | 'needsYou'>, unread: number, now: number): boolean {
  if (f.needsYou || f.working || unread > 0 || isLead(b)) return false
  if (f.kind === 'stopped' || f.kind === 'sleeping' || f.kind === 'disabled') return true
  const ts = lastTalkTs(b)
  return ts === null || now - ts >= IDLE_MS
}

/** When someone last talked with it: the newest of its web chat and a web or Telegram newest message; null when never. */
export function lastTalkTs(b: Pick<ListBot, 'lastChat' | 'lastActivity'>): number | null {
  const a = b.lastActivity
  const times = [b.lastChat?.ts, a && (a.source === 'web' || a.source === 'telegram') ? a.ts : undefined]
    .map(t => Date.parse(t ?? '')).filter(Number.isFinite)
  return times.length ? Math.max(...times) : null
}

/**
 * The list split: the agents awake, the ones sleeping, and the ones stopped. `sleeping` is idle (running, but nobody has
 * talked to it for 7 days) or put to sleep. `stopped` is not running: stopped, or on a computer that is offline. An unread
 * message does not keep a stopped agent in the main list (its badge shows in the Stopped section); the lead, the
 * agent open on screen, one that needs you and one with a running clone (`hasClones`) do stay awake. Order kept.
 */
export function splitSleeping<B extends ListBot>(bots: readonly B[], factsOf: (b: B) => RowFacts, unreadOf: (b: B) => number, now: number, isOpen: (b: B) => boolean = () => false, hasClones: (b: B) => boolean = () => false): { awake: B[]; sleeping: B[]; stopped: B[] } {
  const awake: B[] = [], sleeping: B[] = [], stopped: B[] = []
  for (const b of bots) {
    const f = factsOf(b)
    // The agent open on screen, the lead, one that needs you and one with a running clone always stay in view: a clone's
    // rows hang under its agent, so an agent folded into Sleeping or Stopped would hide its running clones.
    if (isOpen(b) || isLead(b) || f.needsYou || hasClones(b)) { awake.push(b); continue }
    if (f.kind === 'stopped' || f.kind === 'offline' || f.kind === 'disabled') { stopped.push(b); continue }
    if (isSleeping(b, f, unreadOf(b), now)) sleeping.push(b)
    else awake.push(b)
  }
  return { awake, sleeping, stopped }
}

/** The label of the folded Stopped group: "⏹ Stopped · 2", with the unread total when there is one: "⏹ Stopped · 2 · 3 unread". */
export const stoppedLabel = (n: number, unread = 0): string => `Stopped · ${n}${unread > 0 ? ` · ${unread} unread` : ''}`

/** The label of the folded group: "Sleeping · 3" (the row draws its own icon). */
export const sleepingLabel = (n: number): string => `Sleeping · ${n}`

/** The line under an idle agent's name: "idle · last talked 9d ago", or "idle · nobody has talked to it". */
export function idleLine(b: Pick<ListBot, 'lastChat' | 'lastActivity'>, now: number): string {
  const ts = lastTalkTs(b)
  if (ts === null) return 'idle · nobody has talked to it'
  const d = Math.max(1, Math.floor((now - ts) / (24 * 60 * 60 * 1000)))
  return `idle · last talked ${d}d ago`
}

/** Which part of the list folds: `sleeping` and `stopped` of this computer, the same of another one (`sleeping:demo-mac`), or that computer's whole group. */
export type FoldId = 'sleeping' | 'stopped' | `${'sleeping' | 'stopped' | 'computer'}:${string}`
/** Where a fold's open/closed choice is kept on this device. */
export const foldKey = (id: FoldId): string => {
  const [part, host] = id.split(/:(.*)/s) as [string, string?]
  return `sya:${part}-open${host ? `:${host.toLowerCase()}` : ''}`
}
interface KVLike { get(key: string): string | null; set(key: string, value: string): void }
/** What was chosen on this device: open, closed, or nothing yet (null). */
export const readFold = (kv: KVLike, id: FoldId): boolean | null => {
  const v = kv.get(foldKey(id))
  return v === 'open' ? true : v === 'closed' ? false : null
}
export const writeFold = (kv: KVLike, id: FoldId, open: boolean): void => kv.set(foldKey(id), open ? 'open' : 'closed')

/** What folds inside one computer's part of the list (splitSleeping). */
export interface ListParts<B> { awake: B[]; sleeping: B[]; stopped: B[] }

/** Another computer's group in the list. */
export interface ComputerPart<B> extends ListParts<B> {
  host: string
  /** What tells it from the others (home-list.ts groupId): the key of its row and of what is remembered of it. */
  id: string
  open: boolean
  /** Said in the heading when it, or its agents, cannot be reached; '' when all is well. */
  trouble: '' | 'offline' | 'agents not answering'
  /** How many agents it has, its Steward too. */
  count: number
  /** Its Steward, above its agents. */
  stewards: B[]
  /** Drawn although the group is closed: the agent open on screen. */
  kept: B[]
  /** Of the agents a closed group hides: how many need you, and how many unread replies they have. */
  needs: number
  unread: number
}

/** The whole list: this computer's agents, then a group for each other computer that has any. */
export interface ListLayout<B> { here: ListParts<B>; others: ComputerPart<B>[]; /** No agent here but perhaps the Steward, and agents elsewhere. */ newHere: boolean }

/**
 * Lays the list out from computerGroups' groups (order kept). A group is as it was left on this device (`chosen`); before any choice
 * it is open, but closed on a computer with no agents of its own yet, and when nobody on it can be reached, its Steward included.
 */
export function listLayout<B extends ListBot>(groups: readonly HomeGroup<B>[], o: {
  factsOf: (b: B) => RowFacts; unreadOf: (b: B) => number; now: number
  isOpen?: (b: B) => boolean; hasClones?: (b: B) => boolean; chosen?: (id: string) => boolean | null
}): ListLayout<B> {
  const isOpen = o.isOpen ?? (() => false)
  const split = (bots: readonly B[]): ListParts<B> => splitSleeping(bots, o.factsOf, o.unreadOf, o.now, isOpen, o.hasClones)
  const own = groups.find(g => g.self)?.bots ?? []
  const away = groups.filter(g => !g.self && g.bots.length > 0)
  const newHere = away.length > 0 && own.every(isMaintainer)
  const others = away.map((g): ComputerPart<B> => {
    const { agents, stewards } = splitStewards(g.bots)
    const kept = g.bots.filter(isOpen)
    const hidden = g.bots.filter(b => !kept.includes(b))
    // Folded while it stood under its worker's name: still folded, until chosen again.
    const worker = g.workerName && g.workerName.toLowerCase() !== g.host.toLowerCase() ? g.workerName : undefined
    return {
      host: g.host,
      id: groupId(g),
      open: o.chosen?.(groupId(g)) ?? (worker ? o.chosen?.(worker) : null) ?? (!newHere && (g.reachable || !agents.length || stewards.some(b => b.workerSteward !== 'offline'))),
      trouble: g.reachable ? (g.answering === false ? 'agents not answering' : '') : stewards.some(b => b.workerSteward !== 'offline') ? 'agents not answering' : 'offline',
      count: g.bots.length,
      stewards, kept,
      needs: needYouCount(hidden.map(o.factsOf)),
      unread: hidden.reduce((n, b) => n + o.unreadOf(b), 0),
      // Not reached is not stopped: nothing is known of them, so they are not sorted into folds.
      ...(g.reachable && g.answering !== false ? split(agents) : { awake: agents, sleeping: [], stopped: [] }),
    }
  })
  // On a new computer the Steward is where to start: it never folds away, even before anyone has written to it.
  return { here: newHere ? { awake: own, sleeping: [], stopped: [] } : split(own), others, newHere }
}
