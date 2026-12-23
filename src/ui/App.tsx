// The See Your AI dashboard: which page an address is (parseRoute), and every page drawn inside the one
// layout (components/AppLayout.tsx), which owns the navigation: a sidebar on a desktop, a header with
// a Menu on a phone. Where things are is nav.ts.

import { foundIn, type FoundMessage } from './chat-search.ts'
import { ComputersSheet } from './components/ComputersSheet.tsx'
import { LeaveAsk } from './components/LeaveAsk.tsx'
import { OwnerSignInSheet } from './components/OwnerSignInSheet.tsx'
import { pageReport, selfVersion } from './app-version-report.ts'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { navigate, useAccess, usePathname } from './hooks.ts'
import { isMember } from './access-state.ts'
import { MessengerView } from './views/MessengerView.tsx'
import { HomeView } from './views/HomeView.tsx'
import { ScheduleDetailView } from './views/ScheduleDetailView.tsx'
import { ActivityView } from './views/ActivityView.tsx'
import { BrainView } from './views/BrainView.tsx'
import { ReportsView } from './views/ReportsView.tsx'
import { UsageView } from './views/UsageView.tsx'
import { ComputerPage } from './views/ComputerPage.tsx'
import { WorkerTerminalPage } from './views/WorkerTerminalPage.tsx'
import { MachinesView } from './views/MachinesView.tsx'
import { AboutYouView, AgentSettingsView } from './views/AgentSettingsView.tsx'
import { TerminalView } from './views/TerminalView.tsx'
import { SchedulesPage } from './views/SchedulesPage.tsx'
import { TalkView } from './views/TalkView.tsx'
import { LinksView } from './views/LinksView.tsx'
import { BoardsView } from './views/BoardsView.tsx'
import { SetupView } from './views/SetupView.tsx'
import { NewBotView } from './views/NewBotView.tsx'
import { NotificationsView } from './views/NotificationsView.tsx'
import { UnreadView } from './views/UnreadView.tsx'
import { ExposureView } from './views/ExposureView.tsx'
import { AppearanceView } from './views/AppearanceView.tsx'
import { BotPage } from './views/BotPage.tsx'
import { TaskPage } from './components/TaskPage.tsx'
import { AccessView } from './views/AccessView.tsx'
import { ApproveView } from './views/ApproveView.tsx'
import { CallSessionProvider } from './CallSession.tsx'
import { BrowserBody } from './canvas/BrowserView.tsx'
import { AppLayout } from './components/AppLayout.tsx'
import { Link } from './components/bot-parts.tsx'
import { Button } from './components/ui/button.tsx'
import { Card } from './components/ui/card.tsx'
import { botTabOf, TASK_PARAM, taskHref, type BotTab } from '../lib/core/bot-tabs.ts'
import { movedTo } from '../lib/core/links.ts'
import { pageAt, pageOf, type Dest, type PageId } from '../lib/core/nav.ts'
import { api } from './api.ts'
import { isEmbed } from './embed.ts'
import { CloneChat } from './components/CloneChat.tsx'
import { JobPage } from './components/JobPage.tsx'
import { isCanvasView } from '../canvas/index.ts'
import { canvasViewHref } from './canvas/navigation.ts'

