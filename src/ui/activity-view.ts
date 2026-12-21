import { botTabHref } from '../lib/core/bot-tabs.ts'

export type ActivityViewId = 'tasks' | 'messages'

export function activityViewOf(address: string): ActivityViewId {
  const query = address.split('#')[0]?.split('?')[1]
  return new URLSearchParams(query).get('view') === 'messages' ? 'messages' : 'tasks'
}

export function activityHref(view: ActivityViewId, bot?: string): string {
  const base = bot ? botTabHref(bot, 'activity') : '/activity'
  return view === 'messages' ? `${base}?view=messages` : base
}
