// The owner's bot groups in the bot list (ui/bot-groups.ts, lib/bot/bot-groups.ts): the one place that reads
// and saves them, the label over a group (collapse, rename, delete), "New group", (a bot's "Move to group" is in its row's menu, BotRowMenu.tsx). Built from shadcn's dropdown, input and sidebar parts.

import { useState } from 'react'
import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon, FolderPlusIcon } from 'lucide-react'
import { api } from '../api.ts'
import { addGroup, type BotGroup, deleteGroup, renameGroup, toggleGroup } from '../bot-groups.ts'
import { useSharedPoll, pollStore } from '../shared-poll.ts'
import { useAccess } from '../hooks.ts'
import { mayCall } from '../may-call.ts'
import { SidebarGroupAction } from './ui/sidebar.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'

const KEY = 'bot-groups'

/**
 * The groups, and one way to change them: `change` takes the next list from the current one, shows it at once and saves it
 * (a refusal puts the old list back and says why in `error`). Saving is an Owner device's (lib/access/scope-policy): on a
 * device below, `canChange` is false, New group, Rename, Delete and Move are not offered, and opening or closing a group
 * is kept on this page only.
 */
export function useBotGroups() {
  const read = useSharedPoll(KEY, api.botGroups, 30_000)
  const canChange = mayCall(useAccess(), 'PUT', '/api/bot-groups')
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const groups: BotGroup[] = (read.data?.groups ?? []).map(g => (g.id in opened ? { ...g, collapsed: opened[g.id]! } : g))
  const change = (next: (cur: BotGroup[]) => BotGroup[]) => {
    if (!canChange) {
      // Only a group opened or closed is kept, here; nothing is sent.
      const after = next(groups)
      setOpened(o => ({ ...o, ...Object.fromEntries(after.map(g => [g.id, g.collapsed])) }))
      return
    }
    const before = pollStore.get<{ groups: BotGroup[] }>(KEY).data?.groups ?? []
    const after = next(before)
    setError(null)
    pollStore.prime(KEY, { groups: after })
    api.setBotGroups(after).then(r => pollStore.prime(KEY, r)).catch(e => {
      pollStore.prime(KEY, { groups: before })
      setError(e instanceof Error ? e.message : String(e))
    })
  }
  return { groups, change, error, canChange }
}
export type BotGroupsApi = ReturnType<typeof useBotGroups>

/** "New group" beside a bot list's header: a name field in its place until Enter or Escape. */
export function NewGroupButton({ g }: { g: BotGroupsApi }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!g.canChange) return null
  const done = (save: boolean) => { if (save && name.trim()) g.change(c => addGroup(c, name)); setName(''); setOpen(false) }
  if (open) {
    return (
      <Input autoFocus value={name} maxLength={40} placeholder="Group name" aria-label="New group name" data-testid="group-new-input"
        onChange={e => setName(e.target.value)} onBlur={() => done(true)}
        onKeyDown={e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false) }}
        className="mx-2 mb-1 w-auto" />
    )
  }
  return (
    <SidebarGroupAction title="New group" aria-label="New group" data-testid="group-new" onClick={() => setOpen(true)} className="top-3.5 right-9 text-dim hover:text-fg">
      <FolderPlusIcon aria-hidden />
    </SidebarGroupAction>
  )
}

/** The line over a group's bots: the name (tap to collapse or expand, remembered), how many, and a menu to rename or delete it. */
export function GroupLabel({ group, g, count, collapsed }: { group: BotGroup; g: BotGroupsApi; count: number; collapsed: boolean }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(group.name)
  const finish = (save: boolean) => { if (save) g.change(c => renameGroup(c, group.id, name)); setEditing(false) }
  if (editing) {
    return (
      <Input autoFocus value={name} maxLength={40} aria-label="Group name" data-testid="group-rename-input"
        onChange={e => setName(e.target.value)} onBlur={() => finish(true)}
        onKeyDown={e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false) }}
        className="mx-2 w-auto" />
    )
  }
  const Chevron = collapsed ? ChevronRightIcon : ChevronDownIcon
  return (
    <div className="flex h-9 items-center pr-1 pl-1" data-testid="group-label" data-group={group.id}>
      <Button type="button" variant="ghost" aria-expanded={!collapsed} onClick={() => g.change(c => toggleGroup(c, group.id))}
        className="h-auto min-h-9 min-w-0 flex-1 justify-start gap-1.5 rounded-md px-1 text-left text-xs font-medium text-faint hover:bg-transparent hover:text-fg">
        <Chevron className="size-3.5 flex-none" aria-hidden />
        <span className="truncate" data-testid="group-name">{group.name}</span>
        <span className="flex-none tracking-normal normal-case">{count}</span>
      </Button>
      {g.canChange && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`${group.name} options`} className="flex-none rounded-md text-dim hover:bg-sidebar-accent hover:text-fg">
            <EllipsisIcon className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => { setName(group.name); setEditing(true) }}>Rename</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => g.change(c => deleteGroup(c, group.id))}>Delete group (agents stay)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  )
}