export interface Route {
  /** `moved`: an old address, sent on to `to`. */
  kind: 'tab' | 'bot' | 'task' | 'new' | 'setup' | 'moved' | 'schedule' | 'approve' | 'browser' | 'clone' | 'job' | 'computer' | 'report' | 'note'
  /** The page (nav.ts PAGES). A bot's page and New bot are under Home. */
  tab: PageId
  to?: string
  /** No page has this address. */
  unknown?: true
  bot?: string
  /** A clone's chat: the clone's id (its agent is `bot`). */
  clone?: string
  /** A job's page: the job's id. */
  job?: string
  /** A computer's page: its name (a worker's name, or `this-computer`). */
  computer?: string
  /** That computer's terminal (views/WorkerTerminalPage.tsx). */
  terminal?: true
  /** A card's page: the card's id (its bot is `bot`). */
  task?: string
  /** A schedule's page: the schedule's name (its bot is `bot`). */
  schedule?: string
  /** One report's page: its file name without `.md` (its agent is `bot`). */
  report?: string
  /** One note's page: its name (its agent is `bot`). */
  note?: string
  /** A bot's page: which of its tabs (bot-tabs.ts). */
  botTab?: BotTab
  path?: string
  /** A bot's chat: the message a search on Home found, to show. */
  found?: FoundMessage
  /** Setup: what was chosen. Whether it is done is read off the machine. */
  on?: string
  model?: string
  /** Pairing approval (/approve?id=<requestId>). */
  requestId?: string
}

export function parseRoute(pathname: string): Route {
  const [withoutHash] = pathname.split('#')
  const [rawPath, rawQuery] = (withoutHash ?? '').split('?')
  const p = rawPath || '/'
  const query = new URLSearchParams(rawQuery ?? '')

  // /browser?bot=<name>: the live browser in a window of its own (canvas/BrowserView.tsx). Owner-only, because its socket is.
  if (/^\/browser\/?$/.test(p) && query.get('bot')) return { kind: 'browser', tab: 'home', bot: query.get('bot')! }
  // /bot/<name>/task/<id>: one card (bot-tabs.ts taskHref).
  const card = /^\/bot\/([^/]+)\/task\/([^/]+)\/?$/.exec(p)
  if (card) return { kind: 'task', tab: 'home', bot: decodeURIComponent(card[1]!), task: decodeURIComponent(card[2]!) }
  // /bot/<agent>/clone/<id>: one clone's chat (clones.ts cloneHref).
  const clone = /^\/bot\/([^/]+)\/clone\/([^/]+)\/?$/.exec(p)
  if (clone) return { kind: 'clone', tab: 'home', bot: decodeURIComponent(clone[1]!), clone: decodeURIComponent(clone[2]!) }
  // /job/<id>: one job, as a conversation (job-detail.ts jobHref). A job may have no agent, so it is under none.
  const job = /^\/job\/([^/]+)\/?$/.exec(p)
  if (job) return { kind: 'job', tab: 'home', job: decodeURIComponent(job[1]!) }
  const bot = /^\/bot\/([^/]+)(?:\/([^/]+))?\/?$/.exec(p)
  if (bot?.[1]) {
    // A card opened on the Board by an old link (`/board?task=<id>`) has a page of its own now.
    const old = bot[2] === 'board' ? query.get(TASK_PARAM) : null
    if (old) return { kind: 'moved', tab: 'home', to: taskHref(decodeURIComponent(bot[1]), old) }
    const path = query.get('path') ?? ''
    const botTab = botTabOf(bot[2], path)
    const found = botTab === 'chat' ? foundIn(query) : undefined
    return { kind: 'bot', tab: 'home', bot: decodeURIComponent(bot[1]), botTab, path, ...(found ? { found } : {}) }
  }
  // /schedules/<bot>/<name>: one schedule (links.ts scheduleHref). /schedules/week is an old address, sent on below.
  const sched = /^\/schedules\/([^/]+)\/([^/]+)\/?$/.exec(p)
  if (sched) return { kind: 'schedule', tab: 'schedules', bot: decodeURIComponent(sched[1]!), schedule: decodeURIComponent(sched[2]!) }
  // /machines/<name>/terminal: a shell on that computer (computer-page.ts computerTerminalHref).
  const shell = /^\/machines\/([^/]+)\/terminal\/?$/.exec(p)
  if (shell) return { kind: 'computer', tab: 'machines', computer: decodeURIComponent(shell[1]!), terminal: true }
  // /machines/<name>: one computer (computer-page.ts computerHref).
  const computer = /^\/machines\/([^/]+)\/?$/.exec(p)
  if (computer) return { kind: 'computer', tab: 'machines', computer: decodeURIComponent(computer[1]!) }
  // /reports/<agent>/<name>: one report (reports/view.ts reportHref).
  const report = /^\/reports\/([^/]+)\/([^/]+)\/?$/.exec(p)
  if (report) return { kind: 'report', tab: 'reports', bot: decodeURIComponent(report[1]!), report: decodeURIComponent(report[2]!) }
  // /brain/<agent>/<note>: one note (brain/place.ts noteHref).
  const note = /^\/brain\/([^/]+)\/([^/]+)\/?$/.exec(p)
  if (note) return { kind: 'note', tab: 'brain', bot: decodeURIComponent(note[1]!), note: decodeURIComponent(note[2]!) }
  // `made` = a bot made here a moment ago, whose start is being watched.
  if (/^\/new\/?$/.test(p)) return { kind: 'new', tab: 'home', bot: query.get('made') ?? undefined }
  if (/^\/setup\/?$/.test(p)) return { kind: 'setup', tab: 'setup', on: query.get('on') ?? undefined, model: query.get('model') ?? undefined, bot: query.get('bot') ?? undefined }
  if (/^\/approve\/?$/.test(p)) return { kind: 'approve', tab: 'access', requestId: query.get('id') ?? undefined }
  const to = movedTo(p, rawQuery ?? '')
  if (to) {
    const dest = (to.split('?')[0] ?? to).replace(/\/+$/, '') || '/'
    return { kind: 'moved', tab: dest === '/schedules' ? 'schedules' : 'home', to }
  }
  // Anything else is marked `unknown`: dashboard-links.test.ts checks that no link in the
  // code leads to one. (Old pages, `/fleet` among them, were sent on by movedTo above.)
  const page = pageAt(p)
  return page ? { kind: 'tab', tab: page.id } : { kind: 'tab', tab: 'home', unknown: true }
}

