// The Home page's list, worked out without a DOM: bots grouped by the computer they run on, the
// order inside a group, the strip lines for computers that stopped answering, the first-run
// steps, and the address a phone should open.

import { stripMarkdown } from './chat-code.ts'
import type { NeedsYouItem } from './bot-status.ts'
import type { PermissionSummary } from '../agent-settings/view.ts'
import { labelOf } from '../agents/view.ts'
import { peerDashboardUrl } from '../access/view.ts'
import { awayDetail, awayRest, hasStuckWork, type AwayFacts } from './worker-away.ts'
import { mergeWorkers } from '../computers/view.ts'
import { computerLabel, hostLabel } from '../lib/core/local-worker.ts'

// The shapes it reads are its own (api.ts's BotBrief, BotList, Peer and MachineCheck fit them):
// api.ts is browser code, and this module is tested without a DOM.

/** What is read of a bot in the list (api.ts BotBrief). */
export interface HomeBot {
  bot: string
  /** The name people see (BOT_DISPLAY_NAME); absent = its ID. */
  displayName?: string
  running: boolean
  /** Disabled (agents/fleet.ts): nothing starts it. Absent: enabled. */
  disabled?: boolean
  remote?: { host: string; bot: string; reachable: boolean; seenAt: string }
  lastChat?: { ts: string }
  lastActivity?: { ts: string }
  /** On a turn right now, as its host saw it. Absent: idle, or a host that does not say. */
  working?: boolean
  /** Tool permission prompts waiting for an answer here (agents/fleet.ts). Absent: none, or a host that does not say. */
  permissionsWaiting?: number
  /** A trusted worker's Steward: known from the worker's own connection, not from asking that computer. */
  workerSteward?: string
}
/** What is read of the list (api.ts BotList). */
export interface HomeList<B extends HomeBot = HomeBot> { bots: B[]; remote?: { hosts: readonly { host: string; reachable: boolean; seenAt?: string | null }[] } }
/** What is read of a discovered computer (api.ts Peer). */
export interface HomePeer { nodeId?: string; name: string; self: boolean; reachable: boolean; ip: string; port: number; /** Its https dashboard address, when it reports one (untrusted: peer-url.ts). */ url?: string }
/** What is read of a machine check (api.ts MachineCheck). */
export interface HomeCheck { id: string; label: string; required: boolean; state: string; detail: string }

/** Is this bot on a turn right now? Only when its host said so and it is running and answering: absent is never read as a yes. */
export const isWorking = (b: Pick<HomeBot, 'working' | 'running' | 'remote'>): boolean =>
  b.working === true && b.running && (!b.remote || b.remote.reachable)

/** "2 working" for a computer's header; '' when none is. */
export function workingText(bots: readonly Pick<HomeBot, 'working' | 'running' | 'remote'>[]): string {
  const n = bots.filter(isWorking).length
  return n ? `${n} working` : ''
}

/** One computer's bots. */
export interface HomeGroup<B extends HomeBot = HomeBot> {
  /** Its name: the `@host` of its bots, or this computer's own. */
  host: string
  /** This computer. */
  self: boolean
  /** It answered on the last look (always true for this computer). */
  reachable: boolean
  /** When it last answered, for a computer that is not answering now. */
  seenAt: string | null
  bots: B[]
  /** False when the computer is on (its worker is connected) but its dashboard does not answer, so its own agents cannot be reached. */
  answering?: boolean
  /** The worker enrolled from it (joined by node id). */
  workerName?: string
  /** Set on a worker that is not the listed computer of the same name: what tells the two apart. */
  id?: string
}

/** What tells one group from another: in a list, and for what is remembered of it. */
export const groupId = (g: Pick<HomeGroup, 'host' | 'id'>): string => g.id ?? g.host

const time = (iso: string | undefined): number => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? t : 0
}

/** When a bot last said or heard something, on any channel. */
export const lastTs = (b: Pick<HomeBot, 'lastChat' | 'lastActivity'>): string | undefined => {
  const a = b.lastActivity?.ts, c = b.lastChat?.ts
  return a && time(a) > time(c) ? a : c ?? a
}

/** What is read of a bot's newest line on any channel (api.ts FleetBot.lastActivity). */
export interface HomeLast {
  source: 'web' | 'telegram' | 'buzz' | 'mail' | 'schedule'
  direction: 'in' | 'out'
  text: string
  ts: string
  who?: string
}

