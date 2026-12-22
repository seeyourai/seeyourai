// The single menu button at the top right of an agent's page (desktop BotPageTitle and phone
// BotTopbar). Holds what used to live in the tab bar: Board, Activity, History, Schedules, Memory, About,
// Settings, plus Chat's Terminal, Search, Shared media, source filter (All / Just us / Telegram / Mail /
// Schedules), and the right side panel toggle (remembered per device).

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArchiveIcon, BrainIcon, CheckIcon, ClockIcon, CopyPlusIcon, EllipsisIcon, FileTextIcon, FolderIcon,
  PackageIcon, ShieldCheckIcon, HistoryIcon, ImagesIcon, InfoIcon, KanbanIcon, ListIcon,
  LayoutPanelLeftIcon, MessageSquareIcon, MoonIcon, PanelRightIcon, ScrollTextIcon, SearchIcon, SettingsIcon, SlidersHorizontalIcon, TerminalIcon,
} from 'lucide-react'
import { reportsHref } from '../../reports/view.ts'
import { placeHref } from '../brain/place.ts'
import { useCanvas } from '../canvas/useCanvas.ts'
import { BOT_TABS, boardViewHref, botTabHref, botTerminalHref, remoteTabs, type BotTab } from '../../lib/core/bot-tabs.ts'
import { SLEEP_LABEL, sleepReasonShort, WAKE_LABEL } from '../bot-menu.ts'
import { FILTERS, filterLabel, parseFilter } from '../chat-timeline.ts'
import type { ChatChannels } from './ChatChannels.tsx'
import type { BotChatSearch } from './ChatSearchBar.tsx'
import type { BotChatShared } from './ChatSharedSheet.tsx'
import { Link } from './bot-parts.tsx'
import { Button } from './ui/button.tsx'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from './ui/dropdown-menu.tsx'

export interface BotMenuConfig {
  bot: string
  tab: BotTab
  remote?: boolean
  disabled?: boolean
  terminalAllowed?: boolean
  chatSearch?: BotChatSearch
  chatShared?: BotChatShared
  channels?: ChatChannels
  sidePanel?: { open: boolean; toggle: () => void; available: boolean }
  /** Opens the Start a clone form (the page holds it). */
  onStartClone?: () => void
  onArchivedClones?: () => void
  /** This device may see what the agent knows (the owner's alone): the link to its notes on the Brain page. */
  brain?: boolean
  /** How many reports the agent has: a link to them, only when there are some. */
  reports?: number
  /** Put to sleep (awake agent) or Wake (sleeping one); `refusal` = why sleep is not allowed: the item shows disabled with it as its hint. Absent: not offered. */
  sleepItem?: { kind: 'sleep' | 'wake'; refusal?: string; note?: string; run: () => void }
  /** A canvas that is held but not showing: the menu's way back to it (given by ConnectedBotPageMenu). */
  canvas?: { title?: string; reopen: () => void }
}

function sameMenu(a: BotMenuConfig | null, b: BotMenuConfig | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.bot === b.bot
    && a.tab === b.tab
    && !!a.remote === !!b.remote
    && !!a.disabled === !!b.disabled
    && !!a.terminalAllowed === !!b.terminalAllowed
    && a.chatSearch?.open === b.chatSearch?.open
    && a.chatShared?.open === b.chatShared?.open
    && a.channels?.can === b.channels?.can
    && a.channels?.filter === b.channels?.filter
    && a.channels?.showSchedules === b.channels?.showSchedules
    && a.sidePanel?.open === b.sidePanel?.open
    && a.sidePanel?.available === b.sidePanel?.available
    && !!a.onStartClone === !!b.onStartClone
    && !!a.onArchivedClones === !!b.onArchivedClones
    && a.reports === b.reports
    && !!a.brain === !!b.brain
    && a.sleepItem?.kind === b.sleepItem?.kind
    && a.sleepItem?.refusal === b.sleepItem?.refusal
    && a.sleepItem?.note === b.sleepItem?.note
}

const BotMenuCtx = createContext<{
  config: BotMenuConfig | null
  publish: (c: BotMenuConfig | null) => void
} | null>(null)