/** A page's address: Home is `/`. */
export const tabHref = (id: PageId): string => pageOf(id).path

/** Which of the four places a route is under (lit in the sidebar and the menu). */
export const destOf = (route: Route): Dest => pageOf(route.tab).dest

/**
 * The page. A device approved for a person (GET /api/access says `member`) gets the messenger instead of the dashboard:
 * the server serves it the messenger shell already (main.tsx), and this is the check for a shell kept by the service
 * worker from before. The dashboard is not mounted for it.
 */
export function App() {
  const access = useAccess()
  return isMember(access) ? <MessengerView /> : <Dashboard />
}

function Dashboard() {
  const pathname = usePathname()
  const route = useMemo(() => parseRoute(pathname), [pathname])
  // The canvas's frame (embed.ts): the page, with none of the dashboard's own chrome around it.
  const embed = isEmbed(pathname.split('?')[1] ?? '') || route.kind === 'browser'
  const canvasView: unknown = globalThis.history?.state?.canvasView
  const openedView = route.bot && isCanvasView(canvasView) && pathname === canvasViewHref(route.bot, canvasView) ? canvasView : undefined

  // An old address: replace it (so Back skips it) before anything is drawn.
  useLayoutEffect(() => { if (route.kind === 'moved' && route.to) navigate(route.to, { replace: true }) }, [route])

  // On a shared (short sign-in) device, the signed-in person gets a Sign out
  // button. Also report this build once per load, for approved devices only.
  const [sharedDevice, setSharedDevice] = useState(false)
  useEffect(() => {
    let live = true
    api.authState()
      .then(async s => {
        if (!live || !s) return
        setSharedDevice(!!(s.shortSignIn && s.authenticated))
        if (!s.approvedDevice) return
        const { peers } = await api.peers()
        const report = pageReport(window, selfVersion(peers), s.approvedDevice)
        if (live && report) await api.reportAppVersion(report.version, report.kind)
      })
      .catch(() => { /* Neither the button nor the report blocks the page. */ })
    return () => { live = false }
  }, [])
  const signOut = sharedDevice
    ? () => {
      api.logout().catch(() => {}).finally(() => { try { window.location.href = '/login' } catch { /* */ } })
    }
    : null

  return (
    <CallSessionProvider pathname={pathname} talk={route.tab === 'talk'}>
      <AppLayout route={route} signOut={signOut} embed={embed}>
        {route.unknown ? <NotFoundView />
          : route.kind === 'bot' && route.bot
          ? <BotPage bot={route.bot} tab={route.botTab ?? 'chat'} initialPath={route.path ?? ''} openedView={openedView} found={route.found} />
          : route.kind === 'browser' && route.bot ? <BrowserBody key={route.bot} bot={route.bot} popout />
          : route.kind === 'clone' && route.bot && route.clone ? <CloneChat key={`${route.bot}/${route.clone}`} bot={route.bot} id={route.clone} />
          : route.kind === 'job' && route.job ? <JobPage key={route.job} id={route.job} />
          : route.kind === 'task' && route.bot && route.task ? <TaskPage key={`${route.bot}/${route.task}`} bot={route.bot} id={route.task} />
          : route.kind === 'schedule' && route.bot && route.schedule ? <ScheduleDetailView key={`${route.bot}/${route.schedule}`} bot={route.bot} name={route.schedule} />
          : route.kind === 'computer' && route.computer && route.terminal ? <WorkerTerminalPage key={route.computer} name={route.computer} />
          : route.kind === 'computer' && route.computer ? <ComputerPage key={route.computer} name={route.computer} />
          : route.kind === 'new' ? <NewBotView made={route.bot} />
          : route.kind === 'setup' ? <SetupView on={route.on} model={route.model} bot={route.bot} />
          : route.kind === 'approve' ? <ApproveView requestId={route.requestId} />
          : route.kind === 'moved' ? null
          : route.tab === 'reports' ? <ReportsView agent={route.bot} name={route.report} />
          : route.tab === 'brain' ? <BrainView agent={route.bot} note={route.note} />
          : <TabView tab={route.tab} />}
      </AppLayout>
      <OwnerSignInSheet />
      <ComputersSheet />
      <LeaveAsk />
    </CallSessionProvider>
  )
}

