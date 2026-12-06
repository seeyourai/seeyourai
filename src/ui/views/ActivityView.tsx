// Activity: what happened, in two views. "Messages & system" is one timeline across every bot, from
// /api/activity: chat, bot-to-bot mail, and the watchdog's own lines (launches, crashes, channel
// failures), with "Problems only"; the list is components/ActivityFeed.tsx, which is a bot's Activity
// tab too. "Work" is what the bots did to their to-do lists: the board timeline of every bot on this
// computer (components/Timeline.tsx). The view is in the address (`/activity?view=work`), so Home can
// link straight to it.

import { activityHref, activityViewOf, type ActivityViewId } from '../activity-view.ts'
import { usePathname } from '../hooks.ts'
import { ActivityFeed } from '../components/ActivityFeed.tsx'
import { Link } from '../components/bot-parts.tsx'
import { TimelineView } from '../components/Timeline.tsx'

const VIEWS: readonly { id: ActivityViewId; label: string }[] = [
  { id: 'messages', label: 'Messages & system' },
  { id: 'work', label: 'Work' },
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
