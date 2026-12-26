// The bot list, always there: down the left of a wide screen (1024px and up) on every page, and the same
// list in a sheet when the phone's Menu button is pressed. Built on shadcn's Sidebar (ui/sidebar.tsx).
//
// Top to bottom: Home (with "N need you"), Unread, one row per bot (its picture with its status mark,
// its name, ONE line, an unread count or a filled "needs you"): this computer's, then a group for each other
// computer that opens and closes under its name, then the places (Activity, Schedules, Boards, Computers) and the folded Settings section (on a phone
// all in the sheet, and Back, Forward and Reload for an app with no browser buttons). On a
// wide screen it folds to pictures only, remembered on this device (shadcn's own cookie).
//
// What a row says and the order of the rows is bot-list.ts; the data is useBotList.ts, shared with Home.

import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRightIcon, BotIcon, ChevronDownIcon, ChevronRightIcon, CopyIcon, CpuIcon, LaptopIcon, PlusIcon } from 'lucide-react'
import { useLiveCallBot } from '../CallSession.tsx'
import { OnCallTag } from './CallFloat.tsx'
import { type BotBrief, api, type InstanceBrief } from '../api.ts'
import { canSeeNavItem } from '../access-banner.ts'
import { navigate, usePathname, useSessionScope } from '../hooks.ts'
import { groupSections, OTHER_BOTS } from '../bot-groups.ts'
import { nameSaysMaintainer } from '../../host/view.ts'
import { isLead, isMaintainer, isOpenBot, readFold, sidebarOpenFrom, sleepingLabel, stoppedLabel, idleLine, listLayout, writeFold, needYouText, rowLine, rowMark, rowWord, switchHref, type ComputerPart, type FoldId, type ListParts, type ListRoute, type RowFacts } from '../bot-list.ts'
import { agentUnread, cloneKey, deviceKV, seedSeen, unreadByClone } from '../chat-seen.ts'
import { badgeText, menuItems, type MenuItem, type PageId } from '../../lib/core/nav.ts'
import { NavIcon } from '../nav-icons.tsx'
import { useBotList } from '../useBotList.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { computerLabel, hostLabel } from '../../lib/core/local-worker.ts'
import { useReach } from '../reach-page.ts'
import { useAllClones } from '../useClones.ts'
import { CLONES_RETRYING, cloneHref, cloneLine, cloneName, cloneStatus, groupClones } from '../clones.ts'
import { jobListOf, jobsSummaryText, jobWhereLine, jobsByAgent, type AgentJob } from '../agent-jobs.ts'
import { CloneRowMenu, JobRowMenu } from './RowMenu.tsx'
import { jobHref } from '../job-detail.ts'
import { useBotNames } from '../useBotLabel.ts'
import { botLabel, botUsername } from '../bot-identity.ts'

export { sidebarOpenFrom }
import { Link } from './bot-parts.tsx'
import { BotPicture } from './BotPicture.tsx'
import { BotRowMenu } from './BotRowMenu.tsx'
import { GroupLabel, NewGroupButton, useBotGroups, type BotGroupsApi } from './BotGroups.tsx'
import { computersAction } from '../app-computers.ts'
import { computerHref } from '../computer-page.ts'
import { MenuPanel, pageActions, ReloadButton, SettingsFold } from './NavMenu.tsx'
import { AccountItem } from './AccountItem.tsx'
import { VersionText } from './DashboardVersion.tsx'
import { ThemeToggle } from './ThemeRow.tsx'
import { Wordmark } from './Wordmark.tsx'
import { useUnreadCount } from '../views/UnreadView.tsx'
import { Badge } from './ui/badge.tsx'
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupAction, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarTrigger, useSidebar,
} from './ui/sidebar.tsx'

/** The places the list itself shows at its top (Home, Unread), so the pages below leave them out. */
const TOP = ['bots', 'unread']

/** The page shown, as the list needs it (App.tsx Route). */
export interface SidebarRoute extends ListRoute { tab: PageId; job?: string }

// The row's menu button (BotRowMenu) floats over its right edge, so shadcn's reserved gap is off; only a touch screen, where the button is always shown, keeps one.
const ROW = 'h-auto min-h-14 gap-3 py-2 group-has-data-[sidebar=menu-action]/menu-item:pr-2 pointer-coarse:group-has-data-[sidebar=menu-action]/menu-item:pr-10 data-active:shadow-[inset_2px_0_0_var(--brand)] group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:p-0.5! group-data-[collapsible=icon]:justify-center'

