// The switch checklist's trust line, in the words every program shares.

import type { PreflightItem } from '../preflight-types.ts'

export const trusted = (label: string): PreflightItem => ({ key: 'trust', level: 'ok', text: `${label} already trusts this agent's folder.` })

export const asksAtStart = (label: string): PreflightItem => ({ key: 'trust', level: 'warn', text: `${label} has not been told to trust this agent's folder: it will ask on its first start.`, fix: "Answer yes in the agent's terminal." })