const CHANNEL_TAG: Record<string, string> = { telegram: 'Telegram', buzz: 'Buzz', mail: 'Mail', schedule: 'Schedule' }

/**
 * A bot's newest line on any channel, as the row shows it: the words, when, and a channel tag for
 * everything but web chat ("Telegram · ", "Mail · "). The newer of `lastActivity` and the web
 * chat's `lastChat` wins; a host that sends no `lastActivity` (an older one) leaves the web line.
 * Null when it has neither.
 */
export function lastOf(b: { lastChat?: { direction: 'in' | 'out'; text: string; ts: string }; lastActivity?: HomeLast }): { line: string; ts: string } | null {
  const a = b.lastActivity, c = b.lastChat
  const l: HomeLast | undefined = a && (!c || time(a.ts) > time(c.ts)) ? a : c ? { source: 'web', ...c } : undefined
  if (!l) return null
  const text = stripMarkdown(l.text) || '…'
  const who = l.source === 'web' ? (l.direction === 'in' ? 'You: ' : '') : l.who ? (l.direction === 'in' ? `${l.who}: ` : `to ${l.who}: `) : ''
  const tag = CHANNEL_TAG[l.source]
  return { line: `${tag ? `${tag} · ` : ''}${who}${text}`, ts: l.ts }
}

/** Inside a group: the newest conversation first, then running bots, then by name. */
export function byConversation(a: HomeBot, b: HomeBot): number {
  return time(lastTs(b)) - time(lastTs(a)) || Number(b.running) - Number(a.running) || a.bot.localeCompare(b.bot)
}

/** The name this computer goes by: the peer list's own entry, else a plain phrase. */
export function selfName(peers: readonly Pick<HomePeer, 'name' | 'self'>[] | null | undefined): string {
  return peers?.find(p => p.self)?.name ?? 'this computer'
}

/**
 * The groups, in the order Home shows them: this computer first, then the other computers that
 * are on, then those that are not, each by the name shown. This computer is listed even with no bots (it is
 * where a new bot goes); another computer only when it has bots. A name is one computer however it is capitalised.
 *
 * A worker's Steward goes with the computer it is enrolled from, found by node id (computers/view.ts), never by name. That
 * computer is on when its dashboard answers or its worker is connected.
 */
export function homeGroups<B extends HomeBot>(list: HomeList<B>, peers: readonly GroupPeer[] | null | undefined, workers: readonly HomeWorker[] = []): HomeGroup<B>[] {
  const self: HomeGroup<B> = { host: selfName(peers), self: true, reachable: true, seenAt: null, bots: [] }
  const others = new Map<string, HomeGroup<B>>()
  const listedPeers = peers ?? []
  const { computers, loose } = mergeWorkers(listedPeers, workers)
  const joined = new Map(computers.flatMap(c => (c.worker ? [[c.worker.name.toLowerCase(), { peer: c.peer, worker: c.worker }] as const] : [])))
  // A worker that is no listed computer, under a name a listed one has: two computers, two groups.
  const apart = new Set(loose.map(w => w.name.toLowerCase()).filter(n => listedPeers.some(p => p.name.toLowerCase() === n)))
  const stewardUp = new Set<HomeGroup<B>>()
  for (const b of list.bots) {
    if (!b.remote) { self.bots.push(b); continue }
    const at = b.workerSteward ? joined.get(b.remote.host.toLowerCase()) : undefined
    if (at?.peer.self) { self.bots.push(b); continue }
    const host = at ? at.peer.name : b.remote.host
    const id = b.workerSteward && apart.has(host.toLowerCase()) ? `worker:${host}` : undefined
    const key = (id ?? host).toLowerCase()
    const g: HomeGroup<B> = others.get(key) ?? { host, ...(id ? { id } : {}), self: false, reachable: b.remote.reachable, seenAt: null, bots: [] }
    // The newest look at any of its bots stands for the computer.
    if (time(b.remote.seenAt) > time(g.seenAt ?? undefined)) g.seenAt = b.remote.seenAt
    // A Steward speaks for its computer only where nothing else does: a worker that is off may still answer as a computer, and the reverse.
    const peersHere = g.bots.some(x => !x.workerSteward)
    if (!b.workerSteward) g.reachable = (!peersHere || g.reachable) && b.remote.reachable
    else {
      if (b.remote.reachable) stewardUp.add(g)
      if (!peersHere) g.reachable = b.remote.reachable
    }
    g.bots.push(b)
    others.set(key, g)
  }
  for (const h of list.remote?.hosts ?? []) {
    const g = others.get(h.host.toLowerCase())
    if (!g) continue
    g.reachable = h.reachable
    if (h.seenAt && time(h.seenAt) > time(g.seenAt ?? undefined)) g.seenAt = h.seenAt
  }
  // One machine: on when its dashboard answers or its worker is connected.
  for (const { peer, worker } of joined.values()) {
    const g = peer.self ? self : others.get(peer.name.toLowerCase())
    if (!g) continue
    g.workerName = worker.name
    if (peer.self) continue
    const answering = g.bots.some(b => !b.workerSteward) ? g.reachable : peer.reachable === true
    const up = answering || worker.connected === true || stewardUp.has(g)
    g.reachable = up
    if (up && !answering) g.answering = false
  }
  for (const g of [self, ...others.values()]) g.bots.sort(byConversation)
  const rest = [...others.values()].sort((a, b) => Number(b.reachable) - Number(a.reachable) || hostLabel(a.host).localeCompare(hostLabel(b.host)))
  return [self, ...rest]
}