/** A running clone of an agent: an indented row under it, marked a clone, that opens the clone's own chat. Folded to pictures, it is not shown. */
function CloneItem({ c, route, isOwner, onPick, unread = 0 }: { c: InstanceBrief; isOwner: boolean; route: SidebarRoute & { clone?: string }; onPick: () => void; unread?: number }) {
  const name = cloneName(c)
  // Under its agent's row the agent's name says nothing new: the row reads as its task, a badge on the dot says it is a clone, and a quiet line says where it runs (only when elsewhere).
  const title = cloneLine(c) || name
  const where = c.on ? computerLabel(c.on) : ''
  const current = route.kind === 'clone' && route.bot === c.agent && route.clone === c.id
  const st = cloneStatus(c, Date.now())
  return (
    <CloneRowMenu c={c} isOwner={isOwner} onPick={onPick}>
    <SidebarMenuItem data-testid="sidebar-clone" data-clone={c.id} className="group-data-[collapsible=icon]:hidden">
      <SidebarMenuButton asChild isActive={current} tooltip={`${name}${where ? ` on ${where}` : ''}: ${title}`} className="ml-6 h-auto min-h-11 w-auto gap-2 py-1.5 data-active:shadow-[inset_2px_0_0_var(--brand)]">
        <Link to={cloneHref(c.agent, c.id)} current={current} aria-label={`${name}, ${st.label || 'running'}${where ? ` on ${where}` : ''}${unread ? `, ${unread} unread` : ''}`} onClick={onPick}>
          {/* The indented row is always a clone: its copy icon is its mark, green only while it works (the status dot's job). */}
          <CopyIcon aria-hidden className={`size-3.5 flex-none ${st.kind === 'working' ? 'text-ok' : st.kind === 'needs-you' ? 'text-warn' : 'text-faint'}`} data-testid="sidebar-clone-dot" data-status={st.kind} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-fg">{title}<span className="sr-only">, clone</span></span>
            {st.label && <span className={`truncate text-xs ${st.kind === 'needs-you' ? 'font-medium text-warn' : st.kind === 'working' ? 'text-ok' : 'text-dim'}`} data-testid="sidebar-clone-status">{st.label}</span>}
            {isOwner && c.planLimit && <span className="truncate text-xs text-warn" data-testid="sidebar-clone-limit">Plan limit</span>}
            {/* Only a clone on another computer says where; the clone's own page links to that computer. */}
            {where && (
              <span className="flex min-w-0 items-center gap-1 text-xs text-dim">
                <LaptopIcon aria-hidden className="size-3 flex-none" /><span className="truncate" data-testid="sidebar-clone-computer">{where}</span>
              </span>
            )}
          </span>
          {unread > 0 && <Badge variant="count" className="flex-none" title={`${unread} new repl${unread === 1 ? 'y' : 'ies'}`} data-testid="sidebar-clone-unread">{badgeText(unread)}</Badge>}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
    </CloneRowMenu>
  )
}

