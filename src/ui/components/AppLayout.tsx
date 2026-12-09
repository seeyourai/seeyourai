// The one layout every dashboard page is drawn inside: on a wide screen (1024px and up) the bot list down
// the left (BotSidebar.tsx, shadcn's Sidebar), with Everything at its top and the other places at its
// foot; on a narrower one a header (the Menu button, the brand, where you are; on a bot's page the bot
// itself, with Call and Text: BotTopbar.tsx), whose Menu opens the same list as a sheet. Then what sits above the page (Schedules' List/Week), and the page itself.
// App.tsx picks the page and hands it in as `children`; no page draws navigation of its own. Where things
// are is nav.ts. The canvas's frame (embed) and Setup get none of it: Setup has the brand only.
//
// NAMING: the product a human looks at is "See Your AI"; the command, the package and
// the repo are `seeyourai`, so text that tells someone what to RUN says seeyourai.

import { CallFloat } from './CallFloat.tsx'
import { UpdateBanner } from './UpdateBanner.tsx'
import { useEffect, type ReactNode } from 'react'
import type { Route } from '../App.tsx'
import { botTabHref } from '../bot-tabs.ts'
import { navigate } from '../hooks.ts'
import { pageOf } from '../nav.ts'
import { isSoftwareKeyboardOpen, visibleViewportBox } from '../visible-viewport.ts'
import { useBotList } from '../useBotList.ts'
import { useReplyAlert } from '../useReplyAlert.ts'
import { Link } from './bot-parts.tsx'
import { BotMenuProvider } from './BotPageMenu.tsx'
import { BotSidebar, sidebarOpenFrom } from './BotSidebar.tsx'
import { BotTopbar } from './BotTopbar.tsx'
import { ListSplit } from './ListSplit.tsx'
import { NavMenu } from './NavMenu.tsx'
import { OpenInAppBar } from './OpenInApp.tsx'
import { Wordmark } from './Wordmark.tsx'
import { Button } from './ui/button.tsx'
import { SidebarProvider } from './ui/sidebar.tsx'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx'
import { TooltipProvider } from './ui/tooltip.tsx'

// Where the header says you are: the page, or the bot's name on its page.
function currentLabel(route: Route): string {
  if (route.kind === 'new') return 'New agent'
  if (route.kind === 'bot') return route.bot ?? 'Agent'
  if (route.kind === 'task') return route.task ?? 'Card'
  if (route.kind === 'schedule') return route.schedule ?? 'Schedule'
  return pageOf(route.tab).label
}
/** Above a page: Schedules has List and Week; a schedule says which
 *  bot it is on. (The way back to Bots is the Menu and the wordmark; there is no "all bots" link.) */
function PageHead({ route }: { route: Route }) {
  if (route.kind === 'schedule' && route.bot) {
    return (
      <nav className="page-crumb" aria-label="Breadcrumb">
        <Link to={pageOf('schedules').path}>Schedules</Link>
        <span aria-hidden>›</span>
        <Link to={botTabHref(route.bot, 'schedules')}>{route.bot}</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">{route.schedule}</span>
      </nav>
    )
  }
  if (route.kind === 'bot' || route.kind === 'task' || route.kind === 'new' || route.kind === 'moved') return null
  const page = pageOf(route.tab)
  if (page.dest === 'schedules') {
    return (
      // The week grid is for a wide screen; a phone has the list (/schedules/week still opens).
      <Tabs value={route.tab} onValueChange={v => navigate(pageOf(v as 'schedules' | 'week').path)} className="mb-3.5 max-desk:hidden">
        <TabsList aria-label="Schedules as" className="h-10">
          {(['schedules', 'week'] as const).map(id => <TabsTrigger key={id} value={id} className="px-4">{id === 'week' ? 'Week' : 'List'}</TabsTrigger>)}
        </TabsList>
      </Tabs>
    )
  }
  return null
}

function SignOut({ onSignOut }: { onSignOut: () => void }) {
  return <Button variant="outline" size="sm" className="nav-signout" onClick={onSignOut} title="Sign out of this shared device">🔒 Sign out</Button>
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

/** A bot's Chat tab is the window's height, not a page: header and tabs on top, the composer at the foot, only the list scrolls (.chat-shell). */
export const isChatShell = (route: Route): boolean => route.kind === 'bot' && !!route.bot && (route.botTab ?? 'chat') === 'chat'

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
  if (embed) return <div className="shell embed"><div className="app">{children}</div></div>
  // Setup: one thing to do, so no list and no menu; the brand leads Home.
  if (route.kind === 'setup') {
    return (
      <div className="shell bare">
        <div className="app">
          <header className="topbar">
            <Wordmark />
            <span className="nav-current">· {currentLabel(route)}</span>
            <span className="spacer" />
            {signOut && <SignOut onSignOut={signOut} />}
          </header>
          {children}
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
          <ListSplit sidebar={<BotSidebar route={route} signOut={signOut && <SignOut onSignOut={signOut} />} />}>
          <div className="app">
            <header className="topbar">
              <MenuButton />
              <Wordmark />
              {/* A bot's page: the bot itself (picture, name@host, Call and Menu), so the page has no title row on a phone. */}
              {route.kind === 'bot' && route.bot ? <BotTopbar bot={route.bot} tab={route.botTab ?? 'chat'} /> : <>
                <span className="nav-current">· {currentLabel(route)}</span>
                <span className="spacer" />
              </>}
              {signOut && <SignOut onSignOut={signOut} />}
            </header>

            <UpdateBanner />

            {route.tab !== 'talk' && <OpenInAppBar />}

            <PageHead route={route} />

            {children}
          </div>
          </ListSplit>
          <CallFloat onTalk={talkShell} embed={embed} />
          </BotMenuProvider>
        </SidebarProvider>
      </TooltipProvider>
    </div>
  )
}
