// The models a Grok Build bot can be launched on, as `grok models` lists them (no model call),
// for the model chooser in a bot's Settings. Same shape and cache as Antigravity's
// (model-choices.ts). Choosing one writes `-m <id>` into the bot's BOT_CMD; none leaves grok's own
// default. It is run with the environment a grok bot is started with (applyGrokEnv), so nothing of
// Claude Code is imported; GROK_HOME is not moved, since it holds the sign-in. When it needs a
// sign-in, the page shows what grok said.

import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyGrokEnv } from './program.ts'
import { createModelListCache, withModelFlag, type ModelChoice } from '../shared/model-choices.ts'
import { findHarnessBin } from '../shared/find-bin.ts'

/**
 * `grok models` prints "Default model: <id>" and then one line a model, `  * <id> (default)` or
 * `  - <id>`. Without a sign-in it prints "You are not authenticated." first, still with the list.
 */
export function parseGrokModels(text: string): ModelChoice[] {
  const out: ModelChoice[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*[*-]\s+([A-Za-z0-9._-]+)(?:\s+\(([^)]*)\))?\s*$/.exec(line)
    if (m) out.push({ id: m[1]!, label: m[2] ? `${m[1]} (${m[2]})` : m[1]! })
  }
  return out
}

/** A sign-in the list needs is said in its output; that is the reason to show when nothing is listed. */
export function grokModelsNote(text: string): string | null {
  return /not authenticated/i.test(text) ? 'Grok Build is not signed in on this computer' : null
}

/** BOT_CMD with `-m <id>` set (or taken out for ''), `--model` too, the rest kept as written. */
export const withGrokModel = (botCmd: string, model: string): string => withModelFlag(botCmd, '-m', model)

export function createGrokModelCache(run: () => Promise<string>, now: () => number = Date.now) {
  return createModelListCache(run, parseGrokModels, 'Grok Build listed no models', now)
}

/** Run `grok models`, giving up after timeoutMs. grok is looked for on PATH and in ~/.local/bin. */
export async function runGrokModels(timeoutMs = 20_000, o: { env?: Record<string, string | undefined>; bin?: string | null } = {}): Promise<string> {
  const base = o.env ?? process.env
  const path = [base.PATH, join(homedir(), '.local', 'bin')].filter(Boolean).join(':')
  const bin = o.bin ?? findHarnessBin('grok', base.PATH)
  if (!bin) throw new Error('grok is not installed on this computer')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) if (v !== undefined) env[k] = v
  env.PATH = path
  applyGrokEnv(env, join(tmpdir(), 'seeyourai-grok-models'))
  const child = Bun.spawn([bin, 'models'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env })
  const timer = setTimeout(() => child.kill(), timeoutMs)
  try {
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    const note = grokModelsNote(out + err)
    if (!parseGrokModels(out).length) throw new Error(note ?? (code !== 0 ? `grok models exited ${code}` : 'Grok Build listed no models'))
    return out
  } finally {
    clearTimeout(timer)
  }
}

export const grokModels = createGrokModelCache(runGrokModels)
