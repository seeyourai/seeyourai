// The models an Antigravity bot can be launched on, as `agy models` lists them, for the model
// chooser in a bot's Settings (ui/components/BotSettings.tsx ModelEffortPanel). Listing them
// makes no model call. The list is kept in memory and run again at most once a minute; when agy
// cannot be run, the last list (or none) is returned with the reason, and the page still offers
// the bot's current model. Choosing one writes `--model <id>` into the bot's BOT_CMD, which is
// how the launch takes it; it applies on the next restart. Pure helpers are tested in
// tests/antigravity.test.ts.

import { homedir } from 'node:os'
import { join } from 'node:path'

export interface AgyModel {
  /** What `agy --model` takes, e.g. "gemini-4-hydrogen-medium". */
  id: string
  /** agy's own name for it, e.g. "Gemini 4 Hydrogen (Medium)". */
  label: string
}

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
export function isAgyModelId(id: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(id)
}

/** BOT_CMD with its --model set to this one (or taken out for ''), the rest kept as written. */
export function withAgyModel(botCmd: string, model: string): string {
  if (model && !isAgyModelId(model)) throw new Error(`not a model name: ${model}`)
  const without = botCmd.replace(/\s+--model(?:=|\s+)(?:'[^']*'|"[^"]*"|\S+)/g, '').trim()
  if (!model) return without
  const sp = without.search(/\s/)
  return sp < 0 ? `${without} --model ${model}` : `${without.slice(0, sp)} --model ${model}${without.slice(sp)}`
}

export interface AgyModelList {
  models: AgyModel[]
  /** When the list was read; null = never. */
  at: string | null
  /** Why the last try to list them failed. */
  error?: string
}

/** How often `agy models` may run at most, whatever the page asks. */
export const AGY_MODELS_EVERY_MS = 60_000

/** One list per process: `refresh` runs agy again, at most once per AGY_MODELS_EVERY_MS. */
export function createAgyModelCache(run: () => Promise<string>, now: () => number = Date.now) {
  let list: AgyModelList = { models: [], at: null }
  let tried: number | null = null
  let inflight: Promise<AgyModelList> | null = null
  return {
    async get(refresh: boolean): Promise<AgyModelList> {
      const due = tried === null || (refresh && now() - tried >= AGY_MODELS_EVERY_MS)
      if (!due) return list
      inflight ??= (async () => {
        tried = now()
        try {
          const models = parseAgyModels(await run())
          list = models.length ? { models, at: new Date(now()).toISOString() } : { ...list, error: 'agy listed no models' }
        } catch (err) {
          list = { ...list, error: err instanceof Error ? err.message : String(err) }
        }
        return list
      })().finally(() => {
        inflight = null
      })
      return inflight
    },
  }
}

/** Run `agy models` (no model call), giving up after timeoutMs. agy is looked for on PATH and in ~/.local/bin. */
export async function runAgyModels(timeoutMs = 20_000): Promise<string> {
  const path = [process.env.PATH, join(homedir(), '.local', 'bin')].filter(Boolean).join(':')
  const bin = Bun.which('agy', { PATH: path })
  if (!bin) throw new Error('agy is not installed on this computer')
  const child = Bun.spawn([bin, 'models'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { ...process.env, PATH: path, AGY_CLI_DISABLE_AUTO_UPDATE: '1' } })
  const timer = setTimeout(() => child.kill(), timeoutMs)
  try {
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    if (code !== 0) throw new Error(`agy models exited ${code}`)
    return out
  } finally {
    clearTimeout(timer)
  }
}
