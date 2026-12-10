// `seeyourai internal job-sdk`: one job on the Claude Agent SDK, started by the worker in the job's folder
// exactly as it starts `claude -p` (commands/worker-agent.ts). The prompt is on stdin; every message the SDK
// yields goes to stdout as one JSON line, the same lines `claude -p --output-format stream-json` prints, so the
// worker's one reader (start-up check, events, result) serves both. Nothing here holds the API key: Claude
// Code reads it through the key helper named in the settings file (lib/jobs/job-sdk.ts).

import { readFile } from 'node:fs/promises'
import { parseSdkJobFlags, sdkJobEnv, sdkJobOptions } from '../lib/jobs/job-sdk.ts'

export type SdkQuery = (a: { prompt: string; options: Record<string, unknown> }) => AsyncIterable<unknown>

export interface JobSdkIo {
  stdin: () => Promise<string>
  write: (line: string) => void
  err: (line: string) => void
  /** The environment to start Claude Code with: passed through the job allowlist again here, never used as it is. */
  env: Record<string, string | undefined>
  query?: SdkQuery
}

export async function runJobSdk(args: readonly string[], io: JobSdkIo): Promise<number> {
  const flags = parseSdkJobFlags(args)
  if ('error' in flags) { io.err(flags.error); return 2 }
  const prompt = await io.stdin()
  if (!prompt.trim()) { io.err('no prompt on stdin'); return 2 }
  let append: string | undefined
  if (flags.promptFile) {
    try { append = await readFile(flags.promptFile, 'utf8') } catch { io.err('the agent package prompt could not be read'); return 2 }
  }
  const query = io.query ?? ((await import('@anthropic-ai/claude-agent-sdk')).query as unknown as SdkQuery)
  try {
    for await (const msg of query({ prompt, options: sdkJobOptions({ env: sdkJobEnv(io.env), flags, ...(append ? { appendPrompt: append } : {}) }) })) {
      io.write(JSON.stringify(msg))
    }
    return 0
  } catch (e) {
    io.err(e instanceof Error ? e.message : String(e))
    return 1
  }
}