export function BotMenuProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<BotMenuConfig | null>(null)
  const latest = useRef<BotMenuConfig | null>(null)
  const publish = useCallback((next: BotMenuConfig | null) => {
    latest.current = next
    setConfig(prev => (sameMenu(prev, next) ? prev : next))
  }, [])
  return <BotMenuCtx.Provider value={{ config: latest.current ?? config, publish }}>{children}</BotMenuCtx.Provider>
}

export function useBotMenu(): BotMenuConfig | null {
  return useContext(BotMenuCtx)?.config ?? null
}

/** Registers the active agent page's menu state so the mobile topbar renders the exact same menu. */
export function useProvideBotMenu(config: BotMenuConfig | null): void {
  const ctx = useContext(BotMenuCtx)
  const publish = ctx?.publish
  useEffect(() => {
    if (!publish) return
    publish(config)
  })
  useEffect(() => () => publish?.(null), [publish])
}

const TAB_ICON: Record<BotTab, typeof KanbanIcon> = {
  chat: MessageSquareIcon,
  board: KanbanIcon,
  activity: HistoryIcon,
  history: ScrollTextIcon,
  schedules: ClockIcon,
  memory: FolderIcon,
  package: PackageIcon,
  about: InfoIcon,
  rules: ShieldCheckIcon,
  settings: SettingsIcon,
}

