// The menu on a bot's row in the sidebar: right-click (a long press on a touch screen, the Menu key or
// Shift+F10 on a keyboard), and the ⋯ button that opens the same menu, shown on hover or focus. A plain click on the
// row is still the link. Every item is something the dashboard already does elsewhere (bot-menu.ts); built on
// shadcn's ContextMenu (Radix), which does the long press, the arrow keys and the sub-menus.

import { useState, type ReactNode } from 'react'
import { EllipsisIcon } from 'lucide-react'
import { api, type BotBrief, type NotifyMode } from '../api.ts'
import { allowedItems, botMenuItems, disableQuestion, menuRoute, DISABLE_HINT, DISABLE_LABEL, ENABLE_HINT, ENABLE_LABEL, restartQuestion, SLEEP_LABEL, sleepReasonShort, WAKE_LABEL, type BotMenuItem } from '../bot-menu.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { isLead } from '../bot-list.ts'
import { moveBot, groupOf, OTHER_BOTS } from '../bot-groups.ts'
import { copyText } from '../copy-text.ts'
import { navigate, useAccess } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { NOTIFY_CHOICES } from '../notify-choice.ts'
import { useBots } from '../useBotList.ts'
import type { BotGroupsApi } from './BotGroups.tsx'
import { Button } from './ui/button.tsx'
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator,
  ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger,
} from './ui/context-menu.tsx'
import { StartCloneDialog } from './BotInstances.tsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog.tsx'
import { SidebarMenuAction, SidebarMenuItem, useSidebar } from './ui/sidebar.tsx'

/** A choice of several: a sub-menu on a wide screen; on a phone, where a sub-menu has no room beside the menu, its options in the menu itself under a heading. */
function Choice({ inline, title, testid, children }: { inline: boolean; title: string; testid: string; children: ReactNode }) {
  if (inline) return <div data-testid={testid}><ContextMenuLabel>{title}</ContextMenuLabel>{children}</div>
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-testid={testid}>{title}</ContextMenuSubTrigger>
      <ContextMenuSubContent>{children}</ContextMenuSubContent>
    </ContextMenuSub>
  )
}

type Say = { kind: 'restart' } | { kind: 'disable' } | { kind: 'error'; text: string }

