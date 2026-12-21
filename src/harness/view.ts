// Names and lists for the dashboard page. No files and no node: imports.

export { MODEL_CHOICES, type ModelChoice, type ModelList } from './shared/model-choices.ts'
export { sameOllamaModel } from './shared/ollama-models.ts'
export type { PreflightItem, PreflightLevel, PreflightResult } from './preflight-types.ts'
export { type HarnessSwitchStatus, switchStatusLine } from './switch-status.ts'
export { aboutOf, DEFAULT_HARNESS, HARNESSES } from './which.ts'
export type { Harness, HarnessPage, JobTool, Lack } from './adapter.ts'
export { aboutOfJob, jobNameOf } from './which.ts'
export { TELEGRAM as TELEGRAM_LACK } from './shared/lacks.ts'
