// Where the local model server (Ollama) is, for the programs that can run on a model of one's own.

import type { EnvRecord } from '../../lib/core/env-file.ts'
import { endpointProblem } from './ollama-models.ts'

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434'

/** The endpoint a declaration means: BOT_PROVIDER_URL or the default, and why it is refused. */
export function providerUrl(raw: EnvRecord): { url: string; error?: string } {
  const url = (raw.BOT_PROVIDER_URL || DEFAULT_OLLAMA_URL).replace(/\/+$/, '')
  const error = endpointProblem(url, 'BOT_PROVIDER_URL')
  return error ? { url, error } : { url }
}
