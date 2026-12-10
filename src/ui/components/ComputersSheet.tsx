// The Computers sheet: the computers this phone has saved, drawn with the dashboard's own parts. Only the Android
// app has the list; the page asks it (app-computers.ts) and the app does every change, asking the person itself
// before it renames or removes one, and adds only on its own screen. ComputersView only draws, so a test or a media scene can show each state;
// ComputersSheet connects it to the app and is mounted once (App.tsx).

import { useEffect, useState, useSyncExternalStore } from 'react'
import { ArrowDownIcon, ArrowUpIcon, EllipsisVerticalIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { computersApi, computersSheetOpen, setComputersSheet, watchComputersSheet, type AppComputer, type AppComputers } from '../app-computers.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet.tsx'

/** The address without its scheme, for the small line under the name. */
export const shortAddress = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

export interface ComputersViewProps {
  list: AppComputers | null
  error?: string | null
  onSwitch?: (c: AppComputer) => void
  /** The app asks the person for the new name on a dialog of its own. */
  onRename?: (c: AppComputer) => void
  onMove?: (c: AppComputer, by: -1 | 1) => void
  onRemove?: (c: AppComputer) => void
  onAdd?: () => void
  /** A row's menu drawn open (a media scene). */
  menuOpenFor?: string
}

/** The rows and the Add button. */
export function ComputersView({ list, error, onSwitch, onRename, onMove, onRemove, onAdd, menuOpenFor }: ComputersViewProps) {
  const rows = list?.computers ?? []
  return (
    <div className="flex min-h-0 flex-col gap-2 px-4 pb-4" data-testid="computers">
      {error && <p role="alert" className="m-0 text-sm text-err" data-testid="computers-error">{error}</p>}
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((c, n) => (
          <li key={c.id} className="flex items-center gap-1 border-b border-border/50 last:border-b-0" data-testid="computer-row" data-current={c.current}>
            <Button type="button" variant="ghost" className="h-auto min-h-14 min-w-0 flex-1 justify-start gap-3 rounded-lg px-3 py-2 text-left font-normal whitespace-normal hover:bg-muted"
              onClick={() => onSwitch?.(c)} aria-label={c.current ? `${c.name}, the computer you are on` : `Open ${c.name}`}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[15px] text-foreground">
                  <span className="truncate">{c.name}</span>
                  {c.current && <Badge variant="brand" data-testid="computer-current">current</Badge>}
                </span>
                <span className="block truncate text-xs text-faint">{shortAddress(c.url)}</span>
                {!c.encrypted && <span className="block text-xs text-warn">Not encrypted</span>}
              </span>
            </Button>
            <DropdownMenu defaultOpen={menuOpenFor === c.id}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-lg" className="text-muted-foreground" aria-label={`More for ${c.name}`}><EllipsisVerticalIcon aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" data-testid="computer-menu">
                <DropdownMenuItem onSelect={() => onRename?.(c)}><PencilIcon aria-hidden="true" /> Rename</DropdownMenuItem>
                <DropdownMenuItem disabled={n === 0} onSelect={() => onMove?.(c, -1)}><ArrowUpIcon aria-hidden="true" /> Move up</DropdownMenuItem>
                <DropdownMenuItem disabled={n === rows.length - 1} onSelect={() => onMove?.(c, 1)}><ArrowDownIcon aria-hidden="true" /> Move down</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => onRemove?.(c)}><Trash2Icon aria-hidden="true" /> Remove</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {list && rows.length === 0 && <p className="m-0 text-sm text-dim">No computers saved yet.</p>}
      <Button type="button" size="lg" className="mt-2" disabled={!!list && rows.length >= list.max} onClick={() => onAdd?.()} data-testid="computers-add">
        <PlusIcon aria-hidden="true" /> Add a computer
      </Button>
    </div>
  )
}

/** Mounted once by the app: opened by the menu's Switch computer row, only where the app has the list. */
export function ComputersSheet() {
  const open = useSyncExternalStore(watchComputersSheet, computersSheetOpen, () => false)
  const [list, setList] = useState<AppComputers | null>(null)
  const [error, setError] = useState<string | null>(null)
  const api = typeof window === 'undefined' ? null : computersApi(window)
  useEffect(() => {
    if (!open || !api) return
    setError(null)
    api.list().then(setList, e => setError(e instanceof Error ? e.message : String(e)))
  }, [open])
  if (!api) return null
  // Whatever the app answers is the list as it is now; "declined" is the person saying no to the app's own question.
  const run = (f: () => Promise<unknown>) => {
    setError(null)
    f().then(r => { if (r && typeof r === 'object' && 'computers' in r) setList(r as AppComputers) }, e => {
      if ((e as { code?: string }).code !== 'declined') setError(e instanceof Error ? e.message : String(e))
    })
  }
  return (
    <Sheet open={open} onOpenChange={setComputersSheet}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-xl" data-testid="computers-sheet">
        <SheetHeader>
          <SheetTitle>Computers</SheetTitle>
          <SheetDescription>The computers saved on this phone. Tap one to open it.</SheetDescription>
        </SheetHeader>
        <ComputersView list={list} error={error}
          onSwitch={c => { if (c.current) setComputersSheet(false); else { run(() => api.switchTo(c.id)); setComputersSheet(false) } }}
          onRename={c => run(() => api.rename(c.id, c.name))}
          onMove={(c, by) => run(() => api.move(c.id, by))}
          onRemove={c => run(() => api.remove(c.id))}
          onAdd={() => { run(() => api.add()); setComputersSheet(false) }} />
      </SheetContent>
    </Sheet>
  )
}
