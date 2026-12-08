// Activity: what happened, in two views. "Work" (the page's default) is what the bots did to their
// to-do lists: the board timeline of every bot on this computer (components/Timeline.tsx), which opens
// on its status changes. "Messages & system" is one timeline across every bot, from
// /api/activity: chat, bot-to-bot mail, and the watchdog's own lines (launches, crashes, channel
// failures), with "Problems only"; the list is components/ActivityFeed.tsx, which is a bot's Activity
// tab too. The view is in the address (bare `/activity` is Work, `/activity?view=messages` the other;
// an old `?view=work` still opens Work).

import { activityHref, activityViewOf, type ActivityViewId } from '../activity-view.ts'
import { navigate, usePathname } from '../hooks.ts'
import { ActivityFeed } from '../components/ActivityFeed.tsx'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TimelineView } from '../components/Timeline.tsx'

const VIEWS: readonly { id: ActivityViewId; label: string }[] = [
  { id: 'work', label: 'Work' },
  { id: 'messages', label: 'Messages & system' },
]

export function ActivityView() {
  const view = activityViewOf(usePathname())
  return (
    <>
      <Tabs value={view} onValueChange={v => navigate(activityHref(v as ActivityViewId))} className="mb-3">
        <TabsList aria-label="Activity of" className="h-10 max-desk:h-11 pointer-coarse:h-11">
          {VIEWS.map(v => <TabsTrigger key={v.id} value={v.id} className="px-4">{v.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {view === 'work' ? <TimelineView /> : <ActivityFeed />}
    </>
  )
}
