// The owner's bot groups in the bot list (ui/bot-groups.ts, lib/bot/bot-groups.ts): the one place that reads
// and saves them, the label over a group (collapse, rename, delete), "New group", and the "Move to group"
// menu on a bot's row. Built from shadcn's dropdown, input and sidebar parts.

import { useState } from 'react'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, EllipsisIcon, FolderPlusIcon } from 'lucide-react'
import { api } from '../api.ts'
import { addGroup, type BotGroup, deleteGroup, groupOf, moveBot, OTHER_BOTS, renameGroup, toggleGroup } from '../bot-groups.ts'
import { useSharedPoll, pollStore } from '../shared-poll.ts'
import { SidebarGroupAction, SidebarMenuAction } from './ui/sidebar.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Input } from './ui/input.tsx'

const KEY = 'bot-groups'

/** The groups, and one way to change them: `change` takes the next list from the current one, shows it at once and saves it (full access; a refusal puts the old list back and says why in `error`). */
export function useBotGroups() {
  const read = useSharedPoll(KEY, api.botGroups, 30_000)
  const [error, setError] = useState<string | null>(null)
  const groups: BotGroup[] = read.data?.groups ?? []
  const change = (next: (cur: BotGroup[]) => BotGroup[]) => {
    const before = pollStore.get<{ groups: BotGroup[] }>(KEY).data?.groups ?? []
    const after = next(before)
    setError(null)
    pollStore.prime(KEY, { groups: after })
    api.setBotGroups(after).then(r => pollStore.prime(KEY, r)).catch(e => {
      pollStore.prime(KEY, { groups: before })
      setError(e instanceof Error ? e.message : String(e))
    })
  }
  return { groups, change, error }
}
export type BotGroupsApi = ReturnType<typeof useBotGroups>

/** "New group" beside a bot list's header: a name field in its place until Enter or Escape. */
export function NewGroupButton({ g }: { g: BotGroupsApi }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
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
      <button type="button" aria-expanded={!collapsed} onClick={() => g.change(c => toggleGroup(c, group.id))}
        className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 text-left text-[11px] font-medium tracking-[0.08em] text-faint uppercase hover:text-fg">
        <Chevron className="size-3.5 flex-none" aria-hidden />
        <span className="truncate" data-testid="group-name">{group.name}</span>
        <span className="flex-none tracking-normal normal-case">{count}</span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`${group.name} options`} className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-dim hover:bg-sidebar-accent hover:text-fg">
            <EllipsisIcon className="size-4" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => { setName(group.name); setEditing(true) }}>Rename</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => g.change(c => deleteGroup(c, group.id))}>Delete group (bots stay)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** "Move to group" on a bot's row: one choice per group, and back to the bots in none. Only shown once a group exists. */
export function MoveMenu({ bot, name, g }: { bot: string; name: string; g: BotGroupsApi }) {
  if (!g.groups.length) return null
  const here = groupOf(g.groups, bot)?.id ?? null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuAction aria-label={`Move ${name} to a group`} data-testid="move-bot" className="top-1/2! right-1.5 size-8 -translate-y-1/2 cursor-pointer border-0 bg-transparent text-dim">
          <EllipsisIcon aria-hidden />
        </SidebarMenuAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-max min-w-44 whitespace-nowrap">
        {g.groups.map(x => (
          <DropdownMenuItem key={x.id} onSelect={() => g.change(c => moveBot(c, bot, x.id))}>
            {x.id === here ? <CheckIcon aria-hidden /> : <span className="size-4" aria-hidden />}Move to {x.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => g.change(c => moveBot(c, bot, null))}>
          {here === null ? <CheckIcon aria-hidden /> : <span className="size-4" aria-hidden />}{OTHER_BOTS}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
