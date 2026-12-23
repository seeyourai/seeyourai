import { botTabHref } from '../lib/core/bot-tabs.ts'

export type ActivityViewId = 'tasks' | 'messages' | 'jobs'

export function activityViewOf(address: string): ActivityViewId {
  const query = address.split('#')[0]?.split('?')[1]
  const view = new URLSearchParams(query).get('view')
  return view === 'messages' || view === 'jobs' ? view : 'tasks'
}

export function activityHref(view: ActivityViewId, bot?: string): string {
  const base = bot ? botTabHref(bot, 'activity') : '/activity'
  return view === 'tasks' ? base : `${base}?view=${view}`
}

/** What the Jobs view is narrowed to; it is in the address, so a link or a reload keeps it. */
export interface JobsFilter { agent?: string; computer?: string }

export function jobsFilterOf(address: string): JobsFilter {
  const q = new URLSearchParams(address.split('#')[0]?.split('?')[1])
  const agent = q.get('agent')
  const computer = q.get('computer')
  return { ...(agent ? { agent } : {}), ...(computer ? { computer } : {}) }
}

/** The Jobs view: of every agent, or in one agent's own Activity (`bot`), whose jobs are then the only ones. */
export function jobsHref(f: JobsFilter = {}, bot?: string): string {
  const q = new URLSearchParams({ ...(f.agent && !bot ? { agent: f.agent } : {}), ...(f.computer ? { computer: f.computer } : {}) }).toString()
  return `${activityHref('jobs', bot)}${q ? `&${q}` : ''}`
}
