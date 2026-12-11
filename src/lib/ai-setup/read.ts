import { AI_TOOLS, type AiSetup, type AiToolId, type ToolSetup } from './types.ts'

export const AI_SETUP_TTL_MS = 60_000

type ToolDetails = Pick<ToolSetup, 'signedIn' | 'usage'>
type Read<T> = T | Promise<T>

export interface AiSetupReaders {
  computer: () => Read<string>
  installed: (id: AiToolId) => Read<ToolSetup['installed']>
  details: (id: AiToolId) => Read<ToolDetails>
  models: (id: AiToolId) => Read<ToolSetup['models']>
  problem: (id: AiToolId, version: string | null) => Read<string | undefined>
  now?: () => number
}

async function orElse<T>(read: () => Read<T>, fallback: T): Promise<T> {
  try { return await read() } catch { return fallback }
}

export function createAiSetupReader(readers: AiSetupReaders): () => Promise<AiSetup> {
  const now = readers.now ?? Date.now
  let cached: { setup: AiSetup; at: number } | undefined
  let pending: Promise<AiSetup> | undefined

  async function readTool(id: AiToolId): Promise<ToolSetup> {
    const installed = await orElse(() => readers.installed(id), null)
    if (!installed) return { id, installed, signedIn: 'unknown', usage: null, models: [] }
    const [details, models, problem] = await Promise.all([
      orElse<ToolDetails>(() => readers.details(id), { signedIn: 'unknown', usage: null }),
      orElse(() => readers.models(id), []),
      orElse(() => readers.problem(id, installed.version), undefined),
    ])
    return { id, installed, ...details, models, ...(problem ? { problem } : {}) }
  }

  function refresh(): Promise<AiSetup> {
    pending ??= Promise.all([orElse(readers.computer, 'localhost'), Promise.all(AI_TOOLS.map(readTool))])
      .then(([computer, tools]) => {
        const at = now()
        const setup = { computer, tools, readAt: new Date(at).toISOString() }
        cached = { setup, at }
        return setup
      }).finally(() => { pending = undefined })
    return pending
  }

  // Stale-while-revalidate: a cold read can take half a minute, so once there is a snapshot it is
  // served at once (its readAt says how old it is) while the next one is read in the background.
  return () => {
    if (!cached) return refresh()
    if (now() - cached.at >= AI_SETUP_TTL_MS) refresh().catch(() => {})
    return Promise.resolve(cached.setup)
  }
}
