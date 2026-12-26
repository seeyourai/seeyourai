// The models an Antigravity bot can be launched on, as `agy models` lists them, for the model
// chooser in a bot's Settings (ui/components/BotSettings.tsx ModelEffortPanel). Listing them
// makes no model call. The list is kept in memory and run again at most once a minute; when agy
// cannot be run, the last list (or none) is returned with the reason, and the page still offers
// the bot's current model. Choosing one writes `--model <id>` into the bot's BOT_CMD, which is
// how the launch takes it; it applies on the next restart. Pure helpers are tested in
// tests/antigravity.test.ts.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { createModelListCache, isModelId, MODELS_EVERY_MS, withModelFlag, type ModelChoice, type ModelList } from '../shared/model-choices.ts'
import { findHarnessBin } from '../shared/find-bin.ts'

export type AgyModel = ModelChoice
export type AgyModelList = ModelList

/** `agy models` prints one model a line, `<id><TAB><name>`, after a "Fetching..." line. */
export function parseAgyModels(text: string): AgyModel[] {
  const out: AgyModel[] = []
  for (const line of text.split('\n')) {
    const [id, ...rest] = line.trim().split('\t')
    if (!id || !rest.length || !/^[A-Za-z0-9._-]+$/.test(id)) continue
    out.push({ id, label: rest.join(' ').trim() || id })
  }
  return out
}

/** A model id agy could take: no shell syntax can ride in on it. */
export const isAgyModelId = isModelId

/** BOT_CMD with its --model set to this one (or taken out for ''), the rest kept as written. */
export const withAgyModel = (botCmd: string, model: string): string => withModelFlag(botCmd, '--model', model)

/** How often `agy models` may run at most, whatever the page asks. */
export const AGY_MODELS_EVERY_MS = MODELS_EVERY_MS

/** One list per process: `refresh` runs agy again, at most once per AGY_MODELS_EVERY_MS. */
export function createAgyModelCache(run: () => Promise<string>, now: () => number = Date.now) {
  return createModelListCache(run, parseAgyModels, 'agy listed no models', now)
}

/** Run `agy models` (no model call), giving up after timeoutMs. agy is looked for on PATH and in ~/.local/bin. */
export async function runAgyModels(timeoutMs = 20_000, o: { env?: Record<string, string | undefined>; bin?: string | null } = {}): Promise<string> {
  const base = o.env ?? process.env
  const path = [base.PATH, join(homedir(), '.local', 'bin')].filter(Boolean).join(':')
  const bin = o.bin ?? findHarnessBin('agy', base.PATH)
  if (!bin) throw new Error('agy is not installed on this computer')
  const child = Bun.spawn([bin, 'models'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { ...base, PATH: path, AGY_CLI_DISABLE_AUTO_UPDATE: '1' } })
  const timer = setTimeout(() => child.kill(), timeoutMs)
  try {
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    if (code !== 0) throw new Error(`agy models exited ${code}`)
    return out
  } finally {
    clearTimeout(timer)
  }
}

export const agyModels = createAgyModelCache(runAgyModels)
