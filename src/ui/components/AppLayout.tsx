// The one layout every dashboard page is drawn inside: on a wide screen (1024px and up) the bot list down
// the left (BotSidebar.tsx, shadcn's Sidebar), with Everything at its top and the other places at its
// foot; on a narrower one a header (the Menu button, the brand, where you are; on a bot's page the bot
// itself, with Call and Text: BotTopbar.tsx), whose Menu opens the same list as a sheet. Then what sits above the page (a schedule's breadcrumb), and the page itself.
// App.tsx picks the page and hands it in as `children`; no page draws navigation of its own. Where things
// are is nav.ts. The canvas's frame (embed) and Setup get none of it: Setup has the brand only.
//
// NAMING: the product a human looks at is "See Your AI"; the command, the package and
// the repo are `seeyourai`, so text that tells someone what to RUN says seeyourai.

import { LockIcon } from 'lucide-react'
import { CallFloat } from './CallFloat.tsx'
import { UpdateBanner } from './UpdateBanner.tsx'
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import type { Route } from '../App.tsx'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { pageOf } from '../../lib/core/nav.ts'
import { cloudLabelsKey, computerLabel, onCloudLabels } from '../../lib/core/local-worker.ts'
import { scheduleLabel } from '../../schedules/names.ts'
import { isSoftwareKeyboardOpen, visibleViewportBox } from '../visible-viewport.ts'
import { useBotList } from '../useBotList.ts'
import { useReplyAlert } from '../useReplyAlert.ts'
import { Link } from './bot-parts.tsx'
import { BotMenuProvider } from './BotPageMenu.tsx'
import { BotSidebar, sidebarOpenFrom } from './BotSidebar.tsx'
import { BotTopbar } from './BotTopbar.tsx'
import { ListSplit } from './ListSplit.tsx'
import { NavMenu } from './NavMenu.tsx'
import { ReachGate } from './Unreachable.tsx'
import { OpenInAppBar } from './OpenInApp.tsx'
import { PullToRefresh } from './PullToRefresh.tsx'
import { Wordmark } from './Wordmark.tsx'
import { Button } from './ui/button.tsx'
import { SidebarProvider } from './ui/sidebar.tsx'
import { TooltipProvider } from './ui/tooltip.tsx'

// Where the header says you are: the page, or the bot's name on its page.
function currentLabel(route: Route): string {
  if (route.unknown) return 'Page not found'
  if (route.kind === 'new') return 'New agent'
  if (route.kind === 'bot') return route.bot ?? 'Agent'
  if (route.kind === 'task') return route.task ?? 'Card'
  if (route.kind === 'schedule') return route.schedule ? scheduleLabel(route.schedule) : 'Schedule'
  if (route.kind === 'job') return 'Job'
  if (route.kind === 'computer') return route.computer ? computerLabel(route.computer) : 'Computer'
  return pageOf(route.tab).label
}
/** Pages that draw their own big title (h1): on a phone the top bar does not repeat it as "· Page". */
const TITLED_TABS: readonly string[] = ['home', 'unread', 'reports', 'brain', 'notifications', 'links', 'appearance', 'exposure', 'agent-settings', 'about-you', 'boards', 'machines', 'activity', 'schedules', 'usage', 'access']
export function hasOwnTitle(route: Route): boolean {
  if (route.unknown) return false
  if (route.kind === 'new' || route.kind === 'task' || route.kind === 'schedule' || route.kind === 'computer' || route.kind === 'job') return true
  return route.kind !== 'bot' && TITLED_TABS.includes(route.tab)
}
/** Above a page: a schedule says which bot it is on. (The way back to Bots is the Menu
 *  and the wordmark; there is no "all bots" link. Day, week, month, and list are on the page.) */
function PageHead({ route }: { route: Route }) {
  // Drawn before the page's answer says what the owner calls a Claude cloud account: again once it is known.
  useSyncExternalStore(onCloudLabels, cloudLabelsKey, cloudLabelsKey)
  if (route.kind === 'schedule' && route.bot) {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={pageOf('schedules').path}>Schedules</Link>
        <span aria-hidden>›</span>
        <Link to={botTabHref(route.bot, 'schedules')}>{route.bot}</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{route.schedule && scheduleLabel(route.schedule)}</span>
      </nav>
    )
  }
  if (route.kind === 'computer') {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={pageOf('machines').path}>Computers</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{route.computer ? computerLabel(route.computer) : 'Computer'}</span>
      </nav>
    )
  }
  return null
}

function SignOut({ onSignOut }: { onSignOut: () => void }) {
  return <Button variant="outline" size="sm" className="nav-signout" onClick={onSignOut} title="Sign out of this shared device"><LockIcon aria-hidden />Sign out</Button>
}

/** The Menu button, with how many bots need you (the same shared read as the list). */
function MenuButton() {
  const { needCount } = useBotList()
  return <NavMenu count={needCount} />
}

/** Nothing drawn: the tab's title, icon and sound for replies that wait (useReplyAlert.ts). */
function ReplyAlert({ route }: { route: Route }) {
  useReplyAlert(route.kind === 'bot' && (route.botTab ?? 'chat') === 'chat' ? route.bot ?? null : null)
  return null
}