function NotFoundView() {
  return (
    <Card className="max-w-md gap-3 p-4">
      <h1 className="m-0 text-lg font-semibold">Page not found</h1>
      <nav aria-label="Dashboard pages" className="flex flex-col gap-2 desk:flex-row desk:flex-wrap">
        <Button asChild variant="outline" className="min-h-11"><Link to={tabHref('home')}>Home</Link></Button>
        <Button asChild variant="outline" className="min-h-11"><Link to={tabHref('machines')}>Computers</Link></Button>
        <Button asChild variant="outline" className="min-h-11"><Link to={tabHref('access')}>Sign-in &amp; devices</Link></Button>
      </nav>
    </Card>
  )
}

function TabView({ tab }: { tab: PageId }) {
  switch (tab) {
    case 'talk': return <TalkView />
    case 'activity': return <ActivityView />
    case 'reports': return <ReportsView />
    case 'brain': return <BrainView />
    case 'schedules': return <SchedulesPage />
    case 'unread': return <UnreadView />
    case 'notifications': return <NotificationsView />
    case 'appearance': return <AppearanceView />
    case 'exposure': return <ExposureView />
    case 'machines': return <MachinesView />
    case 'usage': return <UsageView />
    case 'about-you': return <AboutYouView />
    case 'agent-settings': return <AgentSettingsView />
    case 'access': return <AccessView />
    case 'boards': return <BoardsView />
    case 'links': return <LinksView />
    case 'terminal': return <TerminalView />
    case 'setup': return <SetupView />
    case 'home': return <HomeView />
  }
}