/** A computer seen before (api.ts Peer, from /api/peers), with the bots it had when last seen. */
export interface RememberedPeer { name: string; self: boolean; reachable: boolean; lastSeen?: string; bots: readonly { name: string }[] }

/**
 * The list, plus the last-known bots of every computer seen before that is not answering and is
 * not already in it. The fleet list forgets a computer a while after it stops answering; the
 * computers seen before (/api/peers) keep it until it is forgotten on Machines, so Home still
 * shows it, offline. `offline` makes one such bot: not running, its computer not reachable.
 */
export function withRemembered<B extends HomeBot>(
  list: HomeList<B>,
  peers: readonly RememberedPeer[] | null | undefined,
  offline: (host: string, bot: string, seenAt: string) => B,
): HomeList<B> {
  const listed = new Set(list.bots.flatMap(b => (b.remote && !b.workerSteward ? [b.remote.host.toLowerCase()] : [])))
  const have = new Set(list.bots.map(b => b.bot.toLowerCase()))
  const extra = (peers ?? [])
    .filter(p => !p.self && !p.reachable && p.lastSeen && !listed.has(p.name.toLowerCase()))
    .flatMap(p => p.bots.filter(b => !have.has(`${b.name}@${p.name}`.toLowerCase())).map(b => offline(p.name, b.name, p.lastSeen!)))
  return extra.length ? { ...list, bots: [...list.bots, ...extra] } : list
}

type WelcomeBot = { bot: string; remote?: unknown; maintainer?: boolean; disabled?: boolean }

/** This computer's Steward in the list, or undefined. One that is turned off is not offered. */
export const stewardHere = <B extends WelcomeBot>(list: { bots: readonly B[] }): B | undefined => list.bots.find(b => b.maintainer && !b.remote && !b.disabled)

/**
 * Is this computer still new: no agent of the owner's own on it? A computer with only its Steward counts
 * as new until the owner closes the welcome (`closed`).
 */
const newHereYet = (list: { bots: readonly WelcomeBot[] }, closed: boolean): boolean =>
  list.bots.every(b => b.remote || b.maintainer) && !(closed && stewardHere(list))

/** No agent anywhere but perhaps the Steward: Home shows the welcome instead of the list. */
export const isFirstRun = (list: { bots: readonly WelcomeBot[] }, closed = false): boolean => !list.bots.some(b => b.remote) && newHereYet(list, closed)

/** A new computer that sees agents on others. Home shows the welcome above them. */
export const isNewBesideOthers = (list: { bots: readonly WelcomeBot[] }, closed = false): boolean => list.bots.some(b => b.remote) && newHereYet(list, closed)

/**
 * The welcome's hello when the Steward is not made yet: asks for it until it is here. Answers its name, or the
 * page that has what is missing (the sign-in ran out: setup; it was turned off or removed meanwhile: New agent).
 */
