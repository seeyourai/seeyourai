// What a report looks like to a page, and the address of one. Pure: no files, so src/ui may use it.

export interface ReportSummary {
  agent: string
  /** The file name without `.md`: `2026-12-20-compost-ratios`. */
  name: string
  /** `YYYY-MM-DD`, from the name. */
  date: string
  title: string
  /** The first plain sentence, or '' when there is none. */
  summary: string
}

export interface Report extends ReportSummary {
  /** The Markdown after the title line. */
  text: string
}

export interface ReportList {
  reports: ReportSummary[]
  /** Every agent with a report this reader may open, whatever the search says: the filter's choices. */
  agents: string[]
}

export const reportsHref = (agent?: string): string => (agent ? `/reports?agent=${encodeURIComponent(agent)}` : '/reports')

/** A report's own page in the dashboard: the link an agent gives its owner. */
export const reportHref = (agent: string, name: string): string => `/reports/${encodeURIComponent(agent)}/${encodeURIComponent(name)}`
