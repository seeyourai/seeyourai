// Reports: the longer write-ups agents keep in their own folders (`reports/<YYYY-MM-DD>-<slug>.md`, first line `# Title`).
//
//   const reports = reportsFor(ctx, agents)   null when this reader may open none
//   await reports.list({ agent, q })          newest first, with the agents that have any
//   await reports.read(agent, name)           one report, or null
//
// A report is not tied to a person and can hold what the owner said, so it is for the owner's own devices: a person let in
// (a member) and another computer get nothing. Every other signed-in reader may open every agent's chat here, and so its
// reports. A caller who is not signed in gets nothing either, also while sign-in is off: only this computer itself needs none.

import { hasFullAccess, type RouteCtx } from '../access/index.ts'
import { loadReport, reportNames } from './store.ts'
import type { Report, ReportList, ReportSummary } from './view.ts'

export { MAX_REPORT_BYTES } from './store.ts'
export * from './view.ts'

/** An agent of this computer: its name and its folder. */
export interface ReportAgent { name: string; dir: string }

export interface Reports {
  list(o?: { agent?: string; q?: string }): Promise<ReportList>
  read(agent: string, name: string): Promise<Report | null>
  /** How many this agent has, by their names: no file is opened. */
  count(agent: string): Promise<number>
}

export function reportsFor(ctx: RouteCtx, agents: readonly ReportAgent[]): Reports | null {
  if (!hasFullAccess(ctx.access) || ctx.scope === 'member' || ctx.person || !(ctx.via === 'session' || ctx.via === 'loopback' || ctx.atComputer)) return null
  return {
    async list({ agent, q } = {}) {
      const want = q?.trim().toLowerCase() ?? ''
      const found: (ReportSummary & { mtimeMs: number })[] = []
      const having: string[] = []
      for (const a of agents) {
        // One file at a time: a long history must not hold every file open.
        for (const name of await reportNames(a.dir)) {
          const report = await loadReport(a.name, a.dir, name)
          if (!report) continue
          if (having.at(-1) !== a.name) having.push(a.name)
          if (agent && a.name !== agent) continue
          const { text, ...row } = report
          if (!want || row.title.toLowerCase().includes(want) || text.toLowerCase().includes(want)) found.push(row)
        }
      }
      found.sort((a, b) => b.date.localeCompare(a.date) || b.mtimeMs - a.mtimeMs || a.agent.localeCompare(b.agent) || b.name.localeCompare(a.name))
      return { reports: found.map(({ mtimeMs: _m, ...row }) => row), agents: having }
    },
    async count(agent) {
      const a = agents.find(x => x.name === agent)
      return a ? (await reportNames(a.dir)).length : 0
    },
    async read(agent, name) {
      const a = agents.find(x => x.name === agent)
      if (!a || !(await reportNames(a.dir)).includes(name)) return null
      const report = await loadReport(a.name, a.dir, name)
      if (!report) return null
      const { mtimeMs: _m, ...out } = report
      return out
    },
  }
}