export async function helloSteward(
  ask: () => Promise<{ maintainer: string | null; why?: string }>, wait: () => Promise<unknown> = () => new Promise(r => setTimeout(r, 1000)),
): Promise<{ name: string } | { go: string }> {
  for (let i = 0; i < 30; i++) {
    const r = await ask()
    if (r.maintainer) return { name: r.maintainer }
    if (r.why !== 'busy') return { go: r.why === 'no-agents' ? '/setup' : '/new' }
    await wait()
  }
  throw new Error('it is taking longer than usual')
}

/** Where this device keeps that the welcome was closed. */
export const WELCOME_CLOSED_KEY = 'sya:welcome-closed'

const names = (bots: readonly HomeBot[]): string => {
  const n = bots.map(b => labelOf(b.remote?.bot ?? b.bot, b.displayName))
  return n.length <= 2 ? n.join(' and ') : `${n.slice(0, 2).join(', ')} and ${n.length - 2} more`
}

/** What is read of a worker (api.ts WorkerInstance); `away` comes to the owner only. */
export interface HomeWorker { name: string; nodeId?: string; connected?: boolean; away?: AwayFacts }
/** What grouping reads of a computer. */
export type GroupPeer = Pick<HomePeer, 'name' | 'self'> & { nodeId?: string; reachable?: boolean }

/**
 * A strip line for each computer that stopped answering: since when, and whose chats wait on it. A worker gone silent with
 * work stuck on it has one too; when its computer already has a line, that line says the jobs. One line for each.
 */
export function offlineItems(
  groups: readonly HomeGroup[],
  when: (iso: string) => string,
  workers: readonly HomeWorker[] = [],
  peers: readonly Pick<HomePeer, 'name' | 'nodeId'>[] = [],
  /** That computer's page (computer-page.ts). */
  computerHref: (name: string) => string = () => '/machines',
): NeedsYouItem[] {
  const stuck = new Set(workers.filter(w => hasStuckWork(w.away)))
  // The same computer by its name, or by its machine (a worker may be enrolled under another name).
  const workerOn = (host: string): HomeWorker | undefined => {
    const nodeId = peers.find(p => p.name.toLowerCase() === host.toLowerCase())?.nodeId
    return [...stuck].find(w => w.name.toLowerCase() === host.toLowerCase() || (!!nodeId && w.nodeId === nodeId))
  }
  const lines: NeedsYouItem[] = groups
    // A worker that is only its Steward here is not missed: its own row says offline.
    .filter(g => !g.self && !g.reachable && !(g.bots.length && g.bots.every(b => b.workerSteward)))
    .map(g => {
      const w = workerOn(g.host)
      if (w) stuck.delete(w)
      return {
        key: `host:${groupId(g)}`,
        tone: 'warn' as const,
        title: `${hostLabel(g.host)} is offline`,
        detail: `${g.seenAt ? `Last seen ${when(g.seenAt)} · ` : ''}${names(g.bots)} can't be reached until it's back.${w?.away ? ` ${awayRest(w.away)}` : ''}`,
        action: { label: 'See', href: w ? computerHref(g.host) : '/machines' },
      }
    })
  // Its computer's dashboard may answer all the same: then it is the worker that is away, not the computer.
  const on = (w: HomeWorker): boolean => !!w.nodeId && peers.some(p => p.nodeId === w.nodeId && groups.some(g => g.host.toLowerCase() === p.name.toLowerCase() && g.reachable))
  return [...lines, ...[...stuck].map(w => ({
    key: `host:${w.name}`,
    tone: 'warn' as const,
    title: on(w) ? `${computerLabel(w.name)}: its worker is not connected` : `${computerLabel(w.name)} is offline`,
    detail: awayDetail(w.away!, when),
    action: { label: 'See', href: computerHref(w.name) },
  }))]
}

/** A strip line for each bot here that still skips all permission checks only because auto mode would not work on its model. */
export function permissionItems(bots: readonly { bot: string; displayName?: string; remote?: unknown; permissions?: PermissionSummary }[], settingsHref: (bot: string) => string): NeedsYouItem[] {
  return bots
    .filter(b => !b.remote && b.permissions?.warning)
    .map(b => ({
      key: `perm:${b.bot}`,
      tone: 'warn' as const,
      title: `${labelOf(b.bot, b.displayName)} skips nearly all permission checks`,
      detail: b.permissions!.warning!,
      action: { label: 'Decide', href: settingsHref(b.bot) },
    }))
}

