// The Chat / Terminal switch: the same two buttons, in the same place (above the conversation), on an agent's Chat, a clone and a
// job. Whether a page has it is the page's to say: it is there only where this device may see that terminal.

import { navigate, usePathname } from '../hooks.ts'
import { viewHref, viewOf, type PageView } from '../page-view.ts'
import { Button } from './ui/button.tsx'

/** The view the address says, and how to change it (in place: Back leaves the page, not the view). */
export function usePageView(): [PageView, (v: PageView) => void] {
  const address = usePathname()
  return [viewOf(address), v => navigate(viewHref(address, v), { replace: true, state: (history.state as object | null) ?? {} })]
}

/** `name` starts the buttons' test ids: `clone` gives `clone-tabs`, `clone-tab-chat` and `clone-tab-terminal`. */
export function ViewSwitch({ name, view, onView }: { name: 'agent' | 'clone' | 'job'; view: PageView; onView: (v: PageView) => void }) {
  return (
    <div role="tablist" aria-label="View" className="flex flex-none gap-1" data-testid={`${name}-tabs`}>
      {(['chat', 'terminal'] as const).map(v => (
        <Button key={v} type="button" role="tab" aria-selected={view === v} size="sm" variant={view === v ? 'secondary' : 'ghost'} className="min-h-9 capitalize" onClick={() => onView(v)} data-testid={`${name}-tab-${v}`}>{v}</Button>
      ))}
    </div>
  )
}
