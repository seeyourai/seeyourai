// Activity: what happened, in two views. "Work" (the page's default) is what the bots did to their
// to-do lists: the board timeline of every bot on this computer (components/Timeline.tsx), which opens
// on its status changes. "Messages & system" is one timeline across every bot, from
// /api/activity: chat, bot-to-bot mail, and the watchdog's own lines (launches, crashes, channel
// failures), with "Problems only"; the list is components/ActivityFeed.tsx, which is a bot's Activity
// tab too. The view is in the address (bare `/activity` is Work, `/activity?view=messages` the other;
// an old `?view=work` still opens Work).

import { activityHref, activityViewOf, type ActivityViewId } from '../activity-view.ts'
import { usePathname } from '../hooks.ts'
import { ActivityFeed } from '../components/ActivityFeed.tsx'
import { Link } from '../components/bot-parts.tsx'
import { TimelineView } from '../components/Timeline.tsx'

const VIEWS: readonly { id: ActivityViewId; label: string }[] = [
  { id: 'work', label: 'Work' },
  { id: 'messages', label: 'Messages & system' },
]

export function ActivityView() {
  const view = activityViewOf(usePathname())
  return (
    <>
      <nav className="tl-switch" aria-label="Activity of">
        {VIEWS.map(v => (
          <Link key={v.id} className={`tl-seg${view === v.id ? ' on' : ''}`} to={activityHref(v.id)} current={view === v.id}>{v.label}</Link>
        ))}
      </nav>
      {view === 'work' ? <TimelineView /> : <ActivityFeed />}
    </>
  )
}
