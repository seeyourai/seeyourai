// Activity: one timeline across every bot, from /api/activity: chat, bot-to-bot mail, and the
// watchdog's own lines (launches, crashes, channel failures), with "Problems only". The list is
// components/ActivityFeed.tsx, which is a bot's Activity tab too.

import { ActivityFeed } from '../components/ActivityFeed.tsx'

export function ActivityView() {
  return <ActivityFeed />
}
