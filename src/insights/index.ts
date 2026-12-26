// Insights: what this computer is and how full it is, with what takes the room, per agent.
//
//   const insights = createInsightsCache(measure)     measured now and then, not on every look: it walks folders
//   measureUsage({ agents, ... })                     the walk itself; it never follows a link or leaves an agent's folder
//
// Its shapes and the rules for "almost full" are in ./view.ts (no files, for the page); the route and the notice are in ./app.ts.

export { createInsightsCache, type InsightsCache, measureUsage, type UsageResult } from './measure.ts'
export { walkSize } from './walk-size.ts'
