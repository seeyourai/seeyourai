// The CLI's model catalog, with the same picker and cache contract as Grok Build.
import { findHarnessBin } from '../shared/find-bin.ts'
import { createModelListCache, isModelId, withModelFlag, type ModelChoice } from '../shared/model-choices.ts'
import { runProviderCommand, scrubUsageEnv } from '../shared/provider-command.ts'

export function parseCodexModels(text: string): ModelChoice[] {
  let catalog: { models?: Array<{
    slug?: string
    display_name?: string
    visibility?: string
    supported_reasoning_levels?: Array<{ effort: string }>
  }> }
  try { catalog = JSON.parse(text) } catch { throw new Error('Codex returned an invalid model catalog') }
  if (!Array.isArray(catalog?.models)) return []
  return catalog.models.flatMap(m => m?.visibility === 'list' && m.slug && isModelId(m.slug) ? [{
    id: m.slug,
    label: m.display_name || m.slug,
    efforts: m.supported_reasoning_levels?.map(l => l.effort).filter(isCodexEffort) ?? [],
  }] : [])
}

export function createCodexModelCache(run: () => Promise<string>, now: () => number = Date.now) {
  return createModelListCache(run, parseCodexModels, 'Codex listed no models', now)
}

async function runCodexModels(): Promise<string> {
  const bin = findHarnessBin('codex')
  if (!bin) throw new Error('Codex is not installed on this computer')
  try {
    return await runProviderCommand(bin, ['debug', 'models'], { label: 'codex debug models', env: scrubUsageEnv() })
  } catch {
    throw new Error('Could not read the Codex model catalog')
  }
}

export const codexModels = createCodexModelCache(runCodexModels)
export const withCodexModel = (cmd: string, model: string): string => withModelFlag(cmd, '-m', model)

export function isCodexEffort(value: unknown): value is string {
  return typeof value === 'string' && /^(?:none|minimal|low|medium|high|xhigh|max)$/.test(value)
}

const effortFlag = () => /(?:^|\s+)(?:-c|--config)(?:=|\s+)(?:'model_reasoning_effort=[^']*'|"model_reasoning_effort=[^"]*"|model_reasoning_effort=(?:'[^']*'|"[^"]*"|[^\s]+))(?=\s|$)/g

export function codexEffortOf(cmd: string): string {
  const flag = [...cmd.matchAll(effortFlag())].at(-1)?.[0]
  return flag?.split('=').at(-1)?.replace(/['"]/g, '') ?? ''
}

/** Only change the reasoning override, leaving other Codex config overrides in place. */
export function withCodexEffort(cmd: string, effort: string): string {
  if (effort && !isCodexEffort(effort)) throw new Error('Invalid Codex reasoning effort')
  const without = cmd.replace(effortFlag(), '').trim()
  return effort ? `${without} -c model_reasoning_effort=${effort}` : without
}