/** The row's list item, with the menu on it. `children` is the link; `href` where a click on it goes; `onPick` closes the phone's sheet. */
export function BotRowMenu({ b, name, href, groups, onPick, children }: {
  b: BotBrief; name: string; href?: string; groups?: BotGroupsApi; onPick: () => void; children: ReactNode
}) {
  const bots = useBots()
  const { isMobile } = useSidebar()
  const [say, setSay] = useState<Say | null>(null)
  const [busy, setBusy] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [mode, setMode] = useState<NotifyMode>('on')
  const remote = !!b.remote
  const lead = isLead(b)
  const access = useAccess()
  const canMove = !!groups && groups.groups.length > 0 && !remote
  // Only what this device's level may do (an approved phone is not offered Start a clone, then refused).
  const sections = allowedItems(botMenuItems({ remote, running: b.running, lead, canMove, sleep: b.sleep, disabled: b.disabled }), id => {
    const r = menuRoute(id, b.bot)
    return !r || mayCall(access, r.method, r.path)
  })
  const fail = (e: unknown) => setSay({ kind: 'error', text: e instanceof Error ? e.message : String(e) })

  const go = (tab: 'board' | 'memory' | 'settings') => { onPick(); navigate(botTabHref(b.bot, tab)) }

  // Read this bot's notification level when the menu opens (the same setting as on More).
  const opened = (open: boolean) => {
    if (!open || remote) return
    api.notifySettings().then(s => setMode(s.bots.find(x => x.bot === b.bot)?.mode ?? 'on'), () => { /* the choices still work */ })
  }
  const restart = async () => {
    setBusy(true)
    try { await api.restartBot(b.bot); setSay(null); bots.reload() } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const sleepOrWake = async (what: 'sleep' | 'wake') => {
    setBusy(true)
    try { await (what === 'sleep' ? api.sleepBot(b.bot) : api.wakeBot(b.bot)); bots.reload() } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const disableOrEnable = async (what: 'disable' | 'enable') => {
    setBusy(true)
    try { await (what === 'disable' ? api.disableBot(b.bot) : api.enableBot(b.bot)); setSay(null); bots.reload() } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const item = (id: BotMenuItem): ReactNode => {
    switch (id) {
      case 'open-new-tab': return <ContextMenuItem key={id} disabled={!href} onSelect={() => { if (href) window.open(href, '_blank', 'noopener') }}>Open in new tab</ContextMenuItem>
      case 'copy-name': return <ContextMenuItem key={id} onSelect={() => void copyText(name).catch(fail)}>Copy name</ContextMenuItem>
      case 'start-clone': return <ContextMenuItem key={id} onSelect={() => setCloning(true)} data-testid="menu-start-clone">Start a clone</ContextMenuItem>
      case 'board': return <ContextMenuItem key={id} onSelect={() => go('board')}>Board</ContextMenuItem>
      case 'memory': return <ContextMenuItem key={id} onSelect={() => go('memory')}>Memory &amp; learning</ContextMenuItem>
      case 'settings': return <ContextMenuItem key={id} onSelect={() => go('settings')}>Settings</ContextMenuItem>
      case 'restart': return <ContextMenuItem key={id} onSelect={() => setSay({ kind: 'restart' })} data-testid="menu-restart">Restart…</ContextMenuItem>
      case 'sleep': return (
        <ContextMenuItem key={id} disabled={busy || !!b.sleepRefusal} title={b.sleepRefusal} onSelect={() => void sleepOrWake('sleep')} data-testid="menu-sleep">
          {b.sleepRefusal
            ? <span className="flex flex-col"><span>{SLEEP_LABEL}</span><span className="text-xs text-muted-foreground" data-testid="menu-sleep-reason">{sleepReasonShort(b.sleepRefusal)}</span><span className="sr-only"> — {b.sleepRefusal}</span></span>
            : b.sleepNote
              ? <span className="flex flex-col"><span>{SLEEP_LABEL}</span><span className="text-xs text-muted-foreground" data-testid="menu-sleep-note">{b.sleepNote}</span></span>
              : SLEEP_LABEL}
        </ContextMenuItem>
      )
      case 'wake': return <ContextMenuItem key={id} disabled={busy} onSelect={() => void sleepOrWake('wake')} data-testid="menu-wake">{WAKE_LABEL}</ContextMenuItem>
      case 'disable': return (
        <ContextMenuItem key={id} disabled={busy} onSelect={() => setSay({ kind: 'disable' })} data-testid="menu-disable">
          <span className="flex flex-col"><span>{DISABLE_LABEL}</span><span className="text-xs text-muted-foreground">{DISABLE_HINT}</span></span>
        </ContextMenuItem>
      )
      case 'enable': return (
        <ContextMenuItem key={id} disabled={busy} onSelect={() => void disableOrEnable('enable')} data-testid="menu-enable">
          <span className="flex flex-col"><span>{ENABLE_LABEL}</span><span className="text-xs text-muted-foreground">{ENABLE_HINT}</span></span>
        </ContextMenuItem>
      )
      case 'notify': return (
        <Choice key={id} inline={isMobile} title="Notifications" testid="menu-notify">
          <ContextMenuRadioGroup value={mode} onValueChange={m => { setMode(m as NotifyMode); api.setNotifyMode(b.bot, m as NotifyMode).catch(fail) }}>
            {NOTIFY_CHOICES.map(c => <ContextMenuRadioItem key={c.mode} value={c.mode}>{c.label}</ContextMenuRadioItem>)}
          </ContextMenuRadioGroup>
        </Choice>
      )
      case 'move': {
        const here = groupOf(groups!.groups, b.bot)?.id ?? null
        return (
          <Choice key={id} inline={isMobile} title="Move to group" testid="menu-move">
            <ContextMenuRadioGroup value={here ?? ''} onValueChange={v => groups!.change(c => moveBot(c, b.bot, v || null))}>
              {groups!.groups.map(x => <ContextMenuRadioItem key={x.id} value={x.id}>{x.name}</ContextMenuRadioItem>)}
              <ContextMenuRadioItem value="">{OTHER_BOTS}</ContextMenuRadioItem>
            </ContextMenuRadioGroup>
          </Choice>
        )
      }
    }
  }

  // The ⋯ button asks the row for its own context menu, at the button, so there is one menu and one way to build it.
  const openFromButton = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.right, clientY: r.bottom }))
  }

  return (
    <>
      <ContextMenu onOpenChange={opened}>
        <ContextMenuTrigger asChild>
          <SidebarMenuItem data-testid="sidebar-bot" data-bot={b.bot}>
            {children}
            <SidebarMenuAction
              type="button" showOnHover aria-label={`More for ${name}`} aria-haspopup="menu" data-testid="bot-row-more" onClick={openFromButton}
              className="top-1/2! right-1.5 size-8 -translate-y-1/2 cursor-pointer border-0 bg-transparent text-dim pointer-coarse:opacity-100"
            >
              <EllipsisIcon aria-hidden />
            </SidebarMenuAction>
          </SidebarMenuItem>
        </ContextMenuTrigger>
        <ContextMenuContent data-testid="bot-row-menu" aria-label={`${name} menu`}>
          {sections.map((s, i) => (
            <div key={i}>
              {i > 0 && <ContextMenuSeparator />}
              {s.map(item)}
            </div>
          ))}
        </ContextMenuContent>
      </ContextMenu>
      {cloning && <StartCloneDialog bot={b.bot} open onOpenChange={o => { if (!o) setCloning(false) }} onStarted={onPick} />}
      <Dialog open={!!say} onOpenChange={o => { if (!o && !busy) setSay(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{say?.kind === 'restart' ? `Restart ${name}?` : say?.kind === 'disable' ? `Disable ${name}?` : 'That did not work'}</DialogTitle>
            <DialogDescription role={say?.kind === 'error' ? 'alert' : undefined}>
              {say?.kind === 'restart' ? restartQuestion(name) : say?.kind === 'disable' ? disableQuestion(name) : say?.kind === 'error' ? say.text : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {say?.kind === 'restart' && <Button disabled={busy} onClick={() => void restart()} data-testid="menu-restart-yes">{busy ? '…' : 'Restart it'}</Button>}
            {say?.kind === 'disable' && <Button disabled={busy} onClick={() => void disableOrEnable('disable')} data-testid="menu-disable-yes">{busy ? '…' : 'Disable it'}</Button>}
            <Button variant="outline" disabled={busy} onClick={() => setSay(null)}>{say?.kind === 'restart' || say?.kind === 'disable' ? 'Cancel' : 'Close'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
