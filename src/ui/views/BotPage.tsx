// A single bot: how it is doing (above the tabs), then its tabs; what it is working on is "Right now" in
// the Chat tab (components/RightNow.tsx). The tabs (bot-tabs.ts): Chat, Board, Activity, History
// (everything it said and heard, and its work sessions, components/BotHistory.tsx), Schedules, Memory (what it is made of, and a read-only look inside its folder) and Settings.
//
// Containment is enforced on the SERVER (lib/bot/botfiles.ts), never here. A withheld file is
// listed as withheld, with the server's reason.

import type { FoundMessage } from '../chat-search.ts'
import { useState } from 'react'
import { api, type Inventory } from '../api.ts'
import { useAccess, usePoll } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { shortenHomePath } from '../../lib/core/home-path.ts'
import { isEmbed } from '../embed.ts'
import { Panel } from '../components/basics.tsx'
import { useHostMap } from '../components/bot-badges.tsx'
import { BotAbout } from '../components/BotAbout.tsx'
import { BotAdmin, BotBanner, BotRemove, Removed } from '../components/BotAdmin.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Button } from '../components/ui/button.tsx'
import { Card } from '../components/ui/card.tsx'
import { PICTURE_STATUS } from '../components/BotPicture.tsx'
import { PictureNudge, PicturePicker } from '../components/PicturePicker.tsx'
import { BotNameField } from '../components/BotNameField.tsx'
import { BotBuzzRow } from '../components/BotBuzzRow.tsx'
import { BotLeadField } from '../components/BotLeadField.tsx'
import { FleetRequestCards } from '../components/FleetRequests.tsx'
import { showPictureNudge } from '../bot-picture.ts'
import { useBots } from '../useBotList.ts'
import { statusOfState } from '../bot-status.ts'
import { useBotState } from '../components/bot-parts.tsx'
import { botTabHref, type BotTab } from '../../lib/core/bot-tabs.ts'
import { ActivityView } from './ActivityView.tsx'
import { BotBackToChat, BotChatTab } from '../components/BotTabs.tsx'
import { usePageView, ViewSwitch } from '../components/ViewSwitch.tsx'
import { AgentPageTerminal } from './TerminalView.tsx'
import { ConnectedBotPageMenu, useProvideBotMenu, type BotMenuConfig } from '../components/BotPageMenu.tsx'
import { BoardTab } from '../components/BoardTab.tsx'
import { BotHistory } from '../components/BotHistory.tsx'
import { BotInstances, StartCloneDialog } from '../components/BotInstances.tsx'
import { BotRuns } from '../components/BotRuns.tsx'
import { BotPageTitle } from '../components/BotPageTitle.tsx'
import { BotWaiting } from '../components/BotWaiting.tsx'
import { PermissionNotice } from '../components/PermissionNotice.tsx'
import { useRightNow } from '../components/RightNow.tsx'
import { ChatBar, RightNowButton } from '../components/ChatBar.tsx'
import { useComputer } from '../use-media.ts'
import { useChatChannels } from '../components/ChatChannels.tsx'
import { useBotChatSearch } from '../components/ChatSearchBar.tsx'
import { useBotChatShared } from '../components/ChatSharedSheet.tsx'
import { InventoryBlocks, FileBrowser } from '../components/BotMemory.tsx'
import { BotRules } from '../components/BotRules.tsx'
import { BotPackage } from '../components/BotPackage.tsx'
import { BotChecks } from '../components/BotChecks.tsx'
import { LearningReview } from '../components/LearningReview.tsx'
import { heldCount, useHeldMemory } from '../components/HeldMemory.tsx'
import { BotContextSection } from '../components/BotContext.tsx'
import { InheritedSettings } from '../components/InheritedSettings.tsx'
import { BotConfigPanel, BotLinksPanel, BotSkillsPanel, ChannelStatusPanel, SkillSourcesPanel, ModelEffortPanel, TerminalLink } from '../components/BotSettings.tsx'
import { SchedulesPage } from './SchedulesPage.tsx'
import type { CanvasView } from '../../canvas/index.ts'

export { TerminalLink }
import { RemoteBotPage } from './RemoteBotPage.tsx'
import { aboutOf } from '../../harness/view.ts'

/** A bot's page. A bot on another computer (`bot@host`) has what this computer can fetch for it (RemoteBotPage). */
type BotPageProps = { bot: string; tab: BotTab; initialPath: string; openedView?: CanvasView; found?: FoundMessage }

export function BotPage(props: BotPageProps) {
  const { bot, tab } = props
  return bot.includes('@') ? <RemoteBotPage bot={bot} tab={tab} /> : <LocalBotPage {...props} />
}