/**
 * A strip line for each bot that is asking to use a tool. Here: it links to the card in its chat. On
 * another computer: "needs input on <computer>", a link to its chat there, and no Allow or Deny from
 * this computer (an answer runs a command on that one, so it is given on that one).
 */
export function askingItems(bots: readonly { bot: string; displayName?: string; remote?: { host: string; bot: string; reachable?: boolean }; running?: boolean; permissionsWaiting?: number }[], chatHref: (bot: string) => string): NeedsYouItem[] {
  return bots
    .filter(b => (b.permissionsWaiting ?? 0) > 0 && b.remote?.reachable !== false)
    .map(b => b.remote
      ? {
          key: `ask:${b.bot}`,
          tone: 'err' as const,
          title: `${labelOf(b.remote.bot, b.displayName)} needs input on ${hostLabel(b.remote.host)}`,
          detail: 'It waits for an Allow or Deny, which is given on that computer.',
          action: { label: 'Open', href: chatHref(b.bot) },
        }
      : {
          key: `ask:${b.bot}`,
          tone: 'err' as const,
          title: `${labelOf(b.bot, b.displayName)} is asking to use a tool`,
          detail: b.permissionsWaiting! > 1 ? `${b.permissionsWaiting} requests wait for your Allow or Deny.` : 'It waits for your Allow or Deny.',
          action: { label: 'Answer', href: chatHref(b.bot) },
        })
}

/** The time beside a conversation: the clock today, "Yesterday", the weekday this week, else the date. */
export function chatWhen(iso: string, now: Date): string {
  const t = new Date(iso)
  if (!Number.isFinite(t.getTime())) return ''
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(t)) / 86_400_000)
  if (days <= 0) return t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  if (days < 7) return t.toLocaleDateString([], { weekday: 'short' })
  return t.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

// ---------------------------------------------------------------- first run

export type StepState = 'done' | 'failed' | 'now' | 'later' | 'checking'

export interface WelcomeStep {
  id: 'machine' | 'login' | 'bot' | 'hello'
  title: string
  detail: string
  state: StepState
}

/**
 * The welcome's steps, from GET /api/machine (null while it loads). Step 1 is every
 * required check but the Claude login (that is step 2, the same check the New bot page shows);
 * a failing one is named. With a Steward here, or one that hello makes (`steward`), the last step is saying hello to it;
 * without one, making the first agent and saying hello.
 */
export function welcomeSteps(checks: readonly HomeCheck[] | null, steward = false): WelcomeStep[] {
  const required = (checks ?? []).filter(c => c.required && c.id !== 'login')
  const failing = required.filter(c => c.state === 'fail')
  const login = checks?.find(c => c.id === 'login')
  const machine: StepState = !checks ? 'checking' : failing.length ? 'failed' : 'done'
  const signedIn: StepState = !checks ? 'checking' : login && login.state === 'ok' ? 'done' : 'failed'
  const ready = machine === 'done' && signedIn === 'done'
  return [
    {
      id: 'machine',
      title: 'This computer is ready',
      detail: failing.length ? `Not yet: ${failing.map(c => c.label).join(', ')}.` : 'Claude Code, tmux and the scheduler are set up.',
      state: machine,
    },
    {
      id: 'login',
      title: 'Logged in to Claude',
      detail: signedIn === 'failed' ? (login?.detail || 'Not logged in yet.') : 'Agents use your Claude plan.',
      state: signedIn,
    },
    ...(steward
      ? [{ id: 'hello', title: 'Say hello to your Steward', detail: 'It looks after this computer and can make your first agent with you.', state: ready ? 'now' : 'later' } as const]
      : [
          { id: 'bot', title: 'Make your first agent', detail: 'A name and what it is for. Takes a minute.', state: ready ? 'now' : 'later' } as const,
          { id: 'hello', title: 'Say hello', detail: 'You land in its chat as soon as it starts.', state: 'later' } as const,
        ]),
  ]
}

/** Something the guided setup (/setup) does is not done yet: a missing tool, or the Claude login. */
export const needsSetup = (steps: readonly WelcomeStep[]): boolean => steps.some(s => (s.id === 'machine' || s.id === 'login') && s.state === 'failed')