/** "2 running · 9 queued" under an agent: tap to list them (a queued line says what it waits behind); a line opens that job. Jobs only (clones have their own rows). Folded to pictures, it is not shown. */
function JobsRow({ agent, jobs, isOwner, onPick, openJob }: { /** The job whose page is open. */ openJob?: string | undefined; agent: string; isOwner: boolean; jobs: AgentJob[]; onPick: () => void }) {
  const [open, setOpen] = useState(false)
  const { shown, more, allHref } = jobListOf(agent, jobs)
  const now = Date.now()
  return (
    <>
      <SidebarMenuItem data-testid="sidebar-jobs" className="group-data-[collapsible=icon]:hidden">
        <SidebarMenuButton onClick={() => setOpen(o => !o)} aria-expanded={open} className="ml-6 h-auto min-h-11 w-auto gap-2 py-1.5">
          <CpuIcon aria-hidden className="size-3.5 flex-none text-brand" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg" data-testid="sidebar-jobs-text">{jobsSummaryText(jobs)}</span>
          {open ? <ChevronDownIcon aria-hidden className="size-3.5 flex-none text-faint" /> : <ChevronRightIcon aria-hidden className="size-3.5 flex-none text-faint" />}
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open && (
        <li className="ml-10 mr-2 list-none group-data-[collapsible=icon]:hidden" data-testid="sidebar-jobs-list">
          <ul className="flex flex-col">
            {shown.map(j => (
              <JobRowMenu key={j.id} j={j} agent={agent} isOwner={isOwner} open={() => { onPick(); navigate(jobHref(j.id)) }} onPick={onPick}>
              <li>
                <Link to={jobHref(j.id)} current={openJob === j.id} className="-mx-2 flex min-h-11 min-w-0 flex-col items-start justify-center rounded-md px-2 py-1 text-left hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent" data-testid="sidebar-job" onClick={onPick}>
                  <span className="max-w-full truncate text-sm font-medium text-fg">{j.label}{j.title ? <span className="font-normal text-dim"> · {j.title}</span> : null}</span>
                  <span className={`max-w-full text-xs text-dim ${j.queued ? '' : 'truncate'}`}>{jobWhereLine(j, now)}</span>
                </Link>
              </li>
              </JobRowMenu>
            ))}
          </ul>
          <div className="flex min-h-11 flex-wrap items-center gap-x-1 text-xs text-dim">
            {more > 0 && <span>and {more} more{jobs.some(j => j.queued) ? ' queued' : ''} ·</span>}
            <Link to={allHref} className="linkish inline-flex min-h-11 items-center" data-testid="sidebar-all-jobs" onClick={onPick}>All its jobs</Link>
          </div>
        </li>
      )}
    </>
  )
}

