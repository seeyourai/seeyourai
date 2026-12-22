// Reports (views/ReportsView.tsx, route /reports) on two made-up agents (stages/reports.ts): the list for all agents,
// then one report with a table, on a phone and on a desktop.

import { shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed' } as const
const listed = `document.querySelectorAll('[data-testid="report-row"]').length === 3`
const opened = `!!document.querySelector('[data-testid="report"] table')`
const one = '/reports/gardenbot/2026-12-01-compost-mix'

export const scenes: Scene[] = [
  shot('reports-phone', 'The Reports page on a phone: a search box, the agent filter, then each report newest first with the agent, date, title and first sentence', 'reports', {
    ...base, path: '/reports', size: [390, 844], ready: listed,
  }),
  shot('reports-desktop', 'The Reports page on a desktop: all agents together, in a narrow column beside the agent list', 'reports', {
    ...base, path: '/reports', size: [1280, 800], ready: listed,
  }),
  shot('report-phone', 'One report on a phone: back to Reports, a link to copy, the agent and date, the title and the text, a wide table scrolling inside itself', 'reports', {
    ...base, path: one, size: [390, 844], ready: opened,
  }),
  shot('report-desktop', 'One report on a desktop, with its table', 'reports', {
    ...base, path: one, size: [1280, 800], ready: opened,
  }),
]