function LocalBotPage({ bot, tab, initialPath, openedView, found }: BotPageProps) {
  const state = usePoll(() => api.inventory(bot), 0, [bot])
  const { hostOf } = useHostMap()
  const host = hostOf(bot)
  // Read once, for the banner (every tab) and Start / Stop / Restart / Remove (Settings).
  const live = useBotState(bot, 4000)
  // Started or stopped: what is connected has to be asked again.
  const life = live.state?.state ?? ''
  const embed = typeof location !== 'undefined' && isEmbed(location.search)
  const checkTerminal = tab === 'chat' && !embed
  const terminalAccess = usePoll(() => checkTerminal ? api.termAccess() : Promise.resolve(null), checkTerminal ? 30_000 : 0)
  // The shared list registers each bot's picture and feeds the sidebar too; the nudge reads it so saving hides it at once.
  const list = useBots()
  const mine = list.data?.bots.find(b => b.bot === bot)
  const picture = mine?.picture
  // The Chat tab's filter lives in the tab row, so the page holds it; read only while Chat is open.
  const channels = useChatChannels(tab === 'chat' ? bot : null)
  const chatSearch = useBotChatSearch(bot)
  const chatShared = useBotChatShared(bot)
  // On a computer the chat has one bar above it, and Right now beside it; a phone keeps its lines.
  const computer = useComputer()
  const { box, ...side } = useRightNow(bot)
  const [cloning, setCloning] = useState(false)
  const [archiveFor, setArchiveFor] = useState<string | null>(null)
  const [sleepErr, setSleepErr] = useState<string | null>(null)
  // The menu offers only what this device's level may do (access/scope-policy, ui/may-call.ts).
  const access = useAccess()
  const may = (method: string, path: string) => mayCall(access, method, path)
  const sleepKind = mine?.running ? (!mine.sleep ? 'sleep' as const : mine.sleep === 'asleep' ? 'wake' as const : undefined) : undefined
  const sleepItem: BotMenuConfig['sleepItem'] = sleepKind && may('POST', `/api/bot/${encodeURIComponent(bot)}/${sleepKind}`)
    ? { kind: sleepKind, ...(sleepKind === 'sleep' && mine?.sleepRefusal ? { refusal: mine.sleepRefusal } : {}), ...(sleepKind === 'sleep' && mine?.sleepNote ? { note: mine.sleepNote } : {}), run: () => { setSleepErr(null); (sleepKind === 'sleep' ? api.sleepBot(bot) : api.wakeBot(bot)).then(() => list.reload(), e => setSleepErr(e instanceof Error ? e.message : String(e))) } }
    : undefined
  const reports = usePoll(() => api.reportCount(bot), 0, [bot])
  const menuConfig: BotMenuConfig = {
    bot,
    reports: reports.data?.count,
    brain: may('GET', '/api/brain-view/overview'),
    sleepItem,
    ...(may('POST', '/api/instances') ? { onStartClone: () => setCloning(true) } : {}),
    ...(may('GET', '/api/instances') ? { onArchivedClones: () => setArchiveFor(bot) } : {}),
    tab,
    // The last answer stands while one read fails: an open terminal, and a line half typed in it, stay. The server asks again for every terminal.
    terminalAllowed: terminalAccess.data?.allowed === true,
    chatSearch,
    chatShared,
    channels,
    sidePanel: { open: side.open, toggle: side.toggle, available: side.available },
  }
  useProvideBotMenu(embed ? null : menuConfig)
  // Chat / Terminal, where the menu's Terminal link shows too: only on a device that may see this computer's terminals.
  const [view, setView] = usePageView()
  const inTerminal = menuConfig.terminalAllowed && view === 'terminal'
  const [removed, setRemoved] = useState<{ bot: string; did: string[] } | null>(null)
  const held = useHeldMemory(bot, tab === 'memory')
  if (removed?.bot === bot) return <Removed bot={bot} did={removed.did} />
  // Only Memory and Settings show what the inventory says: the other tabs (Chat above all) are drawn
  // at once, so the chat's own reads start with the page's first ones instead of after this one.
  const needsInv = tab === 'memory' || tab === 'settings'
  const bar = computer && !embed && tab === 'chat'
  const tabs = menuConfig.terminalAllowed ? <ViewSwitch name="agent" view={view} onView={setView} line={bar} /> : null
  const instances = <BotInstances key={bot} bot={bot} showLine={tab === 'chat'} bar={bar} open={archiveFor === bot} onOpenChange={open => setArchiveFor(open ? bot : null)} />
  const page = (inv: Inventory | null) => (
    <>
      {/* In the agent canvas's frame (embed.ts) the tab is the content: the pane's own header says whose it is. */}
      {!embed && (
        <>
          <BotPageTitle bot={bot} name={inv?.bot ?? bot} host={host ?? null} status={live.state ? PICTURE_STATUS[statusOfState(live.state.state, live.state.stuck)] : undefined}
            description={mine?.description} runs={<BotRuns bot={mine} short={bar} />} compact={bar} menu={<ConnectedBotPageMenu {...menuConfig} />} />
          {tab !== 'settings' && showPictureNudge({ listed: !!list.data, chosen: !!picture, dismissed: false }) && <PictureNudge bot={bot} />}
          {sleepErr && <div className="small text-warn wrap" role="alert" data-testid="sleep-error">{sleepErr}</div>}
          <BotBanner live={live} settings={tab === 'settings' ? undefined : botTabHref(bot, 'settings')} />
          <PermissionNotice permissions={mine?.permissions} settings={tab === 'settings' ? undefined : botTabHref(bot, 'settings')} />
          {!bar && <BotWaiting bot={bot} />}
          {!bar && instances}
          {mine?.lead && <FleetRequestCards from={bot} />}
          {tab !== 'chat' && <BotBackToChat bot={bot} tab={tab} openedView={openedView} />}
        </>
      )}
      {cloning && <StartCloneDialog bot={bot} open onOpenChange={o => { if (!o) setCloning(false) }} />}
      {tab === 'chat' && (
        // One box round both views, also with no switch, so the chat (a half-written message, its place) stays as it was.
        // On a computer it goes to the window's edges (over the page's padding), so the bar's line and the panel's do too.
        <div ref={box} className={embed ? 'contents' : bar ? '-mx-6 -mb-2 flex min-h-0 min-w-0 flex-1 flex-col' : 'flex min-h-0 min-w-0 flex-1 flex-col gap-1.5'}>
          {bar ? (
            <ChatBar tabs={tabs}>
              <BotWaiting bot={bot} bar />
              {instances}
              {side.available && !inTerminal && <RightNowButton bot={bot} side={side} />}
            </ChatBar>
          ) : tabs}
          {inTerminal && <div className={bar ? 'flex min-h-0 flex-1 flex-col px-6 pt-2 pb-2' : 'contents'}><AgentPageTerminal key={bot} name={bot} /></div>}
          <div className={inTerminal ? 'hidden' : embed ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
            <BotChatTab bot={bot} shown={!inTerminal} found={found} channels={channels} chatSearch={chatSearch} chatShared={chatShared} filterHere={embed} side={embed ? undefined : side} fill={!embed} />
          </div>
        </div>
      )}
      {tab === 'board' && <BoardTab bot={bot} />}
      {tab === 'activity' && <ActivityView bot={bot} />}
      {tab === 'history' && <BotHistory key={bot} bot={bot} />}
      {tab === 'schedules' && <SchedulesPage bot={bot} />}
      {tab === 'memory' && inv && (
        <>
          <LearningReview bot={bot} />
          <BotChecks bot={bot} />
          <InventoryBlocks inv={inv} held={heldCount(held)} />
          <BotContextSection bot={bot} />
          <FileBrowser bot={bot} initialPath={initialPath} />
        </>
      )}
      {tab === 'package' && <BotPackage bot={bot} />}
      {tab === 'rules' && <BotRules key={`rules-${bot}`} bot={bot} />}
      {tab === 'about' && <BotAbout key={`about-${bot}`} bot={bot} live={live} userHome={inv?.userHome} />}
      {tab === 'settings' && inv && (
        <>
          <Card className="mb-4 flex-row flex-wrap items-center justify-between gap-3 p-4" data-testid="settings-about-link">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">About</div>
              <div className="text-xs text-muted-foreground">Description, purpose, personality, and instructions</div>
            </div>
            <Button asChild variant="outline"><Link to={botTabHref(bot, 'about')}>Edit About</Link></Button>
          </Card>
          <Card className="mb-4 flex-row flex-wrap items-center justify-between gap-3 p-4" data-testid="settings-rules-link">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Rules</div>
              <div className="text-xs text-muted-foreground">What it may do, asks first, and never does, in one place</div>
            </div>
            <Button asChild variant="outline"><Link to={botTabHref(bot, 'rules')}>See rules</Link></Button>
          </Card>
          <BotNameField key={`name-${bot}`} bot={bot} username={mine?.username} />
          <BotLeadField key={`lead-${bot}`} bot={bot} />
          <PicturePicker key={`picture-${bot}`} bot={bot} agent={mine ? { running: mine.running } : undefined} />
          <BotAdmin key={`admin-${bot}`} bot={bot} live={live} userHome={inv.userHome} />
          <TerminalLink bot={bot} />
          <BotLinksPanel bot={bot} />
          <InheritedSettings key={`inherited-${bot}`} bot={bot} />
          <div id="agent-model-effort"><ModelEffortPanel bot={bot} /></div>
          <ChannelStatusPanel key={life} bot={bot} />
          <BotBuzzRow key={`buzz-${bot}`} bot={bot} />
          <BotSkillsPanel key={`skills-${bot}`} bot={bot} userHome={inv.userHome} />
          <SkillSourcesPanel key={`skill-sources-${bot}`} bot={bot} />
          <div id="agent-config"><BotConfigPanel bot={bot} userHome={inv.userHome} sdk={aboutOf(mine?.harness)?.account !== 'own' && !!aboutOf(mine?.harness)} /></div>
          <div className="mt-4.5 text-xs text-faint">
            Folder <span className="font-mono text-xs break-all">{shortenHomePath(inv.dir, inv.userHome)}</span>
          </div>
          <BotRemove key={`remove-${bot}`} bot={bot} live={live} userHome={inv.userHome} onRemoved={did => setRemoved({ bot, did })} />
        </>
      )}
    </>
  )
  return needsInv || (state.error && !state.data)
    ? <Panel state={state} what={`Inspecting ${bot}`}>{inv => page(inv)}</Panel>
    : page(state.data)
}
