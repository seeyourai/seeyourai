import { AI_TOOLS, type AiSetup, type AiToolId, type ToolSetup, type WorkerHarnessInfo } from '../lib/ai-setup/types.ts'

const labels: Record<AiToolId, string> = {
  'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', ollama: 'Ollama', grok: 'Grok Build',
}

interface AiSetupRow {
  id: AiToolId
  label: string
  status: string
  tone: 'ok' | 'warn' | 'outline' | 'dashed'
  detail: string
  modelCount: string | null
  usage: { label: string; pct: number; percent: string }[]
  problem?: string
}

function formatTool(tool: ToolSetup): AiSetupRow {
  const { id, installed, signedIn, models, problem, usage } = tool
  const status = !installed ? 'not installed'
    : id === 'ollama' ? 'local · no plan'
    : signedIn === null ? 'not signed in'
    : signedIn === 'unknown' ? 'sign-in unknown'
    : 'signed in'
  const tone = status === 'signed in' ? 'ok' : status === 'not signed in' ? 'warn' : installed ? 'outline' : 'dashed'
  const plan = signedIn && signedIn !== 'unknown' && signedIn.plan ? `${signedIn.plan} plan` : null
  const account = signedIn && signedIn !== 'unknown' ? signedIn.account : null
  const version = installed && (installed.version ? `v${installed.version}` : 'version unknown')
  return {
    id, label: labels[id], status, tone, problem,
    detail: [account, plan, version].filter(Boolean).join(' · '),
    modelCount: installed ? `${models.length} ${models.length === 1 ? 'model' : 'models'}` : null,
    usage: (usage ?? []).map(window => {
      const group = window.group === labels[id] ? '' : window.group
      const label = window.windowLabel === '5-hour' ? '5 hours' : window.windowLabel === '7-day' ? '7 days' : window.windowLabel
      return { label: [group, label].filter(Boolean).join(' · '), pct: window.pct, percent: `${Math.round(window.pct)}%` }
    }),
  }
}

export function aiSetupRows(setup: AiSetup | null | undefined, legacy?: WorkerHarnessInfo) {
  if (!setup && !legacy) return []
  return AI_TOOLS.flatMap<AiSetupRow>(id => {
    const tool = setup?.tools.find(t => t.id === id)
    if (tool) return [formatTool(tool)]
    if (!legacy) return []
    const installed = legacy[id === 'claude-code' ? 'claude' : id]
    return [{
      id, label: labels[id], status: installed ? 'installed' : 'not installed',
      tone: installed ? 'outline' : 'dashed',
      detail: installed ? 'Installed, details need an update' : '',
      modelCount: null, usage: [], problem: undefined,
    }]
  })
}
