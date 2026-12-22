import { AI_TOOLS, type AiSetup, type AiToolId, outOfCreditReason, type ToolSetup, type WorkerHarnessInfo } from '../ai-setup/view.ts'
import { jobNameOf } from '../harness/view.ts'

const labels: Record<AiToolId, string> = {
  'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', ollama: 'Ollama', grok: 'Grok Build',
}

interface AiSetupRow {
  id: AiToolId
  label: string
  /** The tool is on the computer at all. */
  installed: boolean
  /** Only a legacy report (no version, sign-in or models): the worker needs an update to say more. */
  legacy?: boolean
  status: string
  tone: 'ok' | 'warn' | 'outline'
  detail: string
  /** Who it is signed in as, and under which organisation, when the tool says. */
  account: string | null
  modelCount: string | null
  usage: UsageRow[]
  /** Why the tool cannot take work now ("Out of credit", "Limit reached, back Dec 15 22:34"), from its meter; null when it can or is not known. */
  outOfCredit: string | null
  problem?: string
}

export interface UsageRow { label: string; pct: number; percent: string }

/** A meter's windows as the bars show them; `tool`: a group that only repeats the tool's name is left out. */
export function usageRows(usage: ToolSetup['usage'], tool: string): UsageRow[] {
  return (usage ?? []).map(window => {
    const group = window.group === tool ? '' : window.group
    const label = window.windowLabel === '5-hour' ? '5 hours' : window.windowLabel === '7-day' ? '7 days' : window.windowLabel
    return { label: [group, label].filter(Boolean).join(' · '), pct: window.pct, percent: `${Math.round(window.pct)}%` }
  })
}

function formatTool(tool: ToolSetup, readAt: string, now: number): AiSetupRow {
  const { id, installed, signedIn, models, problem, usage } = tool
  const status = !installed ? 'not installed'
    : id === 'ollama' ? 'local · no plan'
    : signedIn === null ? 'not signed in'
    : signedIn === 'unknown' ? 'sign-in unknown'
    : 'signed in'
  const reason = installed ? outOfCreditReason(usage, now, readAt) : null
  const tone = status === 'signed in' ? 'ok' : status === 'not signed in' ? 'warn' : 'outline'
  const plan = signedIn && signedIn !== 'unknown' && signedIn.plan ? `${signedIn.plan} plan` : null
  const who = signedIn && signedIn !== 'unknown' ? [signedIn.account, signedIn.org].filter(Boolean).join(' · ') : ''
  const version = installed && (installed.version ? `v${installed.version}` : 'version unknown')
  return {
    id, label: labels[id], installed: !!installed, status, tone, problem,
    outOfCredit: reason ? reason[0]!.toUpperCase() + reason.slice(1) : null,
    account: who ? `Signed in as ${who}` : null,
    detail: [plan, version].filter(Boolean).join(' · '),
    modelCount: installed ? `${models.length} ${models.length === 1 ? 'model' : 'models'}` : null,
    usage: usageRows(usage, labels[id]),
  }
}

export function aiSetupRows(setup: AiSetup | null | undefined, legacy?: WorkerHarnessInfo, now = Date.now()) {
  if (!setup && !legacy) return []
  return AI_TOOLS.flatMap<AiSetupRow>(id => {
    const tool = setup?.tools.find(t => t.id === id)
    if (tool) return [formatTool(tool, setup!.readAt, now)]
    if (!legacy) return []
    const installed = legacy[jobNameOf(id) as keyof WorkerHarnessInfo]
    return [{
      id, label: labels[id], installed: !!installed, legacy: true, status: installed ? 'installed' : 'not installed',
      tone: 'outline',
      detail: '',
      account: null, modelCount: null, usage: [], outOfCredit: null, problem: undefined,
    }]
  })
}

/** What the AI setup shows: the installed tools as rows, the rest folded into one quiet line, and one note when details are missing. */
export function aiSetupView(rows: readonly AiSetupRow[]): { installed: AiSetupRow[]; notInstalled: string | null; note: string | null } {
  const installed = rows.filter(r => r.installed)
  const missing = rows.filter(r => !r.installed).map(r => r.label)
  return {
    installed,
    notInstalled: missing.length ? `Not installed: ${missing.join(', ')}` : null,
    note: installed.some(r => r.legacy) ? 'Update this computer for versions and sign-in details.' : null,
  }
}