/** A bot's Chat tab, a clone's chat, or a job, is the window's height, not a page: header and tabs on top, the composer at the foot, only the list scrolls (.chat-shell). */
export const isChatShell = (route: Route): boolean => (route.kind === 'bot' && !!route.bot && (route.botTab ?? 'chat') === 'chat') || (route.kind === 'clone' && !!route.bot && !!route.clone) || (route.kind === 'job' && !!route.job)

/** Keeps `--vvh`, `--vv-top`, and `html.vv-keyboard` synced with the visual viewport for every screen,
 *  and locks document scroll when a fixed-viewport shell (`chat-shell` or mobile `talk-shell`) is active. */
function useVisibleViewport(mode: 'none' | 'chat' | 'talk'): void {
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('chat-shell-on', mode === 'chat')
    root.classList.toggle('talk-shell-on', mode === 'talk')
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    const apply = () => {
      const cur = typeof window !== 'undefined' ? window.visualViewport : null
      const input = {
        layoutHeight: window.innerHeight,
        height: cur?.height,
        offsetTop: cur?.offsetTop,
        scale: cur?.scale,
      }
      const box = visibleViewportBox(input)
      root.style.setProperty('--vvh', `${box.height}px`)
      root.style.setProperty('--vv-top', `${box.top}px`)
      root.classList.toggle('vv-keyboard', isSoftwareKeyboardOpen(input))
      if ((mode === 'chat' || (mode === 'talk' && window.innerWidth <= 859)) && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0)
      }
    }
    apply()
    vv?.addEventListener('resize', apply)
    vv?.addEventListener('scroll', apply)
    addEventListener('resize', apply)
    addEventListener('scroll', apply)
    return () => {
      root.classList.remove('chat-shell-on', 'talk-shell-on', 'vv-keyboard')
      vv?.removeEventListener('resize', apply)
      vv?.removeEventListener('scroll', apply)
      removeEventListener('resize', apply)
      removeEventListener('scroll', apply)
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vv-top')
    }
  }, [mode])
}

/** The column's open/folded state as this device left it (shadcn's cookie); open when there is none. */
const openOnLoad = (): boolean => (typeof document === 'undefined' ? true : sidebarOpenFrom(document.cookie))

/** `signOut` is given on a shared (short sign-in) device. */
export function AppLayout({ route, signOut, embed = false, children }: { route: Route; signOut: (() => void) | null; embed?: boolean; children: ReactNode }) {
  const chatShell = isChatShell(route)
  const talkShell = route.tab === 'talk'
  useVisibleViewport(embed ? 'none' : chatShell ? 'chat' : talkShell ? 'talk' : 'none')
  // In the agent canvas's frame (embed.ts): the page, with none of the dashboard's own navigation around it.
  if (embed) return <div className="shell embed"><div className="app min-w-0"><ReachGate>{children}</ReachGate></div></div>
  // Setup: one thing to do, so no list and no menu; the brand leads Home.
  if (route.kind === 'setup') {
    return (
      <div className="shell bare">
        <div className="app min-w-0">
          <header className="topbar">
            <Wordmark />
            <span className="nav-current">· {currentLabel(route)}</span>
            <span className="spacer" />
            {signOut && <SignOut onSignOut={signOut} />}
          </header>
          <ReachGate>{children}</ReachGate>
        </div>
      </div>
    )
  }
  return (
    <div className={route.tab === 'talk' ? 'shell talk-shell' : chatShell ? 'shell chat-shell' : 'shell'}>
      <TooltipProvider delayDuration={300}>
        {/* `contents!`: the provider's box is not drawn, so the column and the page are the shell's own two children. */}
        <SidebarProvider defaultOpen={openOnLoad()} className="contents!">
          <BotMenuProvider>
          <ReplyAlert route={route} />
          <ListSplit sidebar={<BotSidebar route={route} />}>
          <div className="app min-w-0">
            <header className="topbar">
              <MenuButton />
              {/* Not on a bot's page: its picture and name need the room (the brand stays in the side menu and on Home). */}
              {!(route.kind === 'bot' && route.bot) && <Wordmark />}
              {/* A bot's page: the bot itself (picture, name@host, Call and Menu), so the page has no title row on a phone. */}
              {route.kind === 'bot' && route.bot ? <BotTopbar bot={route.bot} tab={route.botTab ?? 'chat'} /> : <>
                {!hasOwnTitle(route) && <span className="nav-current">· {currentLabel(route)}</span>}
                <span className="spacer" />
              </>}
              {signOut && <SignOut onSignOut={signOut} />}
            </header>

            <UpdateBanner />

            {route.tab !== 'talk' && <OpenInAppBar />}

            <PageHead route={route} />

            <ReachGate>{children}</ReachGate>
          </div>
          </ListSplit>
          <CallFloat onTalk={talkShell} embed={embed} />
          <PullToRefresh />
          </BotMenuProvider>
        </SidebarProvider>
      </TooltipProvider>
    </div>
  )
}