/** One bot's row. */
function BotItem({ b, f, route, seenTs, cloneUnread = {}, onPick, groups, clones = [], jobs = [], subagents = 0, isOwner = false, line: lineOverride, dim }: { isOwner?: boolean; line?: string; dim?: boolean; b: BotBrief; f: RowFacts; route: SidebarRoute; seenTs?: string; cloneUnread?: Readonly<Record<string, number>>; onPick: () => void; groups?: BotGroupsApi; clones?: InstanceBrief[]; jobs?: AgentJob[]; subagents?: number }) {
  const id = b.remote?.bot ?? b.bot
  const name = botLabel(b.bot, id)
  const handle = b.username || botUsername(b.bot, id)
  const line = lineOverride ?? rowLine(b, f)
  const word = rowWord(f)
  const unread = agentUnread(b.lastChat, seenTs, b.bot, cloneUnread)
  // Its group's heading shows the computer; said here for a screen reader and the tooltip, unless the name ends with it (a Steward's).
  const host = b.remote && !name.endsWith(`@${hostLabel(b.remote.host)}`) ? hostLabel(b.remote.host) : null
  const href = switchHref(b, route)
  // A live call with this bot: a green handset on its row, wherever the page is; on Talk, its row is the open one.
  const callBot = useLiveCallBot()
  const onCall = !b.remote && callBot === b.bot
  const current = isOpenBot(b, route) || (onCall && route.tab === 'talk')
  const label = `${name}${onCall ? ', on a call' : ''}${host ? `, on ${host}` : ''}${isLead(b) ? ', your lead agent' : ''}${isMaintainer(b) ? ", this computer's Steward" : ''}${f.needsYou ? ', needs you' : f.working ? ', working' : word ? `, ${word.toLowerCase()}` : ''}${unread ? `, ${unread} unread` : ''}`
  const body = (
    <>
      <span className="relative flex-none">
        <BotPicture bot={b.bot} picture={b.picture ?? ''} emoji={b.emoji ?? ''} size="md" status={rowMark(f)} lead={isLead(b)} />
        {/* Folded to pictures, the count or the needs-you is a dot on the picture. */}
        {(f.needsYou || unread > 0) && <span aria-hidden className={`absolute -top-0.5 -right-0.5 hidden size-2.5 rounded-full ring-2 ring-sidebar group-data-[collapsible=icon]:block ${f.needsYou ? 'bg-warn' : 'bg-brand'}`} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 group-data-[collapsible=icon]:hidden">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-base font-semibold text-fg" title={name !== id ? id : undefined} data-testid="sidebar-name">{name}</span>
          {handle.toLowerCase() !== name.toLowerCase() && !name.toLowerCase().startsWith(`${handle.toLowerCase()}@`) && <span className="min-w-0 truncate text-xs font-normal text-faint" data-testid="sidebar-handle">@{handle}</span>}
          {isMaintainer(b) && !nameSaysMaintainer(name) && <Badge variant="outline" data-testid="sidebar-maintainer" title="Looks after this computer. Only you can talk to it.">Steward</Badge>}
          {/* Working is said by the picture's mark too; beside a needs-you it would squeeze the name, so it gives way. */}
          {onCall && <OnCallTag bot={b.bot} />}
          {f.working && !f.needsYou && !onCall && <span className="flex-none text-xs text-ok">Working</span>}
          {/* A computer that cannot be reached says so in its heading. */}
          {word && !onCall && !(host && !b.remote?.reachable) && <span className="flex-none text-xs text-faint">{word}</span>}
          <span className="ml-auto flex flex-none items-center gap-1 pl-1 pointer-fine:group-focus-within/menu-item:opacity-0 pointer-fine:group-hover/menu-item:opacity-0">
            {unread > 0 && <Badge variant="count" title={`${unread} new repl${unread === 1 ? 'y' : 'ies'}`}>{badgeText(unread)}</Badge>}
            {f.needsYou && <Badge variant="attention">needs you</Badge>}
          </span>
        </span>
        <span className="truncate text-sm leading-snug text-dim" data-testid="sidebar-line">{line}</span>
      </span>
    </>
  )
  return (
    <>
      <BotRowMenu b={b} name={name} href={href} groups={groups} onPick={onPick}>
        <SidebarMenuButton asChild size="lg" isActive={current} tooltip={`${name}${host ? ` on ${host}` : ''}: ${line}`} className={`${ROW}${b.remote && !b.remote.reachable ? ' opacity-60' : dim ? ' opacity-70' : ''}`}>
          {href
            ? <Link to={href} current={current} aria-label={label} onClick={onPick}>{body}</Link>
            : <span aria-label={label} aria-disabled title={`${name} cannot be reached now`}>{body}</span>}
        </SidebarMenuButton>
      </BotRowMenu>
      {!b.remote && subagents > 0 && (
        <SidebarMenuItem data-testid="sidebar-subagents" className="group-data-[collapsible=icon]:hidden">
          <div className="ml-6 flex min-h-8 items-center gap-2 px-2 text-xs text-dim" title="Helpers running inside this agent's own session (not jobs)">
            <BotIcon aria-hidden className="size-3.5 flex-none" />
            <span className="truncate">{subagents} sub-agent{subagents === 1 ? '' : 's'} working</span>
          </div>
        </SidebarMenuItem>
      )}
      {!b.remote && jobs.length > 0 && <JobsRow agent={b.bot} jobs={jobs} isOwner={isOwner} onPick={onPick} openJob={route.job} />}
      {!b.remote && clones.map(c => <CloneItem key={c.id} c={c} route={route} isOwner={isOwner} onPick={onPick} unread={cloneUnread[cloneKey(c.agent, c.id)] ?? 0} />)}
    </>
  )
}

/** The button that opens and closes a part of the list. Folded to pictures there is no room for it, and every picture shows. */
const FOLD = 'h-auto min-h-11 w-full appearance-none gap-1.5 border-0 bg-transparent px-3 text-left font-sans text-xs font-medium text-dim hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring'
const Chevron = ({ open }: { open: boolean }) => open ? <ChevronDownIcon aria-hidden className="size-3.5!" /> : <ChevronRightIcon aria-hidden className="size-3.5!" />

/** Sleeping or Stopped: a line with a count that opens the rows. In another computer's group (`host`) it is set in. */
function Fold({ part, label, open, shown, onToggle, host, children }: { part: 'sleeping' | 'stopped'; label: string; open: boolean; /** Its rows are drawn (open, or the list is folded to pictures). */ shown: boolean; onToggle: () => void; host?: string; children: ReactNode }) {
  return (
    <SidebarGroup className={host ? 'p-0' : 'pt-0 pb-1'} data-testid={`sidebar-${part}`}>
      <div className="group-data-[collapsible=icon]:hidden">
        <SidebarGroupLabel asChild className={`${FOLD}${host ? ' pl-6' : ''}`}>
          <button type="button" aria-expanded={open} onClick={onToggle} data-testid={`sidebar-${part}-toggle`}>
            <Chevron open={open} />
            <span>{label}</span>
          </button>
        </SidebarGroupLabel>
      </div>
      {shown && (
        <div data-testid={`sidebar-${part}-list`}>
          <SidebarMenu aria-label={`${part === 'sleeping' ? 'Sleeping' : 'Stopped'} agents${host ? ` on ${hostLabel(host)}` : ''}`}>{children}</SidebarMenu>
        </div>
      )}
    </SidebarGroup>
  )
}

/** New agent as a row of the list, in words. */
function NewAgentRow({ onPick, current }: { onPick: () => void; current: boolean }) {
  return (
    <SidebarMenuItem data-testid="sidebar-new-agent">
      <SidebarMenuButton asChild size="lg" isActive={current} tooltip="New agent" className={ROW}>
        <Link to="/new" current={current} onClick={onPick}>
          <span className="flex size-10 flex-none items-center justify-center rounded-full border border-dashed border-line text-brand"><PlusIcon aria-hidden className="size-5" /></span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 group-data-[collapsible=icon]:hidden">
            <span className="truncate text-base font-semibold text-fg">New agent</span>
            <span className="truncate text-sm leading-snug text-dim">Make your first one here</span>
          </span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/** Another computer's agents under its name, with an arrow to its page (`onOpen`: may be seen by this visitor). Closed, the heading counts what it hides: how many need you, and unread replies. */
export function ComputerGroup<B>({ c, iconsOnly = false, onToggle, onOpen, row, folds }: { c: ComputerPart<B>; iconsOnly?: boolean; onToggle: () => void; onOpen?: () => void; row: (b: B) => ReactNode; /** Its Sleeping and Stopped folds. */ folds: ReactNode }) {
  const need = needYouText(c.needs)
  const host = hostLabel(c.host)
  const agents = `${c.count} agent${c.count === 1 ? '' : 's'}`
  const said = [host, c.trouble, agents, ...(c.open ? [] : [need, c.unread ? `${c.unread} unread` : ''])].filter(Boolean).join(', ')
  const all = c.open || iconsOnly
  return (
    <SidebarGroup className="border-t border-sidebar-border py-1 lg:last:mb-2 lg:last:border-b" data-testid="sidebar-computer" data-host={c.host}>
      <div className="flex items-center group-data-[collapsible=icon]:hidden">
        <SidebarGroupLabel asChild className={`${FOLD} min-w-0 flex-1`}>
          <button type="button" aria-expanded={c.open} aria-label={said} title={host} onClick={onToggle} data-testid="sidebar-computer-toggle">
            <Chevron open={c.open} />
            <LaptopIcon aria-hidden className="size-4" />
            {/* Two lines, so a long name keeps its room beside the notice and the counts. */}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm leading-snug font-semibold text-fg">{host}</span>
              {c.trouble && <span className="truncate leading-snug font-normal text-warn" data-testid="sidebar-computer-trouble">{c.trouble}</span>}
            </span>
            {!c.open && (
              <span className="ml-auto flex flex-none items-center gap-1 pl-1">
                {c.unread > 0 && <Badge variant="count" data-testid="sidebar-computer-unread">{badgeText(c.unread)}</Badge>}
                {need && <Badge variant="attention" data-testid="sidebar-computer-needs">{need}</Badge>}
                {!c.unread && !need && <span className="font-normal" data-testid="sidebar-computer-count">{agents}</span>}
              </span>
            )}
          </button>
        </SidebarGroupLabel>
        {onOpen && (
          <Link to={computerHref(c.host)} onClick={onOpen} aria-label={`Open ${host}'s page`} title={`Open ${host}'s page`} data-testid="sidebar-computer-open"
            className="flex size-11 flex-none items-center justify-center rounded-md text-dim hover:bg-sidebar-accent hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
            <ArrowUpRightIcon aria-hidden className="size-4" />
          </Link>
        )}
      </div>
      {(all || c.kept.length > 0) && <SidebarMenu aria-label={`Agents on ${host}`}>{(all ? [...c.stewards, ...c.awake] : c.kept).map(row)}</SidebarMenu>}
      {all && folds}
    </SidebarGroup>
  )
}

/** The pages under the bots on a wide screen: Activity, Schedules, Boards, Computers, then the folded Settings
 *  section (Home and Unread are above the agents). */
function Places({ route }: { route: SidebarRoute }) {
  const scope = useSessionScope()
  const items = menuItems(route).filter(i => !TOP.includes(i.id) && canSeeNavItem(i.id, scope))
  const row = (i: MenuItem) => (
        <SidebarMenuItem key={i.id}>
          <SidebarMenuButton asChild isActive={!!i.current} tooltip={i.label} className="h-10 gap-3 data-active:shadow-[inset_2px_0_0_var(--brand)] group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center">
            <Link to={i.href} current={i.current === 'location' ? 'location' : i.current === 'page'} data-testid={i.id === 'boards' ? 'sidebar-boards' : undefined}>
              <span className="flex w-10 flex-none justify-center text-dim group-data-[collapsible=icon]:w-auto"><NavIcon name={i.icon} /></span>
              <span className="text-base text-dim group-data-[collapsible=icon]:hidden">{i.label}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
  )
  const account = <SidebarMenuItem key="account"><AccountItem variant="sidebar" /></SidebarMenuItem>
  return (
    <>
      <SidebarGroup className="pt-0" data-testid="sidebar-places">
        <SidebarMenu aria-label="Pages">{items.filter(i => i.group === 'places').map(row)}</SidebarMenu>
      </SidebarGroup>
      <SidebarGroup className="pt-0" data-testid="sidebar-other">
        {/* Folded to pictures, the fold's label is its icon alone; opened, its rows are pictures too. */}
        <SettingsFold items={items} labelClassName="h-10 min-h-10 text-base group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:[&>:not(svg:first-child)]:hidden">
          <SidebarMenu aria-label="Settings">{[...items.filter(i => i.group === 'other').flatMap(i => i.id === 'access' ? [row(i), account] : [row(i)]), ...(items.some(i => i.id === 'access') ? [] : [account])]}</SidebarMenu>
        </SettingsFold>
      </SidebarGroup>
    </>
  )
}

/** The column: agents, pages, and Account (unlock owner actions, Sign out) in the Other section. */
export function BotSidebar({ route: page }: { route: SidebarRoute }) {
  const { computers, factsOf, needCount, list } = useBotList()
  // Said once, over the page (Unreachable.tsx).
  const unreachable = useReach().down
  const scope = useSessionScope()
  useBotNames()
  const { isMobile, setOpenMobile, open } = useSidebar()
  const bg = useBotGroups()
  // The running clones, by agent: indented rows under it. A failed read keeps the last list it had (the store holds it),
  // says so in a small line, and is asked again on the next poll.
  const cloneList = useAllClones()
  // The running jobs (this computer's and workers'), by agent, polled slowly.
  const jobList = useSharedPoll('jobs-live', () => api.jobs({ live: '1' }), 15_000)
  const jobsOf = jobsByAgent(jobList.data?.jobs)
  // Sub-agents run inside an agent's session (not jobs): the fleet read counts them, shared with the other pages that poll it.
  const fleet = useSharedPoll('fleet', api.fleet, 60_000)
  const subagentsOf = new Map((fleet.data?.bots ?? []).filter(x => (x.activeAgents ?? 0) > 0).map(x => [x.bot, x.activeAgents ?? 0]))
  const clonesOf = groupClones((cloneList.data?.instances ?? []).filter(i => i.state === 'running'))
  // A change of page (a pick, Back, a link in the page) closes the phone's sheet.
  const path = usePathname()
  const talk = page.tab === 'talk' ? new URLSearchParams(path.split('?')[1]).get('bot') : null
  const route: SidebarRoute = talk ? { ...page, talk } : page
  useEffect(() => { setOpenMobile(false) }, [path, setOpenMobile])
  const close = () => setOpenMobile(false)
  const seen = list.data ? seedSeen(deviceKV, list.data.bots) : {}
  const cloneUnread = unreadByClone(cloneList.data?.instances ?? [], seen)
  const home = route.kind === 'tab' && route.tab === 'home'
  const unreadPage = route.kind === 'tab' && route.tab === 'unread'
  const unreadN = useUnreadCount()
  const need = needYouText(needCount)
  // What is open and closed: as chosen on this page, else as kept on this device (a private window keeps nothing).
  const [chosen, setChosen] = useState<Partial<Record<FoldId, boolean>>>({})
  const foldOf = (id: FoldId): boolean | null => chosen[id] ?? readFold(deviceKV, id)
  const setFold = (id: FoldId, to: boolean) => { writeFold(deviceKV, id, to); setChosen(c => ({ ...c, [id]: to })) }

  return (
    <Sidebar collapsible="icon" aria-label="Agents">
      <SidebarHeader className="flex-row items-center gap-2 px-3 pt-3 pb-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-2">
        <Wordmark className="sidebar-wordmark min-w-0 flex-1" />
        <ThemeToggle />
        {isMobile && <ReloadButton onPick={close} />}
        {!isMobile && (
          <SidebarTrigger className="flex-none text-dim hover:text-fg" aria-label={open ? 'Show pictures only' : 'Show names'} aria-expanded={open} />
        )}
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="pb-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild size="lg" isActive={home} tooltip={need ? `Home: ${need}` : 'Home'} className={ROW}>
                <Link to="/" current={home} onClick={close} aria-label={need ? `Home, ${need}` : 'Home'} data-testid="sidebar-everything">
                  <span className="relative flex size-10 flex-none items-center justify-center text-dim">
                    <NavIcon name="home" className="size-5" />
                    {needCount > 0 && <span aria-hidden className="absolute -top-0.5 -right-0.5 hidden size-2.5 rounded-full bg-warn ring-2 ring-sidebar group-data-[collapsible=icon]:block" />}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-2 group-data-[collapsible=icon]:hidden">
                    <span className="text-base font-semibold text-fg">Home</span>
                    {need && <Badge variant="attention" className="ml-auto" data-testid="sidebar-need-count">{need}</Badge>}
                  </span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton asChild size="lg" isActive={unreadPage} tooltip={unreadN ? `Unread: ${unreadN}` : 'Unread'} className={ROW}>
                <Link to="/unread" current={unreadPage} onClick={close} aria-label={unreadN ? `Unread, ${unreadN}` : 'Unread'} data-testid="sidebar-unread">
                  <span className="relative flex size-10 flex-none items-center justify-center text-dim">
                    <NavIcon name="unread" className="size-5" />
                    {unreadN > 0 && <span aria-hidden className="absolute -top-0.5 -right-0.5 hidden size-2.5 rounded-full bg-brand ring-2 ring-sidebar group-data-[collapsible=icon]:block" />}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-2 group-data-[collapsible=icon]:hidden">
                    <span className="text-base font-semibold text-fg">Unread</span>
                    {unreadN > 0 && <Badge variant="count" className="ml-auto" data-testid="sidebar-unread-count">{badgeText(unreadN)}</Badge>}
                  </span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {(() => {
          const now = Date.now()
          const unreadOf = (b: BotBrief) => agentUnread(b.lastChat, seen[b.bot], b.bot, cloneUnread)
          const { here, others, newHere } = listLayout(computers, {
            factsOf, unreadOf, now,
            isOpen: b => isOpenBot(b, route),
            hasClones: b => !b.remote && (clonesOf.get(b.bot)?.length ?? 0) > 0,
            chosen: id => foldOf(`computer:${id}`),
          })
          // Folded to pictures, every agent shows (a hidden group would hide its pictures).
          const iconsOnly = !isMobile && !open
          const parts = groupSections(here.awake, bg.groups)
          const grouped = bg.groups.length > 0
          const rowWith = (b: BotBrief, more: { dim?: boolean; line?: string } = {}) => <BotItem key={b.bot} b={b} f={factsOf(b)} route={route} seenTs={seen[b.bot]} cloneUnread={cloneUnread} onPick={close} groups={b.remote ? undefined : bg} clones={clonesOf.get(b.bot)} isOwner={cloneList.data?.isOwner === true} jobs={jobsOf.get(b.bot)} subagents={subagentsOf.get(b.bot)} {...more} />
          const row = (b: BotBrief) => rowWith(b)
          // Agents nobody talks to, and those not running, fold under their own computer's (closed unless opened here).
          const folds = (p: ListParts<BotBrief>, host?: string) => (['sleeping', 'stopped'] as const).filter(part => p[part].length > 0).map(part => {
            const id: FoldId = host ? `${part}:${host}` : part
            const isOpen = foldOf(id) === true
            return (
              <Fold key={part} part={part} host={host} open={isOpen} shown={isOpen || iconsOnly} onToggle={() => setFold(id, !isOpen)}
                label={part === 'sleeping' ? sleepingLabel(p.sleeping.length) : stoppedLabel(p.stopped.length, p.stopped.reduce((n, b) => n + unreadOf(b), 0))}>
                {p[part].map(b => rowWith(b, { dim: true, line: part === 'sleeping' && factsOf(b).kind !== 'sleeping' ? idleLine(b, now) : undefined }))}
              </Fold>
            )
          })
          return (
            <div data-testid="sidebar-section">
              {/* The list's own line: its name, New bot and New group. */}
              <SidebarGroup className={grouped ? 'pb-0' : undefined}>
                <SidebarGroupLabel className="text-xs text-dim">Agents</SidebarGroupLabel>
                {!newHere && (
                  <>
                    <SidebarGroupAction asChild title="New agent">
                      <Link to="/new" aria-label="New agent" onClick={close} className="top-3.5 right-3 text-dim hover:text-fg"><PlusIcon aria-hidden /></Link>
                    </SidebarGroupAction>
                    <NewGroupButton g={bg} />
                  </>
                )}
                {bg.error && <p role="alert" className="m-0 px-2 pt-1 text-xs text-warn" data-testid="groups-error">{bg.error}</p>}
                {cloneList.error && !unreachable && <p role="status" className="m-0 px-2 pt-1 text-xs text-warn group-data-[collapsible=icon]:hidden" data-testid="clones-error" title={cloneList.error}>{CLONES_RETRYING}</p>}
                {!grouped && <SidebarMenu>{here.awake.map(row)}</SidebarMenu>}
                {/* A computer with no agents of its own yet: New agent is a row in words, not the small plus. */}
                {newHere && <SidebarMenu><NewAgentRow onPick={close} current={route.kind === 'new'} /></SidebarMenu>}
              </SidebarGroup>
              {grouped && parts.map(part => {
                // Folded to pictures, every bot shows (a hidden group would hide its pictures).
                const folded = !!part.group?.collapsed && (isMobile || open)
                return (
                  <SidebarGroup key={part.group?.id ?? 'other'} className="pt-0 pb-1" data-testid={part.group ? 'sidebar-group' : 'sidebar-ungrouped'}>
                    {part.group
                      ? <GroupLabel group={part.group} g={bg} count={part.bots.length} collapsed={folded} />
                      : <SidebarGroupLabel className="text-xs text-dim">{OTHER_BOTS}</SidebarGroupLabel>}
                    {!folded && (
                      <SidebarMenu>
                        {part.bots.map(row)}
                        {part.group && !part.bots.length && <li className="px-3 pb-1 text-sm text-faint">No agents here yet. Use the ⋯ on an agent to move it in.</li>}
                      </SidebarMenu>
                    )}
                  </SidebarGroup>
                )
              })}
              {folds(here)}
              {others.map(c => <ComputerGroup key={c.id} c={c} iconsOnly={iconsOnly} onToggle={() => setFold(`computer:${c.id}`, !c.open)} onOpen={canSeeNavItem('machines', scope) ? close : undefined} row={row} folds={folds(c, c.id)} />)}
            </div>
          )
        })()}
        {!isMobile && <Places route={route} />}
        {/* A phone: every page the Menu has always listed, and Back and Forward (Home is
            above), scrolling with the bots so a long list never squeezes them. */}
        {isMobile && (
          <SidebarGroup className="border-t border-sidebar-border">
            <MenuPanel items={menuItems(route).filter(i => !TOP.includes(i.id))} id="sidebar-menu" onPick={close} actions={{ ...pageActions, computers: typeof window === 'undefined' ? null : computersAction(window) }} />
          </SidebarGroup>
        )}
        <SidebarGroup className="pt-0"><VersionText /></SidebarGroup>
      </SidebarContent>
    </Sidebar>
  )
}