export function BotPageMenu({ bot, tab, remote, disabled, terminalAllowed, chatSearch, chatShared, channels, sidePanel, canvas, onStartClone, onArchivedClones, sleepItem, reports, brain }: BotMenuConfig) {
  if (disabled) return null
  const tabs = remote ? remoteTabs() : BOT_TABS
  const navTabs = tabs.filter(t => t.id !== 'chat')
  const showChatTools = tab === 'chat' && (!!chatSearch || !!chatShared || !!channels?.can || !!sidePanel?.available || !!canvas)

  // Radix closes the menu as the pick returns; the canvas work (it mounts a heavy view) runs a tick later,
  // so the menu is not left painted for about a second on a phone while that work blocks.
  const pickCanvas = () => { setTimeout(canvas?.reopen ?? (() => {}), 0) }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          className="rounded-full shrink-0 text-muted-foreground hover:text-foreground max-lg:size-10"
          aria-label="Agent menu"
          data-testid="bot-menu-button"
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" data-testid="bot-menu">
        {showChatTools && (
          <>
            {canvas && (
              <DropdownMenuItem className="min-h-10 gap-2.5 px-2.5 text-sm" data-testid="menu-canvas" onSelect={pickCanvas}>
                <LayoutPanelLeftIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">Canvas{canvas.title ? `: ${canvas.title}` : ''}</span>
              </DropdownMenuItem>
            )}
            {chatSearch && (
              <DropdownMenuItem
                className="min-h-10 gap-2.5 px-2.5 text-sm"
                data-testid="menu-search"
                onSelect={() => (chatSearch.open ? chatSearch.close() : chatSearch.openIt())}
              >
                <SearchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{chatSearch.open ? 'Close search' : 'Search'}</span>
              </DropdownMenuItem>
            )}
            {chatShared && (
              <DropdownMenuItem
                className="min-h-10 gap-2.5 px-2.5 text-sm"
                data-testid="menu-shared"
                onSelect={() => chatShared.openIt()}
              >
                <ImagesIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>Shared media &amp; files</span>
              </DropdownMenuItem>
            )}
            {channels?.can && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger
                  className="min-h-10 gap-2.5 px-2.5 text-sm"
                  data-testid="chat-filter"
                  aria-label={`Show: ${filterLabel(channels.filter)}`}
                >
                  <SlidersHorizontalIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">Show: {filterLabel(channels.filter)}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48 max-sm:relative max-sm:left-12" collisionPadding={8}>
                  <DropdownMenuLabel className="text-xs text-muted-foreground">Messages</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={channels.filter} onValueChange={v => channels.setFilter(parseFilter(v))}>
                    {FILTERS.map(f => (
                      <DropdownMenuRadioItem key={f.id} value={f.id} className="min-h-10 px-2.5 text-sm" data-filter={f.id}>
                        {f.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem
                    checked={channels.showSchedules}
                    onCheckedChange={v => channels.setShowSchedules(v === true)}
                    className="min-h-10 px-2.5 text-sm"
                    data-testid="chat-show-schedules"
                  >
                    Schedule runs
                  </DropdownMenuCheckboxItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {sidePanel?.available && (
              <DropdownMenuItem
                className="min-h-10 gap-2.5 px-2.5 text-sm"
                data-testid="toggle-side-panel"
                onSelect={sidePanel.toggle}
              >
                <PanelRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{sidePanel.open ? 'Hide side panel' : 'Show side panel'}</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {tab !== 'chat' && (
          <>
            <DropdownMenuItem asChild className="min-h-10 gap-2.5 px-2.5 text-sm">
              <Link to={botTabHref(bot, 'chat')}>
                <MessageSquareIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>Chat</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {tab === 'chat' && !remote && terminalAllowed && (
          <DropdownMenuItem asChild className="min-h-10 gap-2.5 px-2.5 text-sm">
            <Link to={botTerminalHref(bot)}>
              <TerminalIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Terminal</span>
            </Link>
          </DropdownMenuItem>
        )}
        {onStartClone && (
          <DropdownMenuItem className="min-h-10 gap-2.5 px-2.5 text-sm" data-testid="menu-start-clone" onSelect={() => setTimeout(onStartClone, 0)}>
            <CopyPlusIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>Start a clone</span>
          </DropdownMenuItem>
        )}
        {onArchivedClones && (
          <DropdownMenuItem className="min-h-10 gap-2.5 px-2.5 text-sm" data-testid="menu-archived-clones" onSelect={() => setTimeout(onArchivedClones, 0)}>
            <ArchiveIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>Archived clones</span>
          </DropdownMenuItem>
        )}
        {sleepItem && !remote && (
          <DropdownMenuItem
            className="min-h-10 gap-2.5 px-2.5 text-sm" data-testid={sleepItem.kind === 'sleep' ? 'menu-sleep' : 'menu-wake'}
            disabled={!!sleepItem.refusal} title={sleepItem.refusal} onSelect={sleepItem.run}
          >
            <MoonIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="flex flex-col">
              <span>{sleepItem.kind === 'sleep' ? SLEEP_LABEL : WAKE_LABEL}</span>
              {sleepItem.refusal && <span className="text-xs text-muted-foreground" data-testid="menu-sleep-reason">{sleepReasonShort(sleepItem.refusal)}</span>}
              {!sleepItem.refusal && sleepItem.kind === 'sleep' && sleepItem.note && <span className="text-xs text-muted-foreground" data-testid="menu-sleep-note">{sleepItem.note}</span>}
            </span>
            {sleepItem.refusal && <span className="sr-only"> — {sleepItem.refusal}</span>}
          </DropdownMenuItem>
        )}
        {tab === 'chat' && (
          <DropdownMenuItem asChild className="min-h-10 gap-2.5 px-2.5 text-sm">
            <Link to={boardViewHref(bot, 'timeline')}>
              <ListIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Timeline</span>
            </Link>
          </DropdownMenuItem>
        )}
        {brain && !remote && (
          <DropdownMenuItem asChild className="min-h-11 gap-2.5 px-2.5 text-sm">
            <Link to={placeHref({ agent: bot })} data-testid="menu-brain">
              <BrainIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Brain</span>
            </Link>
          </DropdownMenuItem>
        )}
        {!!reports && !remote && (
          <DropdownMenuItem asChild className="min-h-11 gap-2.5 px-2.5 text-sm">
            <Link to={reportsHref(bot)} data-testid="menu-reports">
              <FileTextIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Reports ({reports})</span>
            </Link>
          </DropdownMenuItem>
        )}
        {navTabs.map(t => {
          const Icon = TAB_ICON[t.id]
          const active = t.id === tab
          return (
            <DropdownMenuItem key={t.id} asChild className="min-h-10 gap-2.5 px-2.5 text-sm">
              <Link to={botTabHref(bot, t.id)} current={active} data-testid={`menu-tab-${t.id}`}>
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className={active ? 'font-semibold' : undefined}>{t.label}</span>
                {active && <CheckIcon className="ml-auto size-4 text-brand" aria-hidden="true" />}
              </Link>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The menu with the canvas entry: reads the canvas store (a hook), so the plain BotPageMenu above stays a pure function of its props. */
export function ConnectedBotPageMenu(props: BotMenuConfig) {
  const c = useCanvas(props.disabled || props.remote ? null : props.bot)
  return <BotPageMenu {...props} canvas={c.held ? { title: c.canvas?.title, reopen: c.reopen } : undefined} />
}