// ---------------------------------------------------------------- the phone's address

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i

/** How HTTPS is turned on: that part of the Sign-in & devices page (components/HttpsSetup.tsx), which shows the certificate's state once there is one. */
export const HTTPS_SETUP_PATH = '/access#https'

/** The address to show for a phone, and whether it is https (a phone's browser only opens the microphone there). */
export interface PhoneLink { url: string; https: boolean }

/**
 * The address a phone on the same network should open. This computer's own https dashboard
 * address wins when it has one (accepted only in the shape peer-url.ts allows) or the page is
 * already on https from elsewhere; else the page's own address when it is not loopback; from
 * loopback, this computer's network address and the port its dashboard answers on (plain http).
 * Null when there is none to give (no network discovery).
 */
export function phoneLink(loc: { protocol: string; hostname: string; port: string; origin: string }, self: Pick<HomePeer, 'ip' | 'port' | 'url'> | null | undefined): PhoneLink | null {
  const loopback = LOOPBACK.test(loc.hostname)
  if (!loopback && loc.protocol === 'https:') return { url: `${loc.origin}/`, https: true }
  const https = peerDashboardUrl(self?.url)
  if (https) return { url: `${https}/`, https: true }
  if (!loopback) return { url: `${loc.origin}/`, https: false }
  if (!self?.ip) return null
  const port = self.port || Number(loc.port) || 0
  return { url: `${loc.protocol}//${self.ip}${port ? `:${port}` : ''}/`, https: false }
}

/** The address only (see phoneLink). */
export const phoneUrl = (loc: Parameters<typeof phoneLink>[0], self: Parameters<typeof phoneLink>[1]): string | null => phoneLink(loc, self)?.url ?? null

// ---------------------------------------------------------------- the network, in numbers

/**
 * The Machines page's boxes (they were on Home): how many computers answer, and how many bots
 * are up, on all of them. A computer counts once discovery has listed it.
 */
export function networkStats(peers: readonly Pick<HomePeer, 'reachable'>[] | null | undefined, bots: readonly Pick<HomeBot, 'running' | 'remote'>[] | null | undefined): { computers: { up: number; of: number } | null; bots: { up: number; of: number } | null } {
  return {
    computers: peers ? { up: peers.filter(p => p.reachable).length, of: peers.length } : null,
    bots: bots ? { up: bots.filter(b => b.running && (!b.remote || b.remote.reachable)).length, of: bots.length } : null,
  }
}

// ---------------------------------------------------------------- waiting on you

/** What is read of a card waiting on the person (api.ts BoardWaiting); `host` names a bot's computer when it is not this one. */
export interface WaitingCard { bot: string; host?: string; priority: string }
/** One bot's waiting cards. */
export interface WaitingGroup<T extends WaitingCard = WaitingCard> { bot: string; host?: string; items: T[] }

const RANK: Record<string, number> = { high: 3, medium: 2, low: 1 }
const rankOf = (p: string): number => RANK[p] ?? 0

/**
 * The waiting cards, one group per bot. Inside a group: high, medium, low, none, and within the
 * same priority the order the cards came in (the server's: most blocked, then oldest). Groups:
 * the bot with the most urgent card first, then the one with more cards waiting, then the bot
 * whose first card came first. A bot on another computer is a group of its own, never merged
 * with a bot of the same name here.
 */
export function groupWaiting<T extends WaitingCard>(items: readonly T[]): WaitingGroup<T>[] {
  const groups = new Map<string, WaitingGroup<T>>()
  for (const i of items) {
    const key = `${i.host ?? ''}\0${i.bot}`
    const g = groups.get(key) ?? { bot: i.bot, ...(i.host ? { host: i.host } : {}), items: [] }
    g.items.push(i)
    groups.set(key, g)
  }
  const top = (g: WaitingGroup<T>) => Math.max(...g.items.map(i => rankOf(i.priority)))
  for (const g of groups.values()) g.items = g.items.map((x, n) => ({ x, n })).sort((a, b) => rankOf(b.x.priority) - rankOf(a.x.priority) || a.n - b.n).map(e => e.x)
  const first = new Map([...groups.values()].map((g, n) => [g, n]))
  return [...groups.values()].sort((a, b) => top(b) - top(a) || b.items.length - a.items.length || first.get(a)! - first.get(b)!)
}
